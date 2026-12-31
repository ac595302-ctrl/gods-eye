import { useEffect, useState } from 'react';

/** How finely the map renderer draws (owner, 29 Nov 2026: "all maps are super performance intensive"). It draws
 * devicePixelRatio squared pixels for each CSS pixel and draws all of them again for every frame the map moves: on a
 * Retina display that was about half of the GPU while panning, before anything of ours. While performance mode is on the
 * renderer is told the display is 1.35 dense: a little under half of the pixels of a 2.0 display, scaled up smoothly.
 * Text, cards and panels keep the display's own density; so do the overlays, which read screenPixelRatio. */
export const MAP_PIXEL_RATIO_LIMIT = 1.35;
const descriptor = typeof window === 'undefined' ? undefined : Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
let limit: number | null = null;

/** The display's own pixel ratio, whatever the map renderer is told. */
export function screenPixelRatio(): number {
  const own = descriptor?.get ? Number(descriptor.get.call(window)) : typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  return Number.isFinite(own) && own > 0 ? own : 1;
}
export function limitMapPixelRatio(next: number | null): boolean {
  if (!descriptor?.get || !descriptor.configurable || next === limit) return false;
  limit = next;
  Object.defineProperty(window, 'devicePixelRatio', next === null ? descriptor : { ...descriptor, get: () => Math.min(screenPixelRatio(), limit ?? Infinity) });
  return true;
}
/** In force from the first render, before the map element is made, until the map leaves the page. */
export function useMapPixelRatio(active: boolean) {
  useState(() => limitMapPixelRatio(active ? MAP_PIXEL_RATIO_LIMIT : null));
  useEffect(() => { if (limitMapPixelRatio(active ? MAP_PIXEL_RATIO_LIMIT : null)) window.dispatchEvent(new Event('resize')); }, [active]);
  useEffect(() => () => { limitMapPixelRatio(null); }, []);
}
