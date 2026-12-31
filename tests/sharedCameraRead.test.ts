import assert from 'node:assert/strict';
import { createCameraReads } from '../src/features/world-map/ui/sharedCameraRead';

const cam = {id:'station-1',provider:'test',name:'Sample',lat:48,lng:20,image:'https://example.org/frame'};
const result = {blob:new Blob(['test'],{type:'image/jpeg'}),at:Date.now(),timeBasis:'retrieved' as const};
const requests: {signal:AbortSignal; finish():void}[]=[];
const read=createCameraReads(async (_cam,signal) => new Promise(resolve=>{
  signal.addEventListener('abort',()=>resolve(null),{once:true});
  requests.push({signal,finish:()=>resolve(result)});
}));
const a=new AbortController(),b=new AbortController();
const live=read(cam,a.signal),pin=read({...cam},b.signal),preview=read({...cam},b.signal);
assert.equal(requests.length,1);
a.abort();assert.equal(await live,null);assert.ok(!requests[0].signal.aborted);
requests[0].finish();assert.equal(await pin,result);assert.equal(await preview,result);
const next=read(cam,b.signal);
const alternate=read({...cam,image:'https://example.org/new'},b.signal);
assert.equal(requests.length,3);
b.abort();
assert.ok(requests[1].signal.aborted && requests[2].signal.aborted);
assert.deepEqual(await Promise.all([next,alternate]),[null,null]);
assert.equal(await read(cam,b.signal),null);
assert.equal(requests.length,3);
console.log('Shared frame: one request across three consumers, independent cancellation, no stale reuse.');
