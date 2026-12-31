import crypto from 'node:crypto';
import type {WorldMemoryIngressEnvelopeV2,WorldMemorySource} from '../../../../types/worldMemory';
import {planAppMemoryWrite} from '../../adapter/appDataAdapter';
import {intersectSourcePolicies,type SourcePolicy} from '../../adapter/sourcePolicy';
import {createWorldMemoryIngressEnvelope} from '../../../../features/unified-memory/runtime/worldMemoryIngressIdentity';
import {readEventChain,type ChainDirection,type ChainEdge,type ChainReview,type ChainTime,type EventChain,type EventChainOwner} from './eventChain';

/** A frozen event chain: an analysis bundle with version-bound dependencies (connected
 * analysis plan §10 phase 2, 22 Nov 2026). It keeps references, revision hashes and a hash of
 * each step's supporting passages, never the passages themselves, so withdrawal and current
 * grants still govern every later read. Reading it rechecks each step and names exactly the
 * steps whose support changed; unchanged steps stay as they were. Nothing is rewritten. */
export const ANALYSIS_CHAIN_CONTRACT='gods-eye.analysis-chain-bundle/v1';
export const ANALYSIS_CHAIN_FEATURE='analysis-chains';
export const analysisChainSourceId=(bundleId:string)=>`wm_app_data_${ANALYSIS_CHAIN_FEATURE}_${bundleId}`;

export interface FrozenChainSource{sourceId:string;title:string;contentHash:string;passageHash:string}
export interface FrozenChainEdge{id:string;relationType:string;edgeClass:ChainEdge['edgeClass'];from:string;to:string;review:ChainReview;mechanism?:string;sources:FrozenChainSource[]}
export interface FrozenChainNode{id:string;label:string;kind:string;revision:number;time:ChainTime}
export interface AnalysisChainBundle{contract:typeof ANALYSIS_CHAIN_CONTRACT;bundleId:string;bundleHash:string;frozenAt:string;question?:string;
 subject:EventChain['subject'];direction:ChainDirection;depth:number;nodes:FrozenChainNode[];edges:FrozenChainEdge[];
 paths:EventChain['paths'];explanations:EventChain['explanations'];gaps:EventChain['gaps'];limits:string[]}
export type ChainChange=
 {kind:'source-revised';sourceId:string;title:string;from:string;to:string}
 |{kind:'source-withdrawn';sourceId:string;title:string}
 |{kind:'source-added';sourceId:string;title:string}
 |{kind:'review-changed';from:ChainReview;to:ChainReview}
 |{kind:'mechanism-changed'}
 |{kind:'relation-removed'}
 |{kind:'date-changed';nodeId:string;label:string;from?:string;to?:string};
export interface ChainStepReview{edgeId:string;needsReview:boolean;changes:ChainChange[];
 /** Revisions that left this step's own supporting passages unchanged. Informational. */
 unchangedRevisions:Array<{sourceId:string;title:string}>}

export interface AnalysisChainOwner extends EventChainOwner{
 getWorldMemorySourceById(id:string):WorldMemorySource|null;
 retainLibraryCapture(envelope:WorldMemoryIngressEnvelopeV2):unknown;
 readStructuredMemoryPayload(sourceId:string,namespace:string):unknown|null;
 parentSourcePolicies(sourceIds:string[]):Array<{sourceId:string;live:boolean;version?:string;sensitivity?:string;policy?:Record<string,unknown>}>;
 parentRecordPolicies(objectIds:string[]):Array<{objectId:string;live:boolean;sensitivity?:string;sources?:Array<{sensitivity?:string;policy?:Record<string,unknown>}>}>;
}
export interface FreezeAnalysisChainInput{subjectId:string;direction?:ChainDirection;depth?:number;question?:string;now?:Date}

const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
const sha256=(value:string)=>crypto.createHash('sha256').update(value).digest('hex');
const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`
 :value&&typeof value==='object'?`{${Object.keys(value).sort().filter(key=>(value as any)[key]!==undefined).map(key=>JSON.stringify(key)+':'+canonical((value as any)[key])).join(',')}}`
 :JSON.stringify(value);
const passageHash=(excerpts:string[])=>sha256(canonical([...excerpts].sort()));

/** The fields a bundle's identity and integrity cover. */
const hashedBody=(bundle:Pick<AnalysisChainBundle,'contract'|'question'|'subject'|'direction'|'depth'|'nodes'|'edges'|'paths'|'explanations'|'gaps'>)=>({contract:bundle.contract,question:bundle.question,subject:bundle.subject,
 direction:bundle.direction,depth:bundle.depth,nodes:bundle.nodes,edges:bundle.edges,paths:bundle.paths,explanations:bundle.explanations,gaps:bundle.gaps});
function freezeEdges(chain:EventChain):FrozenChainEdge[]{
 return chain.edges.map(edge=>({id:edge.id,relationType:edge.relationType,edgeClass:edge.edgeClass,from:edge.from,to:edge.to,review:edge.review,...(edge.mechanism?{mechanism:edge.mechanism}:{}),
  sources:edge.sources.map(source=>({sourceId:source.sourceId,title:source.title,contentHash:source.contentHash,passageHash:passageHash(source.excerpts)}))}));
}

export function buildAnalysisChainBundle(owner:AnalysisChainOwner,input:FreezeAnalysisChainInput):AnalysisChainBundle{
 const chain=readEventChain(owner,{subjectId:input.subjectId,direction:input.direction,depth:input.depth});
 if(!chain.edges.length)throw fail('This record has no recorded sequence, dependency or cause to freeze.',422);
 if(chain.truncated.nodes||chain.truncated.edges)throw fail('This chain is larger than a frozen analysis holds. Lower the depth or choose a narrower subject; nothing was silently dropped.',422);
 const question=typeof input.question==='string'&&input.question.trim()?input.question.trim().slice(0,2000):undefined;
 const nodes=chain.nodes.map(node=>({id:node.id,label:node.label,kind:node.kind,revision:node.revision,time:node.time})).sort((a,b)=>a.id.localeCompare(b.id));
 const edges=freezeEdges(chain).sort((a,b)=>a.id.localeCompare(b.id));
 // Identity is the frozen content; the moment it was frozen is not part of it, so a replay finds the same bundle.
 const body=hashedBody({contract:ANALYSIS_CHAIN_CONTRACT,question,subject:chain.subject,direction:chain.direction,depth:chain.depth,nodes,edges,paths:chain.paths,explanations:chain.explanations,gaps:chain.gaps});
 const bundleHash=sha256(canonical(body));
 return {...body,bundleId:`analysis-chain:${bundleHash.slice(0,32)}`,bundleHash,frozenAt:(input.now||new Date()).toISOString(),limits:chain.limits};
}

export function freezeAnalysisChain(owner:AnalysisChainOwner,input:FreezeAnalysisChainInput){
 const bundle=buildAnalysisChainBundle(owner,input);
 const existing=owner.getWorldMemorySourceById(analysisChainSourceId(bundle.bundleId));
 if(existing&&!existing.deletedAt)return {bundle:readFrozen(owner,existing)||bundle,created:false,recordId:recordIdOf(owner,existing.id)};
 if(existing?.deletedAt)throw fail('This exact analysis was withdrawn. It is not recreated silently.',409);
 // Lineage is the chain's records plus exactly the sources that support its steps: the
 // analysis is withdrawn with any of them and restored with them (the existing derived-record
 // rule). Its policy is the meet of those sources and of every source behind each record it
 // names, declared up front so the adapter's unknown-origin default does not stand in for it.
 // A revision does not withdraw it; a read reports which steps the revision touched.
 const supporting=[...new Set(bundle.edges.flatMap(edge=>edge.sources.map(source=>source.sourceId)))];
 const policies=owner.parentSourcePolicies(supporting);
 if(policies.length!==supporting.length||policies.some((parent,i)=>!parent.live||parent.sourceId!==supporting[i]||!parent.version||!parent.policy||
   !['prohibited','local_only','allowed'].includes(String(parent.policy.modelProcessing))))throw fail('A supporting source or its permissions could not be verified. Nothing was retained.',409);
 const records=owner.parentRecordPolicies(bundle.nodes.map(node=>node.id));
 if(records.length!==bundle.nodes.length||records.some((record,i)=>!record.live||record.objectId!==bundle.nodes[i].id))throw fail('A record in this chain was withdrawn while it was being frozen. Nothing was retained.',409);
 const inherited=intersectSourcePolicies(
  ...records.flatMap(record=>[{sensitivity:record.sensitivity as SourcePolicy['sensitivity']},...(record.sources||[]).flatMap(source=>[{sensitivity:source.sensitivity as SourcePolicy['sensitivity']},source.policy as SourcePolicy])]),
  ...policies.flatMap(parent=>[{sensitivity:parent.sensitivity as SourcePolicy['sensitivity']},parent.policy as SourcePolicy]));
 const title=`Event chain: ${bundle.subject.label}`.slice(0,220);
 const plan=planAppMemoryWrite(ANALYSIS_CHAIN_FEATURE,{id:bundle.bundleId,type:'analysis_chain',scope:bundle.bundleId,timestamp:Date.parse(bundle.frozenAt),content:{title,...bundle}},
  {memory:{record:'evidence_bundle',labels:['Event chain'],titleFields:['content.title'],policy:inherited as never}});
 if(plan.mode!=='retained')throw fail('A frozen analysis must be retained in Unified Memory.',500);
 const policy=intersectSourcePolicies(plan.packet.policy as SourcePolicy,{sensitivity:plan.packet.sensitivity},inherited);
 const parentRecords=[...bundle.nodes.map(node=>({objectId:node.id,revision:node.revision,sources:[]})),
  ...policies.map(parent=>({sources:[{sourceId:parent.sourceId,version:parent.version}]}))];
 owner.retainLibraryCapture(createWorldMemoryIngressEnvelope({...plan.packet,sensitivity:policy.sensitivity||plan.packet.sensitivity,policy:policy as typeof plan.packet.policy,
  metadata:{...plan.packet.metadata,policyDefaults:[],parentRecords}}));
 return {bundle,created:true,recordId:recordIdOf(owner,analysisChainSourceId(bundle.bundleId))};
}
/** The canonical record the retained capture projects, for navigation. */
const recordIdOf=(owner:AnalysisChainOwner,sourceId:string)=>(owner.db.prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key=? AND deleted_at IS NULL').get('source-record:'+sourceId) as {id:string}|undefined)?.id||null;

function readFrozen(owner:AnalysisChainOwner,source:WorldMemorySource):AnalysisChainBundle|null{
 const payload=owner.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as {content?:AnalysisChainBundle}|null;
 const bundle=payload?.content;
 return bundle&&bundle.contract===ANALYSIS_CHAIN_CONTRACT?bundle:null;
}

/** Rechecks every frozen step against what Unified Memory holds now. */
export function readAnalysisChain(owner:AnalysisChainOwner,bundleId:string){
 const source=owner.getWorldMemorySourceById(analysisChainSourceId(bundleId));
 if(!source)return null;
 if(source.deletedAt||source.quarantineStatus!=='clear')return {status:'withdrawn' as const,bundleId};
 const bundle=readFrozen(owner,source);
 if(!bundle)throw fail('This record is not a readable event chain.',422);
 if(sha256(canonical(hashedBody(bundle)))!==bundle.bundleHash)throw fail('Event chain integrity check failed.',500);
 // Current support, read the same way it was frozen.
 const current=readEventChain(owner,{subjectId:bundle.subject.id,direction:bundle.direction,depth:bundle.depth});
 const now=new Map(freezeEdges(current).map(edge=>[edge.id,edge]));
 const nodesNow=new Map(current.nodes.map(node=>[node.id,node]));
 const dateChanges=new Map<string,ChainChange>();
 for(const node of bundle.nodes){
  const later=nodesNow.get(node.id)?.time;
  if(later&&(later.value!==node.time.value||later.basis!==node.time.basis))dateChanges.set(node.id,{kind:'date-changed',nodeId:node.id,label:node.label,from:node.time.value,to:later.value});
 }
 const steps:ChainStepReview[]=bundle.edges.map(edge=>{
  const changes:ChainChange[]=[],unchangedRevisions:ChainStepReview['unchangedRevisions']=[];
  // A step no longer in the chain was removed, rejected or withdrawn with all its support.
  const after=now.get(edge.id);
  if(!after)changes.push({kind:'relation-removed'});
  else{
   const later=new Map(after.sources.map(item=>[item.sourceId,item]));
   for(const before of edge.sources){
    const item=later.get(before.sourceId);
    if(!item){const live=owner.getWorldMemorySourceById(before.sourceId);changes.push(live&&!live.deletedAt?{kind:'source-revised',sourceId:before.sourceId,title:before.title,from:before.contentHash,to:live.contentHash}:{kind:'source-withdrawn',sourceId:before.sourceId,title:before.title});continue;}
    if(item.passageHash!==before.passageHash)changes.push({kind:'source-revised',sourceId:before.sourceId,title:before.title,from:before.contentHash,to:item.contentHash});
    else if(item.contentHash!==before.contentHash)unchangedRevisions.push({sourceId:before.sourceId,title:before.title});
   }
   for(const item of after.sources)if(!edge.sources.some(before=>before.sourceId===item.sourceId))changes.push({kind:'source-added',sourceId:item.sourceId,title:item.title});
   if(after.review!==edge.review)changes.push({kind:'review-changed',from:edge.review,to:after.review});
   if((after.mechanism||'')!==(edge.mechanism||''))changes.push({kind:'mechanism-changed'});
  }
  for(const nodeId of [edge.from,edge.to]){const change=dateChanges.get(nodeId);if(change)changes.push(change);}
  return {edgeId:edge.id,needsReview:changes.length>0,changes,unchangedRevisions};
 });
 const affected=new Set(steps.filter(step=>step.needsReview).map(step=>step.edgeId));
 return {status:'available' as const,bundle,steps,
  summary:{steps:steps.length,needsReview:affected.size,unchanged:steps.length-affected.size,
   pathsNeedingReview:bundle.paths.filter(path=>path.edgeIds.some(id=>affected.has(id))).length,
   newSteps:current.edges.filter(edge=>!bundle.edges.some(frozen=>frozen.id===edge.id)).length}};
}
