import * as THREE from 'three';
import { lookColour, shownLook } from '../../../../platform/theme/appLook';
import { scheduleOwnedIdleTask } from '../../../../utils/ownedIdleTask';
import { SURFACE_FADE } from '../mapThemes';
import { orbitalPoint, syncCameraToMap } from './orbitalModelRenderer';
import { OVERLAY_ORDER, overlayPixelRatio, type MapOverlay, type OverlayFrame } from './mapOverlay';
export { mapOverlay } from './mapOverlay';

/** The Construct surface: what the Construct look and Ask Map's full view draw over the live map from far away. Dark
 * water, lit land and coasts, a soft rim of atmosphere, city lights (towns by population) and every record as a crisp
 * point, so data stays readable where the map's own filter dims it (owner, 29 Nov 2026). The first pass of the map's one
 * overlay; it draws only when the camera or its data changes. Close in, it fades so the map's own imagery shows. The
 * land is Natural Earth (public domain); nothing here moves a record or invents one. */

export type SurfacePoint = { id: string; lat: number; lng: number; kind: 'stories' | 'events' | 'places' };
export type SurfaceLight = { lat: number; lng: number; people: number };
const A = 6_378_137, B = 6_356_752;
const MASK_WIDTH = 2048, MASK_HEIGHT = 1024, REVEAL_MS = 1100;
const KIND_STYLE: Record<SurfacePoint['kind'], { colour: string; size: number; alpha: number }> = {
  stories: { colour: '#b5e6ff', size: 5, alpha: .95 }, events: { colour: '#ffc988', size: 5.5, alpha: .95 }, places: { colour: '#6f9cc0', size: 2.6, alpha: .62 } };
const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

/** The shaders write display colours directly (no tone or colour-space pass), so every colour here is as it shows. */
/** Draw land (red) and its narrow seaward glow (green) together. Upload the two channels directly.
 * Reading two full canvases back and interleaving their pixels in JS held up the first map frame. */
function landTexture(paths: readonly string[]) {
  const canvas = document.createElement('canvas');
  canvas.width = MASK_WIDTH;
  canvas.height = MASK_HEIGHT;
  const context = canvas.getContext('2d', { alpha: false })!;
  context.setTransform(MASK_WIDTH / 720, 0, 0, MASK_HEIGHT / 360, 0, 0);
  context.shadowColor = '#00ff00';
  context.shadowBlur = 8;
  context.fillStyle = '#ff0000';
  context.fill(new Path2D(paths.join('')));
  const texture = new THREE.CanvasTexture(canvas);
  texture.format = THREE.RGFormat;
  texture.flipY = false; // The equirectangular path starts at the north pole.
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  return texture;
}

const SPHERE_VERTEX = `varying vec3 vDirection; varying vec3 vWorld;
void main(){ vDirection = normalize(position); vec4 world = modelMatrix * vec4(position, 1.0); vWorld = world.xyz; gl_Position = projectionMatrix * viewMatrix * world; }`;
/** Dark: the same light without its hue. */
const GREY = 'colour = mix(colour, vec3(dot(colour, vec3(0.2126, 0.7152, 0.0722))), grey);';
const NOTCH = 'if (gl_FragCoord.x < notch.x && gl_FragCoord.y < notch.y) discard;';
const VEIL_FRAGMENT = `uniform vec2 notch; uniform float grey; uniform sampler2D mask; uniform float fade; uniform float strength; uniform float reveal; varying vec3 vDirection; varying vec3 vWorld;
const float PI = 3.141592653589793;
void main(){
  ${NOTCH}
  vec3 n = normalize(vDirection); float lat = asin(clamp(n.z, -1.0, 1.0)), lng = atan(n.y, n.x);
  vec2 uv = vec2(lng / (2.0 * PI) + 0.5, 0.5 - lat / PI);
  vec2 land = texture2D(mask, uv).rg; float isLand = smoothstep(0.42, 0.58, land.r), coast = (1.0 - isLand) * smoothstep(0.02, 0.5, land.g);
  vec3 toEye = normalize(cameraPosition - vWorld); float facing = clamp(dot(normalize(vWorld), toEye), 0.0, 1.0);
  vec3 water = vec3(0.035, 0.095, 0.165), ground = vec3(0.21, 0.40, 0.60);
  vec3 colour = mix(water + coast * vec3(0.08, 0.17, 0.23), ground, isLand);
  float alpha = mix(0.74, 0.52, isLand);
  // Light from the upper left, and the rim of the atmosphere.
  vec3 up = normalize(cross(toEye, vec3(0.0, 0.0, 1.0)));
  colour *= 0.82 + 0.34 * facing;
  float rim = pow(1.0 - facing, 4.6);
  colour += rim * vec3(0.10, 0.31, 0.50); alpha = mix(alpha, 0.95, rim);
  // The surface writes itself from the south: a thin lit line leads it.
  float front = reveal * 2.6 - 1.3, row = n.z;
  float written = reveal >= 1.0 ? 1.0 : smoothstep(front + 0.02, front - 0.02, row);
  float lead = reveal >= 1.0 ? 0.0 : smoothstep(0.035, 0.0, abs(row - front));
  colour += lead * vec3(0.35, 0.75, 0.95); alpha = max(alpha * written, lead * 0.9);
  ${GREY}
  gl_FragColor = vec4(colour, alpha * fade * strength);
}`;
const HALO_FRAGMENT = `uniform vec2 notch; uniform float grey; uniform float fade; varying vec3 vDirection; varying vec3 vWorld;
void main(){ ${NOTCH} vec3 toEye = normalize(cameraPosition - vWorld); float edge = clamp(-dot(normalize(vWorld), toEye), 0.0, 1.0);
  // Light on the rim only: it rises from the halo's own edge to the Earth's limb (0.29 at this size) and ends there, so it
  // never lies over the globe (native, 29 Nov 2026: it filled the Construct look's whole disc).
  float rim = smoothstep(0.0, 0.29, edge); vec3 colour = vec3(0.20, 0.56, 0.86); ${GREY} gl_FragColor = vec4(colour, rim * rim * rim * 0.34 * (1.0 - smoothstep(0.29, 0.33, edge)) * fade); }`;
const POINT_VERTEX = `attribute float size; attribute float alpha; attribute vec3 tint; uniform float ratio; varying float vAlpha; varying vec3 vTint; varying float vSize;
void main(){ vec4 world = modelMatrix * vec4(position, 1.0); vec3 toEye = cameraPosition - world.xyz;
  // Over the horizon: not drawn. Near it, it fades rather than pops.
  float facing = dot(normalize(world.xyz), normalize(toEye)); vAlpha = alpha * smoothstep(0.0, 0.10, facing); vTint = tint; vSize = size;
  gl_Position = projectionMatrix * viewMatrix * world; gl_PointSize = size * ratio * (vAlpha > 0.0 ? 1.0 : 0.0); }`;
const POINT_FRAGMENT = `uniform vec2 notch; uniform float fade; varying float vAlpha; varying vec3 vTint; varying float vSize;
void main(){ ${NOTCH} vec2 p = gl_PointCoord * 2.0 - 1.0; float d = length(p); if (d > 1.0) discard;
  // Small points are plain discs; a larger one is a disc with a soft ring of its own light.
  float core = vSize > 9.0 ? smoothstep(0.42, 0.30, d) : smoothstep(1.0, 0.62, d), glow = vSize > 9.0 ? (1.0 - d) * 0.42 : 0.0;
  gl_FragColor = vec4(vTint, (core + glow * (1.0 - core)) * vAlpha * fade);
}`;

export function createConstructSurface(overlay: MapOverlay, signal: AbortSignal) {
  const ratio = overlayPixelRatio();
  // The map's attribution (bottom left) is never covered: a notch of this many device pixels stays clear.
  const notch = { value: new THREE.Vector2(210 * ratio, 44 * ratio) };
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 1000, 80_000_000);
  const mask = { value: null as THREE.CanvasTexture | null };
  const fade = { value: 1 }, strength = { value: 1 }, reveal = { value: reducedMotion() ? 1 : 0 }, grey = { value: shownLook() === 'dark' ? 1 : 0 };
  const sphere = new THREE.SphereGeometry(1, 128, 96).rotateX(Math.PI / 2);
  const veil = new THREE.Mesh(sphere, new THREE.ShaderMaterial({ uniforms: { mask, fade, strength, reveal, notch, grey }, vertexShader: SPHERE_VERTEX, fragmentShader: VEIL_FRAGMENT, transparent: true, depthTest: false, depthWrite: false }));
  veil.scale.set(A + 9_000, A + 9_000, B + 9_000); veil.renderOrder = 0;
  const halo = new THREE.Mesh(sphere, new THREE.ShaderMaterial({ uniforms: { fade, notch, grey }, vertexShader: SPHERE_VERTEX, fragmentShader: HALO_FRAGMENT, transparent: true, depthTest: false, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending }));
  halo.scale.set(A * 1.045, A * 1.045, B * 1.045); halo.renderOrder = -1;
  scene.add(halo, veil);
  const pointMaterial = (blending: THREE.Blending, own: { value: number }) => new THREE.ShaderMaterial({ uniforms: { ratio: { value: ratio }, fade: own, notch }, vertexShader: POINT_VERTEX, fragmentShader: POINT_FRAGMENT, transparent: true, depthTest: false, depthWrite: false, blending });
  const full = { value: 1 };
  const lights = new THREE.Points(new THREE.BufferGeometry(), pointMaterial(THREE.AdditiveBlending, fade)); lights.renderOrder = 1;
  const records = new THREE.Points(new THREE.BufferGeometry(), pointMaterial(THREE.NormalBlending, full)); records.renderOrder = 2;
  for (const points of [lights, records]) { points.frustumCulled = false; points.visible = false; scene.add(points); }
  const tint = new THREE.Color();
  const fill = (target: THREE.Points, rows: ReadonlyArray<{ lat: number; lng: number; altitude: number; size: number; alpha: number; colour: string }>) => {
    const position = new Float32Array(rows.length * 3), size = new Float32Array(rows.length), alpha = new Float32Array(rows.length), colour = new Float32Array(rows.length * 3);
    rows.forEach((row, i) => { orbitalPoint(row.lat, row.lng, row.altitude).toArray(position, i * 3); size[i] = row.size; alpha[i] = row.alpha; tint.setStyle(row.colour, THREE.LinearSRGBColorSpace).toArray(colour, i * 3); });
    target.geometry.dispose(); const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3)); geometry.setAttribute('size', new THREE.BufferAttribute(size, 1)); geometry.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1)); geometry.setAttribute('tint', new THREE.BufferAttribute(colour, 3));
    target.geometry = geometry; target.visible = rows.length > 0;
  };
  let disposed = false, revealAt = performance.now();
  let orbitWanted = false, maskAttempts = 0, maskOwner: AbortController | null = null;
  const host = overlay.map.ownerDocument.defaultView ?? window;
  const idleClock = {
    setTimer: (callback: () => void, delay: number) => host.setTimeout(callback, delay),
    clearTimer: (handle: number) => host.clearTimeout(handle),
    requestIdle: typeof host.requestIdleCallback === 'function'
      ? (callback: () => void, timeout: number) => host.requestIdleCallback(callback, { timeout }) : undefined,
    cancelIdle: (handle: number) => host.cancelIdleCallback?.(handle),
  };
  const draw = ({ renderer, width, height, now, view }: OverlayFrame) => {
    if (disposed || signal.aborted) return;
    const range = Number.isFinite(view.range) ? view.range : 20_000_000, t = Math.max(0, Math.min(1, (range - SURFACE_FADE.none) / (SURFACE_FADE.full - SURFACE_FADE.none)));
    fade.value = t * t * (3 - 2 * t);
    const progress = reducedMotion() ? 1 : Math.min(1, (now - revealAt) / REVEAL_MS); reveal.value = progress;
    veil.visible = halo.visible = !!mask.value && fade.value > 0.001;
    if (!veil.visible && !records.visible) return false;
    if (!syncCameraToMap(camera, view, width, height)) return false;
    lights.visible = veil.visible && lights.geometry.hasAttribute('position') && progress > .6;
    renderer.render(scene, camera);
    return veil.visible && progress < 1;
  };
  const schedule = () => overlay.schedule(), removePass = overlay.add({ order: OVERLAY_ORDER.surface, draw });
  const clearMaskWork = () => {
    maskOwner?.abort();
    maskOwner = null;
    maskAttempts = 0;
  };
  const prepareMask = () => {
    if (disposed || !orbitWanted || mask.value || maskOwner || maskAttempts >= 2) return;
    const lease = new AbortController();
    maskOwner = lease;
    const delay = maskAttempts++ === 0 ? 0 : 2_000;
    const finish = () => {
      if (maskOwner !== lease) return;
      maskOwner = null;
      if (!mask.value) prepareMask();
    };
    const cancelLoad = scheduleOwnedIdleTask(() => {
      void import('../../widgets/worldLand').then(({ WORLD_LAND_PATHS }) => {
        if (lease.signal.aborted) return;
        // The import may complete during a drag. Rasterize on a separate idle callback.
        const cancelPaint = scheduleOwnedIdleTask(() => {
          try {
            mask.value = landTexture(WORLD_LAND_PATHS);
            revealAt = performance.now();
            schedule();
          } catch { /* The map's own imagery remains available during a retry. */ }
          finally { finish(); }
        }, 0, 600, idleClock);
        lease.signal.addEventListener('abort', cancelPaint, { once: true });
      }).catch(finish);
    }, delay, 600, idleClock);
    lease.signal.addEventListener('abort', cancelLoad, { once: true });
  };
  const release = () => {
    if (disposed) return; disposed = true; removePass();
    for (const points of [lights, records]) { points.geometry.dispose(); (points.material as THREE.Material).dispose(); }
    clearMaskWork();
    mask.value?.dispose();
    mask.value = null;
    sphere.dispose(); (veil.material as THREE.Material).dispose(); (halo.material as THREE.Material).dispose();
  };
  signal.addEventListener('abort', release, { once: true });
  schedule();
  return {
    /** Keep a prepared texture for this scene. Cancel work on an unneeded texture and attempt
     * one recovery while in orbit. Re-entering orbit can try again after a failure. */
    setOrbit(wanted: boolean) {
      if (disposed || wanted === orbitWanted) return;
      orbitWanted = wanted;
      if (wanted) prepareMask(); else clearMaskWork();
    },
    /** Records as points; with a highlight, the rest fade and the picked ones grow a ring of light. */
    setPoints(rows: readonly SurfacePoint[], highlight: ReadonlySet<string> | null) {
      if (disposed) return;
      const ranked = [...rows].sort((a, b) => (a.kind === 'places' ? 0 : 1) - (b.kind === 'places' ? 0 : 1));
      fill(records, ranked.map(row => { const style = KIND_STYLE[row.kind], picked = highlight?.has(row.id);
        return { lat: row.lat, lng: row.lng, altitude: 14_000, colour: picked ? '#f7faff' : lookColour(style.colour), size: picked ? 16 : style.size, alpha: picked ? 1 : highlight ? style.alpha * .22 : style.alpha }; }));
      schedule();
    },
    setLights(rows: readonly SurfaceLight[]) {
      if (disposed) return;
      const most = Math.max(1, ...rows.map(row => row.people));
      fill(lights, rows.map(row => { const share = Math.sqrt(Math.max(0, row.people) / most); return { lat: row.lat, lng: row.lng, altitude: 10_000, colour: lookColour('#cfe6f7'), size: 1.1 + share * 2.4, alpha: .16 + share * .5 }; }));
      schedule();
    },
    /** The app's look changed: the surface takes it at the next frame. */
    setLook() { grey.value = shownLook() === 'dark' ? 1 : 0; schedule(); },
    /** 1 in the full view; the Construct look keeps more of the map's own imagery. */
    setStrength(value: number) { strength.value = value; schedule(); },
    replay() { if (reducedMotion()) return; revealAt = performance.now(); schedule(); },
    dispose: release,
  };
}
