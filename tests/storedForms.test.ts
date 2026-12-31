import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';

// The small forms of stored rows (docs/MEMORY_STORAGE.md): packed JSON, sources without copies of their observations, and
// starting confidences on their records. Everything the store returns is compared with what it returned before.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-stored-forms-'));
process.env.GODS_EYE_DATA_DIR = folder;
process.env.GODS_EYE_PACK_REVISIONS = '1';
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(folder, 'world-memory');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { COLD_COLUMNS, coldJson, migrateColdJson, shapeDictionary } = await import('../src/platform/memory/server/storage/coldJson');
const { trimSourceMetadata, trimSourceObservationCopies } = await import('../src/platform/memory/server/storage/sourceObservationCopies');
const { foldStartingConfidence } = await import('../src/platform/memory/server/storage/foldStartingConfidence');
const { runMemoryStorageMaintenance } = await import('../src/platform/memory/server/storage/storageMaintenance');
const file = path.join(folder, 'runtime.sqlite');
let store = new IntelRuntimeStore(file), db = (store as any).db as Database.Database;
const one = (sql: string, ...values: unknown[]) => db.prepare(sql).get(...values) as any;
const all = (sql: string, ...values: unknown[]) => db.prepare(sql).all(...values) as any[];

// 1. News, records and relations.
const PUBLISHERS = ['North Wire', 'Harbour Post', 'Valley Times', 'Coast Daily'];
const news = (n: number, extra: Record<string, unknown> = {}) => store.ingestCanonicalNewsObservation({
  provider: 'global-feed', producerId: `global-feed:${n % 3}`, externalId: `item-${n}`, url: `https://news${n % 7}.example.com/story-${n}`, title: `Report number ${n} about the ${['harbour', 'railway', 'market', 'storm'][n % 4]} plan`,
  summary: `Summary of report ${n}.`, content: `Body of report ${n}.`, publisher: PUBLISHERS[n % 4], publishedAt: '2026-11-20T12:00:00.000Z', topic: 'world', storyKey: `story-${n}`,
  metadata: { surface: 'global-feed', category: 'world', biasRating: 'center', sourceRatingBasis: 'publisher', feedScopeTags: ['world', 'top'], tags: ['economy', 'transport'], secretNote: `only-in-${n}-${'x'.repeat(40)}`, sourceUrl: `https://news${n % 7}.example.com/story-${n}`, ...extra },
} as any);
for (let n = 0; n < 320; n++) news(n);
const objects = Array.from({ length: 260 }, (_, n) => store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: `Works ${n}`, canonicalKey: `entity:works-${n}`, confidence: 0.3 + (n % 7) / 10 } as any));
const relations = objects.slice(1).map((object, n) => store.upsertWorldMemoryRelation({ sourceObjectId: object.id, targetObjectId: objects[0].id, relationType: n % 2 ? 'supplies' : 'owns', confidence: 0.4 + (n % 5) / 10 } as any));

/** Everything that reads the changed columns, as the app sees it. */
const view = () => JSON.stringify({
  articles: store.listCanonicalNewsArticles({ limit: 400 }).articles,
  references: store.resolveCanonicalFeedReferences(all('SELECT id FROM intel_news_articles ORDER BY id LIMIT 60').map(row => ({ id: row.id, url: '' }))),
  places: store.readCanonicalNewsPlacePage({ limit: 400 }).revisions, missingPlaces: store.readCanonicalNewsPlacePage({ limit: 400, onlyMissing: true }).revisions.length,
  onePlace: store.readCanonicalNewsRevisionPlace(one('SELECT id FROM intel_news_article_revisions ORDER BY id LIMIT 1').id),
  topics: store.readerAnalysisSources({ topics: ['world'], limit: 20 } as any), queue: store.getCanonicalNewsProjectionQueue({ query: 'Harbour', status: 'pending', limit: 20 } as any),
  observations: all('SELECT * FROM intel_news_observations ORDER BY id').map(row => (store as any).canonicalNewsObservationFromRow(row)),
  objects: objects.map(object => (store as any).worldObjectFromRow(one('SELECT * FROM intel_world_memory_objects WHERE id=?', object.id))),
  relations: relations.map(relation => (store as any).worldRelationFromRow(one('SELECT * FROM intel_world_memory_relations WHERE id=?', relation.id))),
  scores: objects.slice(0, 40).map(object => store.getWorldMemoryConfidenceScorecard('object', object.id)),
});
const before = view();

// 2. Packing: the same values, smaller; every value reads back as its exact text.
const plain = Object.fromEntries(COLD_COLUMNS.map(({ table, column }) => [table, all(`SELECT rowid, ${column} value FROM ${table} ORDER BY rowid`)]));
const first = await migrateColdJson(db, { pauseMs: 0, minimumSamples: 100, sliceRows: 33 });
assert.equal(first.complete, true);
assert.ok(first.converted > 900, String(first.converted));
assert.ok(first.storedBytes < first.plainBytes * 0.5, `${first.plainBytes} -> ${first.storedBytes}`);
for (const { table, column } of COLD_COLUMNS) {
  const now = all(`SELECT rowid, ${column} value FROM ${table} ORDER BY rowid`);
  assert.deepEqual(now.map(row => [row.rowid, coldJson(db).text(row.value)]), plain[table].map(row => [row.rowid, row.value]), table);
}
assert.equal(view(), before, 'readers see what they saw');
assert.equal((await migrateColdJson(db, { pauseMs: 0, minimumSamples: 100 })).converted, 0, 'a second run has nothing to do');
// The dictionary holds shared text only: nothing that one record alone says.
for (const { bytes } of all('SELECT bytes FROM memory_codec_dictionaries')) {
  assert.ok(!bytes.includes('only-in-'));
  assert.ok(!bytes.includes('story-17'));
}
assert.ok(all('SELECT bytes FROM memory_codec_dictionaries').some(row => row.bytes.includes('feedScopeTags')));
assert.ok(shapeDictionary(Array.from({ length: 3 }, () => '{"a":"rare","b":["rare","rare"]}')).toString().includes('"a":""'), 'text of fewer than twenty records stays out');

// New values are packed as they are written, and an update of a packed one keeps its other fields.
const added = news(500);
assert.equal(typeof one('SELECT metadata_json value FROM intel_news_observations WHERE id=?', added.observation.id).value, 'object');
assert.equal((added.observation.metadata as any).secretNote, `only-in-500-${'x'.repeat(40)}`);
const again = news(3, { category: 'world' });
assert.equal(again.created.observation, false);
assert.equal((again.observation.metadata as any).feedScopeTags.length, 2);
const other = store.ingestCanonicalNewsObservation({ provider: 'flash-wire', producerId: 'flash-wire:news', externalId: 'f-3', url: 'https://news3.example.com/story-3', title: 'Report number 3 about the storm plan', summary: 'Summary of report 3.', content: 'A longer body of report 3.', publisher: PUBLISHERS[3], publishedAt: '2026-11-20T12:00:00.000Z', topic: 'world', storyKey: 'story-3', metadata: { surface: 'flash-wire', newField: 1 } } as any);
assert.equal((other.article.metadata as any).newField, 1, 'a later observation adds its fields');
assert.equal((other.article.metadata as any).secretNote, `only-in-3-${'x'.repeat(40)}`, 'and keeps the earlier ones');
const scored = store.getWorldMemoryConfidenceScorecard('object', objects[5].id).scorecard;
(store as any).recalculateWorldMemoryConfidence('object', objects[5].id);
assert.deepEqual({ ...store.getWorldMemoryConfidenceScorecard('object', objects[5].id).scorecard, computedAt: '' }, { ...scored, computedAt: '' });

// A merge journal holds text, and its reversal still compares and restores.
const left = store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Delta Port', canonicalKey: 'entity:delta-port', confidence: 0.6 } as any);
const right = store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Delta Port Authority', canonicalKey: 'entity:delta-port-authority', confidence: 0.3 } as any);
store.upsertWorldMemoryRelation({ sourceObjectId: right.id, targetObjectId: objects[0].id, relationType: 'neighbours', confidence: 0.5 } as any);
assert.equal(typeof one('SELECT confidence_scorecard_json value FROM intel_world_memory_objects WHERE id=?', left.id).value, 'object');
const merge = store.mergeWorldMemoryObjects({ primaryObjectId: left.id, secondaryObjectId: right.id, actor: 'test', reason: 'same body' } as any) as any;
const journal = one('SELECT before_json FROM intel_world_memory_merge_corrections ORDER BY rowid DESC LIMIT 1').before_json as string;
assert.ok(!journal.includes('"type":"Buffer"'));

// 3. Legacy starting confidences: put some in the ledger as an earlier build wrote them.
for (const object of objects.slice(0, 120)) (store as any).keepStartingConfidenceInLedger('object', object.id);
for (const relation of relations.slice(0, 120)) (store as any).keepStartingConfidenceInLedger('relation', relation.id);
store.ingestWorldMemoryPacket({ id: 'wm_src_1', title: 'A source', sourceApp: 'global-feed', sourceKind: 'feed_item', text: 'Works 3 is named.', metadata: {} } as any);
const LEDGER = 'intel_world_memory_confidence_contributions', GROUPS = 'intel_world_memory_source_dependency_groups', size = (table: string) => Number(one(`SELECT COUNT(*) n FROM ${table}`).n);
// Not plain: another weight, a withdrawn one, and one whose group is shared.
db.prepare(`UPDATE ${LEDGER} SET weight = 0.5 WHERE target_id = ?`).run(objects[1].id);
db.prepare(`UPDATE ${LEDGER} SET is_active = 0 WHERE target_id = ?`).run(objects[2].id);
const shared = one(`SELECT dependency_group_id id FROM ${LEDGER} WHERE target_id = ?`, objects[3].id).id;
db.prepare(`UPDATE ${LEDGER} SET dependency_group_id = ? WHERE target_id = ?`).run(shared, objects[4].id);
const contributions = () => JSON.stringify([...objects, ...relations].map((record, n) => store.listWorldMemoryConfidenceContributions(n < objects.length ? 'object' : 'relation', record.id)
  .map(({ id: _id, createdAt: _created, updatedAt: _updated, ...rest }) => Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)))));
const ledgerBefore = contributions(), rowsBefore = size(LEDGER), groupsBefore = size(GROUPS);
const fold = foldStartingConfidence(db, { rows: 37 });
assert.equal(contributions(), ledgerBefore, 'every record has the contributions it had');
assert.equal(fold.read, fold.folded + fold.kept);
assert.equal(size(LEDGER), rowsBefore - fold.folded);
assert.equal(size(GROUPS), groupsBefore - fold.folded);
assert.ok(fold.folded >= 235, JSON.stringify(fold));
for (const object of objects.slice(1, 5)) assert.equal(Number(one(`SELECT COUNT(*) n FROM ${LEDGER} WHERE target_id = ?`, object.id).n), 1, 'what is not plain stays');
assert.equal(foldStartingConfidence(db).folded, 0);
assert.deepEqual(all("SELECT name FROM sqlite_schema WHERE name = 'fold_dependency_group'"), [], 'its own index goes when it ends');
assert.deepEqual(all('PRAGMA foreign_key_check'), []);
// The merge made before the fold is undone as if nothing had moved.
store.reverseWorldMemoryMerge(merge.mergeId || merge.id || one('SELECT merge_id id FROM intel_world_memory_merge_corrections').id, { actor: 'test', reason: 'two bodies' });
assert.equal(one('SELECT deleted_at at FROM intel_world_memory_objects WHERE id=?', right.id).at, null, 'the second body is back');

// 4. Copies of observations inside a source.
const observation = other.observation;
const legacy = { title: 'x', canonicalObservationIds: [observation.id], observations: [{ id: observation.id, provider: 'flash-wire', observedAt: 'now', metadata: { category: 'world', articleTopics: { a: 1 } } }, { id: 'not-kept', provider: 'old', metadata: { articleTopics: { b: 2 } } }], articleTopics: { a: 1 } };
assert.deepEqual(JSON.parse(trimSourceMetadata(JSON.stringify(legacy), id => id === observation.id)!), { ...legacy, observations: [{ id: observation.id, provider: 'flash-wire', observedAt: 'now', metadata: { category: 'world' } }, legacy.observations[1]] }, 'only a copy whose own row exists goes');
assert.equal(trimSourceMetadata('{"observations":[{"id":"a","metadata":{"category":"world"}}]}', () => true), null);
assert.equal(trimSourceMetadata('{"note":1}', () => true), null);
const sourceId = one('SELECT id FROM intel_world_memory_sources LIMIT 1')?.id;
assert.ok(sourceId);
const kept = one('SELECT content_hash, updated_at FROM intel_world_memory_sources WHERE id=?', sourceId);
db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(JSON.stringify(legacy), sourceId);
const trimmed = await trimSourceObservationCopies(db, { pauseMs: 0, sliceRows: 3 });
assert.deepEqual([trimmed.complete, trimmed.trimmed], [true, 1]);
assert.deepEqual(one('SELECT content_hash, updated_at FROM intel_world_memory_sources WHERE id=?', sourceId), kept, 'its content hash and time stay, so nothing is indexed again');

// 5. The whole maintenance pass, then a restart.
const run = await runMemoryStorageMaintenance(db);
assert.ok(run.sourceCopies !== 'skipped' && run.sourceCopies.complete && run.coldJson !== 'skipped' && run.coldJson.complete);
assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
store.close?.();
store = new IntelRuntimeStore(file); db = (store as any).db;
assert.equal((store.ingestCanonicalNewsObservation({ provider: 'global-feed', producerId: 'global-feed:0', externalId: 'item-9', url: 'https://news2.example.com/story-9', title: 'Report number 9 about the railway plan', summary: 'Summary of report 9.', content: 'Body of report 9.', publisher: PUBLISHERS[1], publishedAt: '2026-11-20T12:00:00.000Z', topic: 'world', storyKey: 'story-9', metadata: {} } as any).observation.metadata as any).secretNote, `only-in-9-${'x'.repeat(40)}`, 'after a restart the dictionary is read from the store');
console.log(`Stored forms tests passed (${first.converted} values, ${first.plainBytes} -> ${first.storedBytes} bytes; ${fold.folded} pairs folded).`);
process.exit(0);
