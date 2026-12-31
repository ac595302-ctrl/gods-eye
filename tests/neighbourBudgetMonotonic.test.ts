import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {createWorldMemoryGraphV2Page} from '../src/platform/memory/server/worldMemoryGraphV2';
// F-315: one neighbour budget rule whatever the number of roots. Explicit roots are always drawn and the rest of the node
// budget goes to their neighbours; adding a root never draws fewer nodes. A discovered page keeps a share for neighbours.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'neighbour-budget-')),store=new IntelRuntimeStore(path.join(root,'runtime.sqlite'));
try{
 for(const hub of ['hub-a','hub-b','hub-c']){
  store.upsertWorldMemoryObject({id:hub,kind:'entity',subtype:'organization',displayLabel:'Synthetic '+hub,reviewStatus:'verified'});
  for(let i=0;i<60;i++){const id=`${hub}-n${i}`;store.upsertWorldMemoryObject({id,kind:'entity',subtype:'person',displayLabel:`Synthetic person ${hub} ${i}`,reviewStatus:'verified'});store.upsertWorldMemoryRelation({sourceObjectId:hub,targetObjectId:id,relationType:'linked_to',status:'verified',confidence:1} as any);}
 }
 const nodes=(objectIds:string[]|undefined,limit:number)=>{const page=createWorldMemoryGraphV2Page(store,{objectIds,limit});return{seeds:page.seedNodes.length,total:page.seedNodes.length+page.contextNodes.length};};
 const one=nodes(['hub-a'],40),two=nodes(['hub-a','hub-b'],40),three=nodes(['hub-a','hub-b','hub-c'],40);
 assert.equal(one.seeds,1);assert.equal(two.seeds,2);assert.equal(three.seeds,3,'every explicit root is drawn');
 assert.equal(one.total,40,'one root with plenty of neighbours fills the budget');
 assert.ok(one.total<=two.total&&two.total<=three.total,`more roots never draw fewer nodes (${one.total}, ${two.total}, ${three.total})`);
 assert.equal(three.total,40,'and never more than the budget');
 const small=nodes(['hub-a'],10);assert.equal(small.total,10);
 const page=nodes(undefined,40);assert.equal(page.total,40,'a discovered page gives unused neighbour room back to seeds');
 const seen=new Set<string>();let cursor:string|undefined;for(let i=0;i<20;i++){const next=createWorldMemoryGraphV2Page(store,{limit:40,cursor});for(const node of next.seedNodes){const id=String(node.metadata?.canonicalObjectId);assert.ok(!seen.has(id),'no seed repeats across pages');seen.add(id);}cursor=next.cursor;if(!cursor)break;}
 assert.equal(seen.size,183,'paging still reaches every record once');
 console.log('neighbour budget: explicit roots always drawn, the rest to neighbours, monotonic in roots',JSON.stringify({one,two,three,page}));
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
