import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {auditWorldViewMemory,queryWorldViewSources,sourceMetadataAnchor,worldViewSourceConnections} from '../src/features/world-map/server/memory';
import {classifyArticleTopics,articleTopicKnowledgeSlugs} from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

assert.equal(sourceMetadataAnchor({lat:0,lng:0}).state,'located');
assert.equal(sourceMetadataAnchor({lat:'',lng:0}).state,'invalid');
assert.equal(sourceMetadataAnchor({lat:1,lng:2,latitude:3,longitude:4}).state,'ambiguous');
assert.equal(sourceMetadataAnchor({osintPins:[{data:{lat:1,lng:2}},{data:{lat:3,lng:4}}]}).state,'ambiguous');
assert.equal(sourceMetadataAnchor({lat:0,lng:0,pins:[{metadata:{lat:1,lng:2}}]}).state,'ambiguous');
assert.equal(sourceMetadataAnchor({lat:0,lng:0,locations:[{data:{y:10,x:20}}]}).state,'ambiguous');
assert.equal(sourceMetadataAnchor({publisher:{lat:1,lng:2}}).state,'unlocated','publisher origin is not event placement');
assert.deepEqual(sourceMetadataAnchor({pins:[{data:{lat:0,lng:0}}]}).coordinate,{lat:0,lng:0});
const db=new Database(':memory:');
db.exec(`CREATE TABLE intel_world_memory_sources(id TEXT PRIMARY KEY,title TEXT,source_app TEXT,source_kind TEXT,content_hash TEXT,created_at TEXT,updated_at TEXT,tags_json TEXT,metadata_json TEXT,sensitivity TEXT,quarantine_status TEXT,deleted_at TEXT);
CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY,canonical_key TEXT,kind TEXT,display_label TEXT,review_status TEXT,revision INTEGER,sensitivity TEXT,epistemic_class TEXT,quarantine_status TEXT,deleted_at TEXT,metadata_json TEXT DEFAULT '{}');
CREATE TABLE intel_world_memory_object_sources(object_id TEXT,source_id TEXT,role TEXT);
CREATE TABLE intel_world_memory_relation_sources(relation_id TEXT,source_id TEXT);
CREATE TABLE intel_world_memory_relations(id TEXT PRIMARY KEY,source_object_id TEXT,target_object_id TEXT,relation_type TEXT,status TEXT,revision INTEGER,origin_source_id TEXT,evidence_json TEXT,epistemic_status TEXT,quarantine_status TEXT,deleted_at TEXT);
CREATE TABLE intel_news_articles(id TEXT,current_revision_id TEXT);
CREATE TABLE intel_news_article_revisions(id TEXT,article_id TEXT);
CREATE TABLE intel_news_observations(id TEXT);
CREATE TABLE intel_news_memory_projections(status TEXT,world_memory_source_id TEXT,promotion_batch_id TEXT,promoted_at TEXT);
CREATE TABLE intel_world_memory_promotion_decisions(batch_id TEXT,candidate_type TEXT,canonical_target_id TEXT);
CREATE INDEX idx_intel_world_memory_sources_deleted ON intel_world_memory_sources(deleted_at,updated_at DESC);
CREATE INDEX idx_memory_source_record_binding ON intel_world_memory_sources(id,created_at DESC,quarantine_status) WHERE deleted_at IS NULL;
CREATE INDEX idx_world_memory_relations_source ON intel_world_memory_relations(source_object_id,relation_type);
CREATE INDEX idx_news_projections_source_promotion ON intel_news_memory_projections(world_memory_source_id,status,promoted_at,promotion_batch_id);
CREATE INDEX idx_news_projection_promotion_batch ON intel_news_memory_projections(promotion_batch_id,world_memory_source_id,status,promoted_at);
CREATE INDEX idx_memory_promotion_batch_target ON intel_world_memory_promotion_decisions(batch_id,candidate_type,canonical_target_id);
CREATE INDEX idx_memory_promotion_target ON intel_world_memory_promotion_decisions(canonical_target_id,candidate_type,batch_id);
CREATE VIRTUAL TABLE intel_world_memory_objects_fts USING fts5(display_label,description,aliases_json,tokenize='porter unicode61 remove_diacritics 2');`);
const topics=classifyArticleTopics({title:'OpenAI launches artificial intelligence and machine learning models',snippet:'New artificial intelligence models offer machine learning tools.'});
assert.ok(articleTopicKnowledgeSlugs(topics).length);
const insert=db.prepare('INSERT INTO intel_world_memory_sources VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)');
const seed=(id:string,metadata:any={},sensitivity='public',createdAt=new Date().toISOString(),tags:any=['#AI','ai','direct-rss'])=>insert.run(id,`${id} article 100%`, 'global-feed','feed_item','revision',createdAt,createdAt,JSON.stringify(tags),JSON.stringify(metadata),sensitivity,'clear');
seed('a',{articleTopics:topics,lat:0,lng:0});seed('b',{pins:[{lat:1,lng:2},{lat:3,lng:4}]});seed('c',{lat:null,lng:2});seed('d',{},'restricted');seed('e',{policyEnvelope:{exportPolicy:'prohibited'}});seed('f',{policyEnvelope:{retention:'30_days'}},'public','2020-01-01T00:00:00Z');seed('g',{},'public',undefined,{bad:'shape'});
seed('h',null);seed('i',{policyEnvelope:{retention:'bogus'}});seed('j',{policyEnvelope:{retention:'30_days'}},'public','invalid-time');
seed('k',{policyEnvelope:{exportPolicy:null}});
for(let i=0;i<205;i++)seed(`p${String(i).padStart(3,'0')}`);
const before=db.prepare('SELECT * FROM intel_world_memory_sources ORDER BY id').all();
const page=queryWorldViewSources(db,{limit:100});assert.equal(page.records.length,100);assert.ok(page.next);
const ids=new Set(page.records.map(row=>row.sourceId));let cursor=page.next;
while(cursor){const next=queryWorldViewSources(db,{after:cursor,limit:100});next.records.forEach(row=>ids.add(row.sourceId));cursor=next.next;}
assert.equal(ids.size,209,'all eligible older sources remain discoverable, not just node-backed ones');
for(const id of ['d','e','f','h','i','j','k'])assert.equal(queryWorldViewSources(db,{sourceId:id}).records.length,0);
assert.ok(queryWorldViewSources(db,{sourceId:'a'}).records[0].topics.includes(articleTopicKnowledgeSlugs(topics)[0]));
assert.equal(queryWorldViewSources(db,{q:'100%'}).records.length,100);assert.equal(queryWorldViewSources(db,{q:'not%present'}).records.length,0,'LIKE wildcard text stays literal');
const object=db.prepare("INSERT INTO intel_world_memory_objects VALUES (?, NULL, ?, ?, ?, 1, ?, ?, ?, NULL,'{}')");
for(const [id,sensitivity] of [['one','public'],['two','public'],['private','restricted']]){object.run(id,'entity',id,'unreviewed',sensitivity,'legacy_candidate','clear');db.prepare('INSERT INTO intel_world_memory_object_sources VALUES (?,?,?)').run(id,'a','evidence');}
db.prepare('INSERT INTO intel_world_memory_relations VALUES (?,?,?,?,?,?,?,?,?,?,NULL)').run('allowed','one','two','linked_to','draft',1,'a','[]','provisional','clear');
db.prepare('INSERT INTO intel_world_memory_relations VALUES (?,?,?,?,?,?,?,?,?,?,NULL)').run('restricted-origin','one','two','linked_to','draft',1,'d','[]','provisional','clear');
db.prepare('INSERT INTO intel_world_memory_relations VALUES (?,?,?,?,?,?,?,?,?,?,NULL)').run('restricted-endpoint','one','private','linked_to','draft',1,'a','[]','provisional','clear');
db.prepare('INSERT INTO intel_world_memory_relations VALUES (?,?,?,?,?,?,?,?,?,?,NULL)').run('mixed-private-support','one','two','linked_to','draft',1,'a','[]','provisional','clear');
db.prepare('INSERT INTO intel_world_memory_relation_sources VALUES (?,?)').run('mixed-private-support','d');
db.prepare('INSERT INTO intel_world_memory_relations VALUES (?,?,?,?,?,?,?,?,?,?,NULL)').run('unknown-retention-support','one','two','linked_to','draft',1,'a','[]','provisional','clear');
db.prepare('INSERT INTO intel_world_memory_relation_sources VALUES (?,?)').run('unknown-retention-support','j');
const graph=worldViewSourceConnections(db,'a');assert.deepEqual(graph.objects.map(row=>row.id),['one','two']);assert.deepEqual(graph.relations.map(row=>row.id),['allowed']);
// News keeps its records through the projection it was promoted by, not a membership row (67,122 of 71,363 records with a
// source on the operator store): those are found for a source and by a search of the records' own words.
seed('news-1');object.run('article','event','Strait reopens','unreviewed','public','legacy_candidate','clear');db.prepare("INSERT INTO intel_world_memory_objects_fts(rowid,display_label) SELECT rowid,display_label FROM intel_world_memory_objects WHERE id='article'").run();
db.prepare('INSERT INTO intel_news_memory_projections VALUES (?,?,?,?)').run('projected','news-1','batch-1','2026-01-01');db.prepare('INSERT INTO intel_world_memory_promotion_decisions VALUES (?,?,?)').run('batch-1','object','article');
assert.deepEqual(worldViewSourceConnections(db,'news-1').objects.map(row=>row.id),['article']);
assert.deepEqual(queryWorldViewSources(db,{q:'reopens strait'}).records.map(row=>row.sourceId),['news-1'],'found by its record, though its title does not say it');
// Newest first, and each page goes on from the last.
db.prepare("UPDATE intel_world_memory_sources SET updated_at='2099-01-01T00:00:00Z' WHERE id='p100'").run();
assert.equal(queryWorldViewSources(db,{limit:5}).records[0].sourceId,'p100');
db.prepare("DELETE FROM intel_world_memory_sources WHERE id='news-1'").run();db.prepare("UPDATE intel_world_memory_sources SET updated_at=created_at WHERE id='p100'").run();
const audit=auditWorldViewMemory(db);assert.equal(audit.groups[0].records,209);assert.equal(audit.groups[0].located,1);assert.equal(audit.groups[0].ambiguous,1);assert.equal(audit.groups[0].invalid,1);assert.equal(audit.orphanObjectSources,0);
assert.deepEqual(db.prepare('SELECT * FROM intel_world_memory_sources ORDER BY id').all(),before,'derived repairs never mutate original evidence');db.close();
console.log('World View source paging, canonical topics, private/expired suppression, conservative anchors and non-destructive legacy repair passed.');

assert.equal(sourceMetadataAnchor({x:5,y:8},'geographic').state,'unlocated');
assert.equal(sourceMetadataAnchor({x:5,y:8},'compatibility').state,'located');
assert.equal(sourceMetadataAnchor({location:{lng:5,lat:8},x:15,y:16},'geographic').state,'located');
assert.equal(sourceMetadataAnchor({lat:5,x:8},'geographic').state,'invalid');
assert.deepEqual(sourceMetadataAnchor({geometry:{type:'Point',coordinates:[0,-29]}},'geographic').coordinate,{lat:-29,lng:0});
assert.equal(sourceMetadataAnchor({lat:0,lng:1,geometry:{type:'Point',coordinates:[0,-29]}},'geographic').state,'ambiguous');
