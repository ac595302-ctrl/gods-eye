import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {addComparisons, groupComparisons} from '../src/features/unified-memory/ui/entities/identityComparisons';
import {objectIdentityCandidates} from '../src/platform/memory/server/identity/objectIdentityCandidates';

// Synthetic identity collisions, one older record and 15 independent decisions.
// An unrelated same-name group must never join these by label.
const companies = Array.from({length: 18}, (_, i) => ({
  id: 'id-' + i, display_label: 'Fixture Holdings', subtype: 'organization',
  created_at: '2026-10-' + String(i + 1).padStart(2, '0'), project_id: i < 16 ? 'a' : 'b',
  aliases_json: '[]', identifiers_json: '{}',
}));
const pairs = objectIdentityCandidates(companies, () => false);
const first = pairs[0];
const combined = addComparisons(pairs,[{...first,id:'other-rule',leftObjectId:first.rightObjectId,rightObjectId:first.leftObjectId}]);
assert.equal(combined.length,16);
assert.deepEqual(groupComparisons(combined).map(group => group.length),[15,1]);
assert.equal(new Set(combined.map(row=>row.rightObjectId)).size,16);

// Same timestamp stresses the complete catalog ordering, including page 2.
// Populate in one transaction using the production FTS and revision triggers.
const dir = mkdtempSync(path.join(os.tmpdir(),'ge-files-pages-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:dir,GODS_EYE_WORLD_MEMORY_DIR:path.join(dir,'world')});
const {IntelRuntimeStore} = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(':memory:');
try {
  const db = (store as any).db;
  db.exec(`WITH RECURSIVE cities(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM cities WHERE n<6000)
    INSERT INTO intel_world_memory_objects(id,canonical_key,kind,subtype,display_label,normalized_label,
      description,created_at,updated_at,review_status,epistemic_class)
    SELECT 'city-'||n,'fixture:'||n,'location','city',printf('City %04d',n),printf('city %04d',n),
      'United States'||CASE WHEN n=5111 THEN ' Estuary' ELSE '' END,
      '2026-12-01','2026-12-02',CASE WHEN n=1 THEN 'rejected' ELSE 'verified' END,'observed_evidence'
    FROM cities`);
  db.prepare("UPDATE intel_world_memory_objects SET deleted_at='2026-12-03' WHERE id='city-0'").run();
  const statements: string[] = [], prepare = db.prepare.bind(db);
  db.prepare = (sql:string) => {statements.push(sql); return prepare(sql);};
  const timings:number[]=[];
  const ids = (query:string,offset=0,policyProfile:'operator-catalog'|'factual-default'='operator-catalog') => {
    const start=performance.now();
    const result=store.listWorldMemoryObjects({query,collection:'places',wordStarts:true,policyProfile,limit:50,offset,includeTotal:false,includeRelations:false});
    timings.push(Math.round(performance.now()-start));
    return result.objects.map(row=>row.id);
  };
  assert.deepEqual(ids('United States'),Array.from({length:50},(_,i)=>'city-'+(i+1)));
  assert.deepEqual(ids('United States',50),Array.from({length:50},(_,i)=>'city-'+(i+51)));
  assert.deepEqual(ids('United States',0,'factual-default'),Array.from({length:50},(_,i)=>'city-'+(i+2)));
  assert.deepEqual(ids('Estuary'),['city-5111']);
  assert.deepEqual(ids('NoSuchMatch'),[]);
  assert.ok(!statements.some(sql=>sql.includes('idx_wm_objects_search_text')), 'no substring rescan for indexed Library word pages');
  assert.ok(statements.some(sql=>sql.includes('idx_world_memory_objects_live_updated')&&sql.includes('o.rowid IN')), 'common phrase checks narrow rowids in chronological order');
  assert.ok(statements.some(sql=>sql.includes('NOT INDEXED')&&sql.includes('o.rowid IN')), 'sparse phrase seeks rowids');
  db.prepare=prepare;
  console.log('Synthetic 6,000-record Library, page 1 / page 2 / factual / sparse / empty (ms)', timings);
  // One country with a distinct live receipt and incoming relation from every city.
  // There is also an extra role on the first receipt. Do not count it twice.
  store.upsertWorldMemoryObject({id:'hub',kind:'location',subtype:'country',displayLabel:'United States',reviewStatus:'verified',epistemicClass:'observed_evidence'});
  db.exec(`UPDATE intel_world_memory_objects SET updated_at='2026-12-04' WHERE id='hub';
    INSERT INTO intel_world_memory_sources(id,title,source_app,source_kind,scope_key,sensitivity,encryption_state,content_hash,created_at,updated_at)
    SELECT 'source-'||id,display_label,'files','app_data','fixture','public','none',id,created_at,updated_at
    FROM intel_world_memory_objects WHERE kind='location' AND id LIKE 'city-%' AND deleted_at IS NULL;
    INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,created_at,updated_at)
    SELECT 'hub',id,'mentions',created_at,updated_at FROM intel_world_memory_sources WHERE id LIKE 'source-city-%';
    INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,created_at,updated_at)
    VALUES('hub','source-city-1','describes','2026-12-01','2026-12-02');
    INSERT INTO intel_world_memory_relations(id,relation_key,source_object_id,target_object_id,relation_type,label,status,created_at,updated_at)
    SELECT 'link-'||id,'linked-'||id,id,'hub','located_in','Located in','verified',created_at,updated_at
    FROM intel_world_memory_objects WHERE id LIKE 'city-%' AND deleted_at IS NULL;`);
  const start=performance.now();
  const page=store.listWorldMemoryObjects({query:'United States',collection:'places',wordStarts:true,limit:50,includeTotal:false,includeRelations:false,policyProfile:'operator-catalog'});
  const selected=performance.now();
  assert.equal(page.objects[0].id,'hub');
  assert.equal(page.objects[0].sourceCount,6000);
  const record=store.readMemoryRecord({id:'hub'})!;
  const detail=performance.now();
  assert.equal(record.sources.length,10);
  assert.equal(record.sourceHasMore,true);
  assert.equal(record.relations.length,30);
  assert.equal(record.relationHasMore,true);
  assert.equal(record.relations[0].id,'link-city-999');
  assert.equal(record.neighbours.length,31);
  const dossier=store.readRecordDossier('hub');
  assert.equal(dossier?.objectId,'hub');
  console.log('6,000 receipts and links, page / inspector / dossier (ms)',[selected-start,detail-selected,performance.now()-detail].map(Math.round));
  db.prepare("UPDATE intel_world_memory_sources SET deleted_at='2026-12-03' WHERE id='source-city-1'").run();
  assert.equal(store.readMemoryRecord({id:'hub'})!.object.sourceCount,5999);
} finally {store.close();rmSync(dir,{recursive:true,force:true});}
