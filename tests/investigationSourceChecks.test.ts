import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {checkInvestigationContext} from '../src/features/investigations/ui/contextChecks';
import {contextCheckBaseline} from '../src/shared/investigationChecks';
import {investigationContextSchema} from '../src/shared/investigationContext';

const source={kind:'analytics' as const,title:'Retained file',sourceId:randomUUID(),sourceRevision:'a'.repeat(64)};
const originalFetch=globalThis.fetch;
let reads=0;
try {
 globalThis.fetch=async(input,init)=>{
  reads++;
  assert.match(String(input),new RegExp(source.sourceId));
  assert.equal(init?.credentials,'same-origin');
  assert.equal(init?.redirect,'error');
  return Response.json({source:{id:source.sourceId,sourceRevision:source.sourceRevision,admission:{withdrawnAt:'2026-10-16T00:00:00.000Z'}}});
 };
 const changed=await checkInvestigationContext(source,new AbortController().signal);
 assert.equal(changed.state,'changed','withdrawing Memory contribution counts as a change even when original bytes match');
 assert.equal(changed.baseline,contextCheckBaseline(source));
 assert.equal(changed.observedVersion,source.sourceRevision+':withdrawn');
 assert.ok(Number.isFinite(Date.parse(changed.checkedAt)));
 assert.notEqual(changed.baseline,contextCheckBaseline({...source,sourceId:randomUUID()}));
 assert.equal((await checkInvestigationContext({...source,withdrawn:true},new AbortController().signal)).state,'unchanged');
 const market=investigationContextSchema.parse({kind:'market',title:'MSFT',symbol:'MSFT'});
 assert.equal((await checkInvestigationContext(market,new AbortController().signal)).state,'untracked');
 assert.equal(reads,2,'market context does not silently start a quote monitor');
 globalThis.fetch=async()=>new Response('',{status:403});
 assert.equal((await checkInvestigationContext(source,new AbortController().signal)).state,'unavailable','saved context grants no access');
 const cancelled=new AbortController();cancelled.abort();
 globalThis.fetch=async()=>{cancelled.signal.throwIfAborted();throw Error('unreachable');};
 await assert.rejects(()=>checkInvestigationContext(source,cancelled.signal));
 const memory=investigationContextSchema.parse({kind:'memory',title:'Retained record',objectId:'object-1',textRevision:'b'.repeat(64)});
 globalThis.fetch=async(_input,init)=>{
  assert.deepEqual(JSON.parse(String(init?.body)),{id:'object-1',scope:{},textOffset:0});
  return Response.json({object:{id:'object-1'},textPage:{revision:'c'.repeat(64)}});
 };
 assert.equal((await checkInvestigationContext(memory,new AbortController().signal)).state,'changed');
 globalThis.fetch=async()=>Response.json({object:{id:'another-record'},textPage:{revision:'b'.repeat(64)}});
 assert.equal((await checkInvestigationContext(memory,new AbortController().signal)).state,'unavailable','a response for another record cannot satisfy a pinned check');
 console.log('Source checks retain exact baselines, distinguish withdrawal, obey read policy/cancellation, and never monitor market context.');
}finally{globalThis.fetch=originalFetch;}
