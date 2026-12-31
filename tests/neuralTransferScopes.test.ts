import assert from 'node:assert/strict';
import {choicesForTransfer,indexTransferScopes,neuralTransferScopes} from '../src/features/neural-map/ui/graph-transfer/neuralTransferScopes';
const n=(id:string,revision=1)=>({id:'object:'+id,entity:{name:'Name '+id,metadata:{worldMemoryNodeId:id,canonicalObjectId:id,graphRevision:revision}}});
const edge=(from:string,to:string,tree=true,id=from+to)=>({
  source:{id:'object:'+from},target:'object:'+to,
  connection:{id,relationType:tree?'part_of':'mentions',direction:'directed',status:'draft',
    metadata:{canonicalRelationId:id,relationRevision:4,status:'draft',direction:'directed',hierarchyScheme:tree?'operator_branch':null}}});
const graph={nodes:['a','b','c','d'].map(k=>n(k)),links:[edge('b','a'),edge('c','b'),edge('c','a',false),edge('d','b',false),
  {...edge('d','a'),isVisualAffinity:true},edge('offscreen','b')]};
const input={graph,busy:false,incomplete:false};
const root=neuralTransferScopes({...input,selectedNode:'object:a'});
const apply=(value:typeof root,i:number)=>value.select({viewKey:'fixture',candidate:value.candidates[i],policy:'investigative',target:{kind:'export',format:'json'}});
assert.equal(apply(root,0)?.records.length,1);
assert.deepEqual(apply(root,1)?.records.map(r=>r.objectId),['a','b','c']);
assert.deepEqual(apply(root,1)?.relations.map(r=>r.relationId),['ba','cb','ca']);
assert.equal(root.candidates[2].visualizationHints,1);
assert.equal(apply(root,2)?.relations.length,4);
assert.equal(apply(neuralTransferScopes({...input,busy:true}),2),undefined);
const second=neuralTransferScopes({...input,selectedLink:'db'});
assert.deepEqual(apply(second,0)?.relations.map(r=>r.relationId),['db']);
assert.equal(apply(second,1),undefined);
const focused=neuralTransferScopes({...input,focused:new Set(['object:a','object:b']),selectedNode:'object:a'});
assert.equal(apply(focused,1)?.records.length,2);
assert.equal(apply(focused,2)?.relations.length,1);
const incompleteStory=neuralTransferScopes({...input,incomplete:true,focused:new Set(['object:a','object:b']),selectedNode:'object:a'});
for (const i of [0,1,2]) {
  assert.equal(incompleteStory.candidates[i].incomplete,true);
  assert.notEqual(incompleteStory.candidates[i].key,focused.candidates[i].key);
  assert.deepEqual(apply(incompleteStory,i),apply(focused,i),'partial read does not add, omit or retarget selected records');
  assert.equal(incompleteStory.select({viewKey:'fixture',candidate:focused.candidates[i],policy:'investigative',target:{kind:'export',format:'json'}}),undefined);
}
const changed=neuralTransferScopes({...input,graph:{...graph,nodes:[n('a',2),...graph.nodes.slice(1)]}});
assert.notEqual(root.candidates[2].key,changed.candidates[2].key);
{
  const {neuralSearchWindow}=await import('../src/features/neural-map/ui/neuralSearch');
  const source={nodes:['u','v','w','hit'].map(k=>n(k)),links:[
    edge('u','hit',false),edge('v','hit',false),edge('w','hit',false),
    edge('u','v',false,'left'),edge('u','v',false,'parallel'),edge('v','u',false,'reverse'),
  ]};
  const narrowed=neuralSearchWindow(source,['object:hit'],3);
  assert.ok(narrowed.nodes.some(r=>r.id==='object:hit'),'the direct hit survives the context budget');
  assert.equal(narrowed.nodes.length,3);
  const selected=neuralTransferScopes({...input,graph:narrowed});
  const request=apply(selected,2)!;
  const shown=new Set(request.records.map(r=>r.objectId));
  assert.deepEqual(request.relations.map(r=>r.relationId),source.links.filter(l=>
    shown.has(l.source.id.slice(7))&&shown.has(l.target.slice(7))).map(l=>l.connection.id),
    'the sender must see all recorded links between the rendered records, including parallel context links');
  const inspected=neuralTransferScopes({...input,graph:source,selectedLink:'parallel'});
  assert.deepEqual(apply(inspected,0)?.relations.map(r=>r.relationId),['parallel']);
  const cohort=neuralTransferScopes({...input,graph:source,picked:new Set(['object:u','object:v'])});
  assert.deepEqual(apply(cohort,0)?.relations.map(r=>r.relationId),['left','parallel','reverse']);
  assert.notEqual(inspected.candidates[0].key,cohort.candidates[0].key);
  const drift=neuralTransferScopes({...input,graph:source,picked:new Set(['object:u','object:gone'])});
  assert.equal(apply(drift,0),undefined,'never silently drop a lost checked record');
}
const many=Array.from({length:100_000},(_,i)=>n(String(i)));
const start=performance.now();
const large=neuralTransferScopes({...input,graph:{nodes:many,links:[]},picked:new Set(['object:99999','object:100'])});
assert.equal(large.candidates[2].block,'record-limit');
assert.equal(apply(large,2),undefined);
assert.equal(apply(large,0)?.records.length,2);
assert.equal(choicesForTransfer(large.visible,large.ids,'').choices.length,18);
assert.equal(choicesForTransfer(large.visible,large.ids,'name 99999').choices.length,1);
if(process.env.GODS_EYE_TEST_TRANSFER_SCALE==='1'){
  // Private synthetic workload. Compare individual pick cost with setup. A
  // real host fixture should additionally demonstrate memoized static scopes.
  for(const size of [50_000,100_000]){
    const chain={nodes:many.slice(0,size),links:Array.from({length:size-1},(_,i)=>edge(String(i+1),String(i),true,'e'+i))};
    const root={...input,graph:chain,selectedNode:'object:0'};
    const picked=new Set<string>();
    const samples:number[]=[];
    const before=process.memoryUsage();
    const beginSetup=performance.now(),choose=indexTransferScopes(root),setup=performance.now()-beginSetup;
    for(let i=0;i<60;i++){
      picked.add('object:'+i);
      const begin=performance.now();
      const result=choose(picked);
      assert.equal(result.candidates[1].block,'record-limit');
      assert.equal(apply(result,0)?.relations.length,i);
      assert.ok(choicesForTransfer(result.visible,result.ids,'',result.selection).choices.length<=76);
      samples.push(performance.now()-begin);
    }
    const after=process.memoryUsage();
    console.log({size,setup,first:samples[0],max:Math.max(...samples),p95:[...samples].sort((a,b)=>a-b)[56],
      heapDelta:after.heapUsed-before.heapUsed,rssDelta:after.rss-before.rss});
  }
}
console.log('Nested and lateral relationships and explicit selection on 100,000 records passed', Math.round(performance.now()-start),'ms');
