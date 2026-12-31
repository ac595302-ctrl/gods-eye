import React from 'react';
import { exposedWindowIds, shouldRestWindowContent, hasVisibleWindowTile } from '../../constants/windowLifecycle';
import { useAppStore } from '../../store/useAppStore';
import { ScreenShownContext } from '../../platform/sessions/screenShown';
import WindowBase from '../ui/WindowBase';
import { lazy } from '../../platform/lazyView';
import { useRunningWorkList } from '../../platform/sessions/runningWork';

// A window's content host (launch props, evidence navigation, the feature loader) loads with the first window, not with
// the app (owner, 6 Dec 2026: windows must not add to the app's performance or memory costs). The frame is shared with
// the reader and stays. The sidebar fetches it when the pointer reaches Open in window, and the app fetches it once idle.
const WindowRenderer = lazy(() => import('./WindowRenderer'));
export const preloadWindowContent = WindowRenderer.preload;
// A window shown in its own OS window (src/platform/windows/popOut.ts); loaded with the first one.
const DetachedWindowHost = lazy(() => import('../../platform/windows/DetachedWindowHost'));
const IDLE_PRELOAD_MS = 2500;

type WindowHostProps = {
  windowId: string;
  type: string;
  data?: any;
  restContent: boolean;
  shown: boolean;
};

const WindowHost = React.memo(function WindowHost({ windowId, type, data, restContent, shown }: WindowHostProps) {
  return (
    <WindowBase
      windowId={windowId}
      keepMountedWhileMinimized
      className="pointer-events-auto"
      contentClassName={type === 'intel-search' ? '!overflow-hidden overscroll-none' : ''}
    >
      {restContent ? (
        <div className="min-h-0 flex-1" data-window-rested="true" aria-hidden="true" />
      ) : (
        <React.Suspense fallback={<div className="min-h-0 flex-1" aria-hidden="true" />}>
          <ScreenShownContext.Provider value={shown}>
            <WindowRenderer windowId={windowId} type={type} data={data} />
          </ScreenShownContext.Provider>
        </React.Suspense>
      )}
    </WindowBase>
  );
});

export default function WindowManager() {
  const windows = useAppStore(state => state.windows);
  const activeWindowId = useAppStore(state => state.activeWindowId);

  const running = useRunningWorkList();
  const working = React.useMemo(() => new Set(running.flatMap(item => item.life === 'host' && item.host.kind === 'window' ? [item.host.windowId] : [])), [running]);
  const detached = React.useMemo(() => windows.filter(w => w.detached), [windows]);
  // A host changing between two lists (or gaining a wrapper) remounts its renderer,
  // cancelling work on minimize. Keep a single keyed list until that work ends.
  const appWindows = React.useMemo(
    () => windows.filter(w => !w.detached && !['settings', 'reader', 'gmail-reader'].includes(w.type)
      && (!w.isMinimized || working.has(w.id))),
    [windows, working]
  );

  // Off the start-up path, but ready before most first windows: fetched when the app is idle after its first view.
  React.useEffect(() => {
    let idle = 0;
    const timer = window.setTimeout(() => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(() => { void WindowRenderer.preloadIdle(); });
      else void WindowRenderer.preloadIdle();
    }, IDLE_PRELOAD_MS);
    return () => { window.clearTimeout(timer); if (idle) window.cancelIdleCallback?.(idle); };
  }, []);

  const exposed = React.useMemo(() => exposedWindowIds(appWindows, { width: window.innerWidth, height: window.innerHeight }, working), [appWindows, working]);

  return (
    <>
      {appWindows.map(window => {
        // Running work keeps its host mounted. The existing screen visibility
        // signal pauses drawing and view-only reads independently of the job.
        const covered = shouldRestWindowContent(window.type, window.id, activeWindowId,
          exposed.has(window.id) || hasVisibleWindowTile(window, windows));
        return <WindowHost
          key={window.id}
          windowId={window.id}
          type={window.type}
          data={window.data}
          restContent={!working.has(window.id) && covered}
          shown={!window.isMinimized && (working.has(window.id) ? exposed.has(window.id) : !covered)}
        />;
      })}
      {detached.map(window => <React.Suspense key={window.id} fallback={null}><DetachedWindowHost windowId={window.id} type={window.type} data={window.data} title={window.title} /></React.Suspense>)}
    </>
  );
}
