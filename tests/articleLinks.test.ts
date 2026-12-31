import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** What several retained articles are all linked to (Ask Map's Relations tab): recorded links only, through the real
 * admission and promotion path, with the read policy applied. Synthetic publications in a disposable profile. */
const root = await mkdtemp(path.join(os.tmpdir(), 'godseye-article-links-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const memory = new IntelRuntimeStore(path.join(root, 'memory.sqlite'));
const db = (memory as unknown as { db: import('better-sqlite3').Database }).db;
try {
  const admit = (slug: string, title: string) => {
    const result = memory.ingestCanonicalNewsObservation({ provider: 'Fixture Wire', producerId: 'links-' + slug, url: `https://example.test/${slug}`, title, summary: `${title}.`, content: `${title}. Synthetic report text.`, publisher: 'Fixture News', publishedAt: '2026-11-28T15:00:00.000Z', topic: 'WORLD' });
    memory.reviewCanonicalNewsProjection(result.projection.id, { decision: 'approve', reason: 'Synthetic receipts.' });
    memory.promoteCanonicalNewsProjection(result.projection.id, { reason: 'Synthetic receipts.' });
    const object = db.prepare("SELECT id FROM intel_world_memory_objects WHERE canonical_key = ?").get(`upstream:evidence:canonical-news-article:${result.article.id.toLowerCase()}`) as { id: string };
    return { articleId: result.article.id, objectId: object.id, url: `https://www.example.test/${slug}?utm_source=feed` };
  };
  const a = admit('harbor', 'Harbor pier reopened'), b = admit('bridge', 'Bridge inspection announced'), c = admit('school', 'School opens');
  const entity = (label: string, kind: 'entity' | 'event' | 'location', subtype: string) => memory.upsertWorldMemoryObject({ kind, subtype, displayLabel: label, reviewStatus: 'unreviewed', sensitivity: 'internal' } as any).id as string;
  const link = (from: string, to: string, relationType: string, status = 'draft') => memory.upsertWorldMemoryRelation({ sourceObjectId: from, targetObjectId: to, relationType, label: relationType, status } as any).id as string;
  const person = entity('Dana Reyes', 'entity', 'person'), topic = entity('Infrastructure Fixture', 'entity', 'topic'), place = entity('Port Fixture', 'location', 'article-place'), alone = entity('Only Harbor', 'entity', 'organization');
  link(a.objectId, person, 'mentions'); link(b.objectId, person, 'mentions');
  for (const article of [a, b, c]) link(article.objectId, topic, 'tagged_with');
  link(a.objectId, place, 'tagged_with'); link(c.objectId, place, 'tagged_with');
  link(a.objectId, alone, 'mentions');
  const rejected = entity('Rejected Link', 'entity', 'organization');
  link(a.objectId, rejected, 'mentions', 'rejected'); link(b.objectId, rejected, 'mentions', 'rejected');
  const removed = entity('Removed Link', 'entity', 'organization'), gone = link(b.objectId, removed, 'mentions'); link(a.objectId, removed, 'mentions'); memory.deleteWorldMemoryRelation(gone, 'fixture');

  // Two stories by article ID, one by its web address (with a feed's tracking tag), one unknown, one repeated.
  const ref = (key: string, articleId: string) => ({ key, articleIds: [articleId] });
  const read = memory.readSharedArticleLinks([ref('a', a.articleId), ref('b', b.articleId), { key: 'c', url: `https://example.test/school?utm_source=feed` }, ref('x', 'news_article_unknown'), ref('a', a.articleId)]);
  const named = read.shared.filter(row => ['Dana Reyes', 'Infrastructure Fixture', 'Port Fixture', 'Only Harbor', 'Rejected Link', 'Removed Link', 'Fixture News'].includes(row.label));
  assert.deepEqual(named.map(row => [row.label, row.kind, row.total]), [['Dana Reyes', 'person', 2], ['Infrastructure Fixture', 'topic', 3], ['Port Fixture', 'place', 2]],
    'shared by two or more, people first; one article alone, a rejected link, a removed link and the publisher are left out');
  assert.deepEqual(named[0].stories.slice().sort(), ['a', 'b']); assert.deepEqual(named[2].stories.slice().sort(), ['a', 'c'], 'a story found by its address'); assert.equal(named[0].reviewStatus, 'unreviewed'); assert.deepEqual(named[1].relations, ['tagged_with']);
  assert.equal(read.asked, 4, 'a repeated story counts once'); assert.equal(read.retained, 3, 'an unknown article is asked for but not retained'); assert.equal(read.truncated, false);
  assert.deepEqual(memory.readSharedArticleLinks([ref('a', a.articleId)]).shared, [], 'one story shares nothing');

  // A story kept by its address (an investigation's story from the feed) opens as Memory's record of the same article, and
  // the investigation links to it; an address Memory does not hold stays a plain story (tester run, 7 Dec 2026).
  const { readStoryRecords } = await import('../src/platform/memory/server/articleLinks');
  const found = readStoryRecords(db, [a.url, 'https://example.test/bridge', 'https://example.test/never-admitted']);
  assert.deepEqual([...found.entries()], [[a.url, a.objectId], ['https://example.test/bridge', b.objectId]]);
  const { InvestigationRecords } = await import('../src/features/investigations/server/investigationRecords');
  const records = new InvestigationRecords(memory as any, db);
  const made = records.create({ name: 'Synthetic harbor check', items: [{ kind: 'story', title: 'Harbor pier reopened', url: a.url, from: 'global-feed' }, { kind: 'story', title: 'Never admitted', url: 'https://example.test/never-admitted', from: 'global-feed' }] });
  assert.deepEqual(Object.fromEntries(made.items.map(kept => [kept.item.title, kept.recordId ?? null])), { 'Harbor pier reopened': a.objectId, 'Never admitted': null });
  const pinned = db.prepare("SELECT target_object_id AS target FROM intel_world_memory_relations WHERE source_object_id = ? AND relation_type = 'has_pin' AND deleted_at IS NULL").all(made.id) as Array<{ target: string }>;
  assert.deepEqual(pinned.map(row => row.target), [a.objectId], 'the investigation links to the article record it collected');
  records.remove(made.id, made.items.filter(kept => kept.recordId).map(kept => kept.key));
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_relations WHERE source_object_id = ? AND deleted_at IS NULL").get(made.id) as { n: number }).n, 0, 'removing the story removes the link');

  // Withdrawing an article withdraws its links.
  db.prepare("UPDATE intel_world_memory_objects SET deleted_at = '2026-11-29T00:00:00.000Z' WHERE id = ?").run(b.objectId);
  assert.equal(memory.readSharedArticleLinks([ref('a', a.articleId), ref('b', b.articleId), ref('c', c.articleId)]).shared.some(row => row.label === 'Dana Reyes'), false);

  // The route: bounded input, the local operator only.
  const { registerMapRelationsRoute } = await import('../src/features/world-map/server/mapRelations');
  let handlers: any[] = [];
  registerMapRelationsRoute({ post: (_path: string, ...rest: any[]) => { handlers = rest; } } as any, { read: ((_req: any, _res: any, next: any) => next()) as any, store: () => memory as any });
  const call = (body: unknown, headers: Record<string, string> = {}) => { const out: any = { status: 200 }; const res: any = { status(code: number) { out.status = code; return res; }, json(value: unknown) { out.body = value; return res; }, setHeader() {} }; handlers.at(-1)({ body, headers }, res); return out; };
  assert.equal(call({ stories: [ref('a', a.articleId), ref('c', c.articleId)] }).body.shared.some((row: any) => row.label === 'Port Fixture'), true);
  assert.equal(call({ stories: 'x' }).status, 400); assert.equal(call({ stories: [{ key: 'a', articleIds: ['bad id!'] }] }).status, 400); assert.equal(call({ stories: Array.from({ length: 601 }, (_, i) => ({ key: 's' + i })) }).status, 400);
  assert.equal(call({ stories: [] }, { authorization: 'Bearer gek_v1.key' }).status, 403);
  console.log('articleLinks: ok');
} finally {
  memory.close?.();
  await rm(root, { recursive: true, force: true });
}
