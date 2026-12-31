import assert from 'node:assert/strict';
import { PerspectiveCamera } from 'three';
import { orbitalPoint, syncCameraToMap } from '../src/features/world-map/ui/components/orbitalModelRenderer';
import { fitPlaceCamera } from '../src/features/world-map/ui/placeCamera';
import { orderNearbyStories } from '../src/features/world-map/ui/newsReader';
import type { NewsGeoPoint } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

const cuba = { lat: 21.78, lng: -79.5, range: 1_580_000 };
const viewport = { width: 1440, height: 900, fov: 35, left: 304, right: 322, top: 73, bottom: 86 };
// Independent projection through the WGS84 renderer used for actual markers.
for (const frame of [viewport, { ...viewport, right: 0 }, { ...viewport, left: 0 },
  { ...viewport, width: 1024, height: 670, left: 0, right: 370, bottom: 120 }]) {
  for (const place of [cuba, { lat: 10.39, lng: -75.5, range: 48_000 },
    { lat: 34.05, lng: -118.25, range: 300_000 }, { lat: -16, lng: 179.99, range: 560_000 }]) {
    const pose = fitPlaceCamera(place, frame);
    const camera = new PerspectiveCamera(35, 1, 100, 80_000_000);
    assert(syncCameraToMap(camera, { ...pose, fov: frame.fov }, frame.width, frame.height));
    camera.updateMatrixWorld();
    const point = orbitalPoint(place.lat, place.lng, 0).project(camera);
    const dx = (point.x * frame.width - frame.left + frame.right) / 2;
    const dy = (-point.y * frame.height - frame.top + frame.bottom) / 2;
    assert(Math.abs(dx) < 3 && Math.abs(dy) < 3, JSON.stringify({ frame, place, dx, dy }));
    assert(pose.tilt > 40 && pose.tilt <= 76);
    assert(pose.center.lng >= -180 && pose.center.lng <= 180);
  }
}
assert.equal(fitPlaceCamera({ ...cuba, altitude: 420000 }, viewport).tilt, 0);
assert.equal(fitPlaceCamera({ ...cuba, range: 40_000_000 }, viewport).tilt, 0);
assert.throws(() => fitPlaceCamera({ ...cuba, lat: 99 }, viewport));
const fresh = { id: 'new', recordDate: new Date().toISOString() } as NewsGeoPoint;
const old = { id: 'old', recordDate: '2020-12-01', image: 'https://example.org/photo.jpg' } as NewsGeoPoint;
const list = [old, fresh];
assert.equal(orderNearbyStories(list)[0].id, 'new');
assert.equal(list[0].id, 'old');
console.log('Fit holds the projected location within 3 px with asymmetric panels, a changed height, or a date-line crossing. Old photos stay behind fresh reports.');
