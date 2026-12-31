import assert from 'node:assert/strict';
import express from 'express';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sharedReason } from '../src/shared/sharedSubjects';

/** "Related in Memory" beside an article (22 Dec 2026): only records about the same event, people, organizations, places
 * or topics, by the links Memory keeps, each with that reason. Synthetic publications in a disposable profile. */
const root = await mkdtemp(path.join(os.tmpdir(), 'godseye-related-records-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
const { readRelatedRecords, relatedRecordObjects, sameTitle } = await import('../src/platform/memory/server/relatedRecords');
const { MemoryAdapterSettingsStore, registerMemoryAdapterRoutes } = await import('../src/platform/memory/server/adapter/memoryAdapterRoutes');
const memory = new IntelRuntimeStore(path.join(root, 'memory.sqlite')), db = (memory as unknown as { db: import('better-sqlite3').Database }).db;
const settings = new MemoryAdapterSettingsStore(path.join(root, 'memory.sqlite')), reads = new WorldMemoryReadService(memory);
try {
  const admit = (slug: string, title: string) => {
    const result = memory.ingestCanonicalNewsObservation({ provider: 'Fixture Wire', producerId: 'related-' + slug, url: `https://example.test/${slug}`, title, summary: `${title}.`, content: `${title}. Synthetic report text.`, publisher: 'Fixture News', publishedAt: '2026-12-20T10:00:00.000Z', observedAt: '2026-12-20T10:05:00.000Z', sensitivity: 'public' } as any);
    memory.reviewCanonicalNewsProjection(result.projection.id, { decision: 'approve', reason: 'Synthetic receipts.' });
    memory.promoteCanonicalNewsProjection(result.projection.id, { reason: 'Synthetic receipts.' });
    const object = db.prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key = ?').get(`upstream:evidence:canonical-news-article:${result.article.id.toLowerCase()}`) as { id: string };
    return { articleId: result.article.id, id: object.id };
  };
  const entity = (label: string, kind: 'entity' | 'event' | 'location', subtype: string) => memory.upsertWorldMemoryObject({ kind, subtype, displayLabel: label, reviewStatus: 'unreviewed', sensitivity: 'internal' } as any).id as string;
  const link = (from: string, to: string, relationType: string, status = 'draft') => memory.upsertWorldMemoryRelation({ sourceObjectId: from, targetObjectId: to, relationType, label: relationType, status } as any);
  const open = admit('oil', 'Harbor council takes control of the oil terminal for the winter'), copy = admit('oil-copy', 'Harbor council takes control of the oil terminal for the winter - Fixture Wire');
  const strike = admit('strike', 'Dana Reyes answers questions about the terminal'), port = admit('port', 'New cranes arrive at Port Fixture'), release = admit('release', 'A small company releases an operating system'), rejectedOne = admit('rejected', 'Report with a rejected link');
  const person = entity('Dana Reyes', 'entity', 'person'), second = entity('Ann Lee', 'entity', 'person'), place = entity('Port Fixture', 'location', 'article-place'), country = entity('Large Country', 'location', 'article-place'), software = entity('software', 'entity', 'topic'), company = entity('Rejected Co', 'entity', 'organization');
  for (const article of [open, copy, strike]) { link(article.id, person, 'mentions'); link(article.id, second, 'mentions'); }
  link(open.id, place, 'tagged_with'); link(port.id, place, 'tagged_with'); link(release.id, software, 'tagged_with');
  link(open.id, company, 'mentions'); link(rejectedOne.id, company, 'mentions', 'rejected');

  const related = (query: Partial<Parameters<typeof readRelatedRecords>[1]> = { articleId: open.articleId }) => readRelatedRecords(db, { limit: 6, ...query });
  const hits = related();
  assert.deepEqual(hits.map(hit => hit.id), [strike.id, port.id], 'the article, its copy, a rejected link and a report about something else are left out');
  assert.deepEqual(hits[0].shared.map(subject => [subject.kind, subject.names.slice().sort()]), [['person', ['Ann Lee', 'Dana Reyes']]]);
  assert.equal(sharedReason(hits[1].shared), 'Same place: Port Fixture');
  // A disk that is slow after a rest: what was found in the time is the answer, the subjects that say the most first.
  let ticks = 0;
  assert.deepEqual(readRelatedRecords(db, { articleId: open.articleId, limit: 6 }, () => ticks++ * 5_000).map(hit => hit.id), [strike.id]);
  assert.deepEqual(related({ url: 'https://www.example.test/oil?utm_source=feed' }).map(hit => hit.id), hits.map(hit => hit.id), 'found by its address too');
  assert.deepEqual(related({ articleId: 'news_article_unknown' }), [], 'an article Memory does not hold relates nothing');
  assert.deepEqual(related({ articleId: release.articleId }), []);

  // A large country is in half of all reports: that alone relates nothing, beside another shared subject it counts.
  const insert = db.prepare(`INSERT INTO intel_world_memory_relations(id,relation_key,source_object_id,target_object_id,relation_type,label,created_at,updated_at) VALUES(?,?,?,?,'mentions','mentions','2026-12-01','2026-12-01')`);
  db.transaction(() => { for (let index = 0; index < 500; index++) insert.run('bulk-' + index, 'bulk-' + index, index % 2 ? person : second, country); })();
  link(open.id, country, 'tagged_with'); link(release.id, country, 'tagged_with'); link(port.id, country, 'tagged_with');
  const after = related();
  assert.deepEqual(after.map(hit => hit.id), [strike.id, port.id]);
  assert.deepEqual(after[1].shared, [{ kind: 'place', names: ['Port Fixture', 'Large Country'] }]);

  // The indexes answer each step; nothing reads the whole table.
  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT source_object_id FROM intel_world_memory_relations link INDEXED BY idx_world_memory_relations_target WHERE link.target_object_id = ? AND link.relation_type = ? ORDER BY link.updated_at DESC LIMIT 30`).all('a', 'b') as Array<{ detail: string }>;
  assert.ok(plan.every(step => !/SCAN|TEMP B-TREE/.test(step.detail)), JSON.stringify(plan));

  assert.ok(sameTitle('Iran’s Military Has Seized the Oil', "Iran's Military Has Seized the Oil"));
  assert.ok(sameTitle('Bridge opens to traffic after repairs', 'Bridge opens to traffic after repairs | Fixture News'));
  assert.ok(!sameTitle('Bridge opens', 'Bridge opens a new chapter'), 'two words are not one report');
  assert.equal(sharedReason([{ kind: 'person', names: ['A', 'B', 'C', 'D'] }]), 'Same people: A, B and 2 more');
  assert.equal(sharedReason([]), '');

  // The route: the client names the article; the records come from Memory, on the read worker.
  const app = express(); app.use(express.json());
  const pass = (_req: express.Request, _res: express.Response, next: express.NextFunction) => next();
  registerMemoryAdapterRoutes(app, pass, pass, { settings, sourceCounts: () => ({}), relatedRecords: async (query, signal) => { const found = await reads.relatedRecords(query, signal); return found.length ? relatedRecordObjects(found, (await reads.objectsByIds(found.map(hit => hit.id), signal)).objects) : []; } });
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const ask = async (body: unknown) => { const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/memory/adapter/global-feed/related`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; };
    const answer = await ask({ article: { articleId: open.articleId, titles: ['Harbor council takes control of the oil terminal for the winter'] }, limit: 1 });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.deepEqual(answer.body.hits.map((hit: any) => [hit.object.displayLabel, sharedReason(hit.shared)]), [['Dana Reyes answers questions about the terminal', 'Same people: ' + hits[0].shared[0].names.join(', ')]]);
    assert.equal((await ask({ article: { articleId: '' } })).status, 400, 'an empty article is no question');
  } finally { server.close(); }
  console.log('Related records are linked to the same subjects, name the reason, and never repeat the open article.');
} finally { reads.close?.(); settings.close(); memory.close?.(); await rm(root, { recursive: true, force: true }); }
