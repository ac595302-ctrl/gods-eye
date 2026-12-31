import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Worker } from 'node:worker_threads';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-map-edition-drain-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const reader = new WorldMemoryReadService(store);
// Inspect worker identity only; reads and cancellation use the same public methods as the HTTP route.
const shortWorker = () => (reader as unknown as { short: { worker: Worker } }).short.worker;
try {
  const observation = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'fixture-only', externalId: 'report',
    title: 'Synthetic edition to verify', summary: 'Fixture.', publisher: 'Fixture',
    url: 'https://example.test/report', publishedAt: new Date().toISOString(), topic: 'WORLD' });
  store.upsertWorldMemoryObject({ id: 'fixture-watch', kind: 'task', displayLabel: 'Synthetic watch', reviewStatus: 'verified' });
  const refs = [observation.revision.id, ...Array.from({ length: 2399 }, (_, index) => 'news_revision_' + index.toString(16).padStart(24, '0'))];
  const eligibility = await reader.feedEditions(refs);
  assert.deepEqual(eligibility, [{ revisionId: observation.revision.id, articleId: observation.article.id }]);
  const firstWorker = shortWorker();
  const catalog = { limit: 1, query: 'Synthetic watch', includeRelations: false, includeTotal: false };
  const samples = [];
  for (let repeat = 0; repeat < 5; repeat++) {
    const cancelled = new AbortController();
    const start = performance.now();
    const check = reader.feedEditions(refs, cancelled.signal);
    const survivor = reader.catalog(catalog);
    cancelled.abort(new DOMException('New visible editions arrived', 'AbortError'));
    await assert.rejects(check, { name: 'AbortError' });
    const rejectedAt = performance.now();
    assert.equal((await survivor).objects[0]?.id, 'fixture-watch');
    const record = await reader.record({ id: 'fixture-watch' });
    assert.equal(record?.object.id, 'fixture-watch');
    const ended = performance.now();
    samples.push({ thread: shortWorker().threadId, rejectedMs: Math.round(rejectedAt - start), watchMs: Math.round(ended - start) });
  }
  console.log('Current-editions cancellation and exact watch read', JSON.stringify(samples));
  assert.equal(shortWorker(), firstWorker, 'a cancelled bounded display check drains rather than discarding the short reader');
  // A queued display check may be removed before it starts, while the current read completes.
  const active = reader.feedEditions(refs), queued = new AbortController();
  const abandoned = reader.feedEditions(refs, queued.signal);
  queued.abort(new DOMException('View left', 'AbortError'));
  await assert.rejects(abandoned, { name: 'AbortError' });
  assert.deepEqual(await active, eligibility);
  assert.equal(shortWorker(), firstWorker);
  // Other operations preserve their existing hard-retirement cancellation policy.
  const other = new AbortController();
  const place = reader.articlePlaces(refs.slice(0, 2), other.signal);
  other.abort(new DOMException('Cancelled other operation', 'AbortError'));
  await assert.rejects(place, { name: 'AbortError' });
  await reader.catalog(catalog);
  assert.notEqual(shortWorker(), firstWorker);
  assert.deepEqual(await reader.feedEditions(refs), eligibility);
} finally {
  reader.close(); store.close(); fs.rmSync(root, { recursive: true, force: true });
}
