import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { sessionLaunchProps } from '../../platform/navigation/sessionLaunch';
import type { RouteLoader } from '../../platform/featureRuntimeRegistry';
import { getSharedRouteComponent } from '../../platform/sharedRouteComponent';
import type { LoadingSkeletonShape } from '../../shared/ui/LoadingSkeleton';
import { ShellLoadingSkeleton } from '../../shared/ui/shellDecor';

export const ROUTE_SLOW_LOAD_MS = 15_000;

// While a feature's code loads, the shapes of what that feature shows (owner, 6 Dec 2026: "more unique loading animations
// per feature"). World Map draws its own globe, so it keeps the plain word.
const ROUTE_SHAPES: Record<string, LoadingSkeletonShape> = {
  'global-feed': 'cards', 'intel-search': 'chat', 'neural-map': 'graph', alco: 'chart', files: 'rows', analytics: 'table',
  predictions: 'table', 'report-studio': 'article', notepad: 'lines', dashboard: 'cards', timeline: 'rows', tools: 'cards',
  'external-apps': 'inbox', investigations: 'rows', 'recycle-bin': 'rows', echo: 'rows', lens: 'media', alerts: 'rows',
};

function RouteLoading({ routeId }: { routeId: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), ROUTE_SLOW_LOAD_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const shape = ROUTE_SHAPES[routeId];
  // With a shape: the word, then the shapes, from the top left. Without: the word in the middle.
  return (
    <div role="status" aria-live="polite" className={`flex min-h-[calc(100vh-2rem)] overflow-hidden p-5 text-(--ge-ink-3) ${shape ? 'flex-col gap-3' : 'items-center justify-center'}`}>
      <div className={shape ? 'contents' : 'max-w-md px-5 py-4 text-center'}>
        <span className="text-[13px] font-medium" style={{ color: 'var(--ge-sidebar-muted, #8fa3b5)' }}>Opening…</span>
        {shape && <Suspense fallback={null}><ShellLoadingSkeleton label="Opening" shape={shape} decorative height={shape === 'graph' ? 440 : shape === 'chart' ? 320 : undefined} /></Suspense>}
        {slow && <p className={`${shape ? 'm-0' : 'mt-3'} text-sm leading-relaxed`}>This is taking longer than usual. You can open another feature from the sidebar while this module finishes loading.</p>}
      </div>
    </div>
  );
}

class RouteFailureBoundary extends React.Component<{
  children: React.ReactNode;
  onRetry: () => void;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex min-h-[calc(100vh-2rem)] items-center justify-center [background:var(--ge-inset)] p-5">
        <div className="ge-card max-w-lg p-6 text-(--ge-ink-2)">
          <h1 className="text-lg font-semibold">This feature couldn’t load</h1>
          <p className="mt-2 text-sm leading-relaxed text-(--ge-ink-3)">Other features and open windows remain available. Retry this feature or use the sidebar to continue elsewhere.</p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button type="button" onClick={this.props.onRetry} className="ge-btn">Retry feature</button>
            <Link to="/dashboard" className="ge-btn">Return to Command Center</Link>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-(--ge-ink-3)">If retry keeps failing after an update, save work in other features before refreshing the page. This recovery does not reload the app automatically.</p>
        </div>
      </div>
    );
  }
}

/** Isolate lazy-import and render failures to one routed feature. */
export default function RouteModuleHost({ routeId, load, moduleProps }: { routeId: string; load: RouteLoader; moduleProps?: Record<string, unknown> }) {
  const location = useLocation();
  const navigate = useNavigate();
  const launchProps = sessionLaunchProps(routeId, location.state);
  const currentLocationKey = useRef<string | null>(location.key);
  currentLocationKey.current = location.key;
  useEffect(() => {currentLocationKey.current = location.key; return () => {currentLocationKey.current = null;};}, [location.key]);
  const onSessionOpened = useCallback(() => {
    if (currentLocationKey.current !== location.key || !location.state?.sessionLaunch) return;
    const {sessionLaunch: _opened, ...state} = location.state;
    navigate({pathname: location.pathname, search: location.search, hash: location.hash}, {replace: true, state});
  }, [location, navigate]);
  const [retry, setRetry] = useState({ load, attempt: 0 });
  const attempt = retry.load === load ? retry.attempt : 0;
  // React.lazy retains rejected promises. A boundary remount alone would retry
  // the same rejection; explicit recovery needs a new lazy type as well.
  const Module = useMemo(() => getSharedRouteComponent(load, attempt > 0), [routeId, load, attempt]);
  return (
    <RouteFailureBoundary key={`${routeId}:${attempt}`} onRetry={() => setRetry(value => ({ load, attempt: value.load === load ? value.attempt + 1 : 1 }))}>
      <Suspense fallback={<RouteLoading routeId={routeId} />}><Module {...moduleProps} {...launchProps} {...(Object.keys(launchProps).length ? {onSessionOpened} : {})} /></Suspense>
    </RouteFailureBoundary>
  );
}
