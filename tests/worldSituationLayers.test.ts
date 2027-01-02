import assert from 'node:assert/strict';
import { briefingLayers, sameSituationLayers, situationLayerCounts, situationLayerCoverage, situationLayerFocus } from '../src/features/world-map/ui/situationLayers';

// Synthetic provider observations, including a saved area which straddles the date line.
const area = { south: -10, north: 10, west: 175, east: -175 };
const east = { lat: 8, lng: 176 }, west = { lat: -9, lng: -179 };
const outside = { lat: 0, lng: 0 };
const flights = Array.from({ length: 800 }, (_, index) => ({ icao24: String(index), ...east }));
const observations = {
  aviation: [...flights, west, outside, { lat: 0, lng: 181 }, { lat: NaN, lng: -177 }],
  milAviation: [west],
  earthquakes: [outside, { lat: -10, lng: -175 }, { lat: 10, lng: 175 }],
  firms: [outside], threats: [east], cctv: [east],
  txdot: [{ latitude: -9, longitude: -179 }],
  austinMobilityCams: [{ latitude: 8, longitude: 176 }],
  gmailEvidence: [east], worldOutages: [east], cyberC2: [east], ships: [west],
};
const active = Object.fromEntries(Object.keys(observations).map(key => [key, key !== 'milAviation']));
assert.deepEqual(situationLayerCounts(null, active, observations), []);
assert.deepEqual(situationLayerCounts(area, {}, observations), []);
const counts = situationLayerCounts(area, active, observations);
assert.deepEqual(counts, [
  { id: 'aviation', count: 801, first: east },
  { id: 'earthquakes', count: 2, first: { lat: -10, lng: -175 } },
  { id: 'threats', count: 1, first: east },
  { id: 'cctv', count: 1, first: east },
  { id: 'txdot', count: 1, first: west },
  { id: 'austinMobilityCams', count: 1, first: east },
], 'Count the loaded observations, including those beyond the marker cap. Send only a coordinate to the brief.');
assert.ok(sameSituationLayers(counts, situationLayerCounts(area, active, { ...observations, firms: [] })));
assert.ok(!sameSituationLayers(counts, situationLayerCounts(area, { ...active, aviation: false }, observations)));
assert.ok(!sameSituationLayers(counts, situationLayerCounts(area, active, { ...observations, cctv: [west] })));
assert.ok(!sameSituationLayers(counts, situationLayerCounts(area, active, { ...observations, cctv: [east, west] })));

const cameras = { publicTrafficCams: ['nyc-manhattan', 'seattle-north', 'ny511', 'austin-mobility', 'unknown']
  .map(provider => ({ provider, latitude: -9, longitude: -179 })) };
assert.deepEqual(situationLayerCounts(area, { publicTrafficCams: true, trafficNycManhattan: true }, cameras), [
  { id: 'trafficNycManhattan', count: 1, first: west },
  { id: 'publicTrafficCams', count: 1, first: west },
], 'A named camera group and the aggregate switch never count the same row twice.');
assert.deepEqual(situationLayerCounts(area, { publicTrafficCams: true, performanceMode: false }, cameras),
  [{ id: 'publicTrafficCams', count: 3, first: west }]);
assert.deepEqual(situationLayerCounts(area, { trafficSeattleNorth: true }, cameras),
  [{ id: 'trafficSeattleNorth', count: 1, first: west }], 'An old provider snapshot cannot make a disabled group visible.');

const replay = new Date('2026-12-27T10:00:00Z');
const coverage = situationLayerCoverage(counts, active, {
  cctv: { state: 'error', updatedAt: replay.getTime(), message: 'private upstream detail' },
  aviation: { state: 'ready' }, earthquakes: { state: 'loading' }, firms: { state: 'empty' },
  txdot: { state: 'partial' }, threats: { state: 'ready' },
}, replay);
const forLayer = (id: string) => coverage.find(row => row.id === id)!;
assert.ok(!forLayer('milAviation') && !forLayer('gmailEvidence') && !forLayer('ships'));
assert.match(forLayer('cctv').status, /Current locations.*Refresh failed.*saved/);
assert.match(forLayer('cctv').detail, /Last response/);
assert.ok(!JSON.stringify(coverage).includes('private upstream detail'));
assert.match(forLayer('txdot').status, /Partial/);
assert.match(forLayer('aviation').status, /Replay/);
assert.match(forLayer('aviation').detail, /both feeds/);
assert.match(forLayer('aviation').detail, /600 tracks.*240 positions.*earlier snapshots/);
const priorAircraft = situationLayerCoverage(counts, { aviation: true }, { aviation: { state: 'empty' } }, replay)[0];
assert.ok(priorAircraft.count > 0);
assert.equal(priorAircraft.status, 'Replay · current feed empty');
assert.match(forLayer('earthquakes').status, /Refreshing/);
assert.match(forLayer('threats').detail, /100.*point/);
assert.match(forLayer('firms').detail, /250/);
assert.equal(forLayer('firms').first, undefined);
const statuses = ['ready', 'error', 'unavailable', 'empty', 'loading', 'credentials'] as const;
assert.equal(new Set(statuses.map(state => situationLayerCoverage([], { firms: true }, { firms: { state } }, null)[0].status)).size,
  statuses.length, 'an empty area, an empty provider answer and missing coverage have different states');
assert.match(situationLayerCoverage([], { publicTrafficCams: true }, {}, null)[0].detail, /160/);
assert.match(situationLayerCoverage([], { publicTrafficCams: true, performanceMode: false }, {}, null)[0].detail, /300/);

// A Cuba-wide row describes the whole watched geography. The provider's first flight may be
// offshore, and feed order is arbitrary. The camera must keep Cuba and its active flights in view.
const cubaArea = { south: 19.7, north: 23.5, west: -85, east: -74 };
const cubaPlace = { label: 'Cuba', country: 'Cuba', countryCode: 'CU', kind: 'country' as const,
  lat: 21.5, lng: -79, range: 1_600_000, area: cubaArea, aliases: [] };
const cubaWatch = { area: cubaArea, place: cubaPlace, words: [], verified: [], createdAt: '2026-12-27T10:00:00Z' };
const flightCoverage = { id: 'aviation', label: 'Civil aviation', state: 'ready' as const, status: 'Loaded', detail: '', count: 3, first: { lat: 19.8, lng: -84.8 } };
const cubaFocus = { lat: 21.5, lng: -79, range: 1_600_000, fitPlace: true };
assert.deepEqual(situationLayerFocus(cubaWatch, flightCoverage), cubaFocus);
assert.deepEqual(situationLayerFocus(cubaWatch, { ...flightCoverage, first: { lat: 23, lng: -75 } }), cubaFocus);
assert.equal(situationLayerFocus(cubaWatch, { ...flightCoverage, first: { lat: 20, lng: 0 } }), undefined, 'a stale flight from another area never moves the camera');
assert.equal(situationLayerFocus(cubaWatch, { ...flightCoverage, count: 0 }), undefined);
assert.deepEqual(situationLayerFocus(cubaWatch, { ...flightCoverage, id: 'cctv' }), { ...flightCoverage.first, range: 35_000, fitPlace: true });

// Globally enabled camera networks outside a region should never be its headline.
const signals = situationLayerCoverage([], {austinMobilityCams:true, milAviation:true}, {}, null);
assert.deepEqual(briefingLayers(signals).map(row=>row.id), ['milAviation']);
assert.ok(briefingLayers(signals.map(row=>({...row,count:1,first:east}))).some(row=>row.id==='austinMobilityCams'));
