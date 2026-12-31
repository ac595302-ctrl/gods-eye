import { useEffect, type RefObject } from 'react';
import { isCount, readPlace, writePlace, type Accept } from './rememberedPlace';

const RESTORE_WINDOW_MS = 3000;
const SAVE_DELAY_MS = 160;
type ScrollPlace = { at: string; top: number };
const isScrollPlace: Accept<ScrollPlace> = (value): value is ScrollPlace => !!value && typeof value === 'object' && typeof (value as ScrollPlace).at === 'string' && isCount((value as ScrollPlace).top);

/** Keeps a scroll container's position for this window. `at` names what the container shows (a tab, a topic, a page): the
 * position comes back only to the same content. Content often arrives after the first paint, so it is put back once the
 * container is tall enough, for up to 3 s; the operator's own wheel, touch, key or pointer input stops that at once. */
export function useRememberedScroll(key: string | null, at: string, ref: RefObject<HTMLElement | null>, ready = true) {
  useEffect(() => {
    if (!ready || key === null) return;
    let detach: (() => void) | null = null, waiting = 0;
    const started = performance.now();
    // The container may mount a moment later (a lazy section): wait for it within the same window.
    const attach = () => {
      waiting = 0;
      const element = ref.current;
      if (!element) { if (performance.now() - started < RESTORE_WINDOW_MS) waiting = requestAnimationFrame(attach); return; }
      detach = follow(element);
    };
    const follow = (element: HTMLElement) => {
      const held = readPlace(key, isScrollPlace);
      const target = held && held.at === at ? held.top : 0;
      let restoring = target > 0, frame = 0, save = 0, lastTop = target;
      const stop = () => { restoring = false; cancelAnimationFrame(frame); frame = 0; };
      const restore = () => {
        frame = 0;
        if (!restoring) return;
        const room = element.scrollHeight - element.clientHeight;
        if (room >= target - 1 || performance.now() - started > RESTORE_WINDOW_MS) { element.scrollTop = Math.min(target, Math.max(0, room)); restoring = false; return; }
        frame = requestAnimationFrame(restore);
      };
      // The position is read in the scroll event: when the feature unmounts, its detached container reads 0.
      const remember = () => { save = 0; writePlace(key, { at, top: Math.round(lastTop) }); };
      const onScroll = () => { if (restoring) return; lastTop = element.scrollTop; if (!save) save = window.setTimeout(remember, SAVE_DELAY_MS); };
      const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
      for (const name of inputs) element.addEventListener(name, stop, { passive: true });
      element.addEventListener('scroll', onScroll, { passive: true });
      if (restoring) restore();
      return () => {
        stop();
        if (save) { window.clearTimeout(save); remember(); }
        for (const name of inputs) element.removeEventListener(name, stop);
        element.removeEventListener('scroll', onScroll);
      };
    };
    attach();
    return () => { cancelAnimationFrame(waiting); detach?.(); };
  }, [key, at, ref, ready]);
}
