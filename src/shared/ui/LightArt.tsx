import { useLayoutEffect, useRef } from 'react';
import { useAppLook } from '../../platform/theme/useAppLook';
import { windowOf } from '../../platform/windows/ownerWindow';
import type { ThemeName } from '../../platform/theme/themeColour';

/** Light artwork behind glass panels (owner, 18 Dec 2026: "add artwork at the back ... in that same gradient style
 * for both light and dark mode"): one soft source of light with a thin streak, a faint ghost and film grain, in
 * the film light-leak style. Blue draws it in the app's azure; Dark draws it in white.
 *
 * It is decoration and is bound to no data. It is drawn once per size and look, never animated, at one canvas pixel
 * per CSS pixel (soft light needs no more), so it costs no work while the view rests. */
export type LightArtProps = {
  /** Where the light sits, as parts of the box (0 to 1). */
  x?: number; y?: number;
  /** 1 is the standard strength; a quiet backdrop uses about 0.6. */
  strength?: number;
  tilt?: number; scale?: number; streak?: boolean; className?: string;
};

const MAX_WIDTH = 1600, MAX_HEIGHT = 720;

function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => { state ^= state << 13; state >>>= 0; state ^= state >> 17; state ^= state << 5; state >>>= 0; return state / 4294967296; };
}

const GRAIN = 192;
let grain: HTMLCanvasElement | null = null;
/** The grain, made once: white points of 0 to 7% strength. The same tile serves every light. */
function grainTile(owner: Document): HTMLCanvasElement | null {
  if (grain) return grain;
  const tile = owner.createElement('canvas'), context = tile.getContext('2d');
  if (!context) return null;
  tile.width = tile.height = GRAIN;
  const image = context.createImageData(GRAIN, GRAIN), random = seeded(7);
  for (let index = 0; index < image.data.length; index += 4) { image.data[index] = image.data[index + 1] = image.data[index + 2] = 255; image.data[index + 3] = random() * 18; }
  context.putImageData(image, 0, 0);
  return grain = tile;
}

type Stop = [number, string];
export function drawLightArt(canvas: HTMLCanvasElement, look: ThemeName, width: number, height: number, options: LightArtProps = {}) {
  const w = Math.max(1, Math.min(MAX_WIDTH, Math.round(width))), h = Math.max(1, Math.min(MAX_HEIGHT, Math.round(height)));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, w, h);
  g.globalCompositeOperation = 'screen';
  const blob = (x: number, y: number, rx: number, ry: number, stops: Stop[], rotation: number) => {
    g.save(); g.translate(x, y); g.rotate(rotation); g.scale(Math.max(1, rx), Math.max(1, ry));
    const gradient = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [at, colour] of stops) gradient.addColorStop(at, colour);
    g.fillStyle = gradient; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
  };
  const k = options.strength ?? 1, x = (options.x ?? 0.86) * w, y = (options.y ?? 0.2) * h, tilt = options.tilt ?? -0.5, s = options.scale ?? 1;
  const C = look === 'dark'
    ? { main: [[0, `rgba(255,255,255,${0.30 * k})`], [0.22, `rgba(206,208,214,${0.17 * k})`], [0.6, `rgba(96,98,106,${0.08 * k})`], [1, 'rgba(10,10,12,0)']] as Stop[], s1: [`rgba(255,255,255,${0.30 * k})`, `rgba(200,202,208,${0.13 * k})`, 'rgba(120,120,126,0)'], s2: [`rgba(214,214,220,${0.16 * k})`, 'rgba(90,90,96,0)'], core: [`rgba(255,255,255,${0.42 * k})`, `rgba(210,212,218,${0.15 * k})`, 'rgba(120,120,126,0)'], g1: [`rgba(190,190,198,${0.10 * k})`, 'rgba(40,40,44,0)'], g3: [`rgba(220,220,226,${0.05 * k})`, 'rgba(40,40,44,0)'] }
    : { main: [[0, `rgba(150,206,255,${0.56 * k})`], [0.22, `rgba(46,120,236,${0.40 * k})`], [0.6, `rgba(14,48,136,${0.2 * k})`], [1, 'rgba(4,14,50,0)']] as Stop[], s1: [`rgba(226,238,255,${0.34 * k})`, `rgba(120,176,255,${0.16 * k})`, 'rgba(60,120,255,0)'], s2: [`rgba(160,150,255,${0.2 * k})`, 'rgba(60,60,200,0)'], core: [`rgba(232,244,255,${0.5 * k})`, `rgba(120,180,255,${0.18 * k})`, 'rgba(60,120,255,0)'], g1: [`rgba(96,84,230,${0.16 * k})`, 'rgba(30,20,90,0)'], g3: [`rgba(60,150,240,${0.07 * k})`, 'rgba(10,40,90,0)'] };
  blob(x, y, w * 0.52 * s, h * 0.34 * s, C.main, tilt);
  if (options.streak !== false) {
    blob(x, y, w * 0.7 * s, h * 0.034 * s, [[0, C.s1[0]], [0.35, C.s1[1]], [1, C.s1[2]]], tilt);
    blob(x - w * 0.12, y + h * 0.11, w * 0.5 * s, h * 0.02 * s, [[0, C.s2[0]], [1, C.s2[1]]], tilt);
  }
  blob(x - w * 0.05, y + h * 0.03, w * 0.16 * s, h * 0.11 * s, [[0, C.core[0]], [0.5, C.core[1]], [1, C.core[2]]], tilt);
  blob(x - w * 0.30 * s, y + h * 0.26 * s, w * 0.30 * s, h * 0.14 * s, [[0, C.g1[0]], [1, C.g1[1]]], tilt);
  blob(x + w * 0.08, y - h * 0.2, w * 0.2 * s, h * 0.12 * s, [[0, C.g3[0]], [1, C.g3[1]]], tilt);
  // Film grain: it also breaks the bands a dark gradient shows on an 8-bit screen. One small tile of faint white points
  // is laid over the light only, so no pixel is read back (that pass cost 25 to 35 ms on each opening).
  const grain = grainTile(canvas.ownerDocument), pattern = grain && g.createPattern(grain, 'repeat');
  if (pattern) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = pattern; g.fillRect(0, 0, w, h); }
  g.globalCompositeOperation = 'source-over';
}

export default function LightArt(props: LightArtProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const look = useAppLook();
  const { x, y, strength, tilt, scale, streak, className } = props;
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const owner = windowOf(canvas);
    let frame = 0, timer = 0, drawn = '';
    const draw = () => {
      frame = 0; timer = 0;
      const box = canvas.getBoundingClientRect();
      const key = `${Math.round(box.width)}x${Math.round(box.height)}`;
      if (!box.width || !box.height || key === drawn) return;
      drawn = key;
      drawLightArt(canvas, look, box.width, box.height, { x, y, strength, tilt, scale, streak });
    };
    // The first drawing is in the frame that first shows the view: asked for here, before that frame, not in an effect after
    // it (22 Dec 2026: the light came a frame or two after the cards). While the size keeps changing (a window or the sidebar in motion) the
    // drawn light stretches with its box, and it is drawn once again when the size has rested.
    const schedule = () => {
      if (!drawn) { if (!frame) frame = owner.requestAnimationFrame(draw); return; }
      if (timer) owner.clearTimeout(timer);
      timer = owner.setTimeout(draw, 200);
    };
    schedule();
    const Observer = (owner as Window & typeof globalThis).ResizeObserver;
    const observer = Observer ? new Observer(schedule) : null;
    observer?.observe(canvas);
    return () => { observer?.disconnect(); if (frame) owner.cancelAnimationFrame(frame); if (timer) owner.clearTimeout(timer); };
  }, [look, x, y, strength, tilt, scale, streak]);
  return <canvas ref={ref} className={className ? `ge-light-art ${className}` : 'ge-light-art'} aria-hidden="true" data-decoration="light-art"/>;
}
