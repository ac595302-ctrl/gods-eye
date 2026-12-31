import assert from 'node:assert/strict';
import {mkdtemp,rm}from'node:fs/promises';import os from'node:os';import path from'node:path';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-library-reads-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),db=(store as any).db;
try{
 store.upsertWorldMemoryObject({id:'inspection-topic',kind:'entity',subtype:'topic',displayLabel:'Harbor inspections',sensitivity:'public'});
 for(let n=0;n<12;n++){
  const id='inspection-source-'+String(n).padStart(2,'0');
  store.ingestWorldMemoryPacket({id,title:'Retained source '+n,sourceApp:'files',sourceKind:'app_data',text:'The harbor source number '+n+' reports its inspection.',sensitivity:'public'});
  db.prepare("UPDATE intel_world_memory_sources SET created_at='2026-10-24' WHERE id=?").run(id);
  db.prepare('INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,created_at,updated_at)VALUES(?,?,?,?,?)').run('inspection-topic',id,'mentioned_in','2026-10-24','2026-10-24');
 }
 store.upsertWorldMemoryObject({id:'reviewed-person',kind:'entity',subtype:'person',displayLabel:'Mira Solano',sensitivity:'public',reviewStatus:'verified',epistemicClass:'observed_evidence'});
 store.upsertWorldMemoryObject({id:'excluded-person',kind:'entity',subtype:'person',displayLabel:'Rejected person',reviewStatus:'rejected'});
 store.upsertWorldMemoryRelation({sourceObjectId:'inspection-topic',targetObjectId:'reviewed-person',relationType:'linked_to',status:'verified'});
 const original=db.prepare.bind(db),plans:Array<{sql:string;steps:string[]}>=[];
 db.prepare=(sql:string)=>{
  const stmt=original(sql);
  return new Proxy(stmt,{get(target,key){const value=Reflect.get(target,key);
   if(key==='all'||key==='get')return(...args:unknown[])=>{
    if(sql.includes('WITH page AS MATERIALIZED')||sql.includes('SELECT r.* FROM intel_world_memory_relations')||sql.includes('FROM intel_world_memory_objects o'))plans.push({sql,steps:original('EXPLAIN QUERY PLAN '+sql).all(...args).map((r:any)=>r.detail)});
    return value.apply(target,args);
   };
   return typeof value==='function'?value.bind(target):value;
  }});
 };
 const people=store.listWorldMemoryObjects({collection:'people',includeTotal:false,policyProfile:'operator-catalog'});
 assert.deepEqual(people.objects.map(r=>r.id).sort(),['excluded-person','reviewed-person'],'operator catalog retains its explicit review coverage');
 assert.deepEqual(store.listWorldMemoryObjects({collection:'people',includeTotal:false,policyProfile:'factual-default'}).objects.map(r=>r.id),['reviewed-person'],'factual policy still excludes rejected records');
 const first=store.readMemoryRecord({id:'inspection-topic'})!;
 assert.equal(first.sources.length,10);assert.equal(first.sourceHasMore,true);
 assert.ok(first.relations.some(r=>r.targetObjectId==='reviewed-person'));
 const selected=store.readMemoryRecord({id:'inspection-topic',sourceId:'inspection-source-11'})!;
 assert.ok(!selected.sources.some(r=>r.source.id==='inspection-source-11'),'chosen source is beyond the displayed source page');
 assert.equal(selected.selectedSourceRecord?.id,'inspection-source-11');
 assert.equal(selected.selectedSourceRecord?.title,'Retained source 11');
 assert.ok(selected.chunks.some(r=>(r.text||'').includes('number 11')),'text and source metadata use the same exact source');
 const second=store.readMemoryRecord({id:'inspection-topic',sourceOffset:10})!;
 assert.equal(second.sources.length,2);assert.equal(second.sourceHasMore,false);
 const invalid=store.readMemoryRecord({id:'inspection-topic',sourceId:'not-a-source'})!;
 assert.equal(invalid.selectedSource,null);assert.equal(invalid.selectedSourceRecord,null);assert.equal(invalid.chunks.length,0);
 const sourcePlan=plans.find(p=>p.sql.includes('WITH page AS MATERIALIZED'))!;
 assert.ok(sourcePlan.steps.some(s=>s.includes('idx_memory_source_record_binding')));
 assert.ok(!sourcePlan.steps.some(s=>s.includes('idx_intel_world_memory_sources_deleted')),'record detail cannot scan unrelated live source bodies');
 const relations=plans.find(p=>p.sql.includes('SELECT r.* FROM intel_world_memory_relations'))!;
 assert.ok(relations.steps.some(s=>s.includes('r USING INDEX sqlite_autoindex_intel_world_memory_relations_1 (id=?)')));
 assert.ok(relations.steps.some(s=>s.includes('idx_world_memory_relations_source')));
 assert.ok(relations.steps.some(s=>s.includes('idx_world_memory_relations_target')));
 assert.ok(plans.some(p=>p.steps.some(s=>s.includes('o USING INDEX idx_memory_library_subtype'))));
 db.prepare=original;
 store.deleteWorldMemoryObject('reviewed-person',{reason:'Synthetic collection deletion.'});
 assert.ok(store.listWorldMemoryObjects({collection:'people',includeDeleted:true,policyProfile:'operator-catalog'}).objects.some(r=>r.id==='reviewed-person'),'partial live index must not break explicit historical reads');
 db.prepare("UPDATE intel_world_memory_sources SET deleted_at='2026-10-24' WHERE id='inspection-source-11'").run();
 const withdrawn=store.readMemoryRecord({id:'inspection-topic',sourceId:'inspection-source-11'})!;
 assert.equal(withdrawn.selectedSourceRecord,null);assert.equal(withdrawn.chunks.length,0);
 console.log('Library read plans, semantic policy, source-page binding, exact text and withdrawal passed.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
