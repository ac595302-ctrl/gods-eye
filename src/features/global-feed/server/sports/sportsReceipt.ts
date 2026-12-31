import {sportsReviewRows} from '../../../../platform/memory/server/sources/sportsReviewProjection';
import {sportsDigest,summaryEdition} from '../../../../platform/memory/server/sources/sportsSections';
import {z} from 'zod';
import type {IntelRuntimeStore} from '../../../../platform/memory/server/intelRuntimeStore';
import {sectionUnavailable,type SportsProof,type SportsSlot} from '../../../../platform/memory/server/sources/sportsSections';

const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const id=z.string().regex(/^wmobj_[a-f0-9]{24}$/);
const version=z.string().min(1).max(128);
const section=z.object({objectId:id,revision,slot:z.string().regex(/^(?:listing|event|summary|profile|roster|statistics|schedule(?:-\d{4})?)$/),
  sourceId:z.string().startsWith('sports-desk:v2:').max(220),generation:revision,contentRevision:version,policyRevision:version,
  checkedAt:z.string().max(40),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const schema=z.object({state:z.literal('saved'),objectId:id,revision,sections:z.array(section).min(1).max(5)}).strict();

// This is a current section check. A previously current observation cannot
// fall through to a different source, team, season, or replacement head.
export function inspectSportsReceipt(store:IntelRuntimeStore,raw:unknown){
  const receipt=schema.parse(raw);
  return store.withWorldMemoryReadSnapshot(()=>{
    const object=store.getWorldMemoryObjectIdentity(receipt.objectId);
    if(!object||object.id!==receipt.objectId||object.revision!==receipt.revision||object.sensitivity!=='public'||
       object.deletedAt||object.quarantineStatus!=='clear'||!['verified','unreviewed'].includes(object.reviewStatus)||
       object.metadata.privateTurn||object.metadata.parentRecords||object.projectId||object.datasetId)throw sectionUnavailable();
    const key=object.canonicalKey,slots=new Set(receipt.sections.map(item=>item.slot));
    const match=key.startsWith('sports-match:espn:'),team=key.startsWith('sports-team:espn:'),athlete=key.startsWith('sports-athlete:espn:');
    if(slots.size!==receipt.sections.length||!(match&&slots.has('event')&&slots.has('listing')&&[...slots].every(s=>s==='event'||s==='listing'||s==='summary')||
      team&&slots.has('listing')&&!slots.has('event')&&!slots.has('summary')&&[...slots].filter(s=>s.startsWith('schedule')).length<=1||
      athlete&&slots.has('profile')&&[...slots].every(s=>s==='profile'||s==='statistics')))throw sectionUnavailable();
    const refs=object.metadata.sportsSections as Record<string,{sourceId:string;hash:string}>|undefined;
    const observations=receipt.sections.map(expected=>{
      const head=store.sportsSection(key,expected.slot as SportsSlot);
      if(!head||head.proof.objectId!==object.id||head.proof.revision!==object.revision||
        (Object.keys(expected) as (keyof typeof expected)[]).some(field=>head.proof[field]!==expected[field]))throw sectionUnavailable();
      const ref=refs?.[expected.slot];
      if(!expected.slot.startsWith('schedule-')&&(ref?.sourceId!==expected.sourceId||ref?.hash!==expected.hash))throw sectionUnavailable();
      const source=store.getWorldMemorySourceById(expected.sourceId);
      const policy=source?.metadata.policyEnvelope as {allowedApplications?:string[];retention?:string;expiresAt?:string}|undefined;
      if(!policy?.allowedApplications?.includes('files')||policy.retention!=='indefinite'||policy.expiresAt)throw sectionUnavailable();
      let sample=head.section.fields;
      if(expected.slot.startsWith('schedule-')&&String(sample.seasonYear)!==expected.slot.slice(9))throw sectionUnavailable();
      // Only the summary's compact head intentionally lacks figures. Read its
      // exact bounded retained body within the existing receipt snapshot.
      if(expected.slot==='summary'){
        const edition=summaryEdition(receipt.sections as SportsProof[]);
        if(head.section.fields.edition!==edition)throw sectionUnavailable();
        const payload=store.readStructuredMemoryPayload(expected.sourceId,'sports-v2') as Record<string,unknown>|null;
        const endpoint=key.split(':')[2],providerId=key.split(':')[3];
        const data=payload?.observation as Record<string,unknown>|undefined;
        if(!payload||payload.schema!=='sports-v2'||payload.key!==key||payload.slot!==expected.slot||
          payload.hash!==expected.hash||payload.provider!=='ESPN'||payload.endpoint!==endpoint||
          payload.resource!=='summary'||payload.scope!==providerId||payload.checkedAt!==expected.checkedAt||
          payload.requestedAt!==head.section.requestedAt||sportsDigest(payload)!==head.section.payloadHash||data?.eventId!==providerId||data?.edition!==edition)
          throw sectionUnavailable();
        sample=data!;
      }
      return {name:head.section.name,section:expected.slot,checkedAt:expected.checkedAt,
        sourceId:expected.sourceId,description:head.section.description,
        panels:[{slot:expected.slot,sourceId:expected.sourceId,checkedAt:expected.checkedAt,
          ...sportsReviewRows(expected.slot,sample,expected.slot==='summary'?'body':'compact')}]};
    });
    return {objectId:object.id,revision:object.revision,observations};
  });
}
