import React from 'react';
import { isOpenableWorkspaceRoute, rememberWorkspaceRoute } from '../../pages/launchWorkspace';
// Loaded after the screen has settled; a screen is noted from then on.
let noteSession: ((route: string) => void) | undefined;
import { useLocation } from 'react-router-dom';
import { reportTiming, timeFeatureOpen } from '../../platform/navigation/featureOpenTimer';
import { watchWindowMemory } from '../../platform/windowCache';
import Sidebar from './Sidebar';
import { warmUsedMap } from '../../platform/navigation/routePreloader';
import { scheduleOwnedIdleTask } from '../../utils/ownedIdleTask';
import { useAppStore } from '../../store/useAppStore';
import { ExternalLink } from 'lucide-react';
import { FlowHost } from '../../features/automation/ui/FlowHost';
import IntelBridgeToasts from '../ui/IntelBridgeToasts';
// The cards read their list from the store, so one that comes before this code is there is shown a moment later.
const AppNotifications = React.lazy(() => import('../ui/AppNotifications'));
// Alert matches become notifications in every workspace; loaded after the shell, it runs no model.
const AlertWatcher = React.lazy(() => import('../../features/alerts/ui/AlertWatcher'));
import {prepareFeatureHostTransition} from '../../platform/windowLeaveGuard';
import { runningWork } from '../../platform/sessions/runningWork';
import { routeWorkFeatures } from '../../platform/sessions/keptScreens';
import { screenOfPath } from '../../platform/sessions/guardedHistory';
import RouteSlots from './RouteSlots';

// Map screens draw under the window dock like a desktop under its dock; only their bottom islands rise above it.
const DOCK_OVERLAY_SCREENS = new Set(['world-map', 'neural-map']);

export default function DashboardLayout() {
  const privacyBlur = useAppStore(state => state.privacyBlur);
  const closeWindow = useAppStore(state => state.closeWindow);
  const location = useLocation();

  React.useEffect(() => {
    void import('../../features/unified-memory/runtime/worldMemoryIngestBridge').then(({ flushQueuedWorldMemoryNow }) => {
      void flushQueuedWorldMemoryNow();
    });
  }, []);

  const currentPath = location.pathname;
  const currentType = currentPath === '/dashboard' ? 'dashboard' : currentPath.replace('/dashboard/', '');
  const currentScreen = screenOfPath(currentPath) || currentType;
  // Route links must make the same synchronous checkpoint as pop-out and tab
  // changes. In particular a running Build or full draft cache must not unmount
  // the host before it can explain why the transition is unsafe.
  const prepareRouteLink = (event:React.MouseEvent) => {
    if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    const link=event.target instanceof Element?event.target.closest('a'):null;
    if(!link||link.target&&link.target!=='_self'||link.hasAttribute('download'))return;
    const destination=new URL(link.href,window.location.href);
    if(destination.origin!==window.location.origin||destination.pathname===currentPath||!['/','/launcher'].includes(destination.pathname)&&!destination.pathname.startsWith('/dashboard'))return;
    // A screen with running work stays open out of sight (RouteSlots), so its work and draft need no checkpoint here.
    if(routeWorkFeatures(runningWork()).has(currentScreen)&&destination.pathname.startsWith('/dashboard'))return;
    if(!prepareFeatureHostTransition(currentType)){event.preventDefault();event.stopPropagation();}
  };
  
  const poppedOutWindowId = useAppStore(state => state.windows.find(w => w.type === currentType)?.id || null);
  const isPoppedOut = Boolean(poppedOutWindowId);
  // Plain words for the empty main view (13 Dec 2026: it said "Module Popped Out" and "RESTORE MODULE"). Primitives
  // only, so moving or resizing that window does not draw this layout again.
  const poppedOutTitle = useAppStore(state => state.windows.find(w => w.type === currentType)?.title || '');
  const poppedOutDetached = useAppStore(state => Boolean(state.windows.find(w => w.type === currentType)?.detached));

  React.useEffect(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.documentElement.scrollLeft = 0;
    document.body.scrollTop = 0;
    document.body.scrollLeft = 0;
  }, [location.pathname, isPoppedOut]);

  React.useEffect(() => {
    // A dead address is not where the operator works: it is not kept for Resume or a named session.
    if (!isOpenableWorkspaceRoute(location.pathname)) return;
    rememberWorkspaceRoute(location.pathname); noteSession?.(location.pathname);
    // What is open on the screen (a map, a chat) is known as the operator leaves it or puts the app away.
    if (!noteSession) void import('../../platform/sessions/workspaceSessions').then(sessions => { noteSession = sessions.noteWorkspaceSession; noteSession(window.location.pathname); }).catch(() => undefined);
    const leaving = () => noteSession?.(location.pathname);
    const hidden = () => { if (document.hidden) leaving(); };
    window.addEventListener('pagehide', leaving); document.addEventListener('visibilitychange', hidden);
    return () => { window.removeEventListener('pagehide', leaving); document.removeEventListener('visibilitychange', hidden); leaving(); };
  }, [location.pathname]);

  // How long each feature takes on the person's own data, for the local log (slow openings only).
  const mainView = React.useRef<HTMLElement>(null);
  React.useEffect(() => isPoppedOut ? undefined : timeFeatureOpen(currentScreen, () => mainView.current), [currentScreen, isPoppedOut]);
  const screenNow = React.useRef(currentScreen); screenNow.current = currentScreen;
  React.useEffect(() => {
    let stop: (() => void) | undefined, left = false;
    void import('../../platform/navigation/slowActionLog').then(log => { if (!left) stop = log.watchSlowActions(() => screenNow.current, reportTiming); }).catch(() => undefined);
    let stopPace: (() => void) | undefined;
    void import('../../platform/navigation/mapPaceLog').then(log => { if (!left) stopPace = log.watchMapPace(reportTiming); }).catch(() => undefined);
    const stopMemory = watchWindowMemory(reportTiming);
    const stopWarm = scheduleOwnedIdleTask(() => { warmUsedMap(); }, 4_000, 4_000);
    // Then every feature's code goes into the browser's cache, so a first opening reads nothing from the busy server.
    const ahead = new AbortController();
    const stopAhead = scheduleOwnedIdleTask(() => { void import('../../platform/navigation/codeAhead').then(code => code.readCodeAhead(ahead.signal)).catch(() => undefined); }, 1_500, 4_000);
    // Builds of Neural Map whose end was not told yet: a reload, or "Finish in the background, then quit".
    const stopBuilds = scheduleOwnedIdleTask(() => { if (localStorage.getItem('gods-eye:node-builds')) void import('../../features/neural-map/runtime/buildJobs').then(builds => builds.recallBuilds()).catch(() => undefined); }, 1_500, 3_000);
    // Predictions whose date passed and backups that failed: asked when the app opens and when the person comes back.
    let stopReturns: (() => void) | undefined;
    const stopReturnsStart = scheduleOwnedIdleTask(() => { void import('../../platform/notifications/returnChecks').then(checks => { if (!left) stopReturns = checks.watchReturns(); }).catch(() => undefined); }, 12_000, 6_000);
    return () => { stopReturnsStart(); stopReturns?.(); stopBuilds(); left = true; stop?.(); stopPace?.(); stopMemory(); stopWarm(); stopAhead(); ahead.abort(); };
  }, []);

  return (
    <div onClickCapture={prepareRouteLink} className="app-performance-shell liquid-shell liquid-app-scope app-below-strip flex h-screen text-slate-300 font-sans overflow-hidden relative">
      <React.Suspense fallback={null}><AppNotifications /></React.Suspense>
      <FlowHost />
      <React.Suspense fallback={null}><AlertWatcher /></React.Suspense>
      <IntelBridgeToasts />
      <Sidebar />
      {/* Under the sidebar too, so its corners stand on one ground. */}
      <div className="privacy-ground pointer-events-none absolute inset-0 z-30 bg-black" data-on={privacyBlur} aria-hidden="true" />
      <div data-sidebar-follower="" className={`flex-1 flex flex-col min-w-0 relative ${privacyBlur ? 'pointer-events-none select-none' : ''}`}>
        <main ref={mainView} data-dock-room={DOCK_OVERLAY_SCREENS.has(currentScreen) ? 'overlay' : 'reserve'} className="ge-quiet flex-1 overflow-y-auto p-3 sm:p-5 lg:p-6 custom-scrollbar relative z-0">
          {isPoppedOut && (
            <div className="flex items-center justify-center h-full">
              <div className="text-center">
                <ExternalLink className="mx-auto mb-4 h-7 w-7 text-(--ge-ink-3)" strokeWidth={1.5} aria-hidden="true" />
                <h2 className="text-lg font-semibold text-(--ge-ink) mb-2">{poppedOutTitle || 'This view'} is open in a window</h2>
                <p className="text-sm text-(--ge-ink-2) max-w-md mx-auto">
                  {poppedOutDetached ? 'It is in its own window on your desktop.' : 'It is in a window on this screen.'} Bring it back to show it here.
                </p>
                <button
                  type="button"
                  onClick={() => poppedOutWindowId && closeWindow(poppedOutWindowId)}
                  className="ge-btn mt-6"
                >
                  Bring it back here
                </button>
              </div>
            </div>
          )}
          <RouteSlots current={currentScreen} poppedOut={isPoppedOut} />
        </main>
        <div className="privacy-mask pointer-events-none absolute inset-0 z-30" data-on={privacyBlur} aria-hidden="true" />
      </div>
      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.1);
          border-radius: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(255, 255, 255, 0.2);
        }
      `}</style>
    </div>
  );
}
