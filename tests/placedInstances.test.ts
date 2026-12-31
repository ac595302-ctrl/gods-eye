import assert from 'node:assert/strict';
import * as THREE from 'three';
import { placedInstances } from '../src/features/world-map/ui/components/placedInstances';
import { orbitalPoint, satelliteDisplaySpan, satelliteMatrix } from '../src/features/world-map/ui/components/orbitalModelRenderer';
import { aircraftDrawnLength, aircraftMatrix } from '../src/features/world-map/ui/components/aircraftModelRenderer';

// The same matrices as a full computation per frame, with the places worked out once per change.
const rows = Array.from({ length: 640 }, (_, index) => ({ lat: Math.sin(index) * 80, lng: index * 37 % 360 - 180, altitudeKm: 540 + index % 60, noradId: index, layerId: 'satellitesStarlink', headingDeg: index * 11 % 360 }));
const flights = Array.from({ length: 1000 }, (_, index) => ({ id: String(index), lat: Math.cos(index) * 70, lng: index * 53 % 360 - 180, altitude: 9000 + index, heading: index * 7 % 360, military: false }));
const mesh = (size: number) => new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), size), close = (a: ArrayLike<number>, b: ArrayLike<number>, name: string) => { for (let at = 0; at < a.length; at += 1) assert.ok(Math.abs(a[at] - b[at]) <= Math.max(1e-6, Math.abs(b[at]) * 1e-5), `${name} ${at}: ${a[at]} and ${b[at]}`); };
const view = 2 * Math.tan(35 * Math.PI / 360), whole = new THREE.Matrix4(), at = new THREE.Vector3();
const satellites = mesh(640), aircraft = mesh(1000), one = placedInstances(satellites), two = placedInstances(aircraft);
one.set(rows.length, (index, target) => satelliteMatrix(rows[index], 1, target)); two.set(flights.length, (index, target) => aircraftMatrix(flights[index], 1, target));
const eyeAt = (step: number) => orbitalPoint(20 + step * .01, step * .02, 20_000_000);
const fit = (eye: THREE.Vector3) => [one.fit(eye, view, distance => satelliteDisplaySpan('starlink', 30, distance, view, 900)), two.fit(eye, view, distance => aircraftDrawnLength(distance, view))];
const before = mesh(640), beforeToo = mesh(1000);
const inFull = (eye: THREE.Vector3) => {
  rows.forEach((row, index) => { at.copy(orbitalPoint(row.lat, row.lng, row.altitudeKm * 1000)); before.setMatrixAt(index, satelliteMatrix(row, satelliteDisplaySpan('starlink', 30, eye.distanceTo(at), view, 900), whole)); });
  flights.forEach((row, index) => { at.copy(orbitalPoint(row.lat, row.lng, row.altitude)); beforeToo.setMatrixAt(index, aircraftMatrix(row, aircraftDrawnLength(eye.distanceTo(at), view), whole)); });
};
assert.deepEqual(fit(eyeAt(1)), [true, true]); inFull(eyeAt(1));
close(satellites.instanceMatrix.array, before.instanceMatrix.array, 'satellite'); close(aircraft.instanceMatrix.array, beforeToo.instanceMatrix.array, 'aircraft');
const uploads = satellites.instanceMatrix.version;
assert.deepEqual(fit(eyeAt(1)), [false, false], 'the same view writes nothing'); assert.equal(satellites.instanceMatrix.version, uploads, 'and uploads nothing');
assert.deepEqual(fit(eyeAt(2)), [true, true]);
one.set(3, (index, target) => satelliteMatrix(rows[index + 9], 1, target)); assert.equal(satellites.count, 3); assert.equal(one.fit(eyeAt(2), view, () => 5), true, 'new records are written for the same view');
assert.ok(Math.abs(at.setFromMatrixPosition(whole.fromArray(satellites.instanceMatrix.array, 0)).distanceTo(orbitalPoint(rows[9].lat, rows[9].lng, rows[9].altitudeKm * 1000))) < 2);
one.set(rows.length, (index, target) => satelliteMatrix(rows[index], 1, target));
const time = (run: (step: number) => void) => { for (let step = 0; step < 60; step += 1) run(step); const start = performance.now(); for (let step = 0; step < 300; step += 1) run(step + 100); return (performance.now() - start) / 300; };
const full = time(step => inFull(eyeAt(step))), once = time(step => { fit(eyeAt(step)); });
console.log(`Placed models: same matrices; 1,640 models cost ${once.toFixed(3)} ms per moving frame (was ${full.toFixed(3)} ms), nothing for an unchanged view.`);
assert.ok(once < full);

// The base does not move when the vertical scale changes, even with a stationary camera.
{
 const {columnMatrix,placementMatrix}=await import('../src/features/world-map/ui/components/categoryModelRenderer');
 const column={lat:-7.1,lng:117.2,footprintMetres:1800,heightMetres:600},extent={width:23,height:4};
 const actual=mesh(2),expected=mesh(2),placed=placedInstances(actual);
 placed.set(2,(i,target)=>i===0?columnMatrix(column,extent,target):placementMatrix(column,1,target));
 const eye=eyeAt(1);
 for(const scale of [0.0001,0.2,1.03,1]){
  placed.touch();
  assert.equal(placed.fit(eye,view,(_,i)=>i===0?1:65*scale,(i,size)=>i===0?scale:size),true);
  expected.setMatrixAt(0,columnMatrix({...column,heightMetres:600*scale},extent));
  expected.setMatrixAt(1,placementMatrix(column,65*scale));
  close(actual.instanceMatrix.array,expected.instanceMatrix.array,'reveal');
 }
 assert.equal(placed.fit(eye,view,()=>1),false);
}
