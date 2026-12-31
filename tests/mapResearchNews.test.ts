import assert from 'node:assert/strict';
import { researchNewsAt, researchTimeNotice } from '../src/features/world-map/ui/mapResearchNews';
import type { NewsGeoPoint } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import { mapSnapshotSchema, mapPointSchema, MAP_RESEARCH_MAX_BYTES } from '../src/shared/mapResearch';
import { indexMapResearchPoints, boundMapResearchPoints } from '../src/shared/mapResearchIndex';
import { readMapContext } from '../src/features/ask-ai/server/research/mapContextRead';

const clock = new Date('2026-04-21T10:00:00.000Z');
const item: NewsGeoPoint = {
  id: 'visible', source: 'Synthetic publisher', sourceType: 'flash-wire', title: 'Public item', summary: 'Public summary',
  categoryLayerId: 'newsConflict', priority: 'breaking', region: 'europe', locationName: 'Fixture place', lat: 41, lng: 12,
  timestamp: clock.getTime(), canonicalArticleIds: ['news_article_visible'],
};
const active = { newsBreaking: true, newsConflict: true, newsEurope: true };
const omit: Partial<NewsGeoPoint>[] = [
  { privateSourceType: 'email' }, { privateSourceType: 'other' }, { privateSourceType: 'twitter' },
  { modelGenerated: true }, { synthetic: true }, { timestamp: clock.getTime() + 1 },
  { timestamp: clock.getTime() - 25 * 3600_000 }, { sourceType: 'custom-layer', layerId: 'hidden' },
];
const mixed = [item, ...omit.map((flags, i) => ({ ...item, id: 'omitted-' + i, title: 'Omitted title',
  locationName: 'Omitted place', image: 'https://example.org/omitted.png', url: 'https://example.org/omitted',
  canonicalArticleIds: ['news_article_omitted'], ...flags }))];
const selected = researchNewsAt(mixed, clock, active, [{ id: 'hidden', enabled: false }]);
assert.doesNotMatch(JSON.stringify(selected), /omitted/i);
assert.equal(selected.points.length, 1);
assert.equal(selected.stories.length, 1);
assert.deepEqual(selected.stories[0].articleIds, ['news_article_visible']);
const record = selected.points[0];
assert.equal(record.layerId, 'newsConflict');
assert.deepEqual(record.layerIds, ['newsBreaking', 'newsEurope']);
const snapshot = mapSnapshotSchema.parse({ camera: null, mapTime: clock.toISOString(), layers: [], notices: [researchTimeNotice(clock)], points: selected.points });
const indexed = indexMapResearchPoints(snapshot.points);
for (const layerId of Object.keys(active)) {
  assert.equal(indexed.counts.get(layerId), 1);
  const read = readMapContext(snapshot, { layerId });
  assert.equal(read.head.matched, 1);
  assert.equal(read.points[0].id, item.id);
}
assert.equal(readMapContext(snapshot, {}).head.matched, 1);
assert.match(snapshot.notices[0], /Camera locations.*current sources/);
assert.match(researchTimeNotice(null), /Live map/);
assert.equal(mapSnapshotSchema.safeParse({ ...snapshot, mapTime: 'untrusted' }).success, false);
for (const layerIds of [[], [''], [record.layerId], ['a', 'a'], ['a', 'b', 'c', 'd'], ['x'.repeat(121)]]) {
  assert.equal(mapPointSchema.safeParse({ ...record, layerIds }).success, false);
}
assert.equal(researchNewsAt([item], null, {}, []).points.length, 0);
const regionOnly = researchNewsAt([item], null, { newsEurope: true }, []).points[0];
assert.equal(regionOnly.layerId, 'newsEurope');
assert.equal(regionOnly.layerIds, undefined);
const saved: NewsGeoPoint = { ...item, sourceType: 'custom-layer', layerId: 'saved' };
assert.equal(researchNewsAt([saved], null, { newsCustomLayers: false }, [{ id: 'saved', enabled: true }]).points.length, 0);
const named = researchNewsAt([saved], null, { newsCustomLayers: true }, [{ id: 'saved', enabled: true }]).points[0];
assert.equal(named.layerId, 'saved');
assert.deepEqual(named.layerIds, ['newsCustomLayers']);
const unsafe = researchNewsAt([{ ...item, url: 'https://example.org/story?token=omitted', image: 'https://example.org/path?key=omitted' }], null, active, []);
assert.doesNotMatch(JSON.stringify(unsafe), /omitted/);
const many = Array.from({ length: 4000 }, (_, i) => ({ ...record, id: 'item-' + i, summary: 'x'.repeat(1200) }));
const bounded = boundMapResearchPoints(many, null);
assert.ok(Buffer.byteLength(JSON.stringify({ ...snapshot, points: bounded.points })) < MAP_RESEARCH_MAX_BYTES);
for (const layerId of Object.keys(active)) assert.equal(bounded.omittedByLayer.get(layerId), many.length - bounded.points.length);
