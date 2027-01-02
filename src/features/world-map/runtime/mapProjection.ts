/** Where a place on the Earth appears in the 3D map's view, without three.js (World Map's HTML layers: news cards).
 * The same camera the WebGL overlays use (orbitalModelRenderer.syncCameraToMap): WGS84 Earth-centred metres, the eye at
 * the map's cameraPosition when it reports one (else placed from range and tilt), looking at the centre with north
 * turned by the heading as up, and a vertical field of view (35 degrees by default). */

const A = 6378137, E2 = 6.69437999014e-3, RAD = Math.PI / 180;
type Vec = [number, number, number];

export function earthPoint(lat: number, lng: number, altitude = 0): Vec {
  const p = lat * RAD, l = lng * RAD, n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  return [(n + altitude) * Math.cos(p) * Math.cos(l), (n + altitude) * Math.cos(p) * Math.sin(l), (n * (1 - E2) + altitude) * Math.sin(p)];
}
function basis(lat: number, lng: number) {
  const p = lat * RAD, l = lng * RAD;
  return { east: [-Math.sin(l), Math.cos(l), 0] as Vec, north: [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)] as Vec,
    up: [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)] as Vec };
}
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => { const length = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / length, a[1] / length, a[2] / length]; };

export type MapViewCamera = {
  center?: { lat: number; lng: number; altitude?: number } | null; range?: number; tilt?: number; heading?: number; fov?: number;
  cameraPosition?: { lat: number; lng: number; altitude?: number } | null;
};
export type ScreenPoint = { x: number; y: number; depth: number };

function projectionFrame(camera: MapViewCamera, width: number, height: number) {
  const center = camera.center;
  if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng) || !(width > 0) || !(height > 0)) return null;
  const range = Number.isFinite(camera.range) && camera.range! > 0 ? camera.range! : 20_000_000;
  const heading = (camera.heading || 0) * RAD, tilt = (camera.tilt || 0) * RAD, b = basis(center.lat, center.lng);
  const north: Vec = [b.north[0] * Math.cos(heading) + b.east[0] * Math.sin(heading), b.north[1] * Math.cos(heading) + b.east[1] * Math.sin(heading), b.north[2] * Math.cos(heading) + b.east[2] * Math.sin(heading)];
  const target = earthPoint(center.lat, center.lng, center.altitude || 0), at = camera.cameraPosition;
  const eye: Vec = at && Number.isFinite(at.lat) && Number.isFinite(at.lng) ? earthPoint(at.lat, at.lng, at.altitude || 0)
    : [target[0] + b.up[0] * range * Math.cos(tilt) - north[0] * range * Math.sin(tilt), target[1] + b.up[1] * range * Math.cos(tilt) - north[1] * range * Math.sin(tilt), target[2] + b.up[2] * range * Math.cos(tilt) - north[2] * range * Math.sin(tilt)];
  // three.js lookAt with camera.up = north: z points from the target to the eye, x = up × z, y = z × x.
  const z = unit(sub(eye, target)), x = unit(cross(north, z)), y = cross(z, x);
  const scale = 1 / Math.tan((camera.fov || 35) * RAD / 2), aspect = width / height;
  return {eye, x, y, z, scale, aspect};
}

/** Inverse of the overlay camera. The SDK's ordinary contextmenu has no
 * terrain hit. Intersect the ray with WGS84, using the local centre height
 * only at close range. A ray into space is never replaced by the centre. */
export function groundAtScreen(camera: MapViewCamera, width: number, height: number, left: number, top: number) {
  if (!Number.isFinite(camera.range) || !(camera.range! > 0) || left < 0 || left > width || top < 0 || top > height) return null;
  const frame = projectionFrame(camera, width, height);
  if (!frame) return null;
  const {eye,x,y,z,scale,aspect} = frame;
  const across = (left * 2 / width - 1) * aspect / scale, up = (1 - top * 2 / height) / scale;
  const dir = z.map((v,i) => x[i]*across + y[i]*up - v);
  const heightAtCentre = camera.center?.altitude || 0;
  const h = camera.range! < 600_000 && heightAtCentre >= -500 && heightAtCentre <= 9_000 ? heightAtCentre : 0;
  const equator = A + h, pole = A * Math.sqrt(1 - E2) + h;
  const squash = (equator / pole) ** 2;
  const product = (a: number[], b: number[]) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2]*squash;
  const aa = product(dir,dir), b = product(eye,dir), c = product(eye,eye)-equator*equator;
  const disc = b*b - aa*c;
  if (!(disc >= 0) || b >= 0 || c <= 0) return null;
  const t = c / (Math.sqrt(disc) - b);
  const [px,py,pz] = eye.map((v,i) => v + dir[i]*t);
  const lat = Math.atan2(pz*squash, Math.hypot(px,py)) / RAD;
  const lng = Math.atan2(py,px) / RAD;
  return Number.isFinite(lat) && Number.isFinite(lng) ? {lat,lng} : null;
}

/** A projector for this camera and view size (CSS px): a place's screen point, or null when it is behind the camera,
 * over the horizon, or more than `margin` px outside the view. */
export function mapProjector(camera: MapViewCamera, width: number, height: number, margin = 240) {
  const frame = projectionFrame(camera, width, height);
  if (!frame) return null;
  const {eye,x,y,z,scale,aspect} = frame;
  return (lat: number, lng: number, altitude = 0): ScreenPoint | null => {
    // This runs for every visible card and hover target on each moving frame. Reuse the same
    // trigonometry for the WGS84 point and its surface normal, without allocating vectors.
    const p = lat * RAD, l = lng * RAD, sinP = Math.sin(p), cosP = Math.cos(p), sinL = Math.sin(l), cosL = Math.cos(l);
    const n = A / Math.sqrt(1 - E2 * sinP ** 2);
    const px = (n + altitude) * cosP * cosL, py = (n + altitude) * cosP * sinL, pz = (n * (1 - E2) + altitude) * sinP;
    const dx = px - eye[0], dy = py - eye[1], dz = pz - eye[2];
    if (-dx * (cosP * cosL) - dy * (cosP * sinL) - dz * sinP <= 0) return null;// over the horizon
    const depth = -(dx * z[0] + dy * z[1] + dz * z[2]);
    if (depth <= 0) return null;// behind the camera
    const ndcX = (dx * x[0] + dy * x[1] + dz * x[2]) * scale / (depth * aspect);
    const ndcY = (dx * y[0] + dy * y[1] + dz * y[2]) * scale / depth;
    const screenX = (ndcX + 1) / 2 * width, screenY = (1 - ndcY) / 2 * height;
    if (screenX < -margin || screenX > width + margin || screenY < -margin || screenY > height + margin) return null;
    return { x: screenX, y: screenY, depth };
  };
}
