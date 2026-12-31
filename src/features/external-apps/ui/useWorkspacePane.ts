import { useCallback, useEffect, useRef, useState } from 'react';
import { isHTMLElement } from '../../../platform/dom/realmSafe';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';

/** Only explicit item selection opens the compact reader; back never re-fetches data. */
export function useWorkspacePane() {
  const ownerWindow = useOwnerWindow();
  const [detailOpen, setDetailOpen] = useState(false);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const frameRef = useRef<number | null>(null);

  const focusAfterLayout = useCallback((target: () => HTMLElement | null) => {
    if (typeof window === 'undefined') return;
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const element = target();
      if (element?.isConnected && element.getClientRects().length) element.focus({ preventScroll: true });
    });
  }, []);

  const openDetail = useCallback(() => {
    const active = ownerWindow.document.activeElement;
    openerRef.current = isHTMLElement(active) ? active : null;
    setDetailOpen(true);
    focusAfterLayout(() => backButtonRef.current);
  }, [focusAfterLayout, ownerWindow]);

  const closeDetail = useCallback(() => {
    setDetailOpen(false);
    focusAfterLayout(() => openerRef.current);
  }, [focusAfterLayout]);

  useEffect(() => () => {
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
  }, []);

  return { detailOpen, openDetail, closeDetail, backButtonRef };
}
