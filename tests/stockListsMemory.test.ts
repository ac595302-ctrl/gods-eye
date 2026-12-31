import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createInterestReader} from '../src/features/alerts/server/alertInterests';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import type {AdapterPlan} from '../src/platform/memory/adapter/appDataAdapter';
import {listRetainedAppRecords,receiveAppRecord} from '../src/platform/memory/adapter/appDataReceiver';
import {reconcileStockList,retainStockList,readStockList,stockListItem,validStockList,STOCK_LISTS_FEATURE,STOCK_LIST_MARKER_KEY,type StockListDeps} from '../src/features/stock-desk/ui/lib/stockListsMemory';

// Stock Desk lists are canonical records with stable IDs, read back on open.
// A default list on a fresh profile is never sent, so it cannot overwrite saved
// work; a newer Memory list replaces an older device copy.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-stock-lists-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const device=()=>{const map=new Map<string,string>();return {getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>void map.set(key,value),map};};
let clock=1000;
const deps=(storage:ReturnType<typeof device>):StockListDeps=>({
 write:async(plan:AdapterPlan)=>{if(plan.mode!=='retained')throw Error('expected retained');return store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));},
 list:input=>listRetainedAppRecords(STOCK_LISTS_FEATURE,input,{list:async query=>store.listWorldMemoryObjects(query as any),fetch}),
 receive:(ref,decode)=>receiveAppRecord(ref,decode,undefined,{list:async()=>({objects:[]}),fetch:(async()=>new Response(JSON.stringify(store.readStructuredMemoryPayload(ref.sourceId,ref.namespace)),{status:200})) as typeof fetch}),
 storage,now:()=>clock+=1000,
});
// Each list's row says what is in it, not only the note every list shares.
const summary=(kind:Parameters<typeof stockListItem>[0],items:unknown[])=>(stockListItem(kind,items,1).content as any).data.summary;
assert.equal(summary('watchlist',['NVDA','TSLA']),'Watchlist: NVDA, TSLA.');
assert.equal(summary('screeners',[{id:'s1',name:'Large value'}]),'Saved screens: Large value.');
assert.equal(summary('paper-account',[{trades:[{symbol:'AMD'},{symbol:'AMD'}]}]),'Paper account: AMD.');
assert.equal(summary('watchlist',[]),'Watchlist: empty.');
try{
 // 1. A fresh profile shows defaults; nothing is sent and nothing is applied.
 const fresh=device();let applied:unknown[]|null=null;
 const first=await reconcileStockList('watchlist',{items:['AAPL','MSFT'],saved:false},items=>{applied=items;},deps(fresh));
 assert.equal(first.action,'kept');assert.equal(applied,null);
 assert.equal(await readStockList('watchlist',deps(fresh)),null,'no Memory record from defaults');

 // 2. A list saved on this device but never sent is sent once, with unresolved instruments.
 const laptop=device();
 const sent=await reconcileStockList('watchlist',{items:['NVDA','TSLA'],saved:true},()=>{},deps(laptop));
 assert.equal(sent.action,'sent');
 const source=store.getWorldMemorySourceById('wm_app_data_stock-desk-lists_watchlist');
 assert.ok(source,'one stable source for the watchlist');
 const payload=store.readStructuredMemoryPayload(source!.id,'saved-file-'+source!.contentHash) as any;
 assert.deepEqual(payload.content.data.instruments,[{symbol:'NVDA',providerNamespace:null,listing:'unresolved'},{symbol:'TSLA',providerNamespace:null,listing:'unresolved'}],'tickers stay unresolved research symbols');
 assert.equal((await reconcileStockList('watchlist',{items:['NVDA','TSLA'],saved:true},()=>{},deps(laptop))).action,'kept','not sent again');

 // 3. Another profile with a fresh browser gets the saved list back.
 const other=device();
 const restored=await reconcileStockList('watchlist',{items:['AAPL','MSFT'],saved:false},items=>{applied=items;},deps(other));
 assert.equal(restored.action,'applied');assert.deepEqual(applied,['NVDA','TSLA']);

 // 4. A later edit there revises the same record; the first device takes the newer list.
 await retainStockList('watchlist',['NVDA','TSLA','AMD'],deps(other));
 assert.equal(store.getWorldMemorySourceById('wm_app_data_stock-desk-lists_watchlist')!.id,source!.id,'same identity');
 const back=await reconcileStockList('watchlist',{items:['NVDA','TSLA'],saved:true},items=>{applied=items;},deps(laptop));
 assert.equal(back.action,'applied');assert.deepEqual(applied,['NVDA','TSLA','AMD']);
 assert.ok(JSON.parse(laptop.map.get(STOCK_LIST_MARKER_KEY)!).watchlist>0);

 // 5. Lists keep separate records; groups, screens and strategies round-trip.
 await retainStockList('watchlist-groups',[{name:'Chips',symbols:['NVDA','AMD']}],deps(laptop));
 await retainStockList('screeners',[{id:'s1',name:'Large value',filters:{marketCap:'large'}}],deps(laptop));
 await retainStockList('strategies',[{id:'st1',name:'Trend follow'}],deps(laptop));
 assert.deepEqual((await readStockList('watchlist-groups',deps(laptop)))!.items,[{name:'Chips',symbols:['NVDA','AMD']}]);
 assert.equal(((await readStockList('screeners',deps(laptop)))!.items[0] as any).name,'Large value');
 assert.equal(((await readStockList('strategies',deps(laptop)))!.items[0] as any).id,'st1');
 assert.deepEqual((await readStockList('watchlist',deps(laptop)))!.items,['NVDA','TSLA','AMD'],'the watchlist record is not mixed with other lists');

 // 6. (Fable review, 24 Nov 2026) An edit made while Memory is being read wins over an older Memory list, and a
 // list whose send never succeeded is sent on the next open unless Memory holds a newer one.
 const tablet=device();
 clock=50_000;await retainStockList('watchlist',['SPY'],deps(other));
 let editsApplied:unknown[]|null=null;
 const edited=await reconcileStockList('watchlist',{items:['AAPL'],saved:true,editedAt:60_000,latest:()=>['AAPL','QQQ']},items=>{editsApplied=items;},deps(tablet));
 assert.deepEqual([edited.action,edited.items,editsApplied],['sent',['AAPL','QQQ'],null],'the newer local edit is sent, the older Memory list is not applied');
 assert.deepEqual((await readStockList('watchlist',deps(other)))!.items,['AAPL','QQQ']);
 clock=61_000;const offline=device();offline.setItem(STOCK_LIST_MARKER_KEY,JSON.stringify({watchlist:clock}));
 offline.setItem('gods-eye:stock-desk:memory-pending:v1',JSON.stringify({watchlist:clock+5}));
 const resend=await reconcileStockList('watchlist',{items:['IWM'],saved:true},()=>{},deps(offline));
 assert.equal(resend.action,'sent','a pending list is sent on the next open');
 assert.deepEqual(JSON.parse(offline.getItem('gods-eye:stock-desk:memory-pending:v1')!),{},'and is no longer pending');

 // A send clears the pending mark only if no later change replaced it (two sends in flight).
 const racing=device();racing.setItem('gods-eye:stock-desk:memory-pending:v1',JSON.stringify({watchlist:62_000}));
 await retainStockList('watchlist',['IWM'],deps(racing),61_500);
 assert.deepEqual(JSON.parse(racing.getItem('gods-eye:stock-desk:memory-pending:v1')!),{watchlist:62_000},'an older send leaves the newer pending mark');
 await retainStockList('watchlist',['IWM','DIA'],deps(racing),62_000);
 assert.deepEqual(JSON.parse(racing.getItem('gods-eye:stock-desk:memory-pending:v1')!),{},'its own send clears it');

 // One writer, one pending edit, even when a user goes back to A before B has finished.
 clock=63_000;
 const edits=device(),sending=deps(edits),stage=sending.write;
 let finish!:()=>void;const hold=new Promise<void>(resolve=>{finish=resolve;});
 let staged=0,active=0,peak=0;
 sending.write=async plan=>{staged++;peak=Math.max(peak,++active);if(staged===1)await hold;active--;return stage(plan);};
 const before=retainStockList('watchlist',['DIA'],sending);
 const replaced=assert.rejects(retainStockList('watchlist',['AMD'],sending));
 const final=retainStockList('watchlist',['IWM','DIA'],sending);
 finish();await Promise.all([before,replaced,final]);
 assert.equal(peak,1);assert.equal(staged,2);
 assert.deepEqual((await readStockList('watchlist',deps(other)))?.items,['IWM','DIA']);
 for (const rejected of [{status:'stored-pending'},{status:'superseded'},{skipped:true,reason:'withdrawn'},{status:'working-state'}]){
  const failed=device();await assert.rejects(retainStockList('watchlist',['X'],{...deps(failed),write:async()=>rejected}));
  assert.ok(JSON.parse(failed.getItem('gods-eye:stock-desk:memory-pending:v1')!).watchlist);
  assert.equal(failed.getItem(STOCK_LIST_MARKER_KEY),null);
 }
 // 7. Malformed lists are refused, never repaired into a list.
 assert.equal(validStockList('watchlist',['nvda lower']),null);
 assert.equal(validStockList('strategies',[{name:'no id'}]),null);
 await assert.rejects(retainStockList('watchlist',['bad symbol!'],deps(laptop)),/not in a format Memory accepts/);
 // 8. Chart drawings are one dated record of the operator's annotations, linked to their instruments and readable in words.
 const line={id:'d1',symbol:'SPY',kind:'trend',points:[{time:1_767_364_200,price:680},{time:1_770_042_600,price:700}],createdAt:'2026-12-18T21:00:00.000Z'};
 const remark={id:'d2',symbol:'NVDA',kind:'note',points:[{time:1_767_364_200,price:190.5}],text:'Results gap',createdAt:'2026-12-19T15:00:00.000Z'};
 await retainStockList('chart-drawings',[line,remark],deps(laptop));
 assert.deepEqual((await readStockList('chart-drawings',deps(laptop)))!.items,[line,remark]);
 const drawn=store.getWorldMemorySourceById('wm_app_data_stock-desk-lists_chart-drawings')!,kept=store.readStructuredMemoryPayload(drawn.id,'saved-file-'+drawn.contentHash) as any;
 assert.equal(drawn.sensitivity,'sensitive');
 assert.equal((drawn.metadata.policyEnvelope as any).modelProcessing,'local_only');
 assert.deepEqual((drawn.metadata.policyEnvelope as any).allowedApplications,['stock-desk-lists']);
 assert.deepEqual(kept.content.data.instruments.map((item:any)=>item.symbol).sort(),['NVDA','SPY']);
 assert.match(kept.content.data.summary,/SPY, drawn Dec 18, 2026: Trend line, 680\.00 on Jan 2, 2026 to 700\.00 on Feb 2, 2026\./);
 assert.match(kept.content.data.summary,/NVDA, drawn Dec 19, 2026: Note on Jan 2, 2026 at 190\.50: Results gap\./);
 assert.equal(validStockList('chart-drawings',[{...line,points:[line.points[0]]}]),null,'a trend line needs both of its points');
 // Displayed levels survive private Memory round-trip and remain exact in its readable summary.
 const fine={...line,points:[{...line.points[0],price:1.0001},{...line.points[1],price:1.0001e-10}]};
 await retainStockList('chart-drawings',[fine],deps(laptop));
 assert.deepEqual((await readStockList('chart-drawings',deps(other)))!.items,[fine]);
 const update=store.getWorldMemorySourceById(drawn.id)!;
 assert.notEqual(update.contentHash,drawn.contentHash);
 const precise=store.readStructuredMemoryPayload(drawn.id,'saved-file-'+update.contentHash) as any;
 assert.match(precise.content.data.summary,/1\.0001 on Jan 2, 2026 to 1\.0001e-10 on Feb 2, 2026/);
 assert.equal(update.sensitivity,'sensitive');
 assert.equal((update.metadata.policyEnvelope as any).modelProcessing,'local_only');
 // A protected list is shared only by an explicit application grant. Even
 // when the interests cache is warm a changed grant takes effect immediately.
 const held='wm_app_data_stock-desk-lists_holdings', positions=[{symbol:'AMD',quantity:5}];
 await retainStockList('holdings',positions,deps(laptop));
 const holding=store.getWorldMemorySourceById(held)!;
 assert.equal(holding.sensitivity,'sensitive');
 assert.deepEqual((holding.metadata.policyEnvelope as any).allowedApplications,['stock-desk-lists','alerts']);
 const db=(store as any).db;
 let reads=0;
 const interested=createInterestReader({db:()=>db,store:()=>({getWorldMemorySourceById:id=>store.getWorldMemorySourceById(id),
   readStructuredMemoryPayload:(id,ns)=>{if(id===held)reads++;return store.readStructuredMemoryPayload(id,ns);}})});
 assert.equal(interested.read().holdings,1);
 assert.equal(interested.read().holdings,1);
 assert.equal(reads,1);
 const patch=db.prepare('UPDATE intel_world_memory_sources SET sensitivity=?,metadata_json=? WHERE id=?');
 const draft={...holding.metadata,policyEnvelope:{...holding.metadata.policyEnvelope as any}};
 draft.policyEnvelope.allowedApplications=['stock-desk-lists'];
 patch.run('sensitive',JSON.stringify(draft),held);
 assert.equal(interested.read().holdings,0);
 assert.equal(reads,1);
 draft.policyEnvelope.allowedApplications=['alerts'];
 draft.policyEnvelope.expiresAt='2001-01-01T00:00:00Z';
 patch.run('sensitive',JSON.stringify(draft),held);
 assert.equal(interested.read().holdings,0);
 await assert.rejects(retainStockList('holdings',positions,deps(laptop)));
 // Seed the exact old source ID in an isolated store. Keep the original
 // payload and stricter export decision, including across a second open.
 Object.assign(draft.policyEnvelope,{sensitivity:'internal',modelProcessing:'allowed',exportPolicy:'prohibited',allowedApplications:['stock-desk-lists']});
 delete draft.policyEnvelope.expiresAt;
 patch.run('internal',JSON.stringify(draft),held);
 const reopen=()=>new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
 let reopened=reopen();
 const upgraded=reopened.getWorldMemorySourceById(held)!;
 const policy=upgraded.metadata.policyEnvelope as any;
 assert.equal(upgraded.contentHash,holding.contentHash);
 assert.equal(upgraded.sensitivity,'sensitive');
 assert.equal(policy.modelProcessing,'local_only');
 assert.equal(policy.exportPolicy,'prohibited');
 assert.deepEqual(policy.allowedApplications,['stock-desk-lists']);
 assert.deepEqual((reopened.readStructuredMemoryPayload(held,'saved-file-'+upgraded.contentHash) as any).content.data.items,positions);
 const audit=(owner:any)=>owner.db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_mutation_audit WHERE producer_id=? AND target_id=?').get('personal-markets-v1',held).n;
 assert.equal(audit(reopened),1);
 reopened.close();
 reopened=reopen();
 assert.deepEqual(reopened.getWorldMemorySourceById(held),upgraded);
 assert.equal(audit(reopened),1);
 reopened.close();
 await retainStockList('holdings',[{symbol:'AMD',quantity:6}],deps(laptop));
 const revised=store.getWorldMemorySourceById(held)!.metadata.policyEnvelope as any;
 assert.deepEqual(revised.allowedApplications,['stock-desk-lists']);
 assert.equal(revised.exportPolicy,'prohibited');
 console.log('Stock Desk lists: stable records, read-back, defaults never sent, newer list wins');
}finally{store.close?.();fs.rmSync(root,{recursive:true,force:true});}
