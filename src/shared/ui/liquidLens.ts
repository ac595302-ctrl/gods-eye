import { useEffect, type RefObject } from 'react';

// The lens maker (liquidLensMaps.ts) loads on first use: the shell's start-up code stays as it was, and a surface keeps the
// shared stretched lens (#ge-liquid-lens) for the instant until its own lens is ready.
type LensMaker = typeof import('./liquidLensMaps');
let maker: Promise<LensMaker> | undefined;
const loadMaker = () => maker ??= import('./liquidLensMaps').catch(error => { maker = undefined; throw error; });
/** Small surfaces round to 2 px, large ones to 8 px, so a surface that grows makes a new lens only every few pixels. */
const rounded = (value: number) => value < 64 ? Math.max(2, Math.round(value / 2) * 2) : Math.round(value / 8) * 8;

/**
 * Gives a glass surface (liquidGlass.css) a lens made for its size and corner radius. Until the lens is ready, and where a
 * canvas is not available, the surface keeps the shared stretched lens (#ge-liquid-lens).
 */
export function useLiquidLens(ref: RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    const element = ref.current;
    if (!active || !element || typeof ResizeObserver === 'undefined') return;
    const doc = element.ownerDocument;
    let current: string | undefined, frame = 0, ended = false, lenses: LensMaker | undefined;
    const apply = () => {
      frame = 0;
      if (ended) return;
      if (!lenses) { void loadMaker().then(loaded => { lenses = loaded; if (!ended) apply(); }, () => undefined); return; }
      const width = rounded(element.offsetWidth), height = rounded(element.offsetHeight);
      if (width < 8 || height < 8) return;
      const radius = Math.round(Number.parseFloat(doc.defaultView?.getComputedStyle(element).borderTopLeftRadius ?? '') || 0);
      const key = `${width}x${height}r${radius}`;
      if (current === `ge-lens-${key}`) return;
      const map = lenses.lensMap(doc, width, height, radius);
      if (!map) return;
      const next = lenses.filterFor(doc, key, map);
      element.style.setProperty('--ge-lens', `url(#${next})`);
      if (current) lenses.releaseFilter(doc, current);
      current = next;
    };
    const observer = new ResizeObserver(() => { if (!frame) frame = (doc.defaultView ?? window).requestAnimationFrame(apply); });
    observer.observe(element);
    return () => {
      ended = true;
      observer.disconnect();
      if (frame) (doc.defaultView ?? window).cancelAnimationFrame(frame);
      element.style.removeProperty('--ge-lens');
      if (current) lenses?.releaseFilter(doc, current);
    };
  }, [ref, active]);
}
