import * as THREE from 'three';
import type { MapCamera, MapView } from './orbitalModelRenderer';
import { screenPixelRatio } from '../mapPixelRatio';
import { appWindowAtRest, onPresenceChange } from '../../../../utils/visibilityScheduler';

/** The map's one drawing overlay. Satellites, aircraft, placed constructs, category models with their lines, and the
 * Construct surface each used a full-size canvas and WebGL context of their own (with four-fold antialiasing, about
 * 150-200 MB of GPU memory each on a Retina display, 29 Nov 2026); they now draw in turn on one. Each keeps its own
 * scene and camera as a pass; a pass draws over the ones before it with a fresh depth buffer. The overlay draws only
 * when the map's camera changes or a pass asks, and its canvas and context are released a moment after the last pass. While
 * the map rests out of sight its canvas has two pixels (platform/sessions/restingDrawing.ts says why). */
/** `view` is the map's camera, read once for all passes of a frame: each read of the map element's position builds a new object. */
export type OverlayFrame = { renderer: THREE.WebGLRenderer; width: number; height: number; now: number; view: MapView };
export type OverlayPass = {
  /** Drawn in ascending order: the surface under outlines and models, those under constructs, satellites and aircraft. */
  order: number;
  /** Draws this pass; true asks for another frame (an animation is playing). */
  draw(frame: OverlayFrame): boolean | void;
};
export type MapOverlay = {
  readonly map: MapCamera;
  /** The shared canvas while a pass is on it (for a click's position on the map). */
  readonly canvas: HTMLCanvasElement | null;
  add(pass: OverlayPass): () => void;
  schedule(): void;
  /** True while the map rests out of sight (components/layout/RouteSlots.tsx): no pass draws. The map's wake event draws
   * one frame with everything that came meanwhile. */
  resting(): boolean;
};
export const OVERLAY_ORDER = { surface: 0, categories: 1, constructs: 2, satellites: 3, aircraft: 4, glyphs: 5, reveal: 6 } as const;
/** Device pixels per CSS pixel for the overlay. With four-fold antialiasing 1.5 reads as sharp as 2 for models, lines and
 * points over imagery, for a little over half of the pixels. */
export const overlayPixelRatio = () => Math.min(screenPixelRatio(), 1.5);
const IDLE_RELEASE_MS = 2500;
// The last one is GlobeView's: the screen is seen again (and gods-eye-map-rest: it went out of sight).
const CAMERA_EVENTS = ['gmp-centerchange', 'gmp-headingchange', 'gmp-tiltchange', 'gmp-rangechange', 'gmp-rollchange', 'gmp-steadychange', 'gods-eye-map-wake'];
const overlays = new WeakMap<object, MapOverlay>();

export function mapOverlay(map: MapCamera, hostElement?: HTMLElement): MapOverlay {
  const held = overlays.get(map);
  if (held) return held;
  const passes: OverlayPass[] = [];
  // All optional passes share the same context. On unsupported devices, a
  // simultaneous layer refresh should only attempt one allocation.
  let unavailableUntil = 0;
  let canvas: HTMLCanvasElement | null = null, renderer: THREE.WebGLRenderer | null = null, resize: ResizeObserver | null = null;
  let width = 0, height = 0, drawnWidth = 0, drawnHeight = 0, frame = 0, idle = 0, stopPresence: (() => void) | null = null;
  const resting = () => Boolean(canvas?.closest('[data-kept]'));
  const draw = () => {
    frame = 0;
    // Nobody at the computer: satellites and aircraft stop moving until the person comes back (then one frame catches up).
    if (!renderer || document.hidden || resting() || appWindowAtRest() || !width || !height) return;
    // The view and its camera-pose cache exist for this draw only. Every pass sees the same
    // pose, while retaining its own perspective camera and near/far clipping planes.
    const view: MapView = { center: map.center, cameraPosition: map.cameraPosition, range: map.range, heading: map.heading, tilt: map.tilt, fov: map.fov, overlayFrameCamera: {} };
    if (!view.center) return;
    if (width !== drawnWidth || height !== drawnHeight) { renderer.setSize(width, height, false); drawnWidth = width; drawnHeight = height; }
    renderer.setRenderTarget(null); renderer.clear();
    const now = performance.now();
    let again = false;
    for (const pass of passes) { renderer.clearDepth(); if (pass.draw({ renderer, width, height, now, view })) again = true; }
    if (again) schedule();
  };
  const schedule = () => { if (renderer && !frame) frame = requestAnimationFrame(draw); };
  // The next picture, drawn before the screen is painted again, gives the canvas its size back.
  const rest = () => { renderer?.setSize(2, 2, false); drawnWidth = drawnHeight = 0; };
  const restored = () => {
    // The rebuilt GL state clears to opaque black on its first draw unless
    // the overlay explicitly restores its transparent background.
    renderer?.setClearColor(0x000000, 0);
    schedule();
  };
  const open = () => {
    window.clearTimeout(idle);
    if (renderer) return;
    if (performance.now() < unavailableUntil) throw Error('Map overlay WebGL is temporarily unavailable.');
    // A map element that is not in the page itself (the map library's stand-ins) draws over the one open globe.
    const host = hostElement ?? map.closest<HTMLElement>('.world-globe-frame') ?? map.parentElement ?? document.querySelector<HTMLElement>('.world-globe-frame');
    if (!host) throw Error('The map has no frame to draw over.');
    canvas = document.createElement('canvas'); canvas.className = 'world-satellite-scene';
    // Its place is set here, not in a stylesheet that may still be loading.
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1'; canvas.setAttribute('aria-hidden', 'true'); canvas.dataset.mapOverlay = '';
    host.appendChild(canvas);
    // Logarithmic depth: models tens of km wide sit 20,000 km away, beyond what a linear buffer separates.
    try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, logarithmicDepthBuffer: true }); }
    catch (error) {
      canvas.remove(); canvas = null;
      unavailableUntil = performance.now() + 30_000;
      throw error; // Layer owners retain their marker fallback.
    }
    renderer.setPixelRatio(overlayPixelRatio()); renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.autoClear = false; renderer.setClearColor(0x000000, 0);
    const read = () => { width = canvas?.clientWidth || 0; height = canvas?.clientHeight || 0; };
    // Three restores its context first. An otherwise idle map still needs a
    // frame to upload the retained attributes and show the layers again.
    canvas.addEventListener('webglcontextrestored', restored);
    read(); drawnWidth = drawnHeight = 0;
    resize = new ResizeObserver(() => { read(); schedule(); }); resize.observe(canvas);
    for (const name of CAMERA_EVENTS) map.addEventListener(name, schedule);
    map.addEventListener('gods-eye-map-rest', rest);
    document.addEventListener('visibilitychange', schedule);
    stopPresence = onPresenceChange(schedule);
  };
  const close = () => {
    if (!renderer || passes.length) return;
    cancelAnimationFrame(frame); frame = 0; resize?.disconnect(); resize = null;
    for (const name of CAMERA_EVENTS) map.removeEventListener(name, schedule);
    map.removeEventListener('gods-eye-map-rest', rest);
    document.removeEventListener('visibilitychange', schedule); stopPresence?.(); stopPresence = null;
    canvas?.removeEventListener('webglcontextrestored', restored);
    renderer.dispose(); renderer.forceContextLoss(); renderer = null; canvas?.remove(); canvas = null;
  };
  const overlay: MapOverlay = {
    map,
    get canvas() { return canvas; },
    add(pass) {
      open();
      passes.push(pass); passes.sort((a, b) => a.order - b.order); schedule();
      let added = true;
      return () => {
        if (!added) return; added = false;
        passes.splice(passes.indexOf(pass), 1); schedule();
        if (!passes.length) { window.clearTimeout(idle); idle = window.setTimeout(close, IDLE_RELEASE_MS); }
      };
    },
    schedule,
    resting,
  };
  overlays.set(map, overlay);
  return overlay;
}
