import { performance } from 'node:perf_hooks';
import * as THREE from 'three';
import { syncCameraToMap, type MapView } from '../src/features/world-map/ui/components/orbitalModelRenderer';

// Isolated CPU microbenchmark: seven real overlay camera configurations on changing
// synthetic frames. It does not load Google Maps, draw pixels, query Memory or measure power.
const passes = [[.05, 150_000_000], [.05, 150_000_000], [.05, 150_000_000], [10, 150_000_000],
  [10, 150_000_000], [10, 150_000_000], [1000, 80_000_000]];
const cameras = passes.map(([near, far]) => new THREE.PerspectiveCamera(35, 1, near, far));
const framesPerSample = 1500, samples = 7;
function run(shared: boolean, count: number) {
  let checksum = 0;
  const start = performance.now();
  for (let index = 0; index < count; index++) {
    const view: MapView = { center: { lat: 20 + index / 20_000, lng: -40 + index / 10_000, altitude: 0 },
      range: 12_000_000, heading: index % 90, tilt: 30, fov: 35, ...(shared ? { overlayFrameCamera: {} } : {}) };
    for (const camera of cameras) {
      syncCameraToMap(camera, view, 1440, 900);
      checksum += camera.position.x + camera.quaternion.w;
    }
  }
  return { ms: performance.now() - start, checksum };
}
run(false, 150); run(true, 150);
const before: number[] = [], after: number[] = [];
for (let sample = 0; sample < samples; sample++) {
  const first = run(sample % 2 === 1, framesPerSample), second = run(sample % 2 === 0, framesPerSample);
  if (Math.abs(first.checksum - second.checksum) > 1e-4) throw Error('The camera poses differed.');
  (sample % 2 ? after : before).push(first.ms);
  (sample % 2 ? before : after).push(second.ms);
}
const summary = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { medianMs: Number(sorted[Math.floor(sorted.length / 2)].toFixed(2)), p95Ms: Number(sorted[Math.ceil(sorted.length * .95) - 1].toFixed(2)), samples: sorted.map(value => Number(value.toFixed(2))) };
};
console.log(JSON.stringify({ workload: 'synthetic overlay camera poses; no rendering', framesPerSample, passes: cameras.length,
  platform: process.platform, arch: process.arch, node: process.version, withoutSharedPose: summary(before), withSharedPose: summary(after) }, null, 2));
