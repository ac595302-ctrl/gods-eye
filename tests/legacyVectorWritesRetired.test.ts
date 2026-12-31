import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';

// F-002 tail: with recall retired, nothing reads the 384-d token-hash lane, so
// ingest stops writing it. A vector supplied by a producer has no versioned
// space; it is disclosed on the chunk and never mixed into search. Rows written
// before retirement stay readable and deletable.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-vector-retired-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const databasePath=path.join(root,'workspace.sqlite');
let store=new IntelRuntimeStore(databasePath) as any;
const chunkRows=(sourceId:string)=>store.db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index').all(sourceId) as any[];
try{
  assert.equal(store.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='intel_world_memory_vec_chunks'").get(),undefined,'new profiles never create the retired virtual table');
  assert.equal(store.getWorldMemoryStorageInfo().vector.sqliteVecAvailable,false);
  const plain=store.ingestWorldMemoryPacket({id:'vector-retired-plain',title:'Harbor dredging note',sourceApp:'notes',sourceKind:'manual_packet',text:'Berth 4 closed overnight for dredging.',entities:['Berth 4']});
  for(const row of chunkRows(plain.source.id)){
    assert.equal(row.embedding_method,'none');
    assert.equal(row.embedding_dimensions,0);
    assert.equal(row.embedding_json,'[]');
    assert.equal(row.vector_rowid,null);
  }
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM intel_world_memory_vector_map WHERE source_id=?').get(plain.source.id).n,0,'no sqlite-vec row is written');
  assert.equal(plain.chunks[0].embeddingMethod,'none');

  const supplied=store.ingestWorldMemoryPacket({id:'vector-retired-supplied',title:'Imported bundle passage',sourceApp:'import',sourceKind:'dataset_import',text:'unused',chunks:[{text:'Supplied passage with a provider vector.',embedding:Array.from({length:1536},(_,i)=>Math.sin(i))}]});
  const [row]=chunkRows(supplied.source.id);
  assert.equal(row.embedding_json,'[]','the unversioned provider vector is not stored in a search lane');
  assert.deepEqual(JSON.parse(row.metadata_json).incomingEmbedding,{dimensions:1536,disposition:'not-retained: no versioned embedding space'},'its arrival is disclosed, not silently dropped');
  assert.match(store.decryptWorldMemoryText(row),/Supplied passage/,'the passage text itself is retained for the versioned index');

  // A row written before retirement keeps its recorded method and dimensions.
  store.db.prepare("UPDATE intel_world_memory_chunks SET embedding_method='local_hash_fallback',embedding_dimensions=384,embedding_json='[0.1]' WHERE source_id=?").run(plain.source.id);
  const sqliteVec=createRequire(import.meta.url)('sqlite-vec');
  sqliteVec.load(store.db);
  store.db.exec('CREATE VIRTUAL TABLE intel_world_memory_vec_chunks USING vec0(embedding float[384])');
  const inserted=store.db.prepare('INSERT INTO intel_world_memory_vec_chunks(embedding) VALUES(?)').run(new Float32Array(384));
  const legacyChunk=chunkRows(plain.source.id)[0];
  store.db.prepare('INSERT INTO intel_world_memory_vector_map(vector_rowid,source_id,chunk_id,embedding_dimensions,embedding_method,created_at) VALUES(?,?,?,?,?,?)')
    .run(inserted.lastInsertRowid,plain.source.id,legacyChunk.id,384,'local_hash_fallback',new Date().toISOString());
  store.close();store=new IntelRuntimeStore(databasePath) as any;
  assert.equal(store.getWorldMemoryStorageInfo().vector.sqliteVecAvailable,true,'an old index remains available after restart');
  const legacy=store.readMemoryRecord({id:store.db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id=? LIMIT 1').get(plain.source.id).object_id,sourceId:plain.source.id});
  assert.ok(JSON.stringify(legacy).includes('"embeddingDimensions":384'),'pre-retirement rows still describe their lane');
  assert.equal(store.deleteWorldMemorySource(plain.source.id,{reason:'retirement fixture'}),true,'withdrawal still works with legacy rows present');
  assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM intel_world_memory_vec_chunks').get().count,1,'reversible withdrawal preserves the historical vector until hard deletion');
  assert.equal(store.restoreWorldMemorySource(plain.source.id)?.deletedAt,null);
  assert.equal(store.deleteWorldMemorySource(plain.source.id,{reason:'retirement fixture',hard:true}),true);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM intel_world_memory_vec_chunks').get().count,0,'hard deletion removes the historical vector row');
  console.log('384-d writes retired: new chunks carry no legacy vector; supplied vectors disclosed, not used; legacy rows readable and withdrawable.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
