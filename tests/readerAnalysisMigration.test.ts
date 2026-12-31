import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-reader-migration-'));Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{runIntelRuntimeMigrations}]=await Promise.all([import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/memory/server/intelRuntimeMigrations')]);
const file=path.join(root,'fixture.sqlite'),store=new IntelRuntimeStore(file);
const capture=store.ingestWorldMemoryPacket({id:'v57-recovery-fixture',title:'Migration recovery source',sourceApp:'fixture',sourceKind:'app_data',text:'Original fixture source evidence.'});
store.close();
const db=new Database(file);
try{
 db.exec('DROP TABLE intel_reader_analysis_versions; DELETE FROM intel_schema_migrations WHERE version=56; CREATE TABLE operator_fixture(id TEXT PRIMARY KEY,body BLOB);');db.prepare('INSERT INTO operator_fixture VALUES(?,?)').run('retained',Buffer.from('exact original bytes'));
 const pragma=db.pragma.bind(db);db.pragma=((statement:string,options?:unknown)=>{assert.doesNotMatch(statement,/integrity_check|quick_check/,'an empty-table upgrade must not scan every existing evidence page before startup');return pragma(statement,options as any);})as typeof db.pragma;
 const before=db.prepare('SELECT * FROM operator_fixture').all();const files=fs.readdirSync(root);const result=runIntelRuntimeMigrations(db,file);assert.deepEqual(result.applied,[56]);assert.equal(result.backupPath,null,'empty CREATE-only addition does not duplicate the entire evidence database');assert.deepEqual(db.prepare('SELECT * FROM operator_fixture').all(),before);assert.equal(db.prepare('SELECT count(*) n FROM intel_reader_analysis_versions').get().n,0);assert.equal(fs.readdirSync(root).filter(name=>!files.includes(name)&&name.endsWith('.bak')).length,0);
 assert.deepEqual(runIntelRuntimeMigrations(db,file).applied,[],'restart is idempotent');
 db.exec('DROP TABLE intel_reader_article_analysis; DROP TABLE intel_world_memory_payloads; DELETE FROM intel_schema_migrations WHERE version=57;');
 const enrichment=runIntelRuntimeMigrations(db,file);
 assert.deepEqual(enrichment.applied,[57]);assert.equal(enrichment.backupPath,null);
 assert.deepEqual(db.prepare('SELECT * FROM operator_fixture').all(),before,'article enrichment and payload schema preserve existing exact bytes');
 for(const table of ['intel_reader_article_analysis','intel_world_memory_payloads'])assert.equal((db.prepare('SELECT count(*) n FROM '+table).get()as{n:number}).n,0);
 assert.deepEqual(runIntelRuntimeMigrations(db,file).applied,[],'enrichment upgrade restart is idempotent');
 // Partial ledger recovery: the schema and exact original already exist, but
 // the v57 receipt/index needs repair. Replaying DDL must preserve those bytes.
 const body='Exact retained payload: café\nsecond line';
 db.prepare('INSERT INTO intel_world_memory_payloads(payload_id,source_id,namespace,sha256,byte_size,content_text,created_at) VALUES(?,?,?,?,?,?,?)')
  .run('retained-payload',capture.source.id,'fixture-original',createHash('sha256').update(body).digest('hex'),Buffer.byteLength(body),body,'2026-10-26T00:00:00.000Z');
 const retainedBefore=db.prepare('SELECT * FROM intel_world_memory_payloads').all();
 db.exec('DELETE FROM intel_schema_migrations WHERE version=57; DROP INDEX idx_reader_article_analysis_cache;');
 assert.deepEqual(runIntelRuntimeMigrations(db,file).applied,[57]);
 assert.deepEqual(db.prepare('SELECT * FROM intel_world_memory_payloads').all(),retainedBefore,'v57 replay preserves every retained payload field');
 assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='idx_reader_article_analysis_cache'").get(),'missing index is repaired without replacing tables');
 assert.deepEqual(runIntelRuntimeMigrations(db,file).applied,[]);
 const restoredPath=path.join(root,'isolated-restore.sqlite');
 await db.backup(restoredPath);
 const restoredStore=new IntelRuntimeStore(restoredPath);restoredStore.close();
 const restored=new Database(restoredPath,{readonly:true});
 try{
  assert.equal(restored.pragma('integrity_check',{simple:true}),'ok');
  assert.deepEqual(restored.prepare('SELECT * FROM intel_world_memory_payloads').all(),retainedBefore,'isolated snapshot restore preserves exact original payloads');
 }finally{restored.close();}
 console.log('Reader migrations 56/57: additive schemas preserve existing bytes, avoid whole-store scans/duplication and replay idempotently. Legacy/data-changing migrations retain their backup policy.');
}finally{db.close();fs.rmSync(root,{recursive:true,force:true});}
