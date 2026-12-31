import { useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useOwnerWindow } from './ownerWindow';

/** The room inside an element, as a ResizeObserver reports it, read now. */
export function contentWidth(node: Element) {
  const style = windowStyle(node);
  return node.clientWidth - (parseFloat(style?.paddingLeft || '0') || 0) - (parseFloat(style?.paddingRight || '0') || 0);
}
const windowStyle = (node: Element) => node.ownerDocument?.defaultView?.getComputedStyle(node);

/** An element's width, read from its own box in the window it is drawn in (a moved-out window too), for charts that lay
 * out in pixels. Returns a ref callback and the width, never below `minimum`; `fallback` is used where nothing is drawn.
 * The box is read before the first paint: a chart drawn at the fallback and again at its width was seen as a resize.
 * One copy for the Alerts, Predictions and Tactical Tools charts (18 Dec 2026: the same hook was in each). */
export function useBoxWidth(fallback: number, minimum = 240) {
  const ownerWindow = useOwnerWindow();
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const Observer = (ownerWindow as Window & typeof globalThis).ResizeObserver;
    if (!node || typeof Observer === 'undefined') return;
    const read = (now: number) => { if (now > 0) setWidth(Math.max(minimum, Math.round(now))); };
    read(contentWidth(node));
    const observer = new Observer(entries => read(entries[0].contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, ownerWindow, minimum]);
  return [setNode, width] as const;
}

/** True while an element is at least `minimum` wide: which of two layouts a feature draws.
 *
 * It is known before the first paint, and a change is drawn in the frame that brings it. A feature that guessed its
 * layout and learned its width a frame later showed the wide layout first, on every opening in a small window: Notepad
 * drew its images column and took it away again (owner, 22 Dec 2026: "whenever I click into Notepad, it flickers"). */
export function useRoomFor(box: RefObject<HTMLElement | null>, minimum: number) {
  const ownerWindow = useOwnerWindow();
  const [room, setRoom] = useState(true);
  useLayoutEffect(() => {
    const node = box.current, Observer = (ownerWindow as Window & typeof globalThis).ResizeObserver;
    if (!node) return;
    // A box that is not drawn has no width to answer with: the guess stays, as for the later readings.
    let now = !node.clientWidth || contentWidth(node) >= minimum;
    setRoom(now);
    if (typeof Observer === 'undefined') return;
    const observer = new Observer(([entry]) => {
      const next = entry.contentRect.width >= minimum;
      if (next === now || !entry.contentRect.width) return;
      now = next; flushSync(() => setRoom(next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [box, ownerWindow, minimum]);
  return room;
}
