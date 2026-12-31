import assert from 'node:assert/strict';
import {nativeGraphTransfer} from '../src/features/neural-map/ui/graph-transfer/nativeGraphTransfer';
import {exactNeuralSelection} from '../src/features/neural-map/ui/graph-transfer/exactNeuralSelection';
import {validPreview,type GraphTransferInput} from '../src/features/neural-map/ui/graph-transfer/graphTransferModel';
import type {DesktopGraphExport,NativeGraphPreview} from '../src/shared/desktopGraphExport';

const input:GraphTransferInput={viewKey:'first',policy:'investigative',target:{kind:'export',format:'json'},
  candidate:{key:'fixture',scope:'visible',coverage:'loaded-view',records:2,relationships:2,visualizationHints:1}};
const nodes=['a','b'].map((id,i)=>({id:'object:'+id,entity:{metadata:{
  canonicalObjectId:id,worldMemoryNodeId:id,graphRevision:i+4,description:'PRIVATE'}}}));
const edge=(id:string)=>({source:{id:'object:a'},target:'object:b',connection:{
  id,direction:'directed',status:'draft',relationType:'mentions',metadata:{
    canonicalRelationId:id,relationRevision:7,direction:'directed',status:'draft',evidence:'PRIVATE'}}});
const hint={...edge('synthetic'),isInferred:true};
const selected=[edge('first'),edge('parallel'),hint];
const initial=exactNeuralSelection(input,nodes,selected)!;
for(const target of ['intel-search','sheet','report'] as const){
 const next=exactNeuralSelection({...input,target:{kind:'display',destination:target}},nodes,selected)!;
 assert.equal(next.consumer,target);assert.equal(next.destination,target==='intel-search'?target:'report-studio');
}
assert.deepEqual(initial.relations.map(edge=>edge.relationId),['first','parallel']);
assert.deepEqual(initial.records.map(record=>record.expectedRevision),[4,5]);
assert.doesNotMatch(JSON.stringify(initial),/PRIVATE|synthetic/);
assert.equal(exactNeuralSelection(input,nodes,[edge('first'),edge('first'),hint]),undefined);
assert.equal(exactNeuralSelection(input,nodes,[edge('first'),{...edge('parallel'),target:'unknown'},hint]),undefined);
assert.equal(exactNeuralSelection(input,[nodes[0],nodes[0]],selected),undefined);
const old=edge('parallel');old.connection.metadata.relationRevision=NaN;
assert.equal(exactNeuralSelection(input,nodes,[edge('first'),old,hint]),undefined);

const base:NativeGraphPreview={
  receipt:'fixture-preview',expiresAt:Date.now()+10_000,scope:input.policy,origin:'neural-map',target:{kind:'export',format:'json'},
  sensitivity:'internal',sourceMemberships:2,originalDigests:0,
  records:initial.records.map(r=>({id:r.objectId,revision:r.expectedRevision,title:'Same Name',
    kind:'entity',subtype:null,operator:false,epistemicClass:'asserted_claim',reviewStatus:'verified'})),
  relationships:initial.relations.map(r=>({id:r.relationId,revision:r.expectedRevision,sourceId:r.sourceObjectId,
    targetId:r.targetObjectId,label:'Edge',relationType:r.relationType,direction:r.direction,status:r.status,
    basis:'operator',epistemicStatus:'asserted',validationStatus:'pending_review',validFrom:null,validTo:null,scheme:null})),
};
const map:GraphTransferInput={...input,target:{kind:'display',destination:'world-map'}};
assert.equal(validPreview(map,{...base,geographic:{placed:1,unlocated:1}}),false);
assert.equal(validPreview(map,{...base,geographic:{placed:0,unlocated:2,hasRecordList:true}}),false);
assert.equal(validPreview(map,{...base,geographic:{placed:1,unlocated:1,hasRecordList:true}}),true);
let preview=structuredClone(base),view=initial,saves=0,cancelled=0;
const bridge:DesktopGraphExport={prepare:async()=>({state:'ready',preview}),
  save:async()=>{saves++;return {state:'completed',result:'file-saved'};},cancel:()=>{cancelled++;}};
const adapter=nativeGraphTransfer(bridge,()=>view);
const start=()=>adapter.prepare(input,new AbortController().signal);
const save=()=>adapter.deliver(input,preview.receipt,new AbortController().signal);
for(const alter of [
  ()=>{preview.records.reverse();},
  ()=>{preview.relationships.reverse();},
  ()=>{preview.relationships[0].revision++;},
  ()=>{preview.relationships[0].sourceId='b';preview.relationships[0].targetId='a';},
  ()=>{preview.target.format='svg';},
  ()=>{preview.scope='factual-default';},
]){
  preview=structuredClone(base);alter();
  assert.deepEqual(await start(),{state:'blocked',reason:'integrity'});
}
preview=structuredClone(base);
const cancel=new AbortController();
assert.equal((await adapter.prepare(input,cancel.signal)).state,'ready');
cancel.abort();assert.ok(cancelled>=7);
assert.equal((await save()).state,'blocked');
assert.equal((await start()).state,'ready');
view=structuredClone(initial);view.records[0].expectedRevision++;
assert.equal((await save()).state,'blocked');
assert.equal(saves,0);
view=initial;
assert.equal((await start()).state,'ready');
assert.equal((await save()).state,'completed');
assert.equal((await save()).state,'blocked');
assert.equal(saves,1);
