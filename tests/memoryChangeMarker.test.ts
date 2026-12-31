import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';

// The semantic index's change marker reads indexes only (24 Nov 2026) and still changes on every kind of change the
// indexer must notice: a new source, a new record, an update and a withdrawal. Real schema, isolated store.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-change-marker-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
const db=(store as any).db;
try{
 const port=createCanonicalMemoryPort({db,readRecord:query=>store.readMemoryRecord(query) as any,readOriginal:()=>{throw Error('no original');}});
 const seen=new Set<string>();const step=(what:string)=>{const marker=port.changeMarker!();assert.ok(!seen.has(marker),`${what} changes the marker`);seen.add(marker);};
 step('an empty store');
 const receipt=store.ingestWorldMemoryPacket({id:'marker-source',title:'Marker source',sourceApp:'fixture',sourceKind:'app_data',text:'A source.',sensitivity:'internal'});
 step('a new source');
 const object=store.upsertWorldMemoryObject({id:'marker-object',kind:'evidence',displayLabel:'Marker record',reviewStatus:'verified'},{sourceId:receipt.source.id});
 step('a new record');
 db.prepare("UPDATE intel_world_memory_objects SET display_label='Marker record, revised',updated_at='2999-01-01T00:00:00.000Z' WHERE id=?").run(object.id);
 step('an updated record');
 db.prepare("UPDATE intel_world_memory_sources SET deleted_at='2999-01-02T00:00:00.000Z' WHERE id=?").run(receipt.source.id);
 step('a withdrawn source');
 assert.equal(port.changeMarker!(),[...seen].at(-1),'no change, same marker');
 for(const sql of ['SELECT MAX(rowid) FROM intel_world_memory_objects',"SELECT updated_at FROM intel_world_memory_objects WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1",'SELECT MAX(deleted_at) FROM intel_world_memory_sources'])
  assert.doesNotMatch(db.prepare('EXPLAIN QUERY PLAN '+sql).all().map((row:any)=>row.detail).join(' '),/SCAN (?!.*COVERING INDEX)|TEMP B-TREE/,`${sql} reads an index, not the table`);
 console.log('Change marker: indexed reads only; new sources, new records, updates and withdrawals each change it.');
}finally{store.close?.();fs.rmSync(root,{recursive:true,force:true});}
