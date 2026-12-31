import assert from 'node:assert/strict';
import * as THREE from 'three';
import { alignControlsTargetWithView, cameraLostFromGraph, cameraViewDirection } from '../src/features/neural-map/ui/neuralCameraLock';

// Owner report (11 Nov): with a large map loaded, focus a node, unlock, and the map is blank.
// While locked, the vendor turns the camera with camera.lookAt but leaves the orbit target
// behind; OrbitControls' first update after unlock looks at that stale target again.
const direction = (camera: THREE.Camera) => camera.getWorldDirection(new THREE.Vector3());
const close = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, epsilon = 1e-6) =>
  Math.abs(a.x - b.x) < epsilon && Math.abs(a.y - b.y) < epsilon && Math.abs(a.z - b.z) < epsilon;

// cameraViewDirection matches three.js for arbitrary orientations.
for (const [px, py, pz, lx, ly, lz] of [[0, 0, 400, 0, 0, 0], [300, -120, 80, -50, 40, 900], [-5, 900, 3, 2, -1, 0]]) {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(px, py, pz); camera.lookAt(lx, ly, lz); camera.updateMatrixWorld();
  assert.ok(close(cameraViewDirection(camera.quaternion), direction(camera)), 'direction matches three.js');
}

// Reproduce: the operator panned the overview, so the orbit target is off-centre.
const camera = new THREE.PerspectiveCamera();
const controls = { enabled: true, target: new THREE.Vector3(1500, -800, 0) };
camera.position.set(1500, -800, 900); camera.lookAt(controls.target);
const engine = { camera: () => camera, controls: () => controls };
// Locked; a Story focus (or a restored pose) moves the camera to frame other records. The vendor
// calls camera.lookAt only, so the target stays at the panned overview point.
controls.enabled = false;
camera.position.set(0, 0, 300); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
const viewBefore = direction(camera).clone();
const stale = camera.clone(); stale.lookAt(controls.target);
assert.ok(direction(stale).dot(viewBefore) < 0.5, 'without the fix, OrbitControls would swing the view to the stale target');

// Unlock with the fix: the target moves onto the current line of sight, so the controls'
// own camera.lookAt(target) keeps the view exactly where it was.
assert.equal(alignControlsTargetWithView(engine), true);
controls.enabled = true;
const after = camera.clone(); after.lookAt(controls.target); after.updateMatrixWorld();
assert.ok(close(direction(after), viewBefore, 1e-9), 'unlocking leaves the view unchanged');
assert.ok(Math.abs(camera.position.distanceTo(controls.target) - camera.position.distanceTo(new THREE.Vector3(1500, -800, 0))) < 1e-6, 'the old target distance is kept');

// Unusable target (the camera sits on it): a sensible distance is used instead of zero.
controls.target.copy(camera.position);
assert.equal(alignControlsTargetWithView(engine), true);
assert.ok(camera.position.distanceTo(controls.target) >= 40);
// Missing parts are a no-op, not a crash.
assert.equal(alignControlsTargetWithView(null), false);
assert.equal(alignControlsTargetWithView({ camera: () => undefined, controls: () => controls }), false);

// A map laid out within ~200 units: a normal overview distance is kept, an absurd one is lost.
const map = Array.from({ length: 95 }, (_, index) => ({ x: Math.cos(index) * 200, y: Math.sin(index) * 150, z: (index % 7) * 20 }));
assert.equal(cameraLostFromGraph({ x: 0, y: 0, z: 600 }, map), false, 'an ordinary overview is not lost');
assert.equal(cameraLostFromGraph({ x: 0, y: 0, z: 4000 }, map), false, 'a distant but sane view is kept');
assert.equal(cameraLostFromGraph({ x: 0, y: 0, z: 90000 }, map), true, 'the owner\'s dot-sized view is lost');
// One flung record does not make every view look "lost" (90th-percentile radius).
assert.equal(cameraLostFromGraph({ x: 0, y: 0, z: 1200 }, [...map, { x: 1e6, y: 0, z: 0 }]), false);
// Not laid out yet, or nothing to frame: never lost.
assert.equal(cameraLostFromGraph({ x: 0, y: 0, z: 9e5 }, [{ id: 'a' }, { id: 'b' }]), false);
assert.equal(cameraLostFromGraph({ x: NaN, y: 0, z: 0 }, map), false);
console.log('neuralCameraLock ok');
