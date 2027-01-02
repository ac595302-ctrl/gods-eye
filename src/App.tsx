/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useEffect } from 'react';
import { lazy } from './platform/lazyView';
import { unstable_HistoryRouter as HistoryRouter, Routes, Route, Navigate, UNSAFE_createBrowserHistory } from 'react-router-dom';
import { guardHistory } from './platform/sessions/guardedHistory';
import RunningWorkHost from './platform/sessions/RunningWorkHost';
import { useSessionsTogether } from './platform/sessions/sessionsTogether';
import './pages/launchScreen.css';
import PlaceholderPage from './pages/PlaceholderPage';
import GlobalModals from './components/modals/GlobalModals';
import ConnectorApprovalAccess from './components/layout/ConnectorApprovalAccess';
import { useAppStore } from './store/useAppStore';
import WindowManager from './components/windows/WindowManager';
import { useWindowOverview } from './platform/windows/windowOverview';
import { useTimeStore } from './store/useTimeStore';
import { useAssetMemoryGuard } from './hooks/useAssetMemoryGuard';
import { scheduleOwnedIdleTask } from './utils/ownedIdleTask';
import { appRouteEntries, getRouteModuleLoader } from './platform/navigation/routePreloader';
import RouteModuleHost from './components/errors/RouteModuleHost';
import { GlobalFeedTransferProvider, GlobalFeedTransferSlot } from './platform/GlobalFeedTransfer';
import { useRadioFull, useRadioPlayback } from './features/global-feed/ui/radio/radioPlayback';
import './styles/neuralMapModalHardening.css';
import './styles/glass.css';
import './styles/hubParts.css';
import './shared/ui/loadingSkeleton.css';
import './shared/ui/liquidGlass.css';
import './styles/visualEffects.css';
import './shared/ui/windowGlyph.css';
import './features/ask-ai/ui/research/composer.css';
import './styles/themeDark.css';
import { ShellLiquidGlassFilters } from './shared/ui/shellDecor';

const loadCommandCenter = getRouteModuleLoader('dashboard')!;
// One history for the app; a screen change that would stop running work asks first (owner, 6 Dec 2026).
const appHistory = guardHistory(UNSAFE_createBrowserHistory({ v5Compat: true }));

const Launcher = lazy(() => import('./pages/Launcher'));
// The launch screen is not part of the code every page loads. When the app opens on it, its fetch starts as this file
// runs and main.tsx waits for it before the first paint, so it never shows empty. Other pages fetch it once idle.
const LaunchScreen = lazy(() => import('./pages/LaunchScreen'));
// A landing or secondary window can open without initializing navigation, inboxes
// or the activity rail. A direct link loads both the requested screen and its frame
// concurrently, after the desktop has restored this window's own storage.
const DashboardLayout = lazy(() => import('./components/layout/DashboardLayout'));
export function preloadInitialDashboard(pathname: string) {
  // Keep the initial artwork painted until the launcher is ready to replace it.
  if (pathname === '/launcher') return Launcher.preload();
  if (pathname !== '/dashboard' && !pathname.startsWith('/dashboard/')) return;
  const screen = pathname.split('/')[2] || 'dashboard';
  const load = screen === 'dashboard' ? loadCommandCenter : appPages.find(entry => entry.routePath === screen)?.load;
  if (load) void load().catch(() => undefined); // RouteModuleHost owns failure and retry.
  return DashboardLayout.preload();
}
// The dock holds minimized windows and a playing station: it loads with the first window, before one can be minimized.
const WindowDock = lazy(() => import('./components/ui/WindowDock'));
function WindowDockHost() {
  const windows = useAppStore(state => state.windows.length > 0), radio = useRadioPlayback() !== null, used = React.useRef(false);
  if (windows || radio) used.current = true;
  return used.current ? <React.Suspense fallback={null}><WindowDock /></React.Suspense> : null;
}
// All windows at once (owner, 24 Dec 2026): its view loads with the first use and stays, for Open again after Close all.
const WindowOverview = lazy(() => import('./components/windows/WindowOverview'));
function WindowOverviewHost() {
  const open = useWindowOverview(), used = React.useRef(false);
  if (open) used.current = true;
  return used.current ? <React.Suspense fallback={null}><WindowOverview open={open} /></React.Suspense> : null;
}
export const preloadLaunchScreen = LaunchScreen.preload;
if (typeof window !== 'undefined') {
  if (window.location.pathname === '/') void preloadLaunchScreen();
  if (window.location.pathname === '/launcher') void Launcher.preloadIdle();
}
// The link between open sessions loads only while working together is on (Settings › Memory).
const SessionLinkHost = lazy(() => import('./platform/sessions/SessionLinkHost'));
function SessionLink() { return useSessionsTogether() ? <SessionLinkHost /> : null; }
// Radio plays on every page (6 Dec 2026): its one audio element lives here, loaded when a station is chosen.
const RadioAudio = React.lazy(() => import('./features/global-feed/ui/radio/RadioAudio'));
// The full-screen Now playing view (11 Dec 2026) opens from any page, so it is drawn here too.
const RadioFullscreen = React.lazy(() => import('./features/global-feed/ui/radio/RadioFullscreen'));
function RadioRoot() {
  const playing = useRadioPlayback(), full = useRadioFull();
  // Separate boundaries: loading the full-screen view must not hide (and so restart) the playing element (12 Dec 2026).
  return playing ? <><React.Suspense fallback={null}><RadioAudio /></React.Suspense>{full && <React.Suspense fallback={null}><RadioFullscreen /></React.Suspense>}</> : null;
}
// The offline notice is not needed to draw the first screen; its code follows the first paint. A failed load shows nothing.
const OfflineNotice = lazy(() => import('./components/layout/OfflineNotice').catch(() => ({ default: () => null })));
const appPages = appRouteEntries.map(({ routePath }) => ({
  routePath,
  load: getRouteModuleLoader(routePath)!
}));

export default function App() {
  useAssetMemoryGuard();

  useEffect(() => {
    let cancelled = false;
    let stopPoller: (() => void) | null = null;

    const cancelPollerStart = scheduleOwnedIdleTask(() => {
      const startPoller = () => {
        if (cancelled) return;
        import('./features/external-apps/runtime/flashWireService')
          .then(({ startFlashWirePoller }) => {
            if (cancelled) return;
            stopPoller = startFlashWirePoller();
          })
          .catch((error) => {
            // A failed chunk resolve is a build defect, not an operator action.
            // The production build gate in scripts/routeClosureBudget.mjs asserts
            // this module ships; World Map and Command Center still refresh on demand.
            console.warn('Flash Wire poller failed to load:', error);
          });
      };
      startPoller();
    }, 15_000, 5_000);
    // Says it when the app's storage on this device is full and something a person made could not be kept.
    let stopStorageWatch: (() => void) | null = null;
    const cancelStorageWatch = scheduleOwnedIdleTask(() => {
      void import('./platform/notifications/storageFullNotice').then(({ watchFullStorage }) => { if (!cancelled) stopStorageWatch = watchFullStorage(); }).catch(() => undefined);
    }, 4_000, 3_000);
    // The steps of a slider are felt on the trackpad (desktop app on a Mac only).
    let stopTouch: (() => void) | null = null;
    const cancelTouch = 'desktopTouch' in window ? scheduleOwnedIdleTask(() => {
      void import('./platform/touch/trackpad').then(({ followSliders }) => { if (!cancelled) stopTouch = followSliders(document); }).catch(() => undefined);
    }, 4_500, 3_000) : () => undefined;
    // The launch screen's code, for a later return to it from a page (the app opened on it has it already).
    const cancelLaunchPreload = scheduleOwnedIdleTask(() => {
      if (window.location.pathname === '/') void DashboardLayout.preloadIdle();
      else void LaunchScreen.preloadIdle();
    }, 8_000, 5_000);
    // Retired browser stores: migrate what is research, then remove the keys.
    const cancelStoreRetirement = scheduleOwnedIdleTask(() => {
      void import('./store/retiredBrowserStores').then(({ retireBrowserStores }) => retireBrowserStores())
        .then((outcome) => { if (outcome.failed) console.warn(`${outcome.failed} earlier Intel Search conversations were not saved yet; they stay in this browser and retry on the next start.`); })
        .catch((error) => console.warn('Retired browser store cleanup did not complete:', error));
    }, 20_000, 5_000);
    
    // Avoid forcing a geolocation prompt on every app boot; use it only when already granted.
    if ('geolocation' in navigator) {
      const syncLocation = () => navigator.geolocation.getCurrentPosition(
        (position) => {
          if (cancelled) return;
          useTimeStore.getState().setLocation({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
          });
        },
        (error) => {
          console.warn('Geolocation error:', error);
        },
        { maximumAge: 15 * 60 * 1000, timeout: 2500 }
      );

      if ('permissions' in navigator && navigator.permissions?.query) {
        navigator.permissions.query({ name: 'geolocation' as PermissionName })
          .then((status) => {
            if (!cancelled && status.state === 'granted') syncLocation();
          })
          .catch(() => {
            // Older browsers can skip the eager location lookup.
          });
      }
    }

    return () => {
      cancelled = true;
      cancelPollerStart();
      cancelStoreRetirement();
      cancelLaunchPreload();
      cancelStorageWatch();
      stopStorageWatch?.();
      cancelTouch(); stopTouch?.();
      stopPoller?.();
    };
  }, []);

  return (
    <HistoryRouter history={appHistory}>
      <ConnectorApprovalAccess>
      <GlobalFeedTransferProvider>
      <GlobalModals />
      <WindowDockHost />
      <Suspense fallback={null}><ShellLiquidGlassFilters /></Suspense>
      <RadioRoot />
      <WindowManager />
      <WindowOverviewHost />
      <Suspense fallback={null}><OfflineNotice /></Suspense>
      <RunningWorkHost />
      <React.Suspense fallback={null}><SessionLink /></React.Suspense>
      <Routes>
        <Route path="/" element={<React.Suspense fallback={<div className="fixed inset-0 bg-[#030c15]" />}><LaunchScreen /></React.Suspense>} />
        <Route path="/launcher" element={<React.Suspense fallback={<div className="fixed inset-0 bg-[#030c15]" />}><Launcher /></React.Suspense>} />
        <Route path="/dashboard" element={
          <Suspense fallback={<div className="fixed inset-0 bg-[#030c15]" aria-busy="true" />}>
            <DashboardLayout />
          </Suspense>
        }>
          <Route index element={<RouteModuleHost routeId="dashboard" load={loadCommandCenter} />} />
          
          {appPages.map(({ routePath, load }) => {
            return (
              <Route
                key={routePath}
                path={routePath}
                element={routePath === 'global-feed' ? <GlobalFeedTransferSlot kind="route" /> : <RouteModuleHost routeId={routePath} load={load} />}
              />
            );
          })}
          
          <Route path="*" element={<PlaceholderPage />} />
        </Route>
        {/* Any other address was a blank screen with no way out. */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
      </GlobalFeedTransferProvider>
      </ConnectorApprovalAccess>
    </HistoryRouter>
  );
}
