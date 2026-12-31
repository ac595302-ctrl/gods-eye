import assert from 'node:assert/strict';
import { mapEvidenceFocusRange, mapFocusCamera, SATELLITE_FOCUS_RANGE } from '../src/features/world-map/ui/mapCameraDefaults';

// Owner report (11 Nov): Fly to location on a satellite dived into the ground below it.
// A satellite's detail carries its altitude and a viewing range; the camera centres on it in orbit.
const starlink = { lat: 20.8744, lng: -47.1865, altitude: 468_000, range: SATELLITE_FOCUS_RANGE };
const camera = mapFocusCamera({ lat: starlink.lat, lng: starlink.lng, range: mapEvidenceFocusRange(starlink), altitude: starlink.altitude });
assert.equal(camera.center.altitude, 468_000, 'the camera centres on the satellite at 468 km');
assert.equal(camera.range, SATELLITE_FOCUS_RANGE, 'from a viewing distance, not a street-level range');
assert.equal(camera.altitudeMode,'ABSOLUTE','orbital focus explicitly uses sea-level altitude');
assert.equal(camera.tilt,0,'orbital acquisition looks directly down at the moving object');
// Places on the ground are unchanged.
assert.equal(mapFocusCamera({ lat: 30, lng: -97 }).center.altitude, 0);
assert.equal(mapFocusCamera({ lat: 30, lng: -97, altitude: Number.NaN }).center.altitude, 0);
// Out-of-range altitudes are clamped, never passed to the map as invalid camera input.
assert.equal(mapFocusCamera({ lat: 0, lng: 0, altitude: -50 }).center.altitude, 0);
assert.equal(mapFocusCamera({ lat: 0, lng: 0, altitude: 9e9 }).center.altitude, 5_000_000);
console.log('mapSatelliteFocus ok');
