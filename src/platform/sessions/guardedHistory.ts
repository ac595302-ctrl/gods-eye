import type { To } from 'react-router-dom';
import { askBeforeStopping } from './runningWork';

type Go = (to: To, state?: unknown) => void;
interface History { location: { pathname: string }; push: Go; replace: Go; createURL(to: To): URL }

/** The feature a path shows: `dashboard` for the Command Center, the route's first segment under /dashboard, else none. */
export function screenOfPath(pathname: string): string | null {
  if (pathname === '/dashboard' || pathname === '/dashboard/') return 'dashboard';
  return pathname.startsWith('/dashboard/') ? pathname.slice('/dashboard/'.length).split('/')[0] || 'dashboard' : null;
}
const actionFor = (pathname: string) => pathname === '/' ? 'Leaving the session' : pathname === '/launcher' ? 'Opening the launcher' : 'Leaving the session\'s screens';

let app: History | null = null;
/** Shows a feature's own page from code that has no router, such as a press on a notification. */
export function goToScreen(feature: string): boolean {
  if (!app) return false;
  if (screenOfPath(app.location.pathname) !== feature) app.push(feature === 'dashboard' ? '/dashboard' : `/dashboard/${feature}`);
  return true;
}

/**
 * Every screen change goes through push or replace: links, and features that open another feature. Opening another feature
 * goes on at once: a screen with running work stays open out of sight (keptScreens.ts; owner, 6 Dec 2026: "I was referring
 * to changing sessions not simple app switches"). Leaving the session's screens (the launch screen, the launcher) closes
 * every routed screen, so it asks first while work runs there. Back and Forward are not held.
 */
export function guardHistory<H extends History>(history: H): H {
  const guarded = (go: Go): Go => (to, state) => {
    const from = screenOfPath(history.location.pathname), next = history.createURL(to).pathname;
    if (!from || screenOfPath(next) || askBeforeStopping({ kind: 'session' }, actionFor(next), () => go(to, state), next)) go(to, state);
  };
  history.push = guarded(history.push.bind(history));
  history.replace = guarded(history.replace.bind(history));
  app = history;
  return history;
}
