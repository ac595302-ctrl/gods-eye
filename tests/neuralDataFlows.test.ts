import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {memoryDeliveryLine,memoryFlowChart} from '../src/features/neural-map/ui/neuralDataFlowModel';

// The chart adds nothing the store didn't report.
const summary={objects:1200,relations:3400,flows:[{app:'global-feed',kind:'news',sources:900,latestAt:2},{app:'analytics',kind:'file',sources:20,latestAt:1},{app:'global-feed',kind:'app_data',sources:5,latestAt:1}]};
const chart=memoryFlowChart(summary);
assert.deepEqual(chart.stages.map(stage=>stage.title),['Came from','Kind of source','Held in']);
assert.equal(chart.items.find(item=>item.id==='app:global-feed')!.meta,'905 sources','an app sums its kinds');
assert.equal(chart.items.find(item=>item.id==='kind:analytics:file')!.meta,'Analytics · 20 sources');
assert.equal(chart.items.find(item=>item.id==='memory')!.meta,'1,200 records · 3,400 links');
assert.equal(chart.stages[1].meta,'925 sources');
assert.deepEqual(chart.links.filter(link=>link.from==='app:global-feed').map(link=>link.to),['kind:global-feed:news','kind:global-feed:app_data']);
assert.equal(chart.links.filter(link=>link.to==='memory').length,3);
// Selecting a node is a read filter on the map, using the existing provenance contract.
assert.deepEqual(chart.filterFor('app:analytics'),{app:'analytics'});
assert.deepEqual(chart.filterFor('kind:global-feed:app_data'),{app:'global-feed',kind:'app_data'});
assert.equal(chart.filterFor('memory'),null);
{const empty=memoryFlowChart({objects:0,relations:0,flows:[]});assert.deepEqual([empty.stages,empty.items,empty.links],[[],[],[]],'an empty Memory draws nothing');}

// The store counts live sources only.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-flow-summary-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORLD_MEMORY_KEY:'flow-summary-disposable-world-memory-key'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite')) as any;
try{
 const add=(id:string,sourceApp:string,sourceKind:string)=>store.ingestWorldMemoryPacket({id,title:id,sourceApp,sourceKind,scopeKey:'fixture',text:'Synthetic text '+id,sensitivity:'public'},{materializeCanonical:false}).source;
 add('wm_a','global-feed','news');add('wm_b','global-feed','news');const gone=add('wm_c','analytics','file');
 let read=store.readMemoryFlowSummary();
 assert.deepEqual(read.flows.map((flow:any)=>[flow.app,flow.kind,flow.sources]),[['global-feed','news',2],['analytics','file',1]]);
 store.deleteWorldMemorySource(gone.id,{reason:'operator_revoked'});
 read=store.readMemoryFlowSummary();
 assert.deepEqual(read.flows.map((flow:any)=>flow.app),['global-feed'],'a withdrawn source stops counting');
 assert.equal(typeof read.objects,'number');
 assert.equal(typeof read.relations,'number');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
// What hasn't reached Memory is stated, never mixed into the counts.
assert.equal(memoryDeliveryLine(null),'');
assert.equal(memoryDeliveryLine({rejectedCaptures:0,recoverable:0,error:null}),'');
assert.equal(memoryDeliveryLine({rejectedCaptures:0,recoverable:1,error:null}),"1 saved change hasn't reached Memory yet. These aren't counted here.");
assert.equal(memoryDeliveryLine({rejectedCaptures:2,recoverable:3,error:'x'}),"2 changes couldn't be saved. 3 saved changes haven't reached Memory yet. These aren't counted here.");
assert.equal(memoryDeliveryLine({rejectedCaptures:0,recoverable:0,error:'x'}),"Saving to Memory is paused. These aren't counted here.");
console.log('Data flows report live store counts and filter through provenance.');
