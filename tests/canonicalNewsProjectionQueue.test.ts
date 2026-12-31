import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import {
  decodeCanonicalNewsQueueCursor,
  encodeCanonicalNewsQueueCursor,
  normalizeCanonicalNewsQueueSort,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsQueueCursor';
import { normalizeCanonicalNewsFeedTopic } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsFeedTopic';
import { runIntelRuntimeMigrations } from '../src/platform/memory/server/intelRuntimeMigrations';

assert.equal(normalizeCanonicalNewsQueueSort('newest'), 'newest');
assert.equal(normalizeCanonicalNewsQueueSort('oldest'), 'oldest');
assert.equal(normalizeCanonicalNewsQueueSort('nope'), 'oldest');

const cursor = encodeCanonicalNewsQueueCursor({ updatedAt: '2026-09-01T00:00:00.000Z', id: 'news_projection_abc' });
assert.deepEqual(decodeCanonicalNewsQueueCursor(cursor), {
  updatedAt: '2026-09-01T00:00:00.000Z',
  id: 'news_projection_abc',
});
assert.equal(decodeCanonicalNewsQueueCursor('not-a-cursor'), null);
assert.equal(decodeCanonicalNewsQueueCursor(Buffer.from(JSON.stringify({ v: 99, u: 'x', id: 'y' })).toString('base64url')), null);
assert.equal(normalizeCanonicalNewsFeedTopic('WORLD'), 'WORLD');
assert.equal(normalizeCanonicalNewsFeedTopic('markets'), 'MARKETS');
assert.equal(normalizeCanonicalNewsFeedTopic('site:hawaiipublicradio.org hawaii'), null);
assert.equal(normalizeCanonicalNewsFeedTopic('https://opensecrets.org/lobby'), null);

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-queue-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const db = (store as any).db as {
  prepare: (sql: string) => { run: (...args: unknown[]) => unknown; get: (...args: unknown[]) => any };
};

const ingest = (suffix: string, iso: string, extras: Record<string, unknown> = {}) => {
  const result = store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: `unified-news:queue-${suffix}`,
    externalId: `queue-${suffix}`,
    url: `https://example.com/queue/${suffix}`,
    title: `Queue article ${suffix}`,
    summary: `Summary for ${suffix}`,
    content: `Body for ${suffix}`,
    publisher: 'Example News',
    publishedAt: iso,
    observedAt: iso,
    topic: 'WORLD',
    storyKey: `queue-story-${suffix}`,
    metadata: { fixture: suffix },
    ...extras,
  });
  db.prepare('UPDATE intel_news_memory_projections SET updated_at = ?, created_at = ? WHERE id = ?')
    .run(iso, iso, result.projection.id);
  return result;
};

try {
  const first = ingest('alpha', '2026-09-01T00:00:00.000Z', { title: 'Alpha markets briefing', publisher: 'Gothamist' });
  const second = ingest('bravo', '2026-09-02T00:00:00.000Z', { title: 'Bravo policy update' });
  const third = ingest('charlie', '2026-09-03T00:00:00.000Z', { title: 'Charlie sports desk' });
  const failed = ingest('delta-failed', '2026-09-04T00:00:00.000Z', { title: 'Delta failed ingest' });
  db.prepare("UPDATE intel_news_memory_projections SET status = 'failed', review_status = 'pending' WHERE id = ?")
    .run(failed.projection.id);

  for (let index = 0; index < 6; index += 1) {
    const storyId = `news_story_extra_${index}`;
    db.prepare(`
      INSERT INTO intel_news_stories
        (id, story_key, label, topic, first_observed_at, last_observed_at, article_count, metadata_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, '{}', ?, ?)
    `).run(
      storyId,
      `explicit:extra-join-${index}`,
      `OpenSecrets lobbying cluster ${index}`,
      'site:opensecrets.org lobbying',
      '2026-09-10T00:00:00.000Z',
      '2026-09-10T00:00:00.000Z',
      '2026-09-10T00:00:00.000Z',
      '2026-09-10T00:00:00.000Z',
    );
    db.prepare(`
      INSERT INTO intel_news_story_members (story_id, article_id, first_observed_at, last_observed_at)
      VALUES (?, ?, ?, ?)
    `).run(storyId, first.article.id, '2026-09-10T00:00:00.000Z', '2026-09-10T00:00:00.000Z');
  }

  const page = store.getCanonicalNewsProjectionQueue({ status: 'pending', limit: 2, sort: 'oldest' });
  assert.equal(page.projections.length, 2, 'multi-story joins must not consume extra page slots');
  assert.equal(page.visible, 2);
  assert.equal(page.total, 3, 'failed receipts stay out of the pending unique total');
  assert.equal(page.hasNext, true);
  assert.ok(page.nextCursor);
  assert.equal(new Set(page.projections.map((item) => item.projection.id)).size, 2);
  assert.equal(page.projections.every((item) => item.revision.content === ''), true, 'queue DTO omits article body');
  const hydratedFirst = page.projections.find((item) => item.projection.id === first.projection.id);
  assert.ok(hydratedFirst);
  assert.equal(hydratedFirst.bodyStored, true);
  assert.ok(hydratedFirst.relatedStoryCount >= 7, 'related stories hydrate after unique projection selection');

  const secondPage = store.getCanonicalNewsProjectionQueue({
    status: 'pending',
    limit: 2,
    sort: 'oldest',
    cursor: page.nextCursor || undefined,
  });
  assert.equal(secondPage.projections.length, 1);
  assert.equal(secondPage.hasNext, false);
  assert.equal(secondPage.nextCursor, null);
  assert.equal(
    secondPage.projections.some((item) => page.projections.some((existing) => existing.projection.id === item.projection.id)),
    false,
    'keyset cursor must not repeat page-one receipts',
  );
  assert.equal(
    new Set([...page.projections, ...secondPage.projections].map((item) => item.projection.id)).size,
    3,
  );

  const newest = store.getCanonicalNewsProjectionQueue({ status: 'pending', limit: 1, sort: 'newest' });
  assert.equal(newest.projections[0]?.projection.id, third.projection.id);

  const searched = store.getCanonicalNewsProjectionQueue({ status: 'pending', query: 'Alpha markets' });
  assert.equal(searched.total, 1);
  assert.equal(searched.projections[0]?.projection.id, first.projection.id);

  const publisherSearch = store.getCanonicalNewsProjectionQueue({ status: 'pending', query: 'Gothamist' });
  assert.equal(publisherSearch.total, 1);
  assert.equal(publisherSearch.projections[0]?.projection.id, first.projection.id);

  const summary = store.getCanonicalNewsProjectionQueueSummary();
  assert.equal(summary.pending, 3);
  assert.equal(summary.failed, 1);
  assert.equal(summary.awaitingReview, 3, 'awaitingReview counts status=pending AND review_status=pending');
  assert.equal(summary.failed, 1, 'failed+review_status=pending must not inflate awaitingReview');

  const failedPage = store.getCanonicalNewsProjectionQueue({ status: 'failed' });
  assert.equal(failedPage.total, 1);
  assert.equal(failedPage.projections[0]?.projection.id, failed.projection.id);

  const detail = store.getCanonicalNewsProjectionDetail(first.projection.id);
  assert.ok(detail);
  assert.match(detail.item.revision.content, /Body for alpha/);
  assert.equal(detail.item.relatedStoryCount, hydratedFirst.relatedStoryCount);

  const deepLinked = store.getCanonicalNewsProjectionQueue({
    status: 'pending',
    limit: 1,
    sort: 'oldest',
    includeId: third.projection.id,
  });
  assert.equal(deepLinked.projections[0]?.projection.id, third.projection.id, 'includeId hydrates a receipt outside the first page');
  assert.equal(deepLinked.projections.some((item) => item.projection.id === first.projection.id), true);
  assert.ok(deepLinked.visible >= 2);
  assert.equal(deepLinked.total, 3);

  const alreadyVisible = store.getCanonicalNewsProjectionQueue({
    status: 'pending',
    limit: 2,
    sort: 'oldest',
    includeId: first.projection.id,
  });
  assert.equal(alreadyVisible.projections.filter((item) => item.projection.id === first.projection.id).length, 1);

  // The kept tallies (migration 67) must equal a real count after every kind of write, including a cascade delete.
  const raw = (store as any).db;
  const truth = () => raw.prepare('SELECT status, review_status, COUNT(*) n FROM intel_news_memory_projections GROUP BY status, review_status ORDER BY status, review_status').all();
  const kept = () => raw.prepare('SELECT status, review_status, n FROM intel_news_projection_queue_counts WHERE n <> 0 ORDER BY status, review_status').all();
  assert.deepEqual(kept(), truth());
  const before = store.getCanonicalNewsProjectionQueueSummary();
  assert.equal(before.oldestPendingAt, '2026-09-01T00:00:00.000Z');
  assert.equal(store.getCanonicalNewsProjectionQueue({ status: 'pending' }).revision, before.revisions!.pending);
  raw.prepare("UPDATE intel_news_memory_projections SET status = 'skipped', review_status = 'rejected' WHERE id = ?").run(second.projection.id);
  const moved = store.getCanonicalNewsProjectionQueueSummary();
  assert.deepEqual(kept(), truth());
  assert.ok(moved.revisions!.pending > before.revisions!.pending && moved.revisions!.skipped > before.revisions!.skipped, 'both sides of a move change');
  assert.equal(moved.revisions!.failed, before.revisions!.failed, 'an untouched status keeps its counter');
  raw.prepare('DELETE FROM intel_news_articles WHERE id = ?').run(third.article.id);
  assert.deepEqual(kept(), truth(), 'a cascade delete is tallied');
  assert.equal(store.getCanonicalNewsProjectionQueue({ status: 'pending' }).total, 1);

  // Upgrading an existing store tallies the rows it already holds.
  raw.exec(`DROP TRIGGER trg_news_projection_queue_ai; DROP TRIGGER trg_news_projection_queue_ad; DROP TRIGGER trg_news_projection_queue_au;
    DROP TABLE intel_news_projection_queue_counts; DROP INDEX idx_news_projections_status_order; DROP INDEX idx_news_projections_waiting_since;
    DELETE FROM intel_schema_migrations WHERE version = 67;`);
  assert.deepEqual(runIntelRuntimeMigrations(raw, path.join(directory, 'runtime.sqlite')).applied, [67]);
  assert.deepEqual(kept(), truth(), 'the upgrade counts existing projections');

  // The page and the waiting date read indexes in order: no sort and no table scan.
  const plan = (sql: string, ...args: unknown[]) => (raw.prepare('EXPLAIN QUERY PLAN ' + sql).all(...args) as Array<{ detail: string }>).map((row) => row.detail).join(' | ');
  const page2 = plan(`SELECT projection.id FROM intel_news_memory_projections projection INDEXED BY idx_news_projections_status_order
    CROSS JOIN intel_news_article_revisions revision ON revision.id = projection.revision_id
    WHERE projection.status = ? AND (projection.updated_at, projection.id) > (?, ?) ORDER BY projection.updated_at, projection.id LIMIT 26`, 'projected', 'a', 'b');
  assert.match(page2, /status=\? AND \(updated_at,id\)>\(\?,\?\)/);
  assert.doesNotMatch(page2, /TEMP B-TREE|SCAN/);

  for (let index = 0; index < 1003; index += 1) ingest(`bulk-${index}`, '2026-09-05T00:00:00.000Z', { title: `Bulk fixture ${index}` });
  const capped = store.getCanonicalNewsProjectionQueue({ status: 'pending', query: 'Bulk fixture', limit: 25 });
  assert.equal(capped.total, 1000);
  assert.equal(capped.totalCapped, true);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Canonical news projection queue tests passed.');
