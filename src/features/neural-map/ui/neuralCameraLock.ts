import { finiteVector3 } from './neuralRendererLifecycle';

type Vector = { x: number; y: number; z: number };
type LockCamera = { position: Vector; quaternion: { x: number; y: number; z: number; w: number } };
type LockControls = { target?: Vector & { set(x: number, y: number, z: number): unknown } } | null | undefined;

/** The direction a camera looks: its local -Z axis rotated by its quaternion. Plain arithmetic, so
 * the main Neural Map chunk does not import three.js. */
export function cameraViewDirection(quaternion: LockCamera['quaternion']): Vector {
  const { x, y, z, w } = quaternion;
  return { x: -2 * (w * y + x * z), y: 2 * (w * x - y * z), z: -1 + 2 * (x * x + y * y) };
}

/** Unlocking must never change the view. While locked, camera moves can turn the camera without
 * moving the orbit target, and OrbitControls then swings the camera back to that stale target on
 * its first update. Before re-enabling, put the target on the line the camera is looking along, at
 * the old target's distance (or a sensible distance when that is unusable). */
export function alignControlsTargetWithView(engine: { camera?: () => unknown; controls?: () => unknown } | null | undefined): boolean {
  const camera = engine?.camera?.() as LockCamera | undefined;
  const controls = engine?.controls?.() as LockControls;
  const target = controls?.target;
  if (!camera || !target || !finiteVector3(camera.position) || !camera.quaternion) return false;
  const direction = cameraViewDirection(camera.quaternion);
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (!Number.isFinite(length) || length < 1e-6) return false;
  const position = camera.position;
  let distance = finiteVector3(target) ? Math.hypot(target.x - position.x, target.y - position.y, target.z - position.z) : 0;
  if (!(distance > 1)) distance = Math.max(40, Math.hypot(position.x, position.y, position.z));
  target.set(position.x + direction.x / length * distance, position.y + direction.y / length * distance, position.z + direction.z / length * distance);
  return true;
}

/** A restored camera is lost when it sits absurdly far from the records it should show (for
 * example a pose saved while the old unlock bug left the view pointed away, after which the
 * operator zoomed out to search). Ordinary distant views stay untouched: the threshold is many
 * times the map's own size. Positions that are not laid out yet never count as lost. */
export function cameraLostFromGraph(position: unknown, nodes: readonly unknown[], factor = 30): boolean {
  if (!finiteVector3(position)) return false;
  const points = nodes.filter(finiteVector3) as Vector[];
  if (points.length < 2) return false;
  const centre = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length, z: sum.z + point.z / points.length }), { x: 0, y: 0, z: 0 });
  const radii = points.map(point => Math.hypot(point.x - centre.x, point.y - centre.y, point.z - centre.z)).sort((a, b) => a - b);
  const radius = Math.max(radii[Math.floor(radii.length * 0.9)] || 0, 20);
  return Math.hypot(position.x - centre.x, position.y - centre.y, position.z - centre.z) > factor * radius;
}
