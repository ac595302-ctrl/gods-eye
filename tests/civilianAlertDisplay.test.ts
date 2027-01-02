import assert from 'node:assert/strict';
import { allAlerts, civilianAlertDisplay } from '../src/features/world-map/runtime/civilianAlertDisplay';
import { CIVILIAN_ALERT_MAX_AGE_MS, type CivilianAlertFeature, type CivilianAlertPosition, type CivilianAlertSnapshot } from '../src/features/world-map/contracts/civilianAlerts';
import { MAP_LAYER_DEFAULTS } from '../src/features/world-map/ui/layerRegistry';

const now = Date.parse('2026-01-01T12:00:00Z');
const date = (offset: number) => new Date(now + offset).toISOString();
const row = (id: string, geometry: CivilianAlertFeature['geometry']): CivilianAlertFeature => ({
  type: 'Feature', id: 'agency:' + id, geometry,
  properties: { id, source: 'Fixture', sourceId: 'agency', title: 'Test notice', area: 'Example district', url: 'https://example.org/info',
    sentAt: date(-100), effectiveAt: date(-50), expiresAt: date(120_000), severity: null },
});
const ring: CivilianAlertPosition[] = [[90, 30], [91, 30], [91, 31], [90, 30]];
const inner: CivilianAlertPosition[] = [[90.5, 30.1], [90.6, 30.2], [90.7, 30.1], [90.5, 30.1]];
const area = row('area', { type: 'MultiPolygon', coordinates: [[ring, inner], [[[92, 30], [93, 30], [93, 31], [92, 30]]]] });
const point = row('point', { type: 'Point', coordinates: [93, 32] });
const named = row('district', null);
const upcoming = row('later', null);
upcoming.properties.effectiveAt = date(10_000);
const snapshot: CivilianAlertSnapshot = {
  retrievedAt: date(0),
  sources: [{ id: 'agency', name: 'Fixture', url: 'https://example.org', coverage: 'Synthetic', state: 'ready', retrievedAt: date(0), count: 4, unmapped: 2 }],
  alerts: { type: 'FeatureCollection', features: [area, point, named, upcoming] },
};
const view = civilianAlertDisplay(snapshot, now);
assert.equal(view.count, 3);
assert.equal(view.next, now + 10_000);
assert.equal(view.drawings.length, 2);
assert.equal(view.drawings[0].paths.length, 3, 'keep the hole and the separate island');
assert.deepEqual(view.drawings[0].paths[1].map(p => [p.lng, p.lat]), inner);
assert.equal(view.drawings[0].label, 'Example district');
assert.deepEqual(view.drawings[1].paths, []);
assert.deepEqual(view.drawings[1].anchor, { lng: 93, lat: 32, altitude: 12 });
assert.deepEqual(view.insight.items![2].info, {}, 'no camera jump or invented point for a named district');
assert.equal(view.insight.items![2].sourceUrl, named.properties.url);
assert.equal(civilianAlertDisplay(snapshot, now + 10_000).count, 4);
assert.equal(civilianAlertDisplay(snapshot, now + 120_000).count, 0);
point.properties.expiresAt = null;
assert.equal(civilianAlertDisplay(snapshot, now).drawings.length, 1, 'an alert without a defined expiry must not remain active');
point.properties.expiresAt = date(CIVILIAN_ALERT_MAX_AGE_MS * 2);
assert.equal(civilianAlertDisplay(snapshot, now + CIVILIAN_ALERT_MAX_AGE_MS).drawings.length, 0);
snapshot.sources[0].state = 'stale';
assert.equal(civilianAlertDisplay(snapshot, now).count, 0);
snapshot.sources[0].state = 'ready';
snapshot.alerts.features = [
  row('invalid', { type: 'Polygon', coordinates: [ring.slice(0, 3)] }),
  row('oversize', { type: 'Polygon', coordinates: Array(121).fill(ring) }),
  row('invalid-point', { type: 'Point', coordinates: [42, 91] }),
  ...Array.from({length: 65}, (_, index) => row(String(index), point.geometry)),
];
const bounded = civilianAlertDisplay(snapshot, now);
assert.equal(bounded.drawings.length, 64);
assert.equal(bounded.count, 68);
assert.equal(bounded.drawings[0].id, 'agency:0');
assert.equal(bounded.filters.pages, 12);
assert.ok(!bounded.drawings.some(item => item.id === 'agency:64'));
const later = civilianAlertDisplay(snapshot, now, false, { ...allAlerts, page: 11 });
assert.ok(later.drawings.some(item => item.id === 'agency:64'), 'paging puts even the final marker on the map');
assert.equal(later.insight.items!.length, 2);
const last = snapshot.alerts.features.at(-1)!;
Object.assign(last.properties, { country: 'Example Republic', countryCode: 'ZZZ', area: 'Lakeside', authority: 'River Service' });
const select = { ...allAlerts, query: 'RIVER lakeside', country: 'ZZZ', feed: 'agency' };
const filtered = civilianAlertDisplay(snapshot, now, false, select);
assert.deepEqual(filtered.drawings.map(d => d.id), ['agency:64']);
assert.equal(filtered.filters.total, 68);
assert.deepEqual(filtered.filters.countries, [{ key: 'ZZZ', name: 'Example Republic' }]);
assert.match(filtered.insight.items![0].detail!, /River Service/);
assert.equal(civilianAlertDisplay(snapshot, now, false, { ...select, feed: 'other' }).drawings.length, 0);
assert.equal(civilianAlertDisplay(snapshot, now + 120_000, false, select).count, 0, 'selection must not bypass expiry');
Object.assign(last.properties, { country: undefined, countryCode: undefined });
snapshot.sources.push({ ...snapshot.sources[0], id: 'second', name: 'Second agency' });
snapshot.alerts.features.push({ ...point, id: 'second:point', properties: { ...point.properties, sourceId: 'second' } });
assert.ok(civilianAlertDisplay(snapshot, now).drawings.some(drawing => drawing.id === 'second:point'), 'one agency cannot take all map slots');
snapshot.sources[1].state = 'unavailable';
const unavailable = civilianAlertDisplay(snapshot, now);
assert.equal(unavailable.insight.agencies![1].url, 'https://example.org');
assert.ok(unavailable.insight.agencies![1].detail.includes('unavailable'));
assert.ok(!unavailable.drawings.some(drawing => drawing.id === 'second:point'));
assert.equal(civilianAlertDisplay(snapshot, now, true).drawings.length, 0, 'transport failure retires polygons and points');
snapshot.sources[1].state = 'ready';
snapshot.sources[1].kind = 'hazard-assessment';
const model = civilianAlertDisplay(snapshot, now).drawings.find(d => d.id === 'second:point');
assert.equal(model!.model, true);
assert.ok(String(model!.info.name).includes('Hazard assessment'));
assert.equal(model!.label, 'Modelled impact');
assert.equal(MAP_LAYER_DEFAULTS.worldCountryBorders, true);
assert.equal(MAP_LAYER_DEFAULTS.civilianAlerts, false);
console.log('Synthetic civilian bulletins: multipart shapes, holes, named areas, points, viewport limits and source expiry passed.');
