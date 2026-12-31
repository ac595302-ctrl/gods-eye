import assert from 'node:assert/strict';
import { closeMapLevel, newsHasSpot, newsLocationLabel, planCloseMapPreview, type CloseMapEntry, type Box } from '../src/features/world-map/ui/closeMapPreview';
import { mapProjector } from '../src/features/world-map/runtime/mapProjection';
import type { NewsGeoPoint } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

const view = { center: { lat: 51.51, lng: -.12 }, range: 4_500, heading: 15, tilt: 22, fov: 35 };
const project = mapProjector(view, 1200, 800, 0)!;
const bounds: Box = { left: 170, top: 110, right: 1100, bottom: 700 };
const camera = (id: string, lat: number, lng: number): CloseMapEntry => ({ id, lat, lng, kind: 'camera', camera: { id, name: id, lat, lng, provider: 'Public fixture' }, onSelect() {} });
const news = (id: string, lat: number, lng: number, precision: NewsGeoPoint['geoPrecision']): CloseMapEntry & { kind:'news' } => ({ id, lat, lng, kind: 'news', news: { id, lat, lng, geoPrecision: precision, title: id, source: 'fixture' } as NewsGeoPoint, onSelect() {} });
const entries = [camera('a', 51.51, -.122), camera('b', 51.512, -.127), camera('c', 51.507, -.111), camera('a', 51.51, -.122), camera('far', 0, 0), news('precise', 51.51, -.114, 'coordinates'), news('city', 51.51, -.12, 'city'), news('unknown', 51.51, -.12, undefined)] as const;
assert.equal(closeMapLevel(4500), 'district'); assert.equal(closeMapLevel(1600), 'street'); assert.equal(closeMapLevel(500), 'junction'); assert.equal(closeMapLevel(25001), null);
assert.equal(newsHasSpot(entries[5].news), true); assert.equal(newsHasSpot(entries[6].news), false); assert.equal(newsHasSpot(entries[7].news), false);
assert.equal(newsLocationLabel(entries[6].news), 'City-level location');
const all = planCloseMapPreview(entries, 'district', project, bounds);
assert.ok(all.some(row => row.entry.id === 'precise'), 'a source-supported point remains visible');
assert.ok(all.some(row => row.entry.kind === 'camera' && row.box));
assert.equal(all.filter(row => row.entry.id === 'a').length, 1, 'duplicate provider id rendered once');
assert.ok(all.every(row => !['far', 'city', 'unknown'].includes(row.entry.id)));
for (const row of all) {
  assert.deepEqual(row.at, project(row.entry.lat, row.entry.lng), 'marker uses the projected source coordinate');
  if (!row.box) continue;
  assert.ok(row.box.left >= bounds.left && row.box.right <= bounds.right && row.box.top >= bounds.top && row.box.bottom <= bounds.bottom);
  assert.ok(row.connector && row.connector.x >= row.box.left && row.connector.x <= row.box.right);
  for (const other of all) {
    if (other === row || !other.box) continue;
    assert.ok(row.box.right <= other.box.left || row.box.left >= other.box.right || row.box.bottom <= other.box.top || row.box.top >= other.box.bottom, 'cards never overlap');
  }
}
const replay = planCloseMapPreview(entries, 'district', project, bounds, false);
assert.ok(replay.some(row => row.entry.kind === 'camera'));
assert.ok(replay.every(row => row.entry.kind !== 'camera' || !row.box), 'no current still card in past timeline');
console.log('closeMapPreview: real projection, source precision, collision, replay and bounded cards passed.');
