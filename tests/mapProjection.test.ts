import assert from 'node:assert/strict';
import * as THREE from 'three';
import {mapProjector} from '../src/features/world-map/runtime/mapProjection';
import {orbitalBasis,orbitalPoint,syncCameraToMap} from '../src/features/world-map/ui/components/orbitalModelRenderer';

/** The HTML layers' projection agrees with the WebGL overlays' camera (three.js) to a fraction of a pixel. */
const cases=[
 {center:{lat:20,lng:0,altitude:0},range:20_000_000,tilt:0,heading:0,fov:35},
 {center:{lat:46.2,lng:6.1,altitude:400},range:40_000,tilt:45,heading:30,fov:35},
 {center:{lat:-33.9,lng:151.2,altitude:0},range:2_500_000,tilt:20,heading:-60,fov:35},
 {center:{lat:10.67,lng:122.95,altitude:17},range:39_976,tilt:45,heading:0,fov:35,cameraPosition:{lat:10.4134,lng:122.95,altitude:28346.8}},
];
const width=1100,height=760;
for(const view of cases){
 const camera=new THREE.PerspectiveCamera(35,1,.05,150_000_000);
 assert.ok(syncCameraToMap(camera,view as any,width,height));camera.updateMatrixWorld();
 const project=mapProjector(view,width,height,10_000)!;
 const dLat=Math.min(20,view.range/111_000*.3),places=[[0,0],[dLat,0],[-dLat,dLat],[dLat*.5,-dLat*.7]];
 for(const [a,b] of places){
  const lat=view.center.lat+a,lng=view.center.lng+b,mine=project(lat,lng,30);
  const at=orbitalPoint(lat,lng,30).project(camera);
  const x=(at.x+1)/2*width,y=(1-at.y)/2*height;
  assert.ok(mine,`visible: ${JSON.stringify(view.center)} +${a},${b}`);
  assert.ok(Math.abs(mine!.x-x)<.5&&Math.abs(mine!.y-y)<.5,`matches three.js within half a pixel (${mine!.x.toFixed(2)},${mine!.y.toFixed(2)} vs ${x.toFixed(2)},${y.toFixed(2)})`);
 }
}
// From orbit over the Atlantic, Sydney is over the horizon; a place behind a close camera is hidden too.
const orbit=mapProjector(cases[0],width,height)!;
assert.equal(orbit(-33.9,151.2,30),null,'over the horizon');
assert.ok(orbit(20,0,30),'the centre is on screen');
assert.equal(mapProjector({center:null},width,height),null,'no camera yet');

// Check the projection and horizon against the independent three.js camera across the date
// line, high latitudes and varied altitude. This also checks the clipping margin.
const globalViews = [
 {center:{lat:0,lng:179.9,altitude:0},range:20_000_000,tilt:0,heading:0,fov:35},
 {center:{lat:82,lng:-170,altitude:400},range:6_000_000,tilt:30,heading:125,fov:55},
 {center:{lat:-28,lng:-60,altitude:1200},range:8_000_000,tilt:20,heading:-35,fov:40},
 {center:{lat:10.67,lng:122.95,altitude:17},range:39_976,tilt:45,heading:0,fov:35,cameraPosition:{lat:10.4134,lng:122.95,altitude:28346.8}},
];
for (const view of globalViews) {
 const camera = new THREE.PerspectiveCamera(35, 1, .05, 150_000_000);
 assert.ok(syncCameraToMap(camera, view, width, height));
 camera.updateMatrixWorld();
 const margin = 400, project = mapProjector(view, width, height, margin)!;
 for (let lat = -80; lat <= 80; lat += 20) for (let lng = -180; lng <= 180; lng += 30) for (const altitude of [0, 30, 500_000]) {
  const point = orbitalPoint(lat, lng, altitude), normal = orbitalBasis(lat, lng).up;
  const facing = camera.position.clone().sub(point).dot(normal);
  const behind = point.clone().applyMatrix4(camera.matrixWorldInverse).z >= 0;
  const projected = point.clone().project(camera);
  const x = (projected.x + 1) * width / 2, y = (1 - projected.y) * height / 2;
  const expected = facing > 0 && !behind && x >= -margin && x <= width + margin && y >= -margin && y <= height + margin;
  const actual = project(lat, lng, altitude);
  assert.equal(Boolean(actual), expected, `visibility at ${lat}, ${lng}, ${altitude} from ${view.center.lat}, ${view.center.lng}`);
  if (actual) assert.ok(Math.abs(actual.x - x) < .001 && Math.abs(actual.y - y) < .001, 'projected pixel agrees with three.js');
 }
}

// All overlay passes see one frame pose but retain their own near/far clipping. Compare
// the cached path to independently computed cameras, including a reported camera position.
for (const input of cases) {
 const frame = { ...input, overlayFrameCamera: {} };
 let firstCamera: THREE.PerspectiveCamera | undefined;
 for (const [near, far] of [[.05, 150_000_000], [10, 150_000_000], [1000, 80_000_000]]) {
  const expected = new THREE.PerspectiveCamera(35, 1, near, far);
  const actual = new THREE.PerspectiveCamera(35, 1, near, far);
  assert.ok(syncCameraToMap(expected, input, width, height));
  assert.ok(syncCameraToMap(actual, frame, width, height));
  actual.updateMatrixWorld(); expected.updateMatrixWorld();
  for (const [a, b] of [[actual.matrixWorld.elements, expected.matrixWorld.elements], [actual.projectionMatrix.elements, expected.projectionMatrix.elements]]) {
   assert.ok(a.every((value, index) => Math.abs(value - b[index]) < 1e-10), 'each pass keeps the independent pose and clipping matrix');
  }
  if (!firstCamera) { firstCamera = actual; actual.position.x += 100; }
 }
}
console.log('mapProjection: ok');
