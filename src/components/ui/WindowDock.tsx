import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/useAppStore';
import { EyeOff } from 'lucide-react';
import { useLiquidLens } from '../../shared/ui/liquidLens';
import { dockMore, dockWheelStep, placeDock } from './dockRoom';
import { currentWindowTitle } from '../../platform/featureCompatibility';
import { getWindowIcon } from '../../platform/featurePresentationRegistry';
import { useFeedOnScreen, useRadioPlayback } from '../../features/global-feed/ui/radio/radioPlayback';
// The playing radio station shows here while Global Feed is not on screen (6 Dec 2026); loaded only when a station plays.
const RadioDockTab = React.lazy(() => import('../../features/global-feed/ui/radio/RadioDockTab'));

export default function WindowDock() {
  const minimizedWindowTokens = useAppStore(useShallow(state => state.windows
    .filter(w => w.isMinimized)
    .map(w => `${w.id}|${w.type}|${w.title}`)
  ));
  const restoreWindow = useAppStore(state => state.restoreWindow);
  const focusWindow = useAppStore(state => state.focusWindow);
  const privacyBlur = useAppStore(state => state.privacyBlur);
  const radioPlaying = useRadioPlayback() !== null;
  const feedOnScreen = useFeedOnScreen();
  const showRadio = radioPlaying && !feedOnScreen;
  const dock = React.useRef<HTMLElement>(null);
  const tabs = React.useRef<HTMLDivElement>(null);

  const minimizedWindows = React.useMemo(
    () => minimizedWindowTokens.map((token) => {
      const [id, type, ...titleParts] = token.split('|');
      return { id, type, title: currentWindowTitle(type, titleParts.join('|')) };
    }),
    [minimizedWindowTokens]
  );

  const shown = minimizedWindows.length > 0 || showRadio;
  // The dock floats over the screen. It tells the screen how much room it takes (--ge-dock-room: its height and its gap
  // to the window's edge), so a screen keeps its last row of controls above it (index.css, main[data-dock-room]).
  React.useLayoutEffect(() => {
    const nav = dock.current;
    if (!shown || !nav) return;
    placeDock();
    const root = nav.ownerDocument.documentElement;
    const gap = Number.parseFloat(nav.ownerDocument.defaultView?.getComputedStyle(nav).bottom ?? '') || 16;
    const measure = () => root.style.setProperty('--ge-dock-room', `${Math.ceil(nav.offsetHeight + gap)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => { observer.disconnect(); root.style.removeProperty('--ge-dock-room'); };
  }, [shown]);

  // Bars are hidden app-wide, so a mouse wheel moves the tabs sideways and a soft fade marks the side with more of them.
  React.useEffect(() => {
    const box = tabs.current;
    if (!shown || !box) return;
    const mark = () => { for (const [side, more] of Object.entries(dockMore(box))) box.toggleAttribute(`data-more-${side}`, more); }; // before, after
    const wheel = (event: WheelEvent) => { const step = dockWheelStep(event, box); if (!step) return; event.preventDefault(); box.scrollLeft += step; };
    mark();
    const resized = new ResizeObserver(mark);
    resized.observe(box);
    const changed = new MutationObserver(mark);
    changed.observe(box, { childList: true, subtree: true, characterData: true });
    box.addEventListener('scroll', mark, { passive: true });
    box.addEventListener('wheel', wheel, { passive: false });
    return () => { resized.disconnect(); changed.disconnect(); box.removeEventListener('scroll', mark); box.removeEventListener('wheel', wheel); };
  }, [shown]);

  useLiquidLens(dock, shown);

  if (!shown) return null;

  return (
    <nav ref={dock} className="window-dock" aria-label={showRadio ? 'Radio and minimized windows' : 'Minimized windows'}>
      <div ref={tabs} className="window-dock-scroll">
      {showRadio && <React.Suspense fallback={null}><RadioDockTab hidden={privacyBlur} /></React.Suspense>}
      {minimizedWindows.map(w => {
        const Icon = privacyBlur ? EyeOff : getWindowIcon(w.type);
        return (
          <button
            type="button"
            key={w.id}
            onClick={() => {
              restoreWindow(w.id);
              focusWindow(w.id);
            }}
            aria-label={privacyBlur ? 'Restore hidden window' : `Restore ${w.title}`}
            title={privacyBlur ? 'Restore hidden window' : `Restore ${w.title}`}
            className="window-dock-tab"
          >
            <Icon aria-hidden="true" className="window-dock-icon" />
            <span className="window-dock-label">
              {privacyBlur ? 'Hidden Window' : w.title}
            </span>
          </button>
        );
      })}
      </div>
    </nav>
  );
}
