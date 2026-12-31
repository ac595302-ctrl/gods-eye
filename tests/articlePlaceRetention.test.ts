import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// F-008: where a News article's reporting takes place was computed in the renderer on every
// load and never retained. It is now resolved once per retained revision (deterministically,
// by an explicit paged run), stored on that revision with its evidence spans, forwarded by the
// retained Feed presentation, and reused by World Map. It is a source-supported place mention:
// not an event location and never the publisher's location. An uncertain match stays uncertain.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-article-place-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'article-place-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { recomputeCanonicalNewsRevisionPlaces: recompute, scheduleArticlePlaceMaintenance } = await import('../src/platform/memory/server/articlePlaceMaintenance');
const { ARTICLE_PLACE_RESOLVER_VERSION, isCurrentArticlePlace, articlePlaceResolution } = await import('../src/features/world-map/runtime/geographic-data/articlePlace');
const { resolveArticlePlace } = await import('../src/features/world-map/runtime/geographic-data/articlePlaceResolver');
const { extractNewsGeoPointBatch, newsCityGazetteerReady, warmNewsCityGazetteer, releaseNewsCityGazetteer } = await import('../src/features/world-map/runtime/geographic-data/newsGeoExtraction');
const { readRetainedFeedPresentation, retainedFeedPresentation } = await import('../src/features/global-feed/runtime/canonical-news/retainedFeedPresentation');
const { normalizeMapArticle } = await import('../src/features/world-map/ui/normalizeMapArticle');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
const observe = (id: string, title: string, summary: string, publisher = 'Example Wire') => store.ingestCanonicalNewsObservation({ provider: 'fixture', producerId: 'fixture', externalId: id, url: `https://example.test/${id}`, title, summary, publisher, publishedAt: '2026-10-30T00:00:00Z', topic: 'WORLD' }).revision;
const revisionMetadata = (id: string) => JSON.parse(store.db.prepare('SELECT metadata_json FROM intel_news_article_revisions WHERE id=?').get(id).metadata_json);
try {
  const named = observe('valencia', 'Flooding forces evacuations in Valencia, Spain', 'Emergency services in Valencia said rivers burst their banks overnight.');
  const none = observe('none', 'Quarterly earnings beat expectations again', 'Analysts raised their targets after the report.');
  const publisherOnly = observe('publisher', 'Quarterly earnings beat expectations', 'Analysts raised their targets.', 'Madrid Times');
  assert.equal(revisionMetadata(named.id).articlePlace, undefined, 'admission does not resolve places (the catalogue is not kept in the server)');

  // Dry run: counts only, nothing written, catalogue released.
  const dry = await recompute(store, { dryRun: true });
  assert.equal(dry.scanned, 3); assert.equal(dry.updated, 3); assert.equal(dry.resolved, 1); assert.equal(dry.unresolved, 2); assert.equal(dry.complete, true);
  assert.equal(revisionMetadata(named.id).articlePlace, undefined, 'a dry run writes nothing');
  assert.equal(newsCityGazetteerReady(), false, 'the run gives the catalogue back');

  // Apply: stored on the revision, with the reporting's own spans.
  const applied = await recompute(store, { dryRun: false });
  assert.equal(applied.updated, 3);
  const place = revisionMetadata(named.id).articlePlace;
  assert.ok(isCurrentArticlePlace(place));
  assert.equal(place.basis, 'source_supported_place_mention');
  assert.equal(place.eventLocation, false);
  assert.equal(place.status, 'resolved');
  assert.equal(place.place.label, 'Valencia');
  assert.equal(place.place.precision, 'city');
  assert.ok(place.place.spans.length >= 2);
  for (const span of place.place.spans) {
    const text = span.field === 'title' ? 'Flooding forces evacuations in Valencia, Spain' : 'Emergency services in Valencia said rivers burst their banks overnight.';
    assert.equal(text.slice(span.start, span.end), span.text, 'spans point at the source text');
  }
  assert.equal(revisionMetadata(none.id).articlePlace.status, 'unresolved', 'no place is recorded as unresolved, not guessed');
  assert.equal(revisionMetadata(publisherOnly.id).articlePlace.status, 'unresolved', "the publisher's location is not the reported place");
  assert.equal(revisionMetadata(named.id).articleTopics !== undefined, true, 'existing revision metadata is preserved');

  // Once per revision and resolver version; paging works.
  const again = await recompute(store, { dryRun: false });
  assert.equal(again.updated, 0); assert.equal(again.unchanged, 3);
  const paged = await recompute(store, { dryRun: true, limit: 2 });
  assert.equal(paged.scanned, 2); assert.equal(paged.hasMore, true); assert.ok(paged.nextCursor);
  assert.equal((await recompute(store, { dryRun: true, limit: 2, cursor: paged.nextCursor })).scanned, 1);

  // A catalogue that was already loaded (the renderer's case) is not released by a run.
  await warmNewsCityGazetteer();
  await recompute(store, { dryRun: true });
  assert.equal(newsCityGazetteerReady(), true);
  releaseNewsCityGazetteer();

  // Older or malformed results are not trusted.
  assert.equal(isCurrentArticlePlace({ ...place, resolverVersion: 'older' }), false);
  assert.equal(isCurrentArticlePlace({ ...place, place: { ...place.place, lat: 123 } }), false);
  assert.equal(isCurrentArticlePlace({ ...place, eventLocation: true }), false);
  assert.equal(place.resolverVersion, ARTICLE_PLACE_RESOLVER_VERSION);

  // An uncertain match stays uncertain.
  const uncertain = resolveArticlePlace({ title: 'Markets across Europe wobble', summary: 'Traders were cautious.' });
  if (uncertain.status !== 'unresolved') assert.equal(uncertain.status, 'needs-review');
  assert.equal(articlePlaceResolution({ ...place, status: 'needs-review' })!.needsAIReview, true);

  // The retained Feed presentation forwards it; the whitelist keeps it.
  assert.deepEqual(readRetainedFeedPresentation({ articlePlace: place }).articlePlace, place);
  assert.equal(readRetainedFeedPresentation({ articlePlace: { ...place, resolverVersion: 'older' } }).articlePlace, undefined);
  assert.deepEqual(retainedFeedPresentation({ articlePlace: place, unknown: 'x' }), { articlePlace: place });

  // World Map reuses the retained place: its coordinates, not a fresh guess from the text.
  const article = { id: 'a1', title: 'Flooding forces evacuations in Valencia, Spain', link: 'https://example.test/valencia', source: 'Example Wire', pubDate: '2026-10-30T00:00:00Z', contentSnippet: 'Rivers burst their banks.', image: '', canonicalRevisionId: named.id };
  const lisbon = { ...place, place: { ...place.place, label: 'Lisbon', lat: 38.72, lng: -9.14, placePath: undefined, evidence: [], spans: [] } };
  const reused = extractNewsGeoPointBatch({ articles: [normalizeMapArticle({ ...article, articlePlace: lisbon } as any, 0)] })[0];
  assert.equal(reused.locationName, 'Lisbon'); assert.equal(reused.lat, 38.72, 'the retained place is used');
  assert.ok(reused.geoEvidence!.includes('Retained place for this article revision'));
  // No retained result: the existing local resolver still runs. Local Reader text does too.
  await warmNewsCityGazetteer();
  assert.equal(extractNewsGeoPointBatch({ articles: [article as any] })[0].locationName, 'Valencia');
  // A retained 'unresolved' saw less than the map does, so it never removes a point.
  assert.equal(extractNewsGeoPointBatch({ articles: [{ ...article, articlePlace: { ...place, status: 'unresolved', place: undefined } } as any] })[0].locationName, 'Valencia', 'retention never removes a point the map could place');
  assert.equal(extractNewsGeoPointBatch({ articles: [{ ...article, articlePlace: lisbon } as any], articleTextByUrl: { [article.link]: 'Rescuers worked through the night in Valencia.' } })[0].locationName, 'Valencia', 'newer local body text is not overridden');
  releaseNewsCityGazetteer();

  // onlyMissing picks up only unresolved revisions; nothing pending loads no catalogue.
  const fresh = observe('lisbon', 'Fire damages homes in Porto', 'Firefighters in Porto worked overnight.');
  const missing = await recompute(store, { dryRun: false, onlyMissing: true });
  assert.equal(missing.scanned, 1); assert.equal(revisionMetadata(fresh.id).articlePlace.place.label, 'Porto');
  assert.equal((await recompute(store, { dryRun: false, onlyMissing: true })).scanned, 0);

  // Runs are serialized: one run's release can never empty the catalogue under another.
  observe('serialized', 'Bridge closes in Porto', 'Porto bridge.');
  const first = recompute(store, { dryRun: false, onlyMissing: true });
  await assert.rejects(recompute(store, { dryRun: true }), /already running/);
  await first;

  // The scheduler works through pages, stops cleanly, and pauses on failure.
  observe('a', 'Storm hits Porto', 'Porto storm.'); observe('b', 'Quake felt in Lisbon', 'Lisbon quake.'); observe('c', 'Strike in Porto', 'Porto strike.');
  const logs: string[] = [];
  const scheduled = scheduleArticlePlaceMaintenance(store, { startDelayMs: 1, pauseMs: 1, idleMs: 60_000, batch: 2, log: (message) => logs.push(message) });
  for (let i = 0; i < 400 && !logs.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  scheduled.stop();
  assert.match(logs[0], /Article places retained: 3 resolved/);
  assert.equal(store.db.prepare("SELECT count(*) n FROM intel_news_article_revisions WHERE json_extract(metadata_json,'$.articlePlace.schemaVersion') IS NULL").get().n, 0);
  const failing = scheduleArticlePlaceMaintenance(store, { run: async () => { throw new Error('boom'); }, startDelayMs: 1, log: (message) => logs.push(message) });
  // Poll rather than a fixed 30 ms: under machine load the first timer can fire late.
  for (let i = 0; i < 200 && !logs.some((message) => /paused: boom/.test(message)); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  failing.stop();
  assert.ok(logs.some((message) => /paused: boom/.test(message)));
  // The store and its read worker never load the city catalogue.
  const storeSource = fs.readFileSync('src/platform/memory/server/intelRuntimeStore.ts', 'utf8');
  for (const heavy of ['articlePlaceResolver', 'newsGeoExtraction']) assert.equal(storeSource.includes(heavy), false, `the store does not import ${heavy}`);
  console.log('News revisions keep their reported place once, with spans and uncertainty; World Map reuses it.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
