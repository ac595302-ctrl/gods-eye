import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import {createDecipheriv} from 'node:crypto';
import {exportMemoryArchive,restoreMemoryArchive} from '../src/platform/memory/server/memoryArchive';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-memory-recovery-test-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const dbPath=path.join(root,'source.sqlite'),store=new IntelRuntimeStore(dbPath);
try{
 const news=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'archive-fixture',url:'https://example.com/archive',title:'Recovery fixture',summary:'Retained evidence across the canonical stream.',publisher:'Fixture',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(news.projection.id,{decision:'approve',reason:'Archive test.'});store.promoteCanonicalNewsProjection(news.projection.id,{reason:'Archive test.'});
 const original=store.readerAnalysisSources({revisionId:news.revision.id})[0];const before=store.readMemoryRecord({id:original.articleObjectId});assert.ok(before);
 const structured={text:'Exact   source spacing\nSecond line.',values:[false,null,0,1.25]};store.retainStructuredMemoryPayload(original.sourceId,'recovery-fixture',structured);
 const directory=path.join(root,'export');await mkdir(directory);
 const key=store.worldMemoryRecallReaderContext().key!;const passphrase='Test-only recovery phrase – never used for operator data';
 for(const [label,memoryKey]of [['missing',null],['unrelated',Buffer.alloc(32,7).toString('base64')]]as const){const invalid=path.join(root,label);await mkdir(invalid);await assert.rejects(exportMemoryArchive({databasePath:dbPath,directory:invalid,passphrase,memoryKey}),'a SQLite copy with an unusable Memory key cannot be accepted');}
 const receipt=await exportMemoryArchive({databasePath:dbPath,directory,passphrase,memoryKey:key.toString('base64')});assert.ok(receipt.bytes>0);
 const archive=path.join(directory,'memory.gememory'),bytes=await readFile(archive);assert.equal(bytes.includes(Buffer.from('Recovery fixture')),false);assert.equal(bytes.includes(Buffer.from(key.toString('base64'))),false,'recovery key is inside authenticated encryption');
 await assert.rejects(restoreMemoryArchive({archive,directory:path.join(root,'wrong-key'),passphrase:'Incorrect recovery phrase'}));
 const corrupt=path.join(root,'corrupt.gememory');const changed=Buffer.from(bytes);changed[Math.floor(changed.length/2)]^=1;await writeFile(corrupt,changed);await assert.rejects(restoreMemoryArchive({archive:corrupt,directory:path.join(root,'corrupt-output'),passphrase}));
 const truncated=path.join(root,'truncated.gememory');await writeFile(truncated,bytes.subarray(0,bytes.length-10));await assert.rejects(restoreMemoryArchive({archive:truncated,directory:path.join(root,'truncated-output'),passphrase}));
 const recovered=await restoreMemoryArchive({archive,directory:path.join(root,'restored'),passphrase});assert.equal(recovered.activation,'Not activated. Live operator profile unchanged.');assert.equal((await readFile(path.join(recovered.worldMemoryRoot,'.world-memory-key'),'utf8')),key.toString('base64'));
 const a=new Database(dbPath,{readonly:true}),b=new Database(recovered.databasePath,{readonly:true});try{
  const row=b.prepare('SELECT * FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(original.sourceId,'recovery-fixture')as any;
  const recoveredKey=Buffer.from(await readFile(path.join(recovered.worldMemoryRoot,'.world-memory-key'),'utf8'),'base64');
  const decipher=createDecipheriv('aes-256-gcm',recoveredKey,Buffer.from(row.content_iv,'base64'));decipher.setAuthTag(Buffer.from(row.content_tag,'base64'));
  assert.deepEqual(JSON.parse(Buffer.concat([decipher.update(Buffer.from(row.content_ciphertext,'base64')),decipher.final()]).toString('utf8')),structured,'independent decryption of restored exact structured original');recoveredKey.fill(0);
  const tables=(a.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'intel_world_memory_vec_chunks%' AND name NOT LIKE '%_fts%' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()as Array<{name:string}>).map(row=>row.name);
  // A WITHOUT ROWID table (derived counts, the hierarchy closure) has no rowid: order it by every column instead.
  const order=(table:string)=>{const sql=String((a.prepare("SELECT sql FROM sqlite_master WHERE name=?").get(table)as any)?.sql||'');if(!/WITHOUT\s+ROWID/i.test(sql))return 'rowid';return (a.prepare('SELECT name FROM pragma_table_info(?)').all(table)as Array<{name:string}>).map((_,index)=>String(index+1)).join(',');};
  for(const table of tables)assert.deepEqual(b.prepare('SELECT * FROM "'+table+'" ORDER BY '+order(table)).all(),a.prepare('SELECT * FROM "'+table+'" ORDER BY '+order(table)).all(),table+' round trips all rows');
 }finally{a.close();b.close();}
 assert.equal((await stat(recovered.databasePath)).mode&0o777,0o600);
 await assert.rejects(restoreMemoryArchive({archive,directory:path.join(root,'restored'),passphrase}),'never overwrite an existing recovery');
 assert.equal(store.readMemoryRecord({id:original.articleObjectId})?.object.id,before.object.id,'live writer stays untouched');
 console.log('Memory recovery: consistent full database, protected recovery key, row-for-row restore, integrity, corruption/wrong-key/truncation rejection, private permissions and no live overwrite passed.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
