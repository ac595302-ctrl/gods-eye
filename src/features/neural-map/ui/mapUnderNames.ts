import { useEffect, type RefObject } from 'react';

/** A press that moves this far is a drag of the map, not a press on the name. */
const DRAG = 4;

/** The names on the map are buttons over its canvas. A drag or a turn of the wheel that starts on a name belongs to the map
 * under it: before, the map did not move at all there, and with a name under most records it felt stuck. A press without a
 * move stays with the name. */
export function useMapUnderNames(names: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = names.current, view = root?.ownerDocument.defaultView;
    if (!root || !view) return undefined;
    const map = () => {
      for (let host = root.parentElement; host; host = host.parentElement) {
        const canvas = [...host.querySelectorAll('canvas')].find(item => !root.contains(item));
        if (canvas) return canvas;
      }
      return null;
    };
    let start: PointerEvent | null = null;
    const end = () => { start = null; view.document.removeEventListener('pointermove', move, true); view.document.removeEventListener('pointerup', end, true); view.document.removeEventListener('pointercancel', end, true); };
    const move = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.pointerId) return;
      if (!event.buttons) { end(); return; }
      if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < DRAG) return;
      const { pointerId, pointerType, isPrimary, button, buttons, clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey } = start; end();
      // The camera takes the pointer from here on (it captures it), so the name gets no click at the end of the drag.
      map()?.dispatchEvent(new view.PointerEvent('pointerdown', { pointerId, pointerType, isPrimary, button, buttons, clientX, clientY, screenX, screenY, ctrlKey, shiftKey, altKey, metaKey, bubbles: true, cancelable: true }));
    };
    const down = (event: PointerEvent) => { end(); start = event; view.document.addEventListener('pointermove', move, true); view.document.addEventListener('pointerup', end, true); view.document.addEventListener('pointercancel', end, true); };
    const wheel = (event: WheelEvent) => {
      const canvas = map(); if (!canvas) return;
      event.preventDefault();
      const { deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey, shiftKey, altKey, metaKey } = event;
      canvas.dispatchEvent(new view.WheelEvent('wheel', { deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey, shiftKey, altKey, metaKey, bubbles: true, cancelable: true }));
    };
    root.addEventListener('pointerdown', down); root.addEventListener('wheel', wheel, { passive: false });
    return () => { end(); root.removeEventListener('pointerdown', down); root.removeEventListener('wheel', wheel); };
  }, [names]);
}
