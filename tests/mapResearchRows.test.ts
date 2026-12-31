import assert from 'node:assert/strict';
import { fireTime, isSignalPoint, mapResearchRows, mapSensorPoints } from '../src/features/world-map/runtime/mapResearchRows';
import { outagesAt } from '../src/features/world-map/runtime/mapTimeline';
import { publicCameraScope } from '../src/features/world-map/ui/layerRegistry';
import { readMapContext } from '../src/features/ask-ai/server/research/mapContextRead';
import { mapPointSchema } from '../src/shared/mapResearch';
import { normalizeCyberC2, normalizeFires, normalizeMilitary, normalizeOutages, normalizeQuakes } from '../src/features/world-map/ui/layerAdapters';

/** A live record reaches Ask Map with its publisher, its values and its time (29 Nov 2026: earthquakes arrived undated
 * and were counted as places; outages did not arrive at all). */
const quake = mapResearchRows('earthquakes', normalizeQuakes({ features: [{ id: 'us1', geometry: { coordinates: [-77, -12, 30] }, properties: { mag: 5.2, title: 'M 5.2 - 20 km W of Lima', url: 'https://earthquake.usgs.gov/us1', time: Date.UTC(2026, 10, 29, 11, 5) } }] }))[0];
assert.deepEqual(quake, { id: 'earthquakes:us1', title: 'M 5.2 - 20 km W of Lima', summary: 'Magnitude 5.2; USGS past-day feed.', lat: -12, lng: -77, layerId: 'earthquakes', source: 'USGS', url: 'https://earthquake.usgs.gov/us1', date: '2026-11-29T11:05:00.000Z' });
const unmeasured = mapResearchRows('earthquakes', [{ id: 'x', lat: 1, lng: 1, mag: null, title: 'Earthquake', timestamp: undefined }])[0];
assert.equal(unmeasured.date, undefined, 'no time is invented'); assert.match(unmeasured.summary!, /not reported/);

assert.equal(fireTime({ acqDate: '2026-11-29', acqTime: '42' }), '2026-11-29T00:42:00.000Z'); assert.equal(fireTime({ acqDate: '2026-11-29', acqTime: 1305 }), '2026-11-29T13:05:00.000Z');
assert.equal(fireTime({ acqDate: '2026-11-29', acqTime: '' }), null, 'a day without its time is not an hour'); assert.equal(fireTime({ acqDate: '', acqTime: '1305' }), null); assert.equal(fireTime({ acqDate: '2026-11-29', acqTime: '2561' }), null);
const fire = mapResearchRows('firms', normalizeFires({ fires: [{ id: 'f1', latitude: '10.5', longitude: '20.5', acqDate: '2026-11-29', acqTime: '0110', confidence: 'h', frp: '12.4', instrument: 'VIIRS' }] }))[0];
assert.equal(fire.source, 'NASA FIRMS'); assert.equal(fire.date, '2026-11-29T01:10:00.000Z'); assert.match(fire.summary!, /not a ground report; confidence: h; radiative power 12.4 MW/);

const outage = mapResearchRows('worldOutages', normalizeOutages({ anchors: { SD: { lat: 15, lng: 32 } }, events: [{ id: 'a', source: 'ioda', countries: ['SD'], start: '2026-11-28T03:00:00Z', end: null, cause: null }, { id: 'b', source: 'cloudflare-radar', countries: ['SD'], start: '2026-11-29T09:00:00Z', end: null, cause: 'POWER_OUTAGE' }] }))[0];
assert.equal(outage.date, '2026-11-29T09:00:00.000Z', 'the newest start'); assert.equal(outage.source, 'IODA, Cloudflare Radar'); assert.equal(outage.approximate, true); assert.match(outage.summary!, /power outage; 2 ongoing; placed at the country/);
const c2 = mapResearchRows('cyberC2', normalizeCyberC2({ anchors: { NL: { lat: 52, lng: 5 } }, indicators: [{ source: 'feodo', country: 'NL', value: '192.0.2.1', labels: ['QakBot'] }] }))[0];
assert.equal(c2.date, undefined); assert.equal(c2.approximate, true); assert.match(c2.summary!, /QakBot; a blocklist entry, not an observed attack/);

// An aircraft's position time is not an event: it is said, not dated.
const plane = mapResearchRows('aviation', [{ icao24: 'abc', callsign: 'TEST1', country: 'France', lat: 48, lng: 2, alt: 10_000, velocity: 230.4, heading: 90, positionAt: Date.UTC(2026, 10, 29, 12) }])[0];
assert.equal(plane.id, 'aviation:abc'); assert.equal(plane.title, 'TEST1'); assert.equal(plane.date, undefined); assert.equal(plane.summary, 'Registered in France; 10,000 m altitude; 230 m/s; 90 degrees heading; position received 2026-11-29T12:00:00.000Z.');
// A layer without its own rule keeps the record's source.
assert.equal(mapResearchRows('publicTrafficCams', [{ id: 'c', lat: 1, lng: 1, name: 'Cam', source: 'WSDOT' }])[0].source, 'WSDOT');
assert.deepEqual(mapResearchRows('earthquakes', [{ lat: 'x', lng: 1 }, { lat: 91, lng: 0 }]), [], 'no place, no record');
for (const point of [quake, unmeasured, fire, outage, c2, plane]) mapPointSchema.parse(point);

assert.equal(isSignalPoint(quake), true); assert.equal(isSignalPoint({ layerId: 'earthquakes', title: 'M 1.1 - 5 km NW of The Geysers, CA', summary: 'Magnitude 1.1; USGS past-day feed.' }), false);
assert.equal(isSignalPoint(unmeasured), false); assert.equal(isSignalPoint(fire), false); assert.equal(isSignalPoint({ layerId: 'newsWorld', title: 'Story', summary: '' }), true);
const military = mapResearchRows('milAviation', normalizeMilitary({ ac: [{ hex: 'def', lat: 25, lon: -81, gs: 280, alt_baro: 10_000 }] }))[0];
assert.match(military.summary!, /3,048 m altitude; 280 knots/);
assert.doesNotMatch(military.summary!, /m\/s/);

const cameras = [
  { id: 'fl', provider: 'fl511', providerLabel: 'Florida 511', latitude: 28, longitude: -81 },
  { id: 'ny', provider: 'nyc-manhattan', providerLabel: 'NYC', latitude: 40, longitude: -73 },
];
const capture = (active: Record<string, boolean>) => mapSensorPoints({ active, publicScope: publicCameraScope(active), replay: true },
  { publicTrafficCams: cameras, earthquakes: [{ id: 'retained', lat: 41, lng: 17 }], satellites: [{ layerId: 'satellitesGps', noradId: 1, lat: 2, lng: 1 }] });
const named = capture({ trafficFlorida511: true });
assert.deepEqual(named.map(point => [point.layerId, point.id, point.source]), [['trafficFlorida511', 'publicTrafficCams:fl', 'Florida 511']]);
const mapTime = '2026-12-23T08:00:00.000Z';
const snapshot = { points: named, mapTime, layers: [], camera: null, notices: [] };
const florida = readMapContext(snapshot, { layerId: 'trafficFlorida511' });
assert.equal(florida.head.mapTime, mapTime);
assert.equal(florida.head.matched, 1);
assert.equal(readMapContext(snapshot, { layerId: 'publicTrafficCams' }).head.matched, 0);
const grouped = capture({ publicTrafficCams: true });
assert.equal(grouped.length, 1);
const renamed = capture({ publicTrafficCams: true, trafficNycManhattan: true, satellitesGps: true });
assert.equal(renamed.find(point => point.source === 'NYC')?.layerId, 'trafficNycManhattan');
assert.equal(renamed.find(point => point.source === 'NYC')?.id, grouped[0].id);
assert.equal(renamed.find(point => point.layerId === 'satellitesGps')?.id, 'satellites:1');
const events = normalizeOutages({ anchors: { SD: { lat: 15, lng: 32 } }, events: [
  { id: 'before', source: 'ioda', countries: ['SD'], start: '2026-12-23T07:00:00Z', end: null, cause: 'power' },
  { id: 'after', source: 'ioda', countries: ['SD'], start: '2026-12-23T09:00:00Z', end: null, cause: 'future' },
] });
const replay = mapSensorPoints({ active: { threats: true, worldOutages: true }, publicScope: new Map(), replay: true }, {
  worldOutages: outagesAt(events, new Date(mapTime)),
  threats: [{ id: 'storm', lat: 1, lng: 2, reportedAt: Date.parse(mapTime), magnitude: { value: 8, unit: 'kt' },
    description: 'future report', status: 'closed', latestMagnitude: { value: 50, unit: 'kt' } }],
});
assert.equal(replay[1].date, mapTime);
assert.match(replay[1].summary!, /8 kt/);
assert.match(replay[0].summary!, /power/);
assert.doesNotMatch(JSON.stringify(replay), /future|50 kt|closed/);
console.log('mapResearchRows: ok');
