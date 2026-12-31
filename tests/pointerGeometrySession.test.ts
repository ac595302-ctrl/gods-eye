import assert from 'node:assert/strict';
import {createPointerGeometrySession}from'../src/platform/pointerGeometrySession';
import{windowInteractionFrame,windowSnapAt}from'../src/platform/windowInteractionGeometry';
const frames=new Map<number,()=>void>(),listeners=new Map<string,(event:any)=>void>();let id=0;
const previews:number[]=[],commits:number[]=[],ends:boolean[]=[];
const create=()=>createPointerGeometrySession({pointerId:4,initial:10,derive:e=>e.clientX,preview:v=>previews.push(v),commit:v=>commits.push(v),end:v=>ends.push(v),frame:fn=>{frames.set(++id,fn);return id;},cancelFrame:n=>{frames.delete(n);},listen:(type,fn)=>{listeners.set(type,fn);return()=>{listeners.delete(type);};}});
const emit=(type:string,x:number,pointerId=4)=>listeners.get(type)?.({pointerId,clientX:x,clientY:5});
const flush=()=>{const work=[...frames.values()];frames.clear();work.forEach(fn=>fn());};
let owner=create();for(let n=0;n<100;n++)emit('pointermove',n);assert.equal(frames.size,1);flush();assert.deepEqual(previews,[99]);assert.equal(commits.length,0);
emit('pointermove',120);emit('pointerup',130);assert.deepEqual(commits,[130]);assert.equal(previews.at(-1),130);assert.deepEqual(ends,[true]);assert.equal(listeners.size,0);assert.equal(frames.size,0);owner.dispose(true);assert.equal(ends.length,1);
owner=create();emit('pointermove',20);emit('pointercancel',20);assert.equal(previews.at(-1),10);assert.equal(ends.at(-1),false);assert.equal(commits.length,1);
owner=create();emit('pointermove',55,3);emit('pointerup',60,3);emit('pointermove',NaN);assert.equal(frames.size,0);assert.equal(listeners.size,4);emit('blur',0);assert.equal(listeners.size,0);
owner=create();emit('pointermove',100);const before=previews.length;owner.dispose();flush();assert.equal(previews.length,before);assert.equal(listeners.size,0);
let failureEnd: boolean|undefined;
createPointerGeometrySession({pointerId:4,initial:0,derive:e=>e.clientX,preview:()=>{},commit:()=>{throw Error('Fixture commit failure');},end:committed=>{failureEnd=committed;},frame:fn=>{frames.set(++id,fn);return id;},cancelFrame:n=>{frames.delete(n);},listen:(type,fn)=>{listeners.set(type,fn);return()=>{listeners.delete(type);};}});
assert.throws(()=>emit('pointerup',20),/Fixture commit failure/);assert.equal(failureEnd,false);assert.equal(listeners.size,0);
const initial={position:{x:100,y:80},size:{width:800,height:600}},origin={x:500,y:500},event={pointerId:1,clientX:530,clientY:520};
for(const action of ['n','s','e','w','ne','nw','se','sw']){
 const frame=windowInteractionFrame(initial,origin,event,action);
 assert.equal(frame.size.width,800+(action.includes('e')?30:action.includes('w')?-30:0));
 assert.equal(frame.size.height,600+(action.includes('s')?20:action.includes('n')?-20:0));
 assert.equal(frame.position.x,100+(action.includes('w')?30:0));assert.equal(frame.position.y,80+(action.includes('n')?20:0));
}
assert.equal(windowInteractionFrame(initial,origin,{...event,clientY:0},'drag').position.y,0);
assert.equal(windowInteractionFrame(initial,origin,{...event,clientX:0,clientY:0},'se').size.width,300);
assert.equal(windowSnapAt({...event,clientX:5},1600,1000)?.type,'left');assert.equal(windowSnapAt({...event,clientX:1595},1600,1000)?.type,'right');assert.equal(windowSnapAt({...event,clientY:5},1600,1000)?.type,'maximize');assert.equal(windowSnapAt(event,1600,1000),null);
console.log('Shared pointer ownership, bounded previews, one final commit, cancellation/disposal, eight window handles and snaps passed.');
