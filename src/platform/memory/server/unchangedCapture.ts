import {worldMemoryContentHash,worldMemoryPolicyRevision} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import type {WorldMemoryIngressEnvelopeV2,WorldMemorySource} from '../../../types/worldMemory';

/** What the host adds to a source's metadata, and what only says when or how often an item was sent. None of it is content. */
const NOT_CONTENT=new Set(['timestamp','sourceRevisionNumber','contentChangedAt','originalTitle','parentRecords','parentRecordIds']);
const said=(metadata:Record<string,unknown>|undefined)=>Object.fromEntries(Object.entries(metadata||{}).filter(([key,value])=>!NOT_CONTENT.has(key)&&value!==undefined));
/** The records this one was made from. Their revision numbers are left out: an unchanged item still says what it said from
 * the revisions it was made with, so a parent that moved on does not make a new version of it. */
const parents=(metadata:Record<string,unknown>|undefined)=>{
 const listed=Array.isArray(metadata?.parentRecords)?metadata.parentRecords as Array<{objectId?:unknown;sources?:Array<{sourceId?:unknown}>}>:[];
 return listed.map(parent=>[String(parent?.objectId||''),...(parent?.sources||[]).map(source=>String(source?.sourceId||'')).sort()].join(' ')).sort();
};

/** True when a capture says exactly what the live source already says under an earlier number (F-412): the same title, scope,
 * labels, fields, parents, sensitivity and policy from the same producer. The caller compares the text itself, by the
 * content identity of the kept copy. Parts and entities a caller supplies on its own are not kept on the source, so a
 * capture with them is always written in full. */
export function sameCaptureAsKept(envelope:WorldMemoryIngressEnvelopeV2,prior:WorldMemorySource):boolean{
 const packet=envelope.packet,kept=prior.metadata.worldMemoryDelivery as {policyRevision?:unknown;producerId?:unknown;originClass?:unknown;generation?:unknown}|undefined;
 if(prior.deletedAt||prior.quarantineStatus!=='clear'||packet.chunks?.length||packet.entities?.length||!kept)return false;
 if(kept.producerId!==envelope.producerId||kept.originClass!==envelope.originClass||Number(kept.generation||0)!==Number(envelope.delivery?.generation||0))return false;
 if(kept.policyRevision!==worldMemoryPolicyRevision(packet))return false;
 const shape=(input:{title?:string;sourceApp?:string;sourceKind?:string;scopeKey?:string|null;projectId?:string|null;datasetId?:string|null;sensitivity?:string;tags?:string[];labels?:string[]},metadata:Record<string,unknown>|undefined)=>worldMemoryContentHash({
  title:input.title||'',sourceApp:input.sourceApp||'',sourceKind:input.sourceKind as WorldMemorySource['sourceKind'],scopeKey:input.scopeKey||'global',projectId:input.projectId||null,datasetId:input.datasetId||null,
  sensitivity:(input.sensitivity||'internal') as WorldMemorySource['sensitivity'],text:'',tags:input.tags,labels:input.labels,metadata:{...said(metadata),parents:parents(metadata)}});
 return shape(packet,packet.metadata)===shape({...prior,title:typeof prior.metadata.originalTitle==='string'?prior.metadata.originalTitle:prior.title},prior.metadata);
}
