import {z} from 'zod';
import {canonicalParentPinSchema,sameCanonicalSourceVersions,type CanonicalParentPin} from '../../../shared/canonicalParentPins';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import type {WorldMemoryIngressEnvelopeV2,WorldMemorySource} from '../../../types/worldMemory';
import {createWorldMemoryIngressEnvelope} from '../../../features/unified-memory/runtime/worldMemoryIngressIdentity';
import {intersectSourcePolicies,type SourcePolicy} from '../adapter/sourcePolicy';
import {retainedPublisherPinSchema} from '../../../shared/readerSource';

const pinsSchema=z.array(canonicalParentPinSchema).min(1).max(200)
 .refine(pins=>new Set(pins.map(pin=>pin.objectId)).size===pins.length);
const conflict=(message:string)=>Object.assign(Error(message),{statusCode:409});

type LineageOwner = Pick<IntelRuntimeStore, 'getWorldMemoryObject' | 'parentRecordPolicies'>;

/** Keep pinned transitive inputs versioned when an output becomes another input. */
export function checkPinnedWorkflowInputs(owner: LineageOwner, roots: CanonicalParentPin[]) {
 const records = new Map<string, ReturnType<LineageOwner['getWorldMemoryObject']>>();
 const policies = new Map<string, ReturnType<LineageOwner['parentRecordPolicies']>[number]>();
 const visited = new Map<string, boolean>();
 const checking = new Set<string>();

 const matches = (pin: CanonicalParentPin): boolean => {
  if (checking.has(pin.objectId)) return false;
  if (!policies.has(pin.objectId)) {
   if (policies.size >= 200) return false;
   const [current] = owner.parentRecordPolicies([pin.objectId]);
   policies.set(pin.objectId, current);
   records.set(pin.objectId, owner.getWorldMemoryObject(pin.objectId));
  }
  const current = policies.get(pin.objectId);
  if (!current?.live || current.revision !== pin.revision || !sameCanonicalSourceVersions(pin.sources, current.sources)) return false;
  const previous = visited.get(pin.objectId);
  if (previous !== undefined) return previous;

  checking.add(pin.objectId);
  const rawParents = records.get(pin.objectId)?.metadata?.parentRecords;
  const parents = rawParents === undefined ? null : pinsSchema.safeParse(rawParents);
  const valid = !parents || (parents.success && parents.data.every(matches));
  checking.delete(pin.objectId);
  visited.set(pin.objectId, valid);
  return valid;
 };

 return roots.map(pin => ({
  ...pin,
  changed: !matches(pin),
  title: records.get(pin.objectId)?.displayLabel || 'Saved input',
 }));
}

/** Derived app work uses the existing canonical capture. The host, never the
 * browser, chooses the policy meet and versioned parent lineage. Updates retain
 * earlier parents: omitting a citation cannot declassify an existing construct. */
export function inheritLibraryCapture(envelope:WorldMemoryIngressEnvelopeV2,prior:WorldMemorySource|null,owner:LineageOwner & Pick<IntelRuntimeStore,'readStructuredMemoryPayload'>):WorldMemoryIngressEnvelopeV2{
 const raw=envelope.packet.metadata?.parentRecordIds;
 const storedPins=prior?.metadata.parentRecordPins;
 const rawPins=envelope.packet.metadata?.parentRecordPins;
 const parsed=(rawPins!==undefined||storedPins!==undefined)?pinsSchema.safeParse(rawPins??storedPins):null;
 if(parsed&&!parsed.success)throw conflict('Invalid pinned canonical parent records.');
 const pins=new Map(parsed?.success?parsed.data.map(pin=>[pin.objectId,pin]):[]);
 const rawOriginals=envelope.packet.metadata?.automationPublisherOriginals;
 if(rawOriginals!==undefined){
  const originals=retainedPublisherPinSchema.array().min(1).max(60).safeParse(rawOriginals);
  if(!originals.success||envelope.packet.metadata?.recordType!=='automation_artifact')throw conflict('Invalid saved publisher originals.');
  for(const original of originals.data){
   if(!pins.get(original.objectId)?.sources.some(source=>source.sourceId===original.sourceId))throw conflict('A captured publisher original is outside its pinned input.');
   const manifest=owner.readStructuredMemoryPayload(original.sourceId,original.namespace) as {schema?:string;sha256?:string}|null;
   if(manifest?.schema!=='gods-eye.memory-payload-parts/v1'||manifest.sha256!==original.sha256)throw conflict('The retained publisher original differs from its receipt.');
  }
 }
 if(raw!==undefined&&(!Array.isArray(raw)||raw.length>200||raw.some(id=>typeof id!=='string'||!id.trim()||id.length>300)))throw Error('Invalid canonical parent record IDs.');
 const previous=Array.isArray(prior?.metadata.parentRecords)?prior.metadata.parentRecords:[];
 const ids=[...new Set([...(raw as string[]||[]),...pins.keys(),...previous.flatMap((parent:any)=>typeof parent?.objectId==='string'?[parent.objectId]:[])])];
 if(!ids.length)return envelope;
 if(ids.length>200)throw Error('This derived record has more than 200 parents.');
 const parents=owner.parentRecordPolicies(ids);
 if(parents.some(parent=>!parent.live||!parent.sources?.length))throw Object.assign(Error('A parent record is unavailable. The existing saved construct was preserved.'),{statusCode:409});
 const live=parents.filter(parent=>parent.live);
 // A linked situation alert is a restricted local projection whose original
 // situation and article pins must remain current. The general app-record
 // lineage owner does not yet propagate that check to grandchildren, so keep
 // the original accessible in Alerts instead of retaining an unguarded copy.
 if(live.some(parent=>owner.getWorldMemoryObject(parent.objectId)?.metadata.linkedSituationAlert===true &&
   parent.sources.some(source=>(source.policy as {exportPolicy?:unknown}|undefined)?.exportPolicy==='prohibited')))
  throw conflict('A linked situation alert cannot be copied into another saved record. Open the original in Alerts.');
 for(const parent of live){
  const pin=pins.get(parent.objectId);
  if((pins.size&&!pin)||(pin&&(parent.revision!==pin.revision||!sameCanonicalSourceVersions(pin.sources,parent.sources))))
   throw conflict('A pinned input has changed. Prepare the workflow again before retaining it.');
 }
 if (envelope.packet.metadata?.recordType === 'automation_artifact' && pins.size &&
     checkPinnedWorkflowInputs(owner, [...pins.values()]).some(input => input.changed)) {
  throw conflict('A pinned input has changed. Prepare the workflow again before retaining it.');
 }
 const priorPolicy=previous.length&&prior?intersectSourcePolicies({sensitivity:prior.sensitivity},prior.metadata.policyEnvelope as SourcePolicy):undefined;
 const policy=intersectSourcePolicies(envelope.packet.policy as SourcePolicy,{sensitivity:envelope.packet.sensitivity},priorPolicy,...live.flatMap(parent=>[{sensitivity:parent.sensitivity},...parent.sources.flatMap(source=>[{sensitivity:source.sensitivity as SourcePolicy['sensitivity']},source.policy as SourcePolicy])]));
 if(policy.expiresAt&&Date.parse(policy.expiresAt)<=Date.now())throw Error('A parent record has expired. No derived copy was retained.');
 const parentRecords=live.map(parent=>({objectId:parent.objectId,revision:parent.revision,sources:parent.sources.map(source=>({sourceId:source.sourceId,version:source.version}))}));
 return createWorldMemoryIngressEnvelope({...envelope.packet,sensitivity:policy.sensitivity||envelope.packet.sensitivity,policy,metadata:{...envelope.packet.metadata,policyDefaults:[],...(pins.size?{parentRecordPins:[...pins.values()]}:{}),parentRecordIds:live.map(parent=>parent.objectId),parentRecords}},
  {producerId:envelope.producerId,originClass:envelope.originClass,requestedProjectionPolicy:envelope.requestedProjectionPolicy,idempotencyKey:envelope.idempotencyKey,sourceRevision:envelope.delivery?.sourceRevision,sourceRevisionNumber:envelope.delivery?.sourceRevisionNumber,generation:envelope.delivery?.generation});
}
