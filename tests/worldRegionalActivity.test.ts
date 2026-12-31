import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ArticlePlaceResult } from '../src/features/world-map/runtime/geographic-data/articlePlace';
import type { RegionalActivityReads } from '../src/features/world-map/server/activity/regional';

// Isolated synthetic records, actual Feed index and actual Memory read worker.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-regional-activity-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory'), GODS_EYE_WORLD_MEMORY_KEY: 'disposable-regional-activity' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { memoryReadsFor } = await import('../src/platform/memory/server/sharedMemoryReads');
const { FeedResearchSourceIndex } = await import('../src/features/ask-ai/server/research/feedSources');
const { ARTICLE_PLACE_RESOLVER_VERSION, ARTICLE_PLACE_SCHEMA } = await import('../src/features/world-map/runtime/geographic-data/articlePlace');
const { regionalActivity } = await import('../src/features/world-map/server/activity/regional');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const indexPath = path.join(root, 'feed.sqlite');
const index = new FeedResearchSourceIndex(indexPath, () => store);
const worker = memoryReadsFor(store), signal = new AbortController().signal;
const now = Date.parse('2026-12-28T00:00:00.000Z'), hour = 3_600_000, day = 24 * hour;
const stamp = (time: number) => new Date(time).toISOString();
const point = (label: string, region: 'europe' | 'north-america', review = false): ArticlePlaceResult => ({
  schemaVersion: ARTICLE_PLACE_SCHEMA, resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION, inputDigest: 'synthetic',
  basis: 'source_supported_place_mention', eventLocation: false, status: review ? 'needs-review' : 'resolved',
  place: { label, lat: region === 'europe' ? 59.91 : 40.71, lng: region === 'europe' ? 10.75 : -74.01,
    region, precision: 'city', confidence: 0.95, method: 'deterministic', evidence: ['Synthetic source mention'],
    spans: [{ field: 'title', start: 0, end: label.length, text: label }] },
});
type Options = { published?: string | null; indexed?: string; region?: 'europe' | 'north-america';
  review?: boolean; admit?: boolean; place?: boolean; publisher?: string; label?: string; register?: boolean };
function observe(key: string, time: number, options: Options = {}) {
  const label = options.label || (options.region === 'north-america' ? 'New York' : 'Oslo');
  const title = `${label} synthetic report ${key}`, url = `https://example.test/regional/${key}`;
  const published = options.published === undefined ? stamp(time) : options.published;
  const publisher = options.publisher || 'Fixture Wire';
  const result = store.ingestCanonicalNewsObservation({ provider: 'fixture', producerId: 'regional-tests', externalId: key,
    url, title, summary: title, publisher, publishedAt: published, observedAt: stamp(time), topic: 'WORLD' });
  if (options.admit !== false) {
    store.reviewCanonicalNewsProjection(result.projection.id, { decision: 'approve', reason: 'Synthetic fixture.' });
    store.promoteCanonicalNewsProjection(result.projection.id);
    if (options.place !== false) store.writeCanonicalNewsRevisionPlaces([{ revisionId: result.revision.id,
      articlePlace: point(label, options.region || 'europe', options.review) }]);
  }
  if (options.register !== false) index.register([{ id: result.article.id, link: url, title, source: publisher,
    pubDate: options.indexed === undefined ? published || '' : options.indexed, contentSnippet: title }]);
  return { ...result, title, url, publisher };
}

let indexClosed = false;
try {
  const first = observe('europe-recent', now - hour, { publisher: 'Wire A' });
  observe('europe-earlier', now - 7 * hour, { publisher: 'Wire B' });
  observe('north-america', now - 19 * hour, { region: 'north-america', publisher: 'Wire C' });
  const original = observe('corrected', now - 13 * hour, { publisher: 'Wire A' });
  const revised = observe('corrected', now - 13 * hour, { region: 'north-america', publisher: 'Wire A', register: false });
  assert.equal(original.article.id, revised.article.id);
  assert.notEqual(original.revision.id, revised.revision.id);
  // Fourteen retained publications across all seven days support a sampled baseline.
  for (let d = 1; d <= 7; d++) for (let i = 1; i <= 2; i++) observe(`history-${d}-${i}`, now - d * day - i * hour);
  // An index date matching an observation time is not a retained publication date.
  observe('undated', now - 2 * hour, { published: null, indexed: stamp(now - 2 * hour) });
  observe('date-only', now - 3 * hour, { published: '2026-12-27', indexed: '2026-12-27' });
  observe('future', now + hour);
  observe('uncertain', now - 4 * hour, { review: true });
  observe('unlocated', now - 5 * hour, { place: false });
  observe('not-admitted', now - 6 * hour, { admit: false });
  // Duplicate provider aliases do not add another publication.
  index.register([{ id: 'synthetic-feed-alias', link: first.url, title: first.title, source: first.publisher,
    pubDate: stamp(now - hour), contentSnippet: first.title }]);
  // Closing the fixture producer flushes its buffered writes. The monitor itself only reads.
  index.close(); indexClosed = true;
  const reads: RegionalActivityReads = {
    index: (from, to, limit, abort) => worker.feedIndex({ path: indexPath, read: 'published', params: [from, to, limit, 0] }, abort),
    references: (inputs, abort) => worker.feedReferences(inputs, abort),
    catalog: async (ids, abort) => (await worker.catalog({ objectIds: ids, compactMetadata: true, includeTotal: false, limit: ids.length }, abort)).objects,
    objects: async (ids, abort) => (await worker.objectsByIds(ids, abort)).objects,
    places: (ids, abort) => worker.articlePlaces(ids, abort),
  };
  const result = await regionalActivity(reads, signal, now);
  assert.equal(result.scope.locatedArticles, 4, 'missing dates, unadmitted, future and uncertain places stay out');
  assert.equal(result.scope.dayTruncated, false);
  const europe = result.regions.find(row => row.id === 'europe')!;
  const northAmerica = result.regions.find(row => row.id === 'north-america')!;
  assert.equal(europe.articles, 2);
  assert.equal(northAmerica.articles, 2, 'the current corrected revision determines the region');
  assert.equal(europe.share, 0.5);
  assert.equal(europe.publisherCount, 2);
  assert.deepEqual(europe.trend.map(bucket => bucket.count), [0, 0, 1, 1]);
  assert.deepEqual(northAmerica.trend.map(bucket => bucket.count), [1, 1, 0, 0]);
  assert.deepEqual(europe.baseline, { average24h: 2, days: 7, articles: 14 });
  assert.equal(europe.changePercent, 0);
  assert.equal(northAmerica.baseline, null);
  assert.equal(northAmerica.latest.find(row => row.articleId === revised.article.id)?.revisionId, revised.revision.id);
  assert.equal(northAmerica.topPlace?.basis, 'source-supported-place-mention');
  assert.ok(northAmerica.latest.every(row => row.recordId && row.url.startsWith('https://example.test/')));

  let calls = 0;
  const capped = await regionalActivity({ ...reads, index: async (from, to, limit, abort) => {
    calls++;
    assert.equal(limit, 121);
    const rows = await reads.index(from, to, limit, abort);
    return to === now && rows.length ? Array.from({ length: 121 }, (_, i) => rows[i % rows.length]) : rows;
  } }, signal, now);
  assert.equal(calls, 1, 'no historical lookups once a full comparison is impossible');
  let historyCalls=0;
  const sparse=await regionalActivity({...reads,index:async (from,to,limit,abort)=>{
    historyCalls++;
    return historyCalls===3 ? [] : reads.index(from,to,limit,abort);
  }},signal,now);
  assert.equal(historyCalls,3);
  assert.deepEqual(sparse.regions.map(r=>r.articles),result.regions.map(r=>r.articles));
  assert.ok(sparse.regions.every(r=>r.baseline===null));
  assert.equal(capped.scope.dayTruncated, true);
  assert.equal(capped.regions.find(row => row.id === 'europe')?.baseline, null, 'a truncated current window cannot be compared');

  const firstRecord = europe.latest.find(row => row.articleId === first.article.id)!.recordId;
  let withdrew = false;
  const after = await regionalActivity({ ...reads, places: async (ids, abort) => {
    const places = await reads.places(ids, abort);
    if (!withdrew) { withdrew = true; store.deleteWorldMemoryObject(firstRecord, { reason: 'Synthetic withdrawal during read.' }); }
    return places;
  } }, signal, now);
  assert.equal(after.scope.locatedArticles, 3);
  assert.ok(after.regions.every(row => row.latest.every(source => source.articleId !== first.article.id)), 'withdrawal during read removes the headline');

  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(regionalActivity(reads, aborted.signal, now));
  console.log('Regional activity: bounded real-worker sample, admitted heads, dates, deduplication, corrections, baseline and withdrawal passed.');
} finally {
  if (!indexClosed) index.close();
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
