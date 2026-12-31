import assert from 'node:assert/strict';
import {queueWorldMemoryIngest,flushQueuedWorldMemoryNow} from '../src/features/unified-memory/runtime/worldMemoryIngestBridge';
import {mergeWorldMemoryRetries} from '../src/features/unified-memory/runtime/worldMemoryQueueRetry';
import {useAppStore} from '../src/store/useAppStore';
import {ingestWorldMemory} from '../src/features/unified-memory/runtime/worldMemoryClient';
import {invalidatedSources} from '../src/features/unified-memory/runtime/worldMemoryInvalidation';
// This fake-DOM transport unit intentionally uses session-only captures.
// Persistent crash/reload coverage runs with real IndexedDB in the browser.
const packet=(id:string,text:string)=>({id,title:id,sourceApp:'queue-fixture',sourceKind:'app_data' as const,text,policy:{retention:'session' as const}});
const old=packet('same','older capture'),current=packet('same','newer capture'),other=packet('other','different source');
assert.deepEqual(mergeWorldMemoryRetries([current],[old,other],2),{queue:[current,other],deferred:[]});
assert.deepEqual(mergeWorldMemoryRetries([current],[old,other],1),{queue:[current],deferred:[other]},'capacity defers a retry instead of discarding a newer live capture');
const previous={window:(globalThis as any).window,document:(globalThis as any).document,fetch:globalThis.fetch,BroadcastChannel:globalThis.BroadcastChannel};
const local=new Map<string,string>(),events:string[]=[],invalidations:Event[]=[];
Object.assign(globalThis,{window:{localStorage:{getItem:(key:string)=>local.get(key)||null,setItem:(key:string,value:string)=>local.set(key,value),removeItem:(key:string)=>local.delete(key)},setTimeout,clearTimeout,addEventListener:()=>{},dispatchEvent:(event:Event)=>{events.push(event.type);if(event.type==='world-memory:invalidated')invalidations.push(event);return true;}},document:{addEventListener:()=>{},visibilityState:'visible'},BroadcastChannel:class{addEventListener(){}postMessage(){}}});
useAppStore.setState(state=>({settings:{...state.settings,semanticMemory:false}}));
let entered!:()=>void,release!:()=>void;const started=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);const sent:any[]=[];
globalThis.fetch=async(_url,options)=>{
 const body=JSON.parse(String(options?.body));sent.push(body.packet);
 if(sent.length===1){entered();await gate;return new Response(JSON.stringify({error:'Synthetic temporary delivery failure'}),{status:503,headers:{'Content-Type':'application/json'}});}
 return new Response(JSON.stringify({receipt:{status:'completed',outcome:'materialized'},result:{source:{id:body.packet.id}}}),{headers:{'Content-Type':'application/json'}});
};
try{
 queueWorldMemoryIngest(old);
 const first=flushQueuedWorldMemoryNow();await started;
 queueWorldMemoryIngest(current);release();await first;
 await flushQueuedWorldMemoryNow();
 assert.deepEqual(sent.map(item=>item.text),['older capture','newer capture'],'the real failed transport never replaces its newer queued same-ID capture');
 assert.ok(events.includes('world-memory:invalidated'),'the current successful delivery reaches consumers');
 assert.deepEqual(invalidatedSources(invalidations.at(-1)!),['same'],'a successful delivery names its complete source scope');
 globalThis.fetch=async()=>new Response(JSON.stringify({receipt:{status:'completed',outcome:'materialized'},result:{source:{id:'unexpected'}}}),{headers:{'Content-Type':'application/json'}});
 queueWorldMemoryIngest(packet('identity-mismatch','another capture'));await flushQueuedWorldMemoryNow();
 assert.equal(invalidatedSources(invalidations.at(-1)!),undefined,'a host identity mismatch invalidates without a narrowed scope');
 const ordered:string[]=[];
 globalThis.fetch=async(_url,options)=>{
  const body=JSON.parse(String(options?.body));ordered.push(body.packet.id);
  return new Response(JSON.stringify({receipt:{status:'completed',outcome:'materialized'},result:{source:{id:body.packet.id}}}),{headers:{'Content-Type':'application/json'}});
 };
 await Promise.all([queueWorldMemoryIngest(packet('background-a','one')),queueWorldMemoryIngest(packet('background-b','two')),
  queueWorldMemoryIngest(packet('operator-choice','the saved view'))]);
 await flushQueuedWorldMemoryNow('operator-choice');
 assert.deepEqual(ordered,['operator-choice','background-a'],'an explicitly staged source leads one serial bounded batch');
 await flushQueuedWorldMemoryNow();
 assert.deepEqual(ordered,['operator-choice','background-a','background-b'],'background captures remain queued in order');
 let requestSignal:AbortSignal|undefined;
 globalThis.fetch=async(_url,options)=>new Promise<Response>((_resolve,reject)=>{
  requestSignal=options?.signal||undefined;
  requestSignal!.addEventListener('abort',()=>reject(requestSignal!.reason),{once:true});
 });
 const caller=new AbortController(),pending=ingestWorldMemory(other,caller.signal);
 assert.ok(requestSignal,'normal delivery has a bounded cancellable request owner');
 caller.abort();await assert.rejects(pending,(error:any)=>error.name==='AbortError');
 console.log('Shared Memory real transport overlap preserves the newer same-ID capture; retry capacity is explicit.');
}finally{
 release?.();await flushQueuedWorldMemoryNow();
 Object.assign(globalThis,previous);
}
