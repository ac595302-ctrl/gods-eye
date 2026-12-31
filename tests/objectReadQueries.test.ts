import { makeMemoryReadTables } from './helpers/memoryReadFixture';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {readWorldMemoryObject,readWorldMemoryObjectsByIds,readWorldMemoryObjectRedirect,resolveReadWorldMemoryObjectIdentity} from '../src/platform/memory/server/identity/readObjects';
import type {WorldMemoryObject} from '../src/types/worldMemory';
const db=new Database(':memory:');
try{
  makeMemoryReadTables(db);
  const insert=db.prepare('INSERT INTO intel_world_memory_objects(id,canonical_key,deleted_at) VALUES(?,?,?)');
  for(let n=0;n<405;n++)insert.run('record-'+n,'key-'+n,null);
  for(const name of ['old','middle','cycle-a','cycle-b','broken','target-deleted'])insert.run(name,'key-'+name,'2026-10-01');
  db.exec("INSERT INTO intel_world_memory_sources(id,deleted_at) VALUES('active-source',NULL),('deleted-source','2026-10-01'); INSERT INTO intel_world_memory_object_sources VALUES('record-1','active-source'),('record-1','deleted-source');");
  const redirect=db.prepare('INSERT INTO intel_world_memory_object_redirects VALUES(?,?,?,?,?,?,?)');
  for(const [from,to] of [['old','middle'],['middle','record-1'],['cycle-a','cycle-b'],['cycle-b','cycle-a'],['broken','missing']])redirect.run(from,'key-'+from,to,'key-'+to,'merge-fixture','2026-10-01','2026-10-01');
  let batches:number[]=[];const reader={db:{prepare(sql:string){const statement=db.prepare(sql);return{get:(...params:any[])=>statement.get(...params),all:(...params:any[])=>{if(sql.includes('WHERE o.id IN'))batches.push(params.length);return statement.all(...params);}};}},objectFromRow:(row:any)=>({id:row.id,canonicalKey:row.canonical_key,sourceCount:row.source_count,deletedAt:row.deleted_at}) as WorldMemoryObject};
  const snapshot=()=>JSON.stringify(db.prepare('SELECT * FROM intel_world_memory_object_redirects ORDER BY source_object_id').all());const before=snapshot();
  assert.equal(readWorldMemoryObject(reader,'old')?.id,'record-1');assert.equal(readWorldMemoryObject(reader,'old')?.sourceCount,1,'Deleted source evidence does not count');
  db.exec("INSERT INTO intel_world_memory_sources(id,deleted_at) VALUES('promoted-source',NULL); INSERT INTO intel_world_memory_promotion_decisions VALUES('object','record-1','batch-one'),('object','record-1','batch-repeat'); INSERT INTO intel_news_memory_projections VALUES('batch-one','promoted-source','projected','2026-10-01'),('batch-repeat','promoted-source','projected','2026-10-01');");
  assert.equal(readWorldMemoryObject(reader,'record-1')?.sourceCount,2,'Independently retained News promotions count their actual source, once across repeated decisions');
  assert.equal(readWorldMemoryObject(reader,'old',true)?.id,'old','Explicit tombstone lookup preserves the requested identity without redirecting');
  assert.equal(readWorldMemoryObject(reader,'target-deleted'),null);assert.equal(readWorldMemoryObject(reader,'target-deleted',true)?.id,'target-deleted');
  assert.equal(readWorldMemoryObject(reader,'missing'),null);assert.equal(readWorldMemoryObject(reader,"record-1' OR 1=1 --"),null);
  assert.deepEqual(readWorldMemoryObjectsByIds(reader,['  record-3  ','old','record-1','middle','missing','','record-3']).map(row=>row.id),['record-3','record-1'],'Trimmed/deduplicated inputs and redirect targets preserve first resolved order');
  assert.deepEqual(readWorldMemoryObjectsByIds(reader,['old','record-1','old'],true).map(row=>row.id),['old','record-1']);
  assert.equal(readWorldMemoryObjectRedirect(reader,{}),null);assert.equal(resolveReadWorldMemoryObjectIdentity(reader,{}),null);
  assert.equal(resolveReadWorldMemoryObjectIdentity(reader,{canonicalKey:'key-old'})?.objectId,'record-1');
  assert.throws(()=>resolveReadWorldMemoryObjectIdentity(reader,{objectId:'record-1',canonicalKey:'key-2'}),/different Unified Memory objects/);
  assert.throws(()=>readWorldMemoryObject(reader,'cycle-a'),/redirect cycle/);assert.throws(()=>readWorldMemoryObject(reader,'broken'),/target is missing/);
  assert.equal(snapshot(),before,'Read resolution must not path-compress existing redirects');
  redirect.run('dead-alias','key-dead-alias','target-deleted','key-target-deleted','merge-fixture','2026-10-01','2026-10-01');
  assert.throws(()=>readWorldMemoryObject(reader,'dead-alias'),/no longer active/);
  // Remove only the test-added row so exact read immutability can be compared.
  db.prepare('DELETE FROM intel_world_memory_object_redirects WHERE source_object_id = ?').run('dead-alias');assert.equal(snapshot(),before);
  redirect.run('ambiguous-id','key-ambiguous-a','record-1','key-1','merge-fixture','2026-10-01','2026-10-01');
  redirect.run('another-id','key-ambiguous-b','record-2','key-2','merge-fixture','2026-10-01','2026-10-01');
  assert.throws(()=>readWorldMemoryObjectRedirect(reader,{objectId:'ambiguous-id',canonicalKey:'key-ambiguous-b'}),/redirects disagree/);
  db.prepare('DELETE FROM intel_world_memory_object_redirects WHERE source_object_id IN (?,?)').run('ambiguous-id','another-id');
  for(let n=0;n<65;n++){insert.run('chain-'+n,'key-chain-'+n,'2026-10-01');const next=n===64?'record-1':'chain-'+(n+1);redirect.run('chain-'+n,'key-chain-'+n,next,next==='record-1'?'key-1':'key-'+next,'merge-fixture','2026-10-01','2026-10-01');}
  assert.equal(readWorldMemoryObject(reader,'chain-1')?.id,'record-1','Initial redirect admission plus 63 further hops stays supported');
  assert.throws(()=>readWorldMemoryObject(reader,'chain-0'),/exceeds the supported depth/,'The existing redirect-depth guard is unchanged');
  db.prepare("DELETE FROM intel_world_memory_object_redirects WHERE source_object_id LIKE 'chain-%'").run();assert.equal(snapshot(),before);
  batches=[];const ids=Array.from({length:405},(_,n)=>'record-'+(404-n));assert.deepEqual(readWorldMemoryObjectsByIds(reader,ids).map(row=>row.id),ids);assert.deepEqual(batches,[400,5],'Existing bounded indexed batches remain unchanged');
  assert.equal(snapshot(),before,'Bulk reads do not rewrite redirects');
  db.prepare('INSERT INTO intel_world_memory_objects(id,canonical_key,metadata_json) VALUES(?,?,?)')
    .run('blocked', 'orphan', JSON.stringify({ linkedSituationAlert: true, parentRecords: [] }));
  assert.equal(readWorldMemoryObject(reader,'blocked'), null);
  assert.deepEqual(readWorldMemoryObjectsByIds(reader,['blocked','record-1'],true).map(row=>row.id), ['record-1'],
    'a tombstone inspection cannot revive an ungrounded situation alert');
  console.log('Object reads preserve redirect/tombstone identity, conflict/cycle/missing-target errors, active-source counts, exact ordering and 400-ID batches without writes.');
}finally{db.close();}
