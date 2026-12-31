import {hasVisibleWindowTile,shouldRestWindowContent} from '../constants/windowLifecycle';
import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useAppStore } from '../store/useAppStore';
import { OwnerWindowContext } from './windows/ownerWindow';
import { FeatureViewportContext } from './FeatureViewport';
import { getRouteModuleLoader } from './navigation/routePreloader';
import RouteModuleHost from '../components/errors/RouteModuleHost';
import { FeatureHostProvider, useRunningWorkList, type FeatureHost } from './sessions/runningWork';
import { keptScreens } from './sessions/keptScreens';
import { screenOfPath } from './sessions/guardedHistory';

type Target = { element: HTMLDivElement; owner: Window | null; viewport: React.ContextType<typeof FeatureViewportContext> };
type Targets = { route: Target | null; windows: Map<string, Target> };
type Binding = { bind(kind: 'route' | 'window', id: string, target: Target): () => void };
const TransferContext = createContext<Binding | null>(null);
const load = getRouteModuleLoader('global-feed')!;

/** A stable portal container changes DOM parents, not React owners. Switching
 * portal targets would recreate the subtree and cancel an active research run. */
function OwnedFeed({ root, target, data, host }: { root: HTMLDivElement; target: Target | null; data?: any; host: FeatureHost }) {
  const initial = useRef<Record<string, unknown>>({});
  for (const field of ['initialView', 'initialTopic', 'initialSurface', 'initialReviewStatus', 'initialReviewFocus', 'initialWatchFocus', 'initialCoverage']) {
    if (data?.[field] !== undefined) initial.current[field] = data[field];
  }
  useLayoutEffect(() => {
    if (target && root.parentElement !== target.element) target.element.appendChild(root);
  }, [root, target]);
  useLayoutEffect(() => () => { root.remove(); }, [root]);
  return createPortal(
    <OwnerWindowContext.Provider value={target?.owner ?? null}>
      <FeatureViewportContext.Provider value={target?.viewport || null}>
        <FeatureHostProvider host={host}>
          <RouteModuleHost routeId="global-feed" load={load} moduleProps={initial.current} />
        </FeatureHostProvider>
      </FeatureViewportContext.Provider>
    </OwnerWindowContext.Provider>,
    root,
  );
}

export function GlobalFeedTransferProvider({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const floating = useAppStore(state => state.windows.find(window => window.type === 'global-feed') || null);
  const activeId = useAppStore(state => state.activeWindowId);
  const windows = useAppStore(state => state.windows);
  const [root] = useState(() => {
    const element = document.createElement('div');
    element.className = 'h-full min-h-0 min-w-0';
    element.dataset.globalFeedOwner = 'single-instance';
    return element;
  });
  const [targets, setTargets] = useState<Targets>(() => ({ route: null, windows: new Map() }));
  const bind = useCallback<Binding['bind']>((kind, id, target) => {
    setTargets(current => kind === 'route' ? { ...current, route: target }
      : { ...current, windows: new Map(current.windows).set(id, target) });
    return () => setTargets(current => {
      if (kind === 'route') return current.route === target ? { ...current, route: null } : current;
      if (current.windows.get(id) !== target) return current;
      const windows = new Map(current.windows); windows.delete(id); return { ...current, windows };
    });
  }, []);
  const api = useMemo(() => ({ bind }), [bind]);
  const onRoute = location.pathname === '/dashboard/global-feed';
  // Preserve heavy-window retirement; this is not an all-feature keep-alive cache.
  // A window with running work keeps its feed (minimized or covered) until the work ends.
  const running = useRunningWorkList();
  const working = running.some(item => item.life === 'host' && item.host.kind === 'window' && item.host.windowId === floating?.id);
  // Off its route, the feed stays while its screen is kept out of sight (an answer runs, or finished and waits): the same
  // rule as the dashboard's other screens (keptScreens.ts), asked with the same inputs.
  const kept = keptScreens(screenOfPath(location.pathname), running, new Set(windows.map(window => window.type))).includes('global-feed');
  // Its window closed while an answer runs: the feed goes back to its route at once (the answer reports the route as its
  // screen after this render, and keptScreens keeps it from then on), so closing the window stops nothing.
  const leftWindow = !floating && running.some(item => item.life === 'host' && item.host.kind === 'window' && item.host.feature === 'global-feed');
  // A feed in its own OS window is always in view, so it never rests. It rested whenever another window was the active
  // one, and its OS window showed only the empty slot (13 Dec 2026).
  const needed = floating ? working || floating.detached === true || !floating.isMinimized && !shouldRestWindowContent(floating.type,floating.id,activeId,hasVisibleWindowTile(floating,windows)) : onRoute || kept || leftWindow;
  const host = useMemo<FeatureHost>(() => floating ? { kind: 'window', feature: 'global-feed', windowId: floating.id } : { kind: 'route', feature: 'global-feed' }, [floating?.id]);
  const target = floating ? targets.windows.get(floating.id) || null : targets.route;
  return <TransferContext.Provider value={api}>{children}
    {needed && <OwnedFeed root={root} target={target} data={floating?.data} host={host} />}
  </TransferContext.Provider>;
}

export function GlobalFeedTransferSlot({ kind, windowId = 'route', data }: { kind: 'route' | 'window'; windowId?: string; data?: any }) {
  const binding = useContext(TransferContext);
  const viewport = useContext(FeatureViewportContext);
  const owner = useContext(OwnerWindowContext);
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (binding && element.current) return binding.bind(kind, windowId, { element: element.current, viewport, owner });
  }, [binding, kind, windowId, viewport, owner]);
  // Standalone modal hosts/tests can use the renderer without the app-level
  // transfer owner. Their existing single-host behavior must remain functional.
  if (!binding) return <RouteModuleHost routeId="global-feed" load={load} moduleProps={{ initialView: data?.initialView, initialTopic: data?.initialTopic, initialReviewStatus: data?.initialReviewStatus, initialReviewFocus: data?.initialReviewFocus, initialWatchFocus: data?.initialWatchFocus, initialCoverage: data?.initialCoverage }} />;
  return <div ref={element} className="h-full min-h-0 min-w-0" data-global-feed-slot={kind} />;
}
