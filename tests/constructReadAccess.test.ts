import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ConstructAccessDenied,sceneReadIds,verifyConstructReadAccess} from '../src/features/neural-map/ui/constructReadAccess';
// Build's draft access check (23 Nov 2026). Dependencies are reread under the map's own read policy; only the saved
// construct record goes through the operator handoff. Transport failures are not denials.
const live=(id:string,extra:Record<string,unknown>={})=>({id,quarantineStatus:'clear',reviewStatus:'unreviewed',sourceCount:2,...extra});
async function main(){
 const mixedScene={nodes:[{ref:{kind:'record',id:'individual'}},{ref:{kind:'record',id:'shared'}}],
   cloud:{parts:[{ref:{kind:'record',id:'group'}},{ref:{kind:'record',id:'shared'}}]}};
 assert.deepEqual(sceneReadIds(mixedScene as Parameters<typeof sceneReadIds>[0]),['individual','shared','group']);

 const urls:string[]=[];
 const reads=(rows:(id:string)=>unknown)=>(async(url:any,init:any)=>{urls.push(String(url));assert.ok(!init?.method||init.method==='GET','dependency checks are reads');
  const ids=new URL(String(url),'http://x').searchParams.get('ids')!.split(',');return Response.json({objects:ids.map(rows).filter(Boolean),graphRevision:1});}) as typeof fetch;
 const ids=Array.from({length:263},(_,i)=>'record-'+i);
 await verifyConstructReadAccess([...ids,ids[0]],new AbortController().signal,reads(id=>live(id)));
 assert.equal(urls.length,2,'263 unique ids read in two batches of at most 200');
 assert.ok(urls.every(url=>url.startsWith('/api/world-memory/objects/by-ids?ids=')),'no handoff or export grant is requested for dependencies');

 // One record without a direct receipt in another batch no longer fails every other record; a withdrawn one still hides it.
 for(const [label,row] of [['deleted',undefined],['quarantined',{quarantineStatus:'held'}],['rejected',{reviewStatus:'rejected'}],['no live source',{sourceCount:0}]] as const){
  await assert.rejects(verifyConstructReadAccess(['kept','gone'],new AbortController().signal,reads(id=>id==='gone'?(row?live(id,row):undefined):live(id))),
   (error:unknown)=>error instanceof ConstructAccessDenied&&/One record/.test((error as Error).message),label);
 }
 // Manual entries can have no sources from creation. Keep the denial
 // without asserting that the operator lost previously granted access.
 await assert.rejects(verifyConstructReadAccess(['parent','child'],new AbortController().signal,reads(id=>live(id,{sourceCount:0}))),
   (error:unknown)=>error instanceof ConstructAccessDenied && error.message.startsWith('2 records are unavailable for Build.')
     && error.message.includes('may lack a source') && !error.message.includes('since it was built'));
 await assert.rejects(verifyConstructReadAccess(['private'],new AbortController().signal,(async()=>Response.json({error:'Connection revoked'},{status:403})) as typeof fetch),ConstructAccessDenied);
 // A busy server is a retryable failure, never a denial.
 await assert.rejects(verifyConstructReadAccess(['busy'],new AbortController().signal,(async()=>Response.json({error:'busy'},{status:503})) as typeof fetch),
  (error:unknown)=>!(error instanceof ConstructAccessDenied));

 const exact={recordId:'saved-record',sourceId:'retained-source'};
 const handoffs:any[]=[];
 const savedRead=(sourceId:string,status=200)=>(async(url:any,init:any)=>{
  if(String(url)==='/api/world-memory/handoff'){const body=JSON.parse(init.body);handoffs.push(body);return Response.json(status===200?{items:[{objectId:exact.recordId,sourceIds:[{sourceId}]}]}:{error:'x'},{status});}
  return reads(id=>live(id))(url,init);}) as typeof fetch;
 await verifyConstructReadAccess([exact.recordId,'dependency'],new AbortController().signal,savedRead(exact.sourceId),exact);
 assert.equal(handoffs.length,1);assert.deepEqual(handoffs[0].records,[{objectId:exact.recordId}],'only the saved construct goes through the handoff');
 assert(handoffs[0].intent==='open'&&handoffs[0].destination==='neural-map','read permission never requests a model or export grant');
 await assert.rejects(verifyConstructReadAccess([exact.recordId],new AbortController().signal,savedRead('another-source'),exact),/original source access/);
 await assert.rejects(verifyConstructReadAccess([exact.recordId],new AbortController().signal,savedRead(exact.sourceId,409),exact),ConstructAccessDenied);
 await assert.rejects(verifyConstructReadAccess([exact.recordId],new AbortController().signal,savedRead(exact.sourceId,500),exact),(error:unknown)=>!(error instanceof ConstructAccessDenied));

 // An unsaved edit to a saved procedural composition may have no external
 // dependencies. Its retained construct still needs current authorization
 // before the draft access gate is allowed to show any cached geometry.
 const studio=readFileSync(new URL('../src/features/neural-map/ui/NodeStudio.tsx',import.meta.url),'utf8');
 const beforeShowing=studio.match(/const\s+restore\s*=\s*async\s*\(\s*\)\s*=>\s*\{([\s\S]*?)setRestoreGate\(\s*['"]allowed['"]\s*\)/)?.[1];
 assert.ok(beforeShowing);
 assert.match(beforeShowing,/if\s*\([^)]*restored\?\.saved[^)]*\)/);
 assert.match(beforeShowing,/await\s+verifyConstructReadAccess\(\s*records,[\s\S]*?,\s*fetch,\s*restored\?\.saved\s*\)/);
 const beforeHandoffs=handoffs.length,beforeReads=urls.length;
 await verifyConstructReadAccess([],new AbortController().signal,savedRead(exact.sourceId),exact);
 assert.equal(handoffs.length,beforeHandoffs+1,'a saved standalone draft checks its exact retained source');
 assert.equal(urls.length,beforeReads,'there are no dependency reads for this standalone draft');
 await assert.rejects(verifyConstructReadAccess([],new AbortController().signal,savedRead(exact.sourceId,409),exact),ConstructAccessDenied);
 await assert.rejects(verifyConstructReadAccess([],new AbortController().signal,(async()=>{throw new TypeError('offline');}) as typeof fetch,exact),/offline/);
 await assert.rejects(verifyConstructReadAccess([],new AbortController().signal,savedRead('another-source'),exact),ConstructAccessDenied);

 const owner=new AbortController();owner.abort();let touched=false;
 await assert.rejects(verifyConstructReadAccess(['stale'],owner.signal,(async()=>{touched=true;return Response.json({objects:[]});}) as typeof fetch));assert.equal(touched,false);
 await assert.rejects(verifyConstructReadAccess(Array.from({length:4097},(_,i)=>String(i)),new AbortController().signal,reads(id=>live(id))),/4,096/);
 console.log('Construct draft reads: dependencies reread under read policy in bounded batches; one unsourced or withdrawn record is named, not a whole-batch failure; busy servers are retryable; only the saved record uses the handoff.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
