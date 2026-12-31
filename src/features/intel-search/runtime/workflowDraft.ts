import {intelWorkflowSchema,INTEL_WORKFLOW_MAX_CHARS,type IntelWorkflow} from '../../../shared/intelWorkflow';
export const INTEL_WORKFLOW_SAVED_KEY='gods-eye:intel-prompt-graph:v1';
export const INTEL_WORKFLOW_DRAFT_KEY=INTEL_WORKFLOW_SAVED_KEY+':draft';
import {dependencyDepths,layoutStageFlow} from '../../../components/flow/stageFlowLayout';
type Storage=Pick<globalThis.Storage,'getItem'|'setItem'|'removeItem'>;
/** The first three steps had code names. A step that still has one gets the name of today; a name that a person gave stays. */
const FORMER_NAMES:Record<string,string>={'ALCO coordinator':'Plan and answer','Source researcher':'Find sources','Evidence verifier':'Check the evidence'};
/** The same for what they must do: until 23 Dec 2026 it was written for a model, not for a person. */
const FORMER_TASKS:Record<string,string>={
 'Define the evidence needed to answer the current question. Keep a concise investigation plan and identify uncertainties.':'Decide what evidence the question needs. Keep a short plan and name what stays uncertain.',
 'Retrieve relevant source evidence through the host tools. Do not confuse keyword overlap with support.':'Find sources that answer the question. A source that only shares a word with it does not support it.',
 'Check claim support, contradictions and missing evidence before the final synthesis. Preserve dissent and source IDs.':'Check that a source says each claim before the answer is written. Name contradictions, missing evidence and sources that disagree.',
};
export const presentStepNames=(graph:IntelWorkflow):IntelWorkflow=>({...graph,nodes:graph.nodes.map(node=>FORMER_NAMES[node.name]||FORMER_TASKS[node.prompt]?{...node,name:FORMER_NAMES[node.name]||node.name,prompt:FORMER_TASKS[node.prompt]||node.prompt}:node)});
const parse=(raw:string|null)=>{if(!raw||raw.length>INTEL_WORKFLOW_MAX_CHARS)return null;try{return presentStepNames(intelWorkflowSchema.parse(JSON.parse(raw)));}catch{return null;}};
/** Deep Think that is off means the same as none, so switching it on and off again is not an edit. */
export const workflowKey=(graph:IntelWorkflow)=>JSON.stringify(graph.deepThink?.enabled?graph:{...graph,deepThink:undefined});
/** The nodes placed in their dependency columns, as the chart lays them out. */
export function arrangeInColumns(nodes:IntelWorkflow['nodes']):IntelWorkflow['nodes']{
  const depths=dependencyDepths(nodes),stages=Array.from({length:Math.max(0,...depths.values())+1},(_,index)=>({id:String(index),title:''}));
  const placed=layoutStageFlow(stages,nodes.map(node=>({id:node.id,stage:String(depths.get(node.id)??0),title:node.name}))).items;
  return nodes.map(node=>{const place=placed.find(item=>item.id===node.id);return place?{...node,x:place.x,y:place.y}:node;});
}
export function restoreWorkflowDraft(storage:Storage,fallback:IntelWorkflow){
  let saved=fallback,draft:IntelWorkflow|null=null;try{saved=parse(storage.getItem(INTEL_WORKFLOW_SAVED_KEY))||fallback;draft=parse(storage.getItem(INTEL_WORKFLOW_DRAFT_KEY));}catch{/* Keep a readable safe default without deleting invalid data. */}
  return {saved,graph:draft||saved,recovered:!!draft&&workflowKey(draft)!==workflowKey(saved)};
}
export function persistWorkflowDraft(storage:Storage,graph:IntelWorkflow){const value=JSON.stringify(intelWorkflowSchema.parse(graph));storage.setItem(INTEL_WORKFLOW_DRAFT_KEY,value);if(storage.getItem(INTEL_WORKFLOW_DRAFT_KEY)!==value)throw Error('Workflow recovery write could not be confirmed.');}
export function acceptWorkflowDraft(storage:Storage,graph:IntelWorkflow){const value=JSON.stringify(intelWorkflowSchema.parse(graph));storage.setItem(INTEL_WORKFLOW_SAVED_KEY,value);if(storage.getItem(INTEL_WORKFLOW_SAVED_KEY)!==value)throw Error('Workflow save could not be confirmed.');storage.removeItem(INTEL_WORKFLOW_DRAFT_KEY);return value;}
