import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {registerNeuralDiscoveryRoutes} from '../src/features/neural-map/server/neuralDiscoveryRoutes';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lexical-entity-discovery-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world');
let store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
const person=(key:string,label:string,qid?:string)=>store.upsertWorldMemoryObject({canonicalKey:key,kind:'entity',subtype:'person',displayLabel:label,identifiers:qid?{wikidata:qid}:{},sensitivity:'public'});
const app=express();app.use(express.json());registerNeuralDiscoveryRoutes(app,(_q,_s,next)=>next(),{catalog:async(input:any)=>store.listWorldMemoryObjects(input)} as any);
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
try{
 const full=person('lexical:senior','Donald Trump','Q22686'),junior=person('lexical:junior','Donald Trump Jr.','Q3713655');
 for(let i=0;i<100;i++)store.upsertWorldMemoryObject({canonicalKey:'lexical:article:'+i,kind:'evidence',displayLabel:`Trump synthetic recent headline ${i}`,description:'A separate retained publication, not a person.'});
 const catalog=store.listWorldMemoryObjects({query:'Trump',wordSearch:true,includeExactLabelMatches:true,includeTotal:false,limit:8,policyProfile:'investigative'});
 assert.ok(catalog.exactMatches?.some(row=>row.id===full.id),'indexed entity side lane survives a newer article page');
 assert.ok(catalog.exactMatches?.some(row=>row.id===junior.id)||catalog.exactMatches?.some(row=>row.id===full.id));
 const db=(store as any).db;
 assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_identity_anchors WHERE object_id=? AND scheme='approved_alias' AND value='trump'").get(full.id).n,0,'a lexical surname is never approved as identity authority');

 const response=await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/world-memory/discovery`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:'Trump'})});assert.equal(response.status,200);
 const discovered=await response.json() as any;
 assert.ok(discovered.records.slice(0,2).some((row:any)=>row.id===full.id));assert.ok(discovered.records.slice(0,2).some((row:any)=>row.id===junior.id),'namesake/family candidates stay distinct and ahead of article hits');
 assert.equal(discovered.records.find((row:any)=>row.id===full.id).basis,'entity name or alias');
 assert.notEqual(person('lexical:bare','Trump').id,full.id,'retrieval aliases cannot authorize admission');
 store.upsertWorldMemoryObject({...store.getWorldMemoryObject(full.id)!,displayLabel:'Donald John Trump'});
 assert.ok(store.listWorldMemoryObjects({query:'Trump',includeExactLabelMatches:true,limit:1}).exactMatches?.some(row=>row.id===full.id));
 // Emulate the prior persisted schema by removing only the new lexical backfill marker/terms.
 db.prepare("DELETE FROM intel_world_memory_identity_anchors WHERE scheme='search_alias'").run();db.prepare('DELETE FROM intel_schema_migrations WHERE version=53').run();
 store.close();store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
 assert.ok(store.listWorldMemoryObjects({query:'Trump',includeExactLabelMatches:true,limit:1}).exactMatches?.some(row=>row.id===full.id),'persisted-profile migration rebuilds lexical terms without changing entity IDs');
 assert.equal(store.getWorldMemoryObject(junior.id)!.id,junior.id);
 store.deleteWorldMemoryObject(full.id);
 assert.ok(!store.listWorldMemoryObjects({query:'Trump',includeExactLabelMatches:true,limit:20}).exactMatches?.some(row=>row.id===full.id),'deleted entities do not leak through the lookup side lane');
 console.log('Indexed lexical discovery preserves entity priority, surname ambiguity, identity authority separation, deletion and old-profile restart.');
}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));store.close();fs.rmSync(root,{recursive:true,force:true});delete process.env.GODS_EYE_WORLD_MEMORY_DIR;}
