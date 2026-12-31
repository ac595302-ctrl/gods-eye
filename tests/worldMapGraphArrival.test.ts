import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {graphHandoffVerification,type ResolvedGraphHandoff,type MapGraphPin} from '../src/shared/graphHandoff';
import {matchesDisplay} from '../src/shared/matchesDisplayGraph';
import {worldGraphPins} from '../src/platform/memory/server/worldGraphPins';
import type {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {situationSelection,mapChoices} from '../src/features/world-map/ui/situationGraphSelection';

const article={id:'news_article_'+'a'.repeat(24),revision:'news_revision_'+'b'.repeat(24)};
const first:MapGraphPin={objectId:'o0',sourceId:'s0',version:'a'.repeat(64),revision:0,generation:0,
  policy:'approval',changed:'2026-12-26T00:00:00Z',article};
const rows=Array.from({length:61},(_,n)=>({objectId:'o'+n,title:'Same heading',kind:'Report',
  pin:{...first,objectId:'o'+n,sourceId:'s'+n}}));
const all=new Set(rows.map(r=>r.objectId));
assert.equal(situationSelection(rows,all),undefined);
assert.equal(situationSelection(rows,new Set()),undefined);
all.delete('o1');
const request=situationSelection(rows,all)!;
assert.equal(request.records.length,60);
assert.deepEqual(request.relations,[]);
assert.equal(request.records[59].objectId,'o60');
assert.equal(request.records[0].expectedRevision,0);
assert.equal(situationSelection([{...rows[0],pin:undefined}],new Set(['o0'])),undefined);
const g:ResolvedGraphHandoff={version:2,stage:'prepare',origin:'world-map',destination:'neural-map',
  purpose:'display',scope:'investigative',resolvedAt:new Date().toISOString(),expiresAt:null,
  proofDigest:'f'.repeat(64),graphRevision:4,policyFingerprint:'policy',relations:[],
  items:request.records.map(r=>({objectId:r.objectId,mapPin:r.mapPin,revision:r.expectedRevision,title:'Same heading',
    sourceIds:[{sourceId:r.mapPin!.sourceId,version:first.version}],originals:[],location:null,kind:'evidence',
    subtype:null,epistemicClass:'evidence',reviewStatus:'unreviewed'}))};
assert.ok(matchesDisplay(request,g));
assert.equal(matchesDisplay(request,{...g,items:g.items.slice(0,24)}),false);
assert.equal(matchesDisplay(request,{...g,items:g.items.slice().reverse()}),false);
const verification=graphHandoffVerification(g),verified={...g,stage:'verify' as const};
assert.ok(matchesDisplay(verification,verified));
for(const change of [{sourceIds:[]},{mapPin:{...first,generation:1}},{revision:1},{title:null}]){
  assert.equal(matchesDisplay(verification,{...verified,items:[{...g.items[0],...change},...g.items.slice(1)]} as ResolvedGraphHandoff),false);
}
assert.equal(matchesDisplay(verification,{...verified,expiresAt:'2000-01-01T00:00:00Z'}),false);
assert.equal(matchesDisplay(verification,{...verified,proofDigest:'c'.repeat(64)}),false);
const choices=mapChoices({version:1,terms:[],places:{},incomplete:true,
  articles:[],media:[],pin:{objectId:'watch',sourceId:'watch-source',version:first.version},
  graphPins:[first],checked:[{id:article.id,revision:article.revision,recordId:'o0',sourceId:'s0'}]},
  'Watch',new Map([[article.id,'other-edition']]),[],new Map());
assert.equal(choices.length,1);
assert.equal(choices[0].pin,undefined);

const db=new Database(':memory:');
try{
  db.exec(`CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY,revision,deleted_at,quarantine_status,review_status,sensitivity,kind,canonical_key);
    CREATE TABLE intel_world_memory_sources(id TEXT PRIMARY KEY,content_hash,deleted_at,quarantine_status,sensitivity,metadata_json);
    CREATE TABLE intel_world_memory_source_lifecycle(source_id TEXT PRIMARY KEY,state,content_revision,generation,policy_revision,updated_at);
    CREATE TABLE intel_world_memory_object_sources(object_id,source_id);
    CREATE TABLE intel_news_articles(id TEXT PRIMARY KEY,current_revision_id);
    CREATE TABLE intel_news_memory_projections(revision_id,projection_policy,promotion_batch_id,world_memory_source_id,status,promoted_at,review_status);
    CREATE TABLE intel_world_memory_promotion_decisions(batch_id,candidate_type,canonical_target_id);
    CREATE INDEX idx_memory_promotion_batch_target ON intel_world_memory_promotion_decisions(batch_id,candidate_type,canonical_target_id);
    INSERT INTO intel_world_memory_promotion_decisions VALUES('b','object','o0');`);
  db.prepare("INSERT INTO intel_news_articles VALUES(?,?)").run(article.id,article.revision);
  db.prepare("INSERT INTO intel_news_memory_projections VALUES(?,'candidate_only','b','s0','projected',1,NULL)").run(article.revision);
  db.prepare("INSERT INTO intel_world_memory_objects VALUES('o0',0,NULL,'clear','unreviewed','public','evidence',?)").run('upstream:evidence:canonical-news-article:'+article.id);
  db.prepare("INSERT INTO intel_world_memory_sources VALUES('s0',?,NULL,'clear','public',?)").run(first.version,JSON.stringify({canonicalArticleId:article.id,canonicalRevisionId:article.revision}));
  db.prepare("INSERT INTO intel_world_memory_source_lifecycle VALUES('s0','live',?,0,'approval',?)").run(first.version,first.changed);
  const read=()=>worldGraphPins({db} as unknown as IntelRuntimeStore,[first]);
  assert.deepEqual(read(),[first]);
  for(const mutation of ["UPDATE intel_news_articles SET current_revision_id='new'","UPDATE intel_world_memory_objects SET review_status='rejected'",
    "DELETE FROM intel_world_memory_promotion_decisions","UPDATE intel_world_memory_sources SET deleted_at=1",
    "UPDATE intel_world_memory_source_lifecycle SET state='deleted'"]){
    db.exec('BEGIN');db.exec(mutation);assert.deepEqual(read(),[]);db.exec('ROLLBACK');
  }
  db.exec("UPDATE intel_world_memory_source_lifecycle SET generation=2");
  assert.notDeepEqual(read(),[first]);
}finally{db.close();}
