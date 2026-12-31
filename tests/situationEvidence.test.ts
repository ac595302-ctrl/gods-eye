import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MemoryRecord } from '../src/platform/memory/server/recordDetail';
import type { SituationReads } from '../src/features/world-map/server/situationEvidence';
import type { WorldMemoryObject } from '../src/types/worldMemory';
import type { NewsGeoPoint } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

// Synthetic watch and local sources only. Exercise actual canonical Feed lookup on disk,
// including the worker, replacement revision, and withdrawal without updating a UI cache.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-situation-memory-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory'), GODS_EYE_WORLD_MEMORY_KEY: 'disposable-test-situation-coverage' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { FeedResearchSourceIndex } = await import('../src/features/ask-ai/server/research/feedSources');
const { searchSituationPlaces } = await import('../src/features/world-map/server/situationPlaces');
const { readCoverageWatch, situationEvidence, situationMedia } = await import('../src/features/world-map/server/situationEvidence');
const { createArticlePlaceService } = await import('../src/features/world-map/server/articlePlaceRoutes');
const { combineSituationPoints, visibleSituationEditions, refusedEditions, contributingSources, focusedReporting, situationFrame, suggestedSituations } = await import('../src/features/world-map/ui/situationCoverage');
const { extractNewsGeoPointBatch } = await import('../src/features/world-map/runtime/geographic-data/newsGeoExtraction');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const index = new FeedResearchSourceIndex(path.join(root, 'index.sqlite'), () => store);
const signal = new AbortController().signal;
const id = 'f7aceb9b-44f9-45bd-a2fe-30efd0bea715';
const pin = { objectId: 'wmobj_' + '3'.repeat(24), sourceId: 'wm_app_data_world-map-views_' + id, version: 'a'.repeat(64) };
const now = new Date(Date.now() - 60_000).toISOString();
try {
  const place = (await searchSituationPlaces('Cuba')).find(row => row.countryCode === 'CU' && row.kind === 'country')!;
  const watch = { area: place.area, place, words: [] };
  const source = { id: pin.sourceId, sourceApp: 'world-map-views', sourceKind: 'app_data', sensitivity: 'internal',
    quarantineStatus: 'clear', contentHash: pin.version,
    metadata: { recordType: 'app_snapshot', policyEnvelope: { version: 1, approvedBy: 'server_policy_v1',
      approvedAt: now, exportPolicy: 'restricted', sensitivity: 'internal', retention: 'indefinite',
      allowedApplications: ['world-map-views'] } } };
  const entry = { selectedSource: pin.sourceId, selectedSourceRecord: source, sourceHasMore: false,
    sources: [{ source }], sourceDataAvailable: true, sourceData: { content: { data: { schema: 'gods-eye.world-map-view.v1',
      scene: { id, version: 2, watch } } } }, object: { id: pin.objectId, canonicalKey: 'source-record:' + pin.sourceId,
      sensitivity: 'internal', quarantineStatus: 'clear', reviewStatus: 'verified', subtype: 'app_snapshot',
      metadata: { sourceApp: 'world-map-views', originSourceId: pin.sourceId, librarySourceRevision: pin.version,
        payloadNamespace: 'saved-file-' + pin.version, labels: ['Situation'] } } } as unknown as MemoryRecord;
  assert.deepEqual(readCoverageWatch(pin, entry), watch);
  for (const change of [{ deletedAt: now }, { quarantineStatus: 'locked' }, { contentHash: '0'.repeat(64) },
    { metadata: { ...source.metadata, policyEnvelope: { ...source.metadata.policyEnvelope, expiresAt: now } } },
    { metadata: { ...source.metadata, policyEnvelope: { ...source.metadata.policyEnvelope, allowedApplications: ['reports'] } } }]) {
    const changed = { ...entry, selectedSourceRecord: { ...source, ...change } } as unknown as MemoryRecord;
    assert.equal(readCoverageWatch(pin, changed), null);
  }
  assert.equal(readCoverageWatch(pin, { ...entry, sources: [] }), null);
  const observe = (key: string, title: string) => {
    const result = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'fixture-only', externalId: key,
      url: 'https://example.test/' + key, title, summary: title + '.', publisher: 'Test Wire', publishedAt: now,
      topic: 'WORLD', imageUrl: 'https://example.test/' + key + '.jpg' });
    store.reviewCanonicalNewsProjection(result.projection.id, { decision: 'approve', reason: 'Synthetic source.' });
    store.promoteCanonicalNewsProjection(result.projection.id);
    return result;
  };
  const local = observe('local', 'Havana opens a new passenger ferry terminal in Cuba');
  const other = observe('related', 'Miami ferry operators discuss new routes to Cuba');
  observe('unrelated', 'Miami commuter rail introduces weekend services');
  const station = { id: 'wmobj_' + '4'.repeat(24), subtype: 'radio_station', displayLabel: 'Ferry radio',
    quarantineStatus: 'clear', sensitivity: 'public', reviewStatus: 'unreviewed', metadata: { sourceApp: 'global-feed',
      originSourceId: 'fixture-radio', sourceArea: { countryCode: 'CU', basis: 'station-country', label: 'Cuba' } } } as unknown as WorldMemoryObject;
  const post = { ...station, id: 'wmobj_' + '5'.repeat(24), subtype: 'social_post', displayLabel: 'New schedules for Havana' };
  const unrelated = { ...post, displayLabel: 'Weekend timetable announced', id: 'wmobj_' + '6'.repeat(24) };
  const rejected = { ...post, reviewStatus: 'rejected', id: 'wmobj_' + '7'.repeat(24) } as WorldMemoryObject;
  const service = createArticlePlaceService({ store: () => store, releaseAfterMs: 25 });
  const media = [station, post, unrelated, rejected];
  const reads: SituationReads = {
    source: async () => entry,
    candidates: (query, abort) => index.search(query, 32, true, false, abort),
    references: async ids => store.resolveCanonicalFeedReferences(ids),
    review: async input => ({ record: entry, media,
      articles: store.resolveCanonicalFeedReferences(input.articles.map(id => ({ id, url: '', includeMemorySource: true }))) }),
    media: async () => media, places: service.places,
  };
  const {WorldMemoryReadService} = await import('../src/platform/memory/server/worldMemoryReadService');
  const worker = new WorldMemoryReadService(store);
  const eligible = async (keys:string[]) => (await worker.feedEditions(keys,signal)).map(row => row.articleId).sort();
  const screen = [local.article.id, other.article.id];
  assert.deepEqual(await eligible([local.revision.id,other.revision.id]),[...screen].sort());
  const result = await situationEvidence(pin, reads, signal, screen);
  assert.ok(result);
  assert.deepEqual(result.articles.map(item => item.article.canonicalArticleId).sort(), [...screen].sort());
  assert.equal(result.articles.find(item => item.article.canonicalArticleId === local.article.id)?.article.image, 'https://example.test/local.jpg');
  assert.equal(result.checked?.[0].revision, local.revision.id);
  assert.ok(result.checked?.[1].recordId);
  assert.deepEqual(result.media.map(row => row.id), [station.id, post.id], 'no publisher-only inferred events');
  assert.deepEqual(situationMedia(media, { ...watch, words: ['fuel'] }, result.terms), []);
  const points = extractNewsGeoPointBatch({ articles: result.articles.map(item => item.article), places: new Map(Object.entries(result.places)) });
  assert.equal(points.length, 2);
  const localPoint = points.find(point => point.canonicalArticleId === local.article.id)!;
  const outside = { ...points.find(point => point.canonicalArticleId === other.article.id)!, lat: 25.76, lng: -80.19,
    locationName: 'Miami', geoPrecision: 'city', needsAIReview: false } as NewsGeoPoint;
  const coverage = focusedReporting([localPoint, outside], { ...watch, verified: [], createdAt: now }, result.terms);
  assert.equal(coverage.points.length, 2);
  assert.deepEqual(coverage.related.map(row => row.locationName), ['Miami']);
  assert.ok(situationFrame(place, coverage.related));
  assert.equal(combineSituationPoints([outside, localPoint], result, points).length, 2);
  const { canonicalObjectId } = await import('../src/platform/memory/server/identity/canonicalObjectId');
  const key = 'radio:radio-browser:12345678-aaaa-bbbb-cccc-123456789abc';
  const selectedStation = { ...station, canonicalKey: key, id: canonicalObjectId(key),
    metadata: { ...station.metadata, platform: 'radio-browser', url: 'http://localhost/token', stream: 'never-return' } };
  const withCards = { ...entry, sourceData: { content: { data: { schema: 'gods-eye.world-map-view.v1',
    scene: { id, version: 2, watch: { ...watch, cards: [{ source: key, at: 'sw' }, { source: local.article.id, at: 'nw' }] } } } } } };
  const widgetReads: SituationReads = { ...reads, source: async () => withCards, media: async () => [],
    candidates: async () => [], review: async (input, signal) => {
      assert.deepEqual(input.media, [selectedStation.id]);
      return { ...(await reads.review(input, signal))!, record: withCards, media: [post, selectedStation] };
    } };
  const snapshot = await situationEvidence(pin, widgetReads, signal);
  assert.equal(snapshot?.articles[0]?.article.canonicalArticleId, local.article.id);
  assert.deepEqual(snapshot?.media, []);
  assert.deepEqual(snapshot?.pinnedMedia?.map(row => row.key), [key]);
  assert.ok(!/localhost|never-return/.test(JSON.stringify(snapshot?.pinnedMedia)));
  // Test real provider promotion and policy-filtered lookup. The directory never receives
  // the scene, its terms, or the widget layout.
  const { retainRadioStations } = await import('../src/features/global-feed/server/radio/radioMemory');
  const retained = retainRadioStations(store, [{ schema: 'gods-eye.radio-station/v1', id: key.split(':')[2],
    name: 'Retained Harbour Radio', stream: 'https://example.org/audio', homepage: 'https://example.org/',
    favicon: '', tags: [], country: 'Cuba', countryCode: 'CU', language: 'Spanish', codec: 'MP3', bitrate: 64 }], now);
  assert.equal(retained.get(key.split(':')[2]), selectedStation.id);
  const confirmed = await situationEvidence(pin, { ...widgetReads, review: async (input, signal) => ({
    ...(await widgetReads.review(input, signal))!, media: (await worker.catalog({ objectIds: input.media, subtypes: ['video', 'social_post', 'radio_station'],
      provenance: { app: 'global-feed', kind: 'feed_item' }, limit: input.media.length,
      includeTotal: false, includeRelations: false, policyProfile: 'operator-catalog' }, signal)).objects }) }, signal);
  assert.equal(confirmed?.pinnedMedia?.[0]?.title, 'Retained Harbour Radio');
  assert.equal(confirmed?.pinnedMedia?.[0]?.key, key);
  assert.equal(confirmed?.pinnedMedia?.[0]?.language, 'Spanish');
  assert.ok(!JSON.stringify(confirmed?.pinnedMedia).includes('/audio'));
  const expired = await situationEvidence(pin, { ...widgetReads, review: async (input, signal) => ({ ...(await widgetReads.review(input, signal))!, media: [
    { ...selectedStation, deletedAt: now }, { ...selectedStation, id: post.id },
    { ...selectedStation, metadata: { ...selectedStation.metadata, privateTurn: true } },
  ] }) }, signal);
  assert.deepEqual(expired?.pinnedMedia, []);
  const repeat = { ...localPoint, canonicalStoryId: 'ferry', source: 'Wire', sourceNames: ['Wire', 'The Wire'] };
  assert.equal(suggestedSituations([repeat, repeat, repeat]).length, 0, 'single publisher repeated');
  assert.equal(suggestedSituations([repeat, { ...repeat, source: 'Test Journal' }, { ...repeat, source: 'Test Local' }])[0]?.publishers, 3);

  const unsupported = await worker.reviewEvidence({ record: { id: pin.objectId }, media: [], articles: screen }, signal);
  assert.equal(unsupported, null, 'the real worker refuses a missing watch');
  const visible = (points: NewsGeoPoint[]) => visibleSituationEditions(points, { ...watch, verified: [], createdAt: now }, ['Cuba']);
  const area = visible([localPoint, outside]);
  assert.equal(area.key, visible([outside, localPoint]).key, 'sorting the feed does not trigger another fetch');
  assert.notEqual(area.key, visible([outside, { ...localPoint, canonicalRevisionId: 'a2' }]).key);
  assert.ok(contributingSources(result).has('fixture-radio'));
  assert.ok(contributingSources(result).has(pin.sourceId));
  assert.equal(area.ids.length, 2);
  const busy = visible(Array.from({ length: 121 }, (_, i) => ({ ...localPoint, canonicalArticleId: 'news_article_' + i.toString(16).padStart(24, '0') })));
  assert.equal(busy.ids.length, 120);
  assert.equal(busy.partial, true);
  let commits = 0;
  const editedDuringPlacement = await situationEvidence(pin, { ...reads,
    places: async (input, signal) => {
      const rows = await reads.places(input, signal);
      store.deleteWorldMemoryObject(result.checked![1].recordId!, { reason: 'Synthetic publication withdrawn.' });
      return rows;
    },
    review: async (input, signal) => {
      commits++;
      assert.equal(input.articles.length, 2);
      const reviewed = (await reads.review(input, signal))!;
      return { ...reviewed, media: [station, { ...post, revision: 3, displayLabel: 'An unrelated replacement' }] };
    } }, signal, screen);
  assert.equal(commits, 1, 'one bounded final snapshot, independent of the number of markers');
  assert.deepEqual(editedDuringPlacement?.articles.map(row => row.article.canonicalArticleId), [local.article.id]);
  assert.equal(editedDuringPlacement?.checked?.[1].revision, null);
  assert.equal(Object.keys(editedDuringPlacement!.places).length, 1);
  assert.equal(editedDuringPlacement?.incomplete, true);
  assert.deepEqual(editedDuringPlacement?.media.map(row => row.id), [station.id]);
  const denied = refusedEditions(area.records, editedDuringPlacement!);
  assert.deepEqual(combineSituationPoints([outside, localPoint], undefined, [], denied), [localPoint],
    'failure on retry never brings withdrawn data back');
  const replaced = { ...outside, canonicalRevisionId: 'independent-current-edition' };
  assert.deepEqual(combineSituationPoints([replaced], undefined, [], denied), [replaced],
    'a stale decision on a different edition does not suppress current data');
  const corrected = observe('local', 'Revised timetable applies to Oslo city tram service');
  assert.equal(corrected.article.id, local.article.id);
  assert.notEqual(corrected.revision.id, local.revision.id);
  try {
    assert.deepEqual(await eligible([local.revision.id, other.revision.id, corrected.revision.id]), [local.article.id]);
    assert.deepEqual(await eligible([local.revision.id, other.revision.id]), [],'no prior or withdrawn edition can be re-projected from a cache');
  } finally { worker.close(); }
  const after = await situationEvidence(pin, reads, signal, screen);
  assert.ok(after);
  assert.equal(after.articles.length, 0, 'old matched content and withdrawn publications stay out');
  assert.equal(after.checked?.[0].revision, corrected.revision.id);
  assert.equal(after.checked?.[1].revision, null);
  assert.deepEqual(combineSituationPoints([localPoint, outside], after, []), [], 'live map cache cannot restore either old story');
  assert.equal(await situationEvidence(pin, { ...reads, review: async () => null }, signal), null,
    'a withdrawn watch cancels in-flight retrieval');
  console.log('Situation coverage: exact watch, policy, current publications, source areas, placements, related points, revisions and withdrawal passed.');
} finally {
  index.close();
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
