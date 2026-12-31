import type {ScheduleAcquisition} from './scheduleEvidence';
import {deskDisplayAudience} from '../../../../shared/deskDocument';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { sectionPrefix, sectionUnavailable, sportsDigest, type SportsSection, type SportsSlot, type SportsProof } from '../../../../platform/memory/server/sources/sportsSections';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';

export type SportsStore = Pick<IntelRuntimeStore, 'inWorldMemoryTransaction' | 'ingestWorldMemoryEnvelopeV2'
  | 'retainStructuredMemoryPayload' | 'sportsWriteBase' | 'sportsSection' | 'commitWorldMemoryPromotionBatch'>;
type Candidate = {
  slot:SportsSlot; key:string; name:string; checkedAt?:string; requestedAt?:string; description:string;
  kind:WorldMemoryPromotionObjectInput['object']['kind']; subtype:string; identifiers:Record<string,string>;
  endpoint:string; league:string; organizationKind?:string; fields:Record<string,unknown>;
  acquisition?:ScheduleAcquisition;
  payload:unknown; relations?:WorldMemoryPromotionRelationInput[]; resource?:string; scope?:string;
};
export type Receipt = { proof:SportsProof; changed:boolean };

export function sportsLink(from:string, type:string, to:string, statement:string, side?:string):WorldMemoryPromotionRelationInput {
  return { clientRef:[from,type,to].join(':'), sourceRef:from, targetRef:to,
    relation:{ relationType:type,description:statement, evidence:[{text:statement}],
      metadata:{basis:'sports_listing_v2',sourceApp:'global-feed',side} } };
}

/** Called inside the store transaction that also owns the event's endpoints.
 * The content digest ignores acquisition clocks. Ordering and identity are
 * independent: a provider can correct A → B → A without replaying old A. */
export function promoteSportsSection(store:SportsStore, input: Candidate):Receipt {
  const { key,slot,kind,subtype,relations=[],fields,endpoint,league,organizationKind,identifiers }=input;
  const name=input.name.replace(/\s+/g,' ').trim().slice(0,220);
  if (!name || key.length>180) throw sectionUnavailable();
  const hash=sportsDigest([key,slot,name,fields,input.payload,relations]);
  const checkedAt=input.checkedAt ?? new Date().toISOString();
  const requestedAt=input.requestedAt ?? checkedAt;
  if (!Number.isFinite(Date.parse(checkedAt)) || !Number.isFinite(Date.parse(requestedAt))
    || Date.parse(requestedAt)>Date.parse(checkedAt) || Date.parse(checkedAt)>Date.now()+30_000) throw sectionUnavailable();
  const previous=store.sportsWriteBase(key,slot,hash,requestedAt);
  if (previous?.section.hash===hash) return {proof:previous.proof,changed:false};
  const before=previous?.section;
  if (before && (Date.parse(requestedAt)<Date.parse(before.requestedAt) ||
    Date.parse(checkedAt)<Date.parse(before.checkedAt) ||
    (slot==='event' && before.fields.state==='post' && fields.state!=='post'))) throw sectionUnavailable();
  const previousOrder=Number(previous?.proof.sourceId.split(':').at(-2));
  const order=Math.max(Date.parse(checkedAt)*1000,Number.isSafeInteger(previousOrder)?previousOrder+1:0);
  if (!Number.isSafeInteger(order) || order<0) throw sectionUnavailable();
  const sourceId=sectionPrefix(key,slot)+String(order).padStart(16,'0')+':'+hash;
  const description=input.description.slice(0,4000);
  const payload={schema:'sports-v2',key,slot,hash,checkedAt,requestedAt,provider:'ESPN',endpoint,
    resource:input.resource||slot,scope:input.scope,observation:input.payload,
    ...(input.acquisition ? {acquisition:input.acquisition} : {})};
  const text=JSON.stringify(payload);
  const section:SportsSection={ key,slot,checkedAt,requestedAt,description,name,fields,hash,payloadHash:sportsDigest(payload),links:relations.length };
  if (Buffer.byteLength(text)>1_048_576 || Buffer.byteLength(JSON.stringify(section))>65_536) throw sectionUnavailable();
  const ingress=store.ingestWorldMemoryEnvelopeV2({
    schemaVersion:2,idempotencyKey:sourceId,producerId:'sports-desk-intake',originClass:'raw_observation',
    packet:{id:sourceId,title:`${name} · ${slot} · ESPN`.slice(0,220),sourceApp:'global-feed',sourceKind:'feed_item',
      scopeKey:'sports-desk',sensitivity:'public',tags:['sports-desk'],labels:['Sports Desk','Source observation'],
      text:`${description}\nESPN · ${league} · ${slot} · checked ${checkedAt}\nRecord ${hash}`,
      metadata:{schemaVersion:2,basis:'sports_provider_listing',dependencyGroupKey:'espn:'+key,sectionHash:hash,scope:endpoint,keys:[key],slot,
        publishedAt:checkedAt,requestedAt,resource:payload.resource,selection:payload.scope,payloadNamespace:'sports-v2',
        provenance:{source:'ESPN',licence:'provider-terms'}},
      policy:{retention:'indefinite',exportPolicy:'allowed',modelProcessing:'allowed',piiClassification:'possible',
        allowedApplications:['global-feed','files','neural-map','alerts',
          ...(/^sports-(match|team):espn:/.test(key)?[deskDisplayAudience]:[])]}},
  },{clientSubmission:false});
  const receipt=ingress.receipt;
  if ((receipt.sourceId || receipt.sourceIds[0])!==sourceId || !['created','reused'].includes(receipt.outcome)) throw sectionUnavailable();
  store.retainStructuredMemoryPayload(sourceId,'sports-v2',payload);
  const result=store.commitWorldMemoryPromotionBatch({
    producerId:'sports-desk-project',originSourceId:sourceId,idempotencyKey:'sports-desk-project:'+sportsDigest(sourceId),
    objects:[{ clientRef:'subject',object:{canonicalKey:key,kind,subtype,displayLabel:name,identifiers,
      epistemicClass:'source_observation',sensitivity:'public',
      metadata:{sourceApp:'global-feed',feature:'sports-desk',provider:'ESPN',league,endpoint,organizationKind} } }],
    relations,
  },{clientSubmission:false,sportsSection:section});
  const saved=store.sportsSection(key,slot);
  if (!saved || saved.proof.sourceId!==sourceId || saved.proof.hash!==hash || result.objects.length!==1
    || result.objects[0].object.id!==saved.proof.objectId || result.relationCandidates.length
    || result.relations.length!==relations.length || result.relations.some(({relation}) =>
       relation.status==='rejected'||relation.deletedAt || relation.quarantineStatus!=='clear')) throw sectionUnavailable();
  return {proof:saved.proof,changed:true};
}
