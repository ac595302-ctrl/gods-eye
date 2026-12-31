import assert from 'node:assert/strict';
import { boundMapResearchPoints, indexMapResearchPoints, mapResearchBoundNotice } from '../src/shared/mapResearchIndex';
import { MAP_RESEARCH_MAX_BYTES, MAP_RESEARCH_MAX_POINTS, mapSnapshotSchema } from '../src/shared/mapResearch';
import { newsPointLayerIds } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

// F-024: the native picker showed 21,686 points, and the host rejected the whole snapshot
// (maximum 12,000 points), so Ask Map could not be asked anything on a busy map. The client
// now sends a deterministic, disclosed selection within the host budget.
const layers = ['earthquakes', 'firms', 'newsEurope', 'flights'];
const points = Array.from({ length: 21_686 }, (_, i) => ({ id: 'p' + i, title: 'Event ' + i, summary: 'Observed detail. '.repeat(10), layerId: layers[i % 4], lat: (i % 160) - 80, lng: (i % 340) - 170 }));
const camera = { lat: 10, lng: 20 };
const bounded = boundMapResearchPoints(points, camera);
assert.equal(bounded.points.length, MAP_RESEARCH_MAX_POINTS, 'the selection fills the point budget');
assert.equal(bounded.total, 21_686);
for (const layer of layers) assert.ok(bounded.points.filter((p) => p.layerId === layer).length >= 2_900, `${layer} contributes its share`);
assert.equal([...bounded.omittedByLayer.values()].reduce((a, b) => a + b, 0), 21_686 - MAP_RESEARCH_MAX_POINTS, 'every omission is counted');
const snapshot = { camera, layers: [], points: bounded.points, notices: [mapResearchBoundNotice(bounded)!] };
assert.ok(mapSnapshotSchema.safeParse(snapshot).success, 'the host schema accepts the bounded snapshot');
assert.ok(Buffer.byteLength(JSON.stringify(snapshot)) <= MAP_RESEARCH_MAX_BYTES);
assert.match(snapshot.notices[0], /includes 12000 of 21686 available map events/);
assert.ok(snapshot.notices[0].length <= 500);
assert.deepEqual(boundMapResearchPoints(points, camera).points.map((p) => p.id), bounded.points.map((p) => p.id), 'deterministic');
// Nearest the camera first: within a layer, every kept point is at least as near as every omitted one.
const near = (p: { lat: number; lng: number }) => (p.lat - camera.lat) ** 2 + ((p.lng - camera.lng) * Math.cos(((p.lat + camera.lat) / 2) * Math.PI / 180)) ** 2;
const keptIds = new Set(bounded.points.map((p) => p.id));
const firms = points.filter((p) => p.layerId === 'firms');
assert.ok(Math.max(...firms.filter((p) => keptIds.has(p.id)).map(near)) <= Math.min(...firms.filter((p) => !keptIds.has(p.id)).map(near)));

// The byte budget binds too: large summaries.
const heavy = points.slice(0, 6_000).map((p) => ({ ...p, summary: 'x'.repeat(1_200) }));
const byBytes = boundMapResearchPoints(heavy, null);
assert.ok(byBytes.points.length < 6_000 && byBytes.omittedByLayer.size > 0);
assert.ok(Buffer.byteLength(JSON.stringify({ camera: null, layers: [], points: byBytes.points, notices: [] })) <= MAP_RESEARCH_MAX_BYTES);

// Within budget, nothing changes and no notice is added.
const small = points.slice(0, 500);
assert.equal(boundMapResearchPoints(small, camera).points, small);
assert.equal(mapResearchBoundNotice(boundMapResearchPoints(small, camera)), null);

// F-023: a news point counts under every layer the globe shows it in, not just its primary one.
const news = { sourceType: 'unified-news' as const, priority: 'breaking' as any, category: undefined, categoryLayerId: 'newsConflict', region: 'europe' as const };
assert.deepEqual(newsPointLayerIds(news), ['newsBreaking', 'newsConflict', 'newsEurope']);
assert.deepEqual(newsPointLayerIds({ ...news, sourceType: 'custom-layer', layerId: 'custom-1' }), ['custom-1', 'newsCustomLayers']);
assert.deepEqual(newsPointLayerIds({ ...news, priority: 'normal', region: 'global' }), ['newsConflict']);
const indexed = indexMapResearchPoints([{ id: 'n1', title: 'N', lat: 1, lng: 1, layerId: 'newsConflict' }, { id: 'q1', title: 'Q', lat: 1, lng: 1, layerId: 'earthquakes' }], (p) => p.id === 'n1' ? newsPointLayerIds(news) : []);
assert.equal(indexed.counts.get('newsEurope'), 1, 'a regional layer is no longer zero');
assert.equal(indexed.counts.get('newsConflict'), 1, 'and its primary layer is not double-counted');
assert.equal(indexed.counts.get('earthquakes'), 1);
console.log('Ask Map context stays within the host budget with a disclosed per-layer selection; layer counts include every membership.');
