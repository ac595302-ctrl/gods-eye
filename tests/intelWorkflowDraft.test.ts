import assert from 'node:assert/strict';
import {defaultIntelWorkflow} from '../src/shared/intelWorkflow';
import {restoreWorkflowDraft,persistWorkflowDraft,acceptWorkflowDraft,workflowKey,arrangeInColumns,INTEL_WORKFLOW_SAVED_KEY,INTEL_WORKFLOW_DRAFT_KEY} from '../src/features/intel-search/runtime/workflowDraft';
const map=new Map<string,string>(),storage={getItem:(key:string)=>map.get(key)||null,setItem:(key:string,value:string)=>{map.set(key,value);},removeItem:(key:string)=>{map.delete(key);}};
const saved=defaultIntelWorkflow(),draft={...saved,name:'Unaccepted recovered profile'};acceptWorkflowDraft(storage,saved);persistWorkflowDraft(storage,draft);
const restored=restoreWorkflowDraft(storage,defaultIntelWorkflow());assert.equal(restored.recovered,true);assert.equal(restored.graph.name,draft.name);assert.equal(restored.saved.name,saved.name);assert.equal(JSON.parse(map.get(INTEL_WORKFLOW_SAVED_KEY)!).name,saved.name);
acceptWorkflowDraft(storage,draft);assert.equal(map.has(INTEL_WORKFLOW_DRAFT_KEY),false);assert.equal(restoreWorkflowDraft(storage,saved).recovered,false);
map.set(INTEL_WORKFLOW_DRAFT_KEY,'invalid json');assert.equal(restoreWorkflowDraft(storage,saved).graph.name,draft.name);assert.equal(map.get(INTEL_WORKFLOW_DRAFT_KEY),'invalid json','Invalid drafts are not silently deleted');
const failing={...storage,setItem:()=>{throw Error('quota');}};assert.throws(()=>persistWorkflowDraft(failing,draft),/quota/);assert.throws(()=>acceptWorkflowDraft(failing,saved),/quota/);assert.equal(JSON.parse(map.get(INTEL_WORKFLOW_SAVED_KEY)!).name,draft.name);
console.log('Intel workflow drafts recover independently of accepted profiles; explicit Save/Discard and honest storage failure semantics passed.');

map.set(INTEL_WORKFLOW_DRAFT_KEY,JSON.stringify(draft));
const ignored={...storage,setItem(){}};
assert.throws(()=>persistWorkflowDraft(ignored,saved),/could not be confirmed/);
assert.throws(()=>acceptWorkflowDraft(ignored,saved),/could not be confirmed/);
assert.equal(map.get(INTEL_WORKFLOW_DRAFT_KEY),JSON.stringify(draft),'Unconfirmed saves cannot remove the recovery draft');

const off={...saved,deepThink:{enabled:false,count:8 as const,concurrency:2 as const,model:'gpt-6-luna' as const,effort:'xhigh' as const}};
assert.equal(workflowKey(off),workflowKey(saved),'Deep Think switched on and off again is not an edit');
assert.notEqual(workflowKey({...off,deepThink:{...off.deepThink,enabled:true}}),workflowKey(saved));
const columns=arrangeInColumns(saved.nodes),added={...columns[0],id:'added',dependsOn:[columns[0].id],x:999,y:999};
const placed=arrangeInColumns([...columns,added]).at(-1)!;
assert.ok(placed.x!==999&&columns.some(node=>node.x===placed.x),'A new agent joins a column');
assert.equal(workflowKey({...saved,nodes:arrangeInColumns(arrangeInColumns([...saved.nodes,{...added,dependsOn:['verify']}]).filter(node=>node.id!=='added'))}),workflowKey(saved),'Creating and then removing an agent in a column chart leaves nothing to save');
