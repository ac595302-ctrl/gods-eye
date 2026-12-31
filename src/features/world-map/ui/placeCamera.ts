import { mapFocusCamera } from './mapCameraDefaults';

type Place = { lat: number; lng: number; range?: number; altitude?: number };
type Frame = { width: number; height: number; fov?: number | null; left: number; right: number; top: number; bottom: number };
const rad = Math.PI / 180, earth = 6_371_000;

/** Fit is an explicit navigation action. Keep the selected coordinate unchanged in
 * Memory and shift the camera's aim, so the point projects midway between the rails. */
export function fitPlaceCamera(place: Place, frame: Frame) {
  const base = mapFocusCamera(place);
  const { width, height } = frame;
  if (width <= 0 || height <= 0 || base.center.altitude > 0) return base;
  const fov = (frame.fov && frame.fov >= 5 && frame.fov <= 80 ? frame.fov : 35) * rad;
  const focal = height / (2 * Math.tan(fov / 2));
  const clear = width - frame.left - frame.right;
  const hasLane = clear >= Math.min(width * .33, 240);
  const x = hasLane ? (frame.left - frame.right) / (2 * focal) : 0;
  const y = height - frame.top - frame.bottom > 180 ? (frame.bottom - frame.top) / (2 * focal) : 0;
  // Resist zooming a small subject out just because a drawer opened.
  // In a city view retain local detail even with two open sidebars.
  const limit = 2 + .3 * Math.min(1, Math.max(0, (base.range - 250_000) / 250_000));
  const extra = hasLane ? Math.max(1, Math.min(limit, 1.21 * height / clear)) : 1;
  const range = Math.min(Math.max(20_000_000, base.range), base.range * extra);
  const d = range / earth;
  // A ray just below the top of the frame should graze the globe. At orbital
  // ranges ease back to a level globe, and avoid grazing street-level terrain.
  const horizon = .35 * fov;
  const tilt = Math.min(76 * rad, Math.max(0, Math.asin(Math.max(-1, 1 - d * Math.sin(horizon))) - horizon));
  const pose = { ...base, range, tilt: tilt / rad };
  if (!x && !y) return pose;

  // In the camera target's local east/north/up basis, intersect the desired
  // screen ray with a unit sphere. Invert its latitude and longitude offsets.
  const s = Math.sin(tilt), c = Math.cos(tilt);
  const north = s + y * c, up = -c + y * s;
  const b = d - up, a = 1 + x * x + y * y, k = d * (2 * c + d);
  const disc = b * b - a * k;
  if (disc <= 0) return pose;
  const z = k / (b + Math.sqrt(disc));
  const e = z * x, n = z * north - d * s, u = 1 + d * c + z * up;
  const sinLat = Math.sin(place.lat * rad) / Math.hypot(n, u);
  if (Math.abs(sinLat) > 1) return pose;
  const lat = Math.asin(sinLat) - Math.atan2(n, u);
  if (Math.abs(lat) > Math.PI / 2) return pose;
  const lng = place.lng - Math.atan2(e, u * Math.cos(lat) - n * Math.sin(lat)) / rad;
  return { ...pose, center: { lat: lat / rad, lng: (lng + 540) % 360 - 180, altitude: 0 } };
}
