import assert from 'node:assert/strict';
import * as THREE from 'three';
import { aircraftGeometry, aircraftMatrix } from '../src/features/world-map/ui/components/aircraftModelRenderer';
import { orbitalBasis, orbitalPoint } from '../src/features/world-map/ui/components/orbitalModelRenderer';

// The aircraft model: one unit long, nose along +Z, wings across X, fin up +Y.
const geometry = aircraftGeometry(); geometry.computeBoundingBox();
const box = geometry.boundingBox!, size = box.getSize(new THREE.Vector3());
assert.ok(Math.abs(size.z - 1) < 0.15, `about one unit long (${size.z.toFixed(2)})`);
assert.ok(size.x > 0.8 && size.x < 1.1, `wingspan close to its length (${size.x.toFixed(2)})`);
assert.ok(box.max.z > 0.45 && box.max.z > -box.min.z - 0.1, 'the nose points along +Z');
assert.ok(box.max.y > 0.15, 'the fin stands up');

// Each aircraft sits at its reported position and altitude, nose along its heading, never mirrored.
const at = (row: { lat: number; lng: number; altitude: number; heading: number | null }) => aircraftMatrix({ id: 'x', military: false, ...row }, 40);
const nose = (m: THREE.Matrix4) => new THREE.Vector3(0, 0, 1).transformDirection(m);
for (const [lat, lng] of [[0, 0], [30.27, -97.74], [-33.9, 151.2]]) {
  const basis = orbitalBasis(lat, lng);
  const east = at({ lat, lng, altitude: 10_000, heading: 90 }), north = at({ lat, lng, altitude: 10_000, heading: 0 });
  assert.ok(nose(east).dot(basis.east) > 0.999, `heading 90 points east at ${lat},${lng}`);
  assert.ok(nose(north).dot(basis.north) > 0.999, `heading 0 points north at ${lat},${lng}`);
  assert.ok(new THREE.Vector3(0, 1, 0).transformDirection(north).dot(basis.up) > 0.999, 'the fin points up');
  assert.ok(north.determinant() > 0, 'a proper rotation, so faces are not turned inside out');
  const position = new THREE.Vector3().setFromMatrixPosition(north);
  assert.ok(position.distanceTo(orbitalPoint(lat, lng, 10_000)) < 1e-3, 'at its reported altitude');
}
assert.ok(nose(at({ lat: 0, lng: 0, altitude: 0, heading: null })).dot(orbitalBasis(0, 0).north) > 0.999, 'no heading reported: drawn facing north');
assert.ok(new THREE.Vector3().setFromMatrixPosition(at({ lat: 0, lng: 0, altitude: -50, heading: 0 })).distanceTo(orbitalPoint(0, 0, 0)) < 1e-3, 'never drawn below the surface');
// Liveries are painted per vertex. The red navigation light sits on the port wing: with the nose north,
// port is west, so it must land on the west side after aircraftMatrix.
{
  const colourAt = (g: THREE.BufferGeometry, hex: string) => { const c = new THREE.Color(hex), colours = g.getAttribute('color') as THREE.BufferAttribute, position = g.getAttribute('position') as THREE.BufferAttribute, hits: THREE.Vector3[] = [];
    for (let i = 0; i < colours.count; i++) if (Math.abs(colours.getX(i) - c.r) < 1e-3 && Math.abs(colours.getY(i) - c.g) < 1e-3 && Math.abs(colours.getZ(i) - c.b) < 1e-3) hits.push(new THREE.Vector3().fromBufferAttribute(position, i)); return hits; };
  const civil = aircraftGeometry('civil'), military = aircraftGeometry('military');
  assert.ok(civil.getAttribute('color'), 'civil livery is painted');
  assert.ok(colourAt(civil, '#26303a').length > 0, 'civil airliners have cabin window bands');
  assert.equal(colourAt(military, '#26303a').length, 0, 'military rows have no cabin windows');
  const red = colourAt(civil, '#e5484d'), centre = red.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(red.length);
  const world = centre.clone().applyMatrix4(at({ lat: 0, lng: 0, altitude: 10_000, heading: 0 })).sub(orbitalPoint(0, 0, 10_000));
  assert.ok(world.dot(orbitalBasis(0, 0).east) < 0, 'the red light is on the port (west) wing when flying north');
}
console.log('aircraftModelRenderer ok');
