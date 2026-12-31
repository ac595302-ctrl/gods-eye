import assert from 'node:assert/strict';import {WORLD_MAP_INITIAL_CENTER,WORLD_MAP_INITIAL_RANGE,mapFocusCamera,currentMapPose,isInitialWorldMapPose} from '../src/features/world-map/ui/mapCameraDefaults';
assert.equal(WORLD_MAP_INITIAL_CENTER.altitude,0);assert.equal(WORLD_MAP_INITIAL_RANGE,20000000);assert.deepEqual(mapFocusCamera({lat:0,lng:0}),{center:{lat:0,lng:0,altitude:0},altitudeMode:'ABSOLUTE',range:18000,tilt:45,heading:0});assert.equal(mapFocusCamera({lat:30,lng:-97,range:9000}).range,9000);
assert.throws(()=>mapFocusCamera({lat:95,lng:0}));assert.throws(()=>mapFocusCamera({lat:0,lng:0,range:0}));
assert.equal(currentMapPose(null), null);
assert.equal(currentMapPose({ center: null, range: 1 }), null);
const host = { center: { lat: 0, lng: -180 }, range: 80_000 };
assert.deepEqual(currentMapPose(host), { lat: 0, lng: -180, range: 80_000 }, 'unknown orientation and motion stay unknown');
const first = currentMapPose({ ...host, heading: 0, tilt: 0 }, true);
host.center.lat = 31;
assert.deepEqual(first, { lat: 0, lng: -180, range: 80_000, heading: 0, tilt: 0, steady: true }, 'the capture owns plain coordinates');
assert.deepEqual(currentMapPose(host, false), { lat: 31, lng: -180, range: 80_000, steady: false });
for (const invalid of [{ range: 0 }, { range: Infinity }, { heading: NaN }, { tilt: 95 }, { center: { lat: 92, lng: 1 } }]) {
  assert.equal(currentMapPose({ ...host, ...invalid }), null);
}
console.log('World orbital range/ground centre separation, explicit city range, zero and invalid focus bounds passed.');

assert.equal(isInitialWorldMapPose(null), true);
assert.equal(isInitialWorldMapPose({ lat: 20, lng: 0, range: 20_000_000 }), true);
assert.equal(isInitialWorldMapPose({ lat: 21.5, lng: -79, range: 1_600_000 }), false, 'a retained Cuba view is not reset');
assert.equal(isInitialWorldMapPose({ lat: 20, lng: 0, range: 100_000 }), false, 'an operator zoom takes precedence');
const globe = { lat: 20, lng: 0, range: 20_000_000 };
assert.equal(isInitialWorldMapPose({ ...globe, heading: 45 }), false, 'remembered heading takes precedence');
assert.equal(isInitialWorldMapPose({ ...globe, tilt: 38 }), false, 'remembered tilt takes precedence');
assert.equal(isInitialWorldMapPose({ ...globe, heading: 0, tilt: 0 }), true);
