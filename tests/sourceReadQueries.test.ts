import { makeMemoryReadTables } from './helpers/memoryReadFixture';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {readWorldMemorySources,readWorldMemorySourceById} from '../src/platform/memory/server/sources/readSources';
import type {WorldMemorySource} from '../src/types/worldMemory';
const db=new Database(':memory:');
try{
  makeMemoryReadTables(db);
  const insert=db.prepare('INSERT INTO intel_world_memory_sources(id,project_id,source_app,source_kind,scope_key,dataset_id,deleted_at,updated_at) VALUES (?,?,?,?,?,?,?,?)');
  for(const row of [
    ['scoped','project-p','fixture-app','note','scope-a','dataset-a',null,'2026-10-01'],
    ['shared',null,'fixture-app','note','scope-a','dataset-a',null,'2026-10-02'],
    ['other-project','project-q','fixture-app','note','scope-a','dataset-a',null,'2026-10-03'],
    ['other-scope','project-p','fixture-app','note','scope-b','dataset-a',null,'2026-10-04'],
    ['other-dataset','project-p','fixture-app','note','scope-a','dataset-b',null,'2026-10-05'],
    ['deleted','project-p','fixture-app','note','scope-a','dataset-a','2026-10-06','2026-10-06'],
  ])insert.run(...row);
  const reader={db,sourceFromRow:(row:any)=>({...row,id:row.id,deletedAt:row.deleted_at}) as WorldMemorySource};
  const scope={projectId:'project-p',sourceApp:'fixture-app',sourceKind:'note',scopeKey:'scope-a',datasetId:'dataset-a'};
  const list=readWorldMemorySources(reader,{...scope,limit:1});assert.equal(list.total,2);assert.deepEqual(list.sources.map(item=>item.id),['shared']);
  assert.deepEqual(readWorldMemorySources(reader,scope).sources.map(item=>item.id),['shared','scoped']);
  assert.deepEqual(readWorldMemorySources(reader,{...scope,includeDeleted:true}).sources.map(item=>item.id),['deleted','shared','scoped']);
  assert.equal(readWorldMemorySources(reader,{...scope,scopeKey:"scope-a' OR 1=1 --"}).total,0);
  assert.equal(readWorldMemorySourceById(reader,'  deleted  ')?.deletedAt,'2026-10-06','Compatibility detail read remains unscoped and includes a known tombstone');
  assert.equal(readWorldMemorySourceById(reader,'other-project')?.id,'other-project');
  assert.equal(readWorldMemorySourceById(reader,''),null);assert.equal(readWorldMemorySourceById(reader,'missing'),null);
  assert.equal(readWorldMemorySources(reader).total,5);
  db.prepare('UPDATE intel_world_memory_sources SET metadata_json = ? WHERE id = ?')
    .run(JSON.stringify({ linkedSituationAlert: true, parentRecordPins: [] }), 'shared');
  const remaining = readWorldMemorySources(reader, scope);
  assert.equal(remaining.total, 1, 'counts must exclude a situation alert with no accessible parent');
  assert.deepEqual(remaining.sources.map(item=>item.id), ['scoped']);
  console.log('Source reader preserves exact scope/dataset/project-null filters, bounded order/count, parameterized input and unscoped tombstone detail.');
}finally{db.close();}
