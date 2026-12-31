import assert from 'node:assert/strict';
import {restoreFromTrash,deleteFromTrash,trashBatchNotice} from '../src/features/recycle-bin/ui/memoryTrashClient';

const original=globalThis.fetch;
const calls:any[]=[];
const response=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
let answer:(call:any)=>Response;
globalThis.fetch=(async (_url,init)=>{
  const body=JSON.parse(String(init?.body));calls.push(body);
  return answer(body);
}) as typeof fetch;
try{
  answer=call=>call.cursor==='older'
    ?response({restored:1,more:false,next:null}):response({restored:0,more:true,next:'older'});
  const sparse=await restoreFromTrash({sourceApp:'notepad-notes'});
  assert.equal(sparse.done,1);assert.equal(sparse.incomplete,false);
  assert.deepEqual([...calls],[{sourceApp:'notepad-notes'},{sourceApp:'notepad-notes',cursor:'older'}]);

  calls.length=0;
  answer=()=>response({deleted:0,more:true,next:'same'});
  const repeated=await deleteFromTrash({all:true});
  assert.equal(calls.length,2);assert.equal(repeated.incomplete,true);
  assert.match(trashBatchNotice(repeated),/advancing continuation/);

  calls.length=0;
  answer=call=>call.cursor?response({error:'Synthetic network interruption'},503):response({restored:2,more:true,next:'later',refused:[{sourceId:'s1',message:'Refused source'}]});
  const partial=await restoreFromTrash({all:true});
  assert.equal(partial.done,2);assert.equal(partial.incomplete,true);
  assert.match(trashBatchNotice(partial),/Refused source/);
  assert.match(trashBatchNotice(partial),/Synthetic network interruption/);

  calls.length=0;
  answer=()=>response({restored:0,more:true,next:'continue'});
  let stopped=false;
  const cancelled=await restoreFromTrash({all:true},()=>{stopped=true;},()=>stopped);
  assert.equal(calls.length,1);assert.equal(cancelled.stopped,true);assert.equal(cancelled.incomplete,true);

  calls.length=0;
  answer=call=>response({restored:call.ids.length,more:false,next:null});
  const ids=Array.from({length:28},(_,at)=>'source-'+at);
  assert.equal((await restoreFromTrash({ids})).done,28);
  assert.deepEqual(calls.map(call=>call.ids.length),[25,3]);

  calls.length=0;
  await restoreFromTrash({ids:['one'],expectedVersion:'a'.repeat(64)});
  assert.equal(calls[0].expectedVersion,'a'.repeat(64));
  await assert.rejects(()=>restoreFromTrash({ids:['one'],expectedVersion:'invalid'}),/refreshed/);
} finally {globalThis.fetch=original;}
console.log('Trash cursor, partial progress and exact edition checks passed.');
