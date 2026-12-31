import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { createPaneResizeSession } from '../runtime/paneResizeSession';

export function useAskFeedResize({ pane, width, open, onWidth, onActive }: {
  pane: RefObject<HTMLDivElement | null>; width: number; open: boolean;
  onWidth(width: number): void; onActive(active: boolean): void;
}) {
  const owner = useRef<ReturnType<typeof createPaneResizeSession> | null>(null);
  useEffect(() => { if (!open) owner.current?.dispose(true); }, [open]);
  useEffect(() => () => { owner.current?.dispose(); owner.current = null; }, []);
  return useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.isPrimary === false || !pane.current || !open) return;
    event.preventDefault();
    owner.current?.dispose(true);
    const element = pane.current;
    owner.current = createPaneResizeSession({
      pointerId: event.pointerId, origin: event.clientX, width,
      frame: callback => window.requestAnimationFrame(callback),
      cancelFrame: id => window.cancelAnimationFrame(id),
      listen: (type, handler) => {
        const listener: EventListener = event => {
          if (type === 'blur') handler({ pointerId: -1, clientX: 0 });
          else if (event instanceof window.PointerEvent) handler(event);
        };
        window.addEventListener(type, listener);
        return () => window.removeEventListener(type, listener);
      },
      preview: next => element.style.setProperty('--ask-feed-width', `${next}px`),
      commit: next => {
        onWidth(next);
        try { window.localStorage.setItem('global-ask-feed-width', String(next)); } catch { /* Saving a preference must not strand the drag. */ }
      },
      active: onActive,
    });
  }, [pane, width, open, onWidth, onActive]);
}
