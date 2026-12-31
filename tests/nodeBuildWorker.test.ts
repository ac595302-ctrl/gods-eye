import assert from 'node:assert/strict';
class FakeWorker {
 static made:FakeWorker[]=[];onmessage:any;onerror:any;sent:any[]=[];terminated=false;
 constructor(){FakeWorker.made.push(this);}
 postMessage(value:any){this.sent.push(value);}
 terminate(){this.terminated=true;}
}
Object.assign(globalThis,{Worker:FakeWorker});
const {buildInBackground}=await import('../src/components/nodeEngine/buildInBackground');
const one=new AbortController(),two=new AbortController();
const first=buildInBackground({kind:'cloth'},one.signal),firstRejected=assert.rejects(first,/first stopped/);
const second=buildInBackground({kind:'cloth'},two.signal),secondRejected=assert.rejects(second,/second stopped/);
await assert.rejects(()=>buildInBackground({kind:'cloth'}),/Two scene builds/);
one.abort(Error('first stopped'));await firstRejected;assert.equal(FakeWorker.made[0].terminated,false,'one cancellation cannot terminate another owner');
two.abort(Error('second stopped'));await secondRejected;assert.equal(FakeWorker.made[0].terminated,true,'last cancellation releases its worker');
const third=buildInBackground({kind:'cloth'}),worker=FakeWorker.made[1];assert.ok(worker);const sent=worker.sent[0];worker.onmessage({data:{id:sent.id,scene:{title:'Fixture scene'}}});assert.equal((await third).title,'Fixture scene');
const fourth=buildInBackground({kind:'cloth'});const failed=assert.rejects(fourth,/builder stopped/);worker.onerror();await failed;assert.equal(worker.terminated,true);
Object.assign(globalThis,{Worker:class{constructor(){throw Error('unavailable');}}});
await assert.rejects(()=>buildInBackground({kind:'cloth'}),/worker is unavailable/);
console.log('Bounded scene worker queue, per-owner cancellation, last-owner termination, result delivery and unavailable/error cleanup passed.');
