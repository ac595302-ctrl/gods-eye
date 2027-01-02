import {regionalAccuracy} from '../src/features/world-map/contracts/aircraftObservation';
import { planesFrom } from '../src/features/world-map/server/live/mapLiveSources';
import { TrackHistory } from '../src/features/world-map/runtime/mapTimeline';
import { normalizeMilitary, normalizeOpenSky, normalizeRegionalAircraft } from '../src/features/world-map/ui/layerAdapters';
import assert from 'node:assert/strict';
import { aircraftRegion, aircraftReceipt, loadAircraft, OpenSkyAccessChanged, readOpenSkyAccess } from '../src/features/world-map/ui/aircraftFeed';
import { situationLayerCounts, situationLayerCoverage } from '../src/features/world-map/ui/situationLayers';

const area = { south: 20, north: 24, west: -85, east: -73 };
const view = {lat: 0, lng: 0};
assert.equal(aircraftRegion(area, view), '22/-79');
assert.equal(aircraftRegion({...area, west: 170, east: -170}, view), '22/180');
assert.equal(aircraftRegion(null, {lat: NaN, lng: 30}), '');

const upstream = globalThis.fetch;
const requests: string[] = [];
const signal = new AbortController().signal;
const at = Date.now() - 45_000;
const flight = {hex:'abc',lat:22,lon:-80,gs:100,alt_baro:10000,seen_pos:3,track:0};
for (const dbFlags of ['0', '1', {}, -2, null, false, 0.5, NaN]) {
  assert.equal(normalizeRegionalAircraft({ now: at, ac: [{...flight, dbFlags}] }).length, 0);
}
for (const alt_baro of [null, false, ' ', [], {}, NaN]) {
  const malformed = {...flight, alt_baro, dbFlags: 2, track: false, mag_heading: 295};
  const [missing, measured] = normalizeRegionalAircraft({ now: at, ac: [malformed, {...malformed, alt_geom: 10000}] });
  assert.equal(missing.alt, null);
  assert.equal(measured.alt, 3048);
  assert.equal(measured.heading, 295);
}
const json = (value: unknown, state = 'cached') => Response.json(value, {headers:{
  'X-Feed-Fetched-At': new Date(at).toISOString(), 'X-Feed-Cache': state,
}});
try {
  globalThis.fetch = async url => {
    requests.push(String(url));
    return json({now: at, ac:[
      flight, {...flight, dbFlags: 3}, {...flight, lat:null}, {...flight, hex:'  '},
    ]});
  };
  const regional = await loadAircraft(signal, aircraftRegion(area, view));
  assert.deepEqual(requests, ['/api/adsb/point/22/-79/250']);
  assert.equal(regional.rows.length, 1);
  const row = regional.rows[0];
  assert.equal(row.positionAt, at - 3000);
  assert.equal(row.heading, 0);
  assert.equal(row.alt, 3048);
  assert.equal(row.velocity, 100 * 1852 / 3600);
  assert.equal(aircraftReceipt(regional).updatedAt, at);
  assert.equal(aircraftReceipt(regional).state, 'partial');
  const switches = {aviation:true};
  const counts = situationLayerCounts(area, switches, {aviation:regional.rows});
  const [reading] = situationLayerCoverage(counts, switches, {aviation:{ state:'ready', ...aircraftReceipt(regional) }}, null);
  assert.equal(reading.count, 1);
  assert.equal(regional.sample.region, '22/-79');
  const [retained] = situationLayerCoverage(counts, switches, {aviation:{ ...aircraftReceipt(regional), retained:true, state:'error', message:'Fetch failed.' }}, null);
  assert.match(retained.status,/Regional · earlier/);
  assert.match(retained.detail,/22\.0°, -79\.0°/);
  assert.match(reading.detail, /250 nm/);
  assert.match(reading.status, /regional/);
  assert.match(reading.detail, /ODbL 1\.0/);
  const licensed: string[] = [];
  globalThis.fetch = async url => {
    licensed.push(String(url));
    return url === '/api/aircraft/provider-access' ? json({openSkyOperational:true}) : json({states:null});
  };
  assert.equal((await loadAircraft(signal,'22/-79',true)).regional, false);
  assert.deepEqual(licensed,['/api/aircraft/provider-access','/api/opensky/states/all']);
  globalThis.fetch = async url => {
    if (url === '/api/aircraft/provider-access') return json({openSkyOperational:true});
    if (url === '/api/opensky/states/all') return new Response('',{status:429});
    return json({now:at, ac:[]});
  };
  assert.equal((await loadAircraft(signal,'22/-79',true)).regional, true, 'licensed provider outage uses the regional source');
  const denied: string[] = [];
  globalThis.fetch = async url => { denied.push(String(url)); return json({openSkyOperational:false}); };
  assert.equal(await readOpenSkyAccess(signal), false);
  await assert.rejects(loadAircraft(signal,'22/-79',true), OpenSkyAccessChanged);
  assert.deepEqual(denied,['/api/aircraft/provider-access','/api/aircraft/provider-access']);
  await assert.rejects(loadAircraft(signal,''), /Choose a valid map location/);
  assert.equal(denied.length, 2);
  const owner = new AbortController();
  let calls = 0;
  globalThis.fetch = async () => { calls++; owner.abort(); throw Error(); };
  await assert.rejects(loadAircraft(owner.signal, '22/-79'), {name:'AbortError'});
  assert.equal(calls, 1);
  globalThis.fetch = async () => json({ac:[{...flight, dbFlags:1}], now:at}, 'stale');
  const military = await loadAircraft(signal);
  assert.equal(military.rows[0].velocity, 100);
  assert.match(aircraftReceipt(military).message!, /Earlier/);
} finally { globalThis.fetch = upstream; }
console.log('Aircraft regional fallback, receipt time, flags, coordinates, units, abort and empty response passed.');

const invalid = [null, { ...flight, hex: ' ' }, { ...flight, lat: 95 }, { ...flight, lon: 181 }, { ...flight, lat: '' }];
for (const value of [null, undefined, -1, Number.NaN, Infinity]) {
  const payload = { now: at, ac: [{ ...flight, seen_pos: value }, ...invalid] };
  const research = planesFrom(payload), globe = normalizeMilitary(payload);
  assert.equal(research.length, 1);
  assert.equal(globe.length, 1);
  assert.equal(research[0].row.date, undefined, 'missing position time is not a fresh location');
  assert.equal(globe[0].positionAt, null);
}
assert.equal(planesFrom({now:at/1000, ac:[flight]})[0].row.date, new Date(at-3000).toISOString());
assert.equal(planesFrom({now:at+3_600_000, ac:[flight]})[0].row.date, undefined);
assert.equal(normalizeOpenSky({states:[[' ', 'TEST', 'US', at/1000,0,-77,22], [null,'TEST', '', at/1000,0,90,2]]}).length, 0);
const history = new TrackHistory<typeof flight & {lng:number}>(1, 3);
const row = { ...flight, lng: flight.lon };
history.beginSample('global');
history.record([row], v => v.hex, at);
history.beginSample('22/-79');
history.record([{ ...row, hex: 'second' }], v => v.hex, at+1);
assert.equal(history.at(at).length, 0, 'retired scope stays out of regional replay');
assert.equal(history.at(at+1)[0].hex, 'second', 'a full pool cannot starve a new scope');

const qualityRows = normalizeRegionalAircraft({now:at, ac:[...[0,1,7,8,11,12,'8',null].map(nac_p=>({...flight,nac_p})),{...flight,nac_p:8,dbFlags:1}]});
assert.deepEqual(regionalAccuracy(qualityRows), {higher:2,lower:2,unknown:4});
assert.equal(regionalAccuracy([{}, {nacp:0}]), undefined);
