import * as THREE from 'three';

/** Models that stand on the Earth and keep a readable size: only their size depends on the camera. Where each one stands
 * and how it is turned is worked out once, when the records change (22 Dec 2026: 1,640 satellites and aircraft computed six
 * sines and cosines and eight vectors each for every frame of a pan). A frame then writes the size, and a frame that another
 * pass asked for, with the same view, writes and uploads nothing. */
export function placedInstances(mesh: THREE.InstancedMesh) {
  let base = new Float64Array(0), count = 0, changed = true, seenX = NaN, seenY = NaN, seenZ = NaN, seenView = NaN;
  const unit = new THREE.Matrix4();
  return {
    get count() { return count; },
    /** `place` gives each record's matrix at a size of 1 (or its true size for a model that keeps it). */
    set(total: number, place: (index: number, target: THREE.Matrix4) => THREE.Matrix4) {
      count = Math.min(total, mesh.instanceMatrix.count); changed = true;
      if (base.length < count * 12) base = new Float64Array(count * 12);
      const out = mesh.instanceMatrix.array;
      for (let index = 0; index < count; index += 1) {
        const from = place(index, unit).elements, at = index * 12, to = index * 16;
        for (let axis = 0; axis < 3; axis += 1) for (let part = 0; part < 3; part += 1) base[at + axis * 3 + part] = from[axis * 4 + part];
        for (let part = 0; part < 3; part += 1) out[to + 12 + part] = base[at + 9 + part] = from[12 + part];
        out[to + 3] = out[to + 7] = out[to + 11] = 0; out[to + 15] = 1;
      }
      mesh.count = count;
    },
    /** Sizes every model for this view: `size` of its distance to the eye. `view` is what else the size depends on. */
    fit(eye: THREE.Vector3, view: number, size: (distance: number, index: number) => number, vertical?: (index: number, scale: number) => number) {
      if (!changed && eye.x === seenX && eye.y === seenY && eye.z === seenZ && view === seenView) return false;
      changed = false; seenX = eye.x; seenY = eye.y; seenZ = eye.z; seenView = view;
      const out = mesh.instanceMatrix.array;
      for (let index = 0; index < count; index += 1) {
        const at = index * 12, to = index * 16, x = base[at + 9] - eye.x, y = base[at + 10] - eye.y, z = base[at + 11] - eye.z, scale = size(Math.sqrt(x * x + y * y + z * z), index);
        out[to] = base[at] * scale; out[to + 1] = base[at + 1] * scale; out[to + 2] = base[at + 2] * scale;
        // Columns rise along the local up axis with an unchanged footprint.
        const up = vertical ? vertical(index, scale) : scale;
        out[to + 4] = base[at + 3] * up; out[to + 5] = base[at + 4] * up; out[to + 6] = base[at + 5] * up;
        out[to + 8] = base[at + 6] * scale; out[to + 9] = base[at + 7] * scale; out[to + 10] = base[at + 8] * scale;
      }
      mesh.instanceMatrix.needsUpdate = true;
      return true;
    },
    /** The next `fit` writes again, also for the same view (a reveal that ended). */
    touch() { changed = true; },
  };
}
