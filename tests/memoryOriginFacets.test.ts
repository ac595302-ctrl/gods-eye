import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';import path from 'node:path';
const root=mkdtempSync(path.join(os.tmpdir(),'godseye-origin-facets-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');
const store=new IntelRuntimeStore(path.join(root,'fixture.sqlite')),reader=new WorldMemoryReadService(store);
const add=(id:string,app:string)=>store.ingestWorldMemoryPacket({id,title:'Synthetic source',sourceApp:app,sourceKind:'app_data',text:'Synthetic retained text.'},{materializeCanonical:false}).source;
try{
 // Historical tombstones must not consume the live-origin page budget.
 for(let n=0;n<70;n++){const row=add('retired-'+n,'a-retired-'+String(n).padStart(3,'0'));store.deleteWorldMemorySource(row.id);}
 const first=add('one','z-live');add('two','z-live');add('three','z-live');
 assert.deepEqual(store.readMemoryOrigins().origins,['z-live']);assert.equal(store.readMemoryOrigins().counts['z-live'],3);
 add('one','z-live');assert.equal(store.readMemoryOrigins().counts['z-live'],3,'an update is not another receipt');
 store.deleteWorldMemorySource(first.id);
 // The file-backed reader should never consult the app thread's tally, even when it is complete.
 store.memoryOriginsKept=()=>{throw Error('origin tally opened on writer');};
 assert.equal((await reader.originPage()).counts['z-live'],2,'the read service sees a withdrawal at once');
 for(let n=0;n<62;n++)add('live-'+n,'m-live-'+String(n).padStart(3,'0'));
 const one=await reader.originPage(),two=await reader.originPage(one.next!);
 assert.equal(one.origins.length,60);assert(one.next);assert.equal(two.origins.length,3);assert.equal(two.next,null);
 assert.equal(new Set([...one.origins,...two.origins]).size,63,'cursor pages cover each live origin once');
 assert.equal(two.counts['z-live'],2);
 // The kept tally is the one a count of the live sources gives, after every kind of change (21 Dec 2026).
 const db=(store as any).db,same=(what:string)=>assert.deepEqual(db.prepare('SELECT source_app,n FROM intel_world_memory_source_apps WHERE n>0 ORDER BY source_app').all(),
  db.prepare("SELECT source_app,count(*) n FROM intel_world_memory_sources WHERE deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear' AND source_app>'' GROUP BY source_app ORDER BY source_app").all(),what);
 same('after additions and withdrawals');
 for(const [what,sql] of [['held back',"UPDATE intel_world_memory_sources SET quarantine_status='quarantined' WHERE source_app='z-live'"],['cleared',"UPDATE intel_world_memory_sources SET quarantine_status='clear' WHERE source_app='z-live'"],
  ['another app',"UPDATE intel_world_memory_sources SET source_app='y-live' WHERE source_app='m-live-003'"],['restored',"UPDATE intel_world_memory_sources SET deleted_at=NULL WHERE source_app='a-retired-004'"],
  ['written again without a change','UPDATE intel_world_memory_sources SET deleted_at=deleted_at,source_app=source_app'],['removed',"DELETE FROM intel_world_memory_sources WHERE source_app='m-live-005'"]]){db.prepare(sql).run();same(what);}
 assert.match(JSON.stringify(db.prepare("EXPLAIN QUERY PLAN SELECT source_app app,n sources FROM intel_world_memory_source_apps WHERE source_app>? AND n>0 ORDER BY source_app LIMIT 61").all('')),/SEARCH intel_world_memory_source_apps/);
 const controller=new AbortController();controller.abort();await assert.rejects(()=>reader.originPage('',controller.signal));
 console.log('Canonical origin facets: retired-history exclusion, exact receipt counts, same-ID update, withdrawal, paging and cancellation passed.');
}finally{reader.close();store.close();rmSync(root,{recursive:true,force:true});}
