import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { CardBounds, CardFrame } from '../mapCardFrames';

/** Moving and resizing one map card by hand. The pointer drives the element directly, one style write per frame; React
 * hears of it once, when the hand lets go. Release, cancel, a lost window and a new selection all end it cleanly. */
export function useCardMotion({ node, frame, bounds, clamp, onCommit, resetKey }: {
  node: RefObject<HTMLElement | null>; frame: CardFrame; bounds(): CardBounds; clamp(frame: CardFrame, bounds: CardBounds): CardFrame; onCommit(frame: CardFrame): void; resetKey: string;
}) {
  const current = useRef(frame), raf = useRef<number | null>(null), pending = useRef<CardFrame | null>(null), release = useRef<(() => void) | null>(null);
  const callbacks = useRef({ bounds, clamp, onCommit }); callbacks.current = { bounds, clamp, onCommit };
  const apply = useCallback((next: CardFrame) => {
    const element = node.current;
    if (!element) return;
    element.style.transform = `translate3d(${Math.round(next.x)}px, ${Math.round(next.y)}px, 0)`;
    element.style.width = `${Math.round(next.width)}px`;
    element.style.height = `${Math.round(next.height)}px`;
  }, [node]);
  const schedule = useCallback((next: CardFrame) => {
    pending.current = next;
    if (raf.current !== null) return;
    raf.current = window.requestAnimationFrame(() => {
      raf.current = null;
      const value = pending.current;
      if (!value) return;
      pending.current = null; current.current = value; apply(value);
    });
  }, [apply]);
  useEffect(() => { current.current = frame; apply(frame); }, [apply, frame]);
  useEffect(() => () => {
    release.current?.();
    if (raf.current !== null) { window.cancelAnimationFrame(raf.current); raf.current = null; }
  }, [resetKey]);
  const start = useCallback((event: ReactPointerEvent<HTMLElement>, kind: 'move' | 'resize') => {
    if (event.button !== 0 || event.isPrimary === false) return;
    event.preventDefault();
    if (kind === 'resize') event.stopPropagation();
    release.current?.();
    const startX = event.clientX, startY = event.clientY, startFrame = current.current, box = callbacks.current.bounds(), moving = kind === 'move' ? 'is-moving' : 'is-resizing';
    let live = startFrame;
    node.current?.classList.add(moving);
    const handlePointerMove = (next: PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      const dx = next.clientX - startX, dy = next.clientY - startY;
      live = callbacks.current.clamp(kind === 'move' ? { ...startFrame, x: startFrame.x + dx, y: startFrame.y + dy } : { ...startFrame, width: startFrame.width + dx, height: startFrame.height + dy }, box);
      schedule(live);
    };
    const end = () => {
      window.removeEventListener('pointermove', handlePointerMove); window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp); window.removeEventListener('blur', handlePointerUp);
      node.current?.classList.remove(moving);
      if (raf.current !== null) window.cancelAnimationFrame(raf.current);
      raf.current = null; pending.current = null;
      if (release.current === end) release.current = null;
    };
    const handlePointerUp = (ended: Event) => {
      if (ended instanceof PointerEvent && ended.pointerId !== event.pointerId) return;
      const last = pending.current || live;
      end(); current.current = last; apply(last);
      if (last !== startFrame) callbacks.current.onCommit(last);
    };
    release.current = end;
    window.addEventListener('pointermove', handlePointerMove); window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp); window.addEventListener('blur', handlePointerUp);
  }, [apply, node, schedule]);
  return { startMove: useCallback((event: ReactPointerEvent<HTMLElement>) => start(event, 'move'), [start]), startResize: useCallback((event: ReactPointerEvent<HTMLElement>) => start(event, 'resize'), [start]), apply };
}
