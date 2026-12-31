import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// F-009: News relations keep their origin only in metadata.originSourceId by design (a
// receipt would withdraw them with the article). In the closed operator backup, 19,997 of
// 20,459 live relations have that shape, and the relation provenance union ignored it, so any
// source/app-scoped read dropped them. This fixture uses the same shape: no origin column, no
// receipt, no promotion decision.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-relation-origin-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'relation-origin-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
try {
  const article = store.ingestWorldMemoryPacket({ id: 'wm_news_fixture_article', title: 'Synthetic harbor article', sourceApp: 'global-feed', sourceKind: 'news', scopeKey: 'fixture', text: 'Synthetic harbor reporting.', sensitivity: 'public' }, { materializeCanonical: false }).source;
  const other = store.ingestWorldMemoryPacket({ id: 'wm_news_fixture_other', title: 'Unrelated article', sourceApp: 'global-feed', sourceKind: 'news', scopeKey: 'fixture', text: 'Unrelated reporting.', sensitivity: 'public' }, { materializeCanonical: false }).source;
  const evidence = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:article', kind: 'evidence', displayLabel: 'Synthetic harbor article' }, { sourceId: article.id });
  const topic = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:topic', kind: 'entity', subtype: 'topic', displayLabel: 'Harbors' }, { sourceId: article.id });
  const relation = store.upsertWorldMemoryRelation({ sourceObjectId: evidence.id, targetObjectId: topic.id, relationType: 'tagged_with', metadata: { originSourceId: article.id, automaticPolicyId: 'canonical-news-auto-project-v1' } });
  const row = store.db.prepare('SELECT origin_source_id FROM intel_world_memory_relations WHERE id=?').get(relation.id);
  assert.equal(row.origin_source_id, null, 'fixture matches the operator shape: no origin column');
  assert.equal(store.db.prepare('SELECT count(*) n FROM intel_world_memory_relation_sources WHERE relation_id=?').get(relation.id).n, 0, 'and no receipt');

  const scoped = (sourceId: string) => store.listWorldMemoryRelations({ objectIds: [evidence.id], provenance: { sourceId }, limit: 50, includeTotal: false, policyProfile: 'investigative' }).relations.map((item: any) => item.id);
  assert.deepEqual(scoped(article.id), [relation.id], 'a source-scoped read keeps the relation attributed in metadata');
  assert.deepEqual(scoped(other.id), [], 'an unrelated source scope still excludes it');
  const graph = store.listWorldMemoryObjects({ provenance: { sourceId: article.id }, includeRelations: true, graphProjection: true, limit: 50, includeTotal: false, policyProfile: 'investigative' });
  assert.ok(graph.relations.some((item: any) => item.id === relation.id), 'the scoped graph projection keeps the topic link');

  // Shared endpoints do not bring in another source's link, even with no provenance controls.
  const secondLink = store.upsertWorldMemoryRelation({ sourceObjectId: evidence.id, targetObjectId: topic.id, relationType: 'other_subject', metadata: { originSourceId: other.id } });
  const links = (cloud: boolean, sourceIds?: string[]) => store.listWorldMemoryObjects({
    objectIds:[evidence.id], limit: 20, includeRelations: true, policyProfile:'investigative', sourceIds,
    ...(cloud ? {modelUse:'cloud'} : {}),
  }).relations.map((item:any) => item.id);
  assert.ok(links(true).includes(secondLink.id));
  const priorSource=store.db.prepare('SELECT source_app,scope_key,metadata_json FROM intel_world_memory_sources WHERE id=?').get(other.id);
  store.db.prepare(`UPDATE intel_world_memory_sources SET source_app='global-feed',scope_key='sports-desk',
    metadata_json=json_set(metadata_json,'$.policyEnvelope.allowedApplications',json('["global-feed"]')) WHERE id=?`).run(other.id);
  assert.ok(!links(true).includes(secondLink.id),'a separately owned edge needs its own destination grant');
  assert.ok(links(false).includes(secondLink.id));
  store.db.prepare('UPDATE intel_world_memory_sources SET source_app=?,scope_key=?,metadata_json=? WHERE id=?')
    .run(priorSource.source_app,priorSource.scope_key,priorSource.metadata_json,other.id);
  const alter=store.db.prepare("UPDATE intel_world_memory_sources SET quarantine_status=? WHERE id=?");
  alter.run('quarantined',other.id);
  assert.ok(!links(true).includes(secondLink.id),'quarantined support cannot release an assertion');
  alter.run('clear',other.id);
  const restore=store.db.prepare("UPDATE intel_world_memory_relations SET metadata_json=json_set(metadata_json,'$.originSourceId',?) WHERE id=?");
  restore.run('unavailable-proof',secondLink.id);
  assert.ok(!links(true).includes(secondLink.id),'an unresolved exact source fails closed');
  restore.run(other.id,secondLink.id);
  const key=store.db.prepare('SELECT relation_key FROM intel_world_memory_relations WHERE id=?').get(secondLink.id).relation_key;
  const setKey=store.db.prepare('UPDATE intel_world_memory_relations SET relation_key=? WHERE id=?');
  setKey.run('operator-link:fixture',secondLink.id);
  assert.ok(!links(true).includes(secondLink.id),'operator links have no implicit model grant');
  assert.ok(links(false).includes(secondLink.id));
  setKey.run(key,secondLink.id);
  assert.deepEqual(links(true, [article.id]), [relation.id]);
  assert.deepEqual(links(false, [article.id]), [relation.id]);
  store.db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.modelProcessing','prohibited') WHERE id=?").run(other.id);
  assert.ok(links(false).includes(secondLink.id));
  assert.deepEqual(links(true), [relation.id], 'ineligible evidence stays out of the model even when both objects are public');
  // The investigation entity-evidence read follows the same attribution: a News topic
  // scopes the articles tagged with it.
  store.db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.url','https://synthetic.example.test/harbor') WHERE id=?").run(article.id);
  // Operator shape: News evidence and topic objects have no source membership (7,661 and 71
  // of them in the backup), so only the relation's metadata origin attributes the article.
  const bareEvidence = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:bare-article', kind: 'evidence', displayLabel: 'Bare article record' });
  const bareTopic = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:bare-topic', kind: 'entity', subtype: 'topic', displayLabel: 'Ports' });
  store.upsertWorldMemoryRelation({ sourceObjectId: bareEvidence.id, targetObjectId: bareTopic.id, relationType: 'tagged_with', metadata: { originSourceId: article.id } });
  assert.equal(store.db.prepare('SELECT count(*) n FROM intel_world_memory_object_sources WHERE object_id IN (?,?)').get(bareEvidence.id, bareTopic.id).n, 0);
  const topicEvidence = store.readWorldMemoryEntityEvidence([bareTopic.id]).entities[0];
  assert.deepEqual(topicEvidence.urls, ['https://synthetic.example.test/harbor'], 'a News topic scopes its tagged article');
  assert.equal(topicEvidence.sourceCount, 1);

  store.deleteWorldMemorySource(article.id, { reason: 'operator_revoked' });
  assert.deepEqual(store.readWorldMemoryEntityEvidence([bareTopic.id]).entities[0].urls, [], 'a withdrawn article no longer scopes the topic');
  assert.ok(store.getWorldMemoryRelation(relation.id), 'by design the relation is not withdrawn with the article');
  assert.deepEqual(scoped(article.id), [], 'but a withdrawn source no longer scopes it');
  console.log('Relation provenance includes the metadata origin News relations keep by design.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
