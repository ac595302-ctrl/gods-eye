import {nodeTranslateInput,type NodeTranslateInput,type NodeMemoryScope} from '../../../shared/nodeSceneSpec';
import {readModelEligibleMemoryObjects,serverUnifiedMemorySearch,type UnifiedMemorySearchInput,type UnifiedMemorySearchResult} from '../../../platform/memory/server/search/unifiedMemorySearch';
import type {WorldMemoryObject} from '../../../types/worldMemory';

/** Display access is not permission to send a record to a model. Resolve opted-in
 * Memory context on the server, under the same model-use policy as research. */
export async function resolveBuildEvidence(raw:unknown,signal:AbortSignal,search:(input:UnifiedMemorySearchInput,signal:AbortSignal)=>Promise<UnifiedMemorySearchResult|null>=serverUnifiedMemorySearch,readParents:(ids:string[],signal:AbortSignal,scope?:NodeMemoryScope)=>Promise<WorldMemoryObject[]|null>=readModelEligibleMemoryObjects):Promise<NodeTranslateInput & {memoryRecordIds:string[];revisions:Array<{id:string;revision:number}>}>{
 const input=nodeTranslateInput.parse(raw);
 const previousIds=new Set([...(input.previousMemoryIds||[]),...(input.previousScene?.points.flatMap(point=>point.evidenceId?[point.evidenceId]:[])||[])]);
 if(previousIds.size&&!input.useMemory)throw Error('Refining a source-based scene requires Unified Memory to recheck its source access.');
 if(!input.useMemory)return {...input,memoryRecordIds:[],revisions:[]};
 // Revalidate existing parents first, then spend only the remaining context capacity
 // on discovery. Truncating a combined result could sever prior evidence on refine.
 const parents=previousIds.size?await readParents([...previousIds],signal,input.memoryScope):[];
 signal.throwIfAborted();
 if(!parents)throw Error('The construct sources could not be revalidated. No refinement was started.');
 const objects=new Map(parents.map(object=>[object.id,object]));
 const blockedIds=[...previousIds].filter(id=>!objects.has(id));
 if(blockedIds.length)throw Object.assign(Error(`Some sources from this construct are not available for model use: ${blockedIds.length} of ${previousIds.size} records are outside the current cloud-model access or filter scope. No refinement was started.`),{sourceBlock:{total:previousIds.size,blockedIds}});
 const supplied=input.evidence.filter(row=>!objects.has(row.id));
 const remaining=200-objects.size-supplied.length;
 if(remaining<0)throw Error('This refinement exceeds 200 evidence references. No source was dropped and no model request was started.');
 if(remaining){
  const result=await search({...input.memoryScope,query:input.request,mode:'auto',limit:Math.min(20,remaining),policyProfile:'investigative',modelUse:'cloud'},signal);
  signal.throwIfAborted();
  if(!result)throw Error('Unified Memory is unavailable. No model request was started.');
  for(const hit of result.hits){if(objects.has(hit.object.id))continue;if(objects.size+supplied.length>=200)break;objects.set(hit.object.id,hit.object);}
 }
 const evidence=[...objects.values()].map(object=>({id:object.id,title:object.displayLabel.slice(0,400),text:[`Type: ${object.subtype||object.kind}`,object.description||''].join('\n').slice(0,1500)}));
 const seen=new Set(evidence.map(row=>row.id));
 return {...input,memoryRecordIds:[...objects.keys()],revisions:[...objects.values()].map(object=>({id:object.id,revision:object.revision})),evidence:[...evidence,...supplied.filter(row=>!seen.has(row.id))]};
}
