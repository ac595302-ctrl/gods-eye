import assert from 'node:assert/strict';
import {printExportJob,type PrintExportResult} from '../src/components/nodeEngine/printExportJob';

const originalWorker=globalThis.Worker,instances:FakeWorker[]=[];
class FakeWorker{
 onmessage:((event:any)=>void)|null=null;onerror:(()=>void)|null=null;onmessageerror:(()=>void)|null=null;
 terminated=false;input:unknown;
 constructor(){instances.push(this);}
 postMessage(input:unknown){this.input=input;}
 terminate(){this.terminated=true;}
}
globalThis.Worker=FakeWorker as unknown as typeof Worker;
const input={kind:'stl' as const,constructs:[],title:'Local fixture'},result:PrintExportResult={bytes:new ArrayBuffer(84),watertight:true,volume:1,skipped:[]};
const retired=(w:FakeWorker)=>{assert(w.terminated);assert.equal(w.onmessage,null);assert.equal(w.onerror,null);assert.equal(w.onmessageerror,null);};
try{
 const updates:string[]=[];const done=printExportJob(input,{onProgress:s=>updates.push(s)}),w=instances.at(-1)!;
 w.onmessage!({data:{progress:'Joining parts'}});assert.deepEqual(updates,['Joining parts']);
 w.onmessage!({data:{result}});assert.equal(await done,result);retired(w);

 const stop=new AbortController(),pending=printExportJob(input,{signal:stop.signal}),busy=instances.at(-1)!;
 stop.abort();await assert.rejects(pending,{name:'AbortError'});retired(busy);
 const before=instances.length;assert.throws(()=>printExportJob(input,{signal:stop.signal}),{name:'AbortError'});assert.equal(instances.length,before);

 const failed=printExportJob(input),broken=instances.at(-1)!;broken.onerror!();await assert.rejects(failed,/worker stopped/);retired(broken);
 const invalid=printExportJob(input),bad=instances.at(-1)!;bad.onmessage!({data:{result:{...result,bytes:'bad'}}});await assert.rejects(invalid,/invalid file/);retired(bad);
 const callback=printExportJob(input,{onProgress:()=>{throw Error('Observer stopped');}}),observer=instances.at(-1)!;observer.onmessage!({data:{progress:'working'}});await assert.rejects(callback,/Observer stopped/);retired(observer);

 const set=globalThis.setTimeout;let expire:(()=>void)|undefined;
 globalThis.setTimeout=((fn:()=>void)=>{expire=fn;return 0;}) as any;
 const timeout=printExportJob(input),late=instances.at(-1)!;globalThis.setTimeout=set;
 expire!();await assert.rejects(timeout,/exceeded two minutes/);retired(late);
 console.log('Print worker success, Stop, pre-abort, crash, malformed reply, observer failure and timeout retire their worker.');
}finally{globalThis.Worker=originalWorker;}
