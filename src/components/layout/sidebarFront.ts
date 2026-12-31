import React from 'react';
import { useAppStore } from '../../store/useAppStore';

/** The sidebar and the windows take the front the way windows do (owner, 24 Dec 2026: "sidebar never gets priority, even
 * when i click on it"): a press on the sidebar, or the keyboard going into it, puts it in front of the windows; a press on
 * a window puts that window in front of it again. Without a window inside the app nothing can cover it. */
export function useSidebarInFront(shell: React.RefObject<HTMLElement | null>): boolean {
  const covered = useAppStore(state => state.windows.some(item => !item.isMinimized && !item.detached));
  const [front, setFront] = React.useState(false);
  React.useEffect(() => {
    if (!covered) { setFront(false); return; }
    const pressed = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && shell.current?.contains(target)) setFront(true);
      else if (target?.closest('.window-container')) setFront(false);
    };
    const focused = (event: FocusEvent) => { if (event.target instanceof Element && shell.current?.contains(event.target) && event.target.matches(':focus-visible')) setFront(true); };
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('focusin', focused);
    return () => { document.removeEventListener('pointerdown', pressed, true); document.removeEventListener('focusin', focused); };
  }, [covered, shell]);
  return front && covered;
}
