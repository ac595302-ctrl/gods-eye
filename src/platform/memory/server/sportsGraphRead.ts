import {sportsReviewRows} from './sources/sportsReviewProjection';
import {sportsGraphSelectionSchema,type SportsGraphSelection,type SportsGraphDisplay,type SportsGraphPanel} from '../../../shared/sportsGraphSelection';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import {canonicalObjectId} from './identity/canonicalObjectId';
import {sportsDigest,sectionUnavailable,summaryEdition,type SportsProof,type SportsSlot} from './sources/sportsSections';
import {sourcePolicyExpiry,type SourcePolicy} from '../adapter/sourcePolicy';

const rec=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
/** The selected current identity plus a bounded set of receipt witnesses.
 * No payload decompression occurs in the final writer-thread check. */
function checkedSportsHeads(store:IntelRuntimeStore,request:SportsGraphSelection){
    const {key,objectId,revision,sections}=request;
    const object=store.getWorldMemoryObjectIdentity(objectId);
    if(objectId!==canonicalObjectId(key)||!object||object.id!==objectId||object.canonicalKey!==key||object.revision!==revision||
      object.sensitivity!=='public'||object.deletedAt||object.quarantineStatus!=='clear'||!['verified','unreviewed'].includes(object.reviewStatus)||
      object.metadata.privateTurn||object.metadata.parentRecords||object.projectId||object.datasetId)throw sectionUnavailable();
    const kind:'match'|'team'=key.startsWith('sports-match:')?'match':'team';
    const slots=new Set(sections.map(s=>s.slot));
    if(slots.size!==sections.length||!slots.has('listing')||(kind==='match'
      ? !slots.has('event')||[...slots].some(s=>!['listing','event','summary'].includes(s))
      : slots.size!==2||[...slots].some(s=>!/^(listing|profile|statistics|schedule(?:-\d{4})?)$/.test(s))))throw sectionUnavailable();
    const refs=object.metadata.sportsSections as Record<string,{sourceId:string;hash:string}>|undefined;
    const heads=sections.map(expected=>{
      const head=store.sportsSection(key,expected.slot as SportsSlot);
      if(!head||head.proof.objectId!==objectId||head.proof.revision!==revision||
        (Object.keys(expected) as (keyof typeof expected)[]).some(field=>head.proof[field]!==expected[field]))throw sectionUnavailable();
      if(!expected.slot.startsWith('schedule-')&&(refs?.[expected.slot]?.sourceId!==expected.sourceId||refs?.[expected.slot]?.hash!==expected.hash))throw sectionUnavailable();
      if(expected.slot==='summary'&&head.section.fields.edition!==summaryEdition(sections as SportsProof[]))throw sectionUnavailable();
      const source=store.getWorldMemorySourceById(expected.sourceId);
      const policy=source?.metadata.policyEnvelope as (SourcePolicy&{version?:number;approvedBy?:string})|undefined;
      if(!source||source.deletedAt||source.quarantineStatus!=='clear'||source.sensitivity!=='public'||
        source.contentHash!==expected.contentRevision||!policy||policy.version!==1||policy.approvedBy!=='server_policy_v1'||
        policy.retention!=='indefinite'||sourcePolicyExpiry(policy)||!policy.allowedApplications?.includes('global-feed')||
        !policy.allowedApplications.includes('neural-map'))throw sectionUnavailable();
      if(!policy.exportPolicy||!['allowed','restricted','prohibited'].includes(policy.exportPolicy))throw sectionUnavailable();
      return {expected,head,exportPolicy:policy.exportPolicy};
    });
    const exportPolicy=heads.some(h=>h.exportPolicy==='prohibited')?'prohibited' as const:heads.some(h=>h.exportPolicy==='restricted')?'restricted' as const:'allowed' as const;
    return {kind,heads,rootReviewStatus:object.reviewStatus as 'verified'|'unreviewed',exportPolicy};
}
export function verifySportsGraphSelection(store:IntelRuntimeStore,input:unknown){
  const request=sportsGraphSelectionSchema.parse(input);
  return store.withWorldMemoryReadSnapshot(()=>checkedSportsHeads(store,request));
}

/** At most three indexed sections and two bounded payload bodies.
 * Only the explicitly selected canonical root is projected. */
export function resolveSportsGraphSelection(store:IntelRuntimeStore,input:unknown):SportsGraphDisplay{
  const request=sportsGraphSelectionSchema.parse(input);
  return store.withWorldMemoryReadSnapshot(()=>{
    const {kind,heads,rootReviewStatus,exportPolicy}=checkedSportsHeads(store,request);
    const panels:SportsGraphPanel[]=[];
    let name='',rootSourceId='',rootCheckedAt='';
    const {key,objectId,revision}=request;
    const endpoint=key.split(':')[2],providerId=key.split(':')[3];
    for(const {expected,head} of heads){
      if(expected.slot==='listing'){name=head.section.name;rootSourceId=expected.sourceId;rootCheckedAt=expected.checkedAt;continue;}
      const payload=rec(store.readStructuredMemoryPayload(expected.sourceId,'sports-v2'));
      if(payload.schema!=='sports-v2'||payload.key!==key||payload.slot!==expected.slot||payload.hash!==expected.hash||
        payload.provider!=='ESPN'||payload.endpoint!==endpoint||payload.checkedAt!==head.section.checkedAt||
        payload.requestedAt!==head.section.requestedAt||sportsDigest(payload)!==head.section.payloadHash)throw sectionUnavailable();
      const data=rec(payload.observation);
      if(expected.slot==='event'&&data.id!==providerId||expected.slot==='summary'&&
        (data.eventId!==providerId||data.edition!==head.section.fields.edition||payload.resource!=='summary'||payload.scope!==providerId)||
        expected.slot==='profile'&&data.id!==providerId)throw sectionUnavailable();
      if(expected.slot.startsWith('schedule-')&&(String(data.requestedSeason)!==expected.slot.slice(9)||String(data.seasonYear)!==expected.slot.slice(9)))throw sectionUnavailable();
      panels.push({slot:expected.slot,sourceId:expected.sourceId,checkedAt:expected.checkedAt,...sportsReviewRows(expected.slot,payload.observation,'body')});
    }
    if(!name)throw sectionUnavailable();
    const teamsAvailable=kind==='match'&&heads.some(({head,expected})=>expected.slot==='listing'&&head.participants.length===2)
      &&heads.some(({head,expected})=>expected.slot==='event'&&!head.section.fields.race);
    return {...(teamsAvailable?{teamsAvailable:true as const}:{}),objectId,revision,name,kind,rootSourceId,rootCheckedAt,rootReviewStatus,exportPolicy,expiresAt:Date.now()+60_000,panels};
  });
}
