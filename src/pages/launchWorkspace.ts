import { isAppRoute } from '../platform/navigation/routePreloader';

const LAST_ROUTE_KEY = 'gods-eye:last-workspace-route';
const WORKSPACE_ROUTE = /^\/dashboard(?:\/[a-z0-9-]+)*$/;

/** The Command Center or a registered feature page. An old or mistyped address shows "This page does not exist", so it
 * is never kept: Resume opened that dead page for a returning user (tester run, 7 Dec 2026). */
export function isOpenableWorkspaceRoute(pathname: string) {
  return pathname === '/dashboard' || (WORKSPACE_ROUTE.test(pathname) && isAppRoute(pathname.slice('/dashboard/'.length)));
}

/** Where Resume returns to. A navigation preference, not research data. */
export function rememberWorkspaceRoute(pathname: string) {
  if (!isOpenableWorkspaceRoute(pathname)) return;
  try { window.sessionStorage.setItem(LAST_ROUTE_KEY, pathname); } catch { /* Resume uses the place the session noted. */ }
  try { window.localStorage.setItem(LAST_ROUTE_KEY, pathname); } catch { /* Resume falls back to the dashboard. */ }
}

export function lastWorkspaceRoute() {
  try {
    const route = window.localStorage.getItem(LAST_ROUTE_KEY);
    return route && isOpenableWorkspaceRoute(route) ? route : null;
  } catch { return null; }
}

/** The place this window left. A session notes its place a moment later, when its own code is there: a feature that was
 * left within that moment came back as the Command Center (22 Dec 2026). */
export function lastWindowRoute() {
  try {
    const route = window.sessionStorage.getItem(LAST_ROUTE_KEY);
    return route && isOpenableWorkspaceRoute(route) ? route : null;
  } catch { return null; }
}

export function workspaceRouteLabel(route: string) {
  const segment = route.split('/').pop() || '';
  if (segment === 'dashboard') return 'Command Center';
  return segment.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/** Saved work can live only in Unified Memory, with nothing in browser storage. */
export async function hasRetainedMemory(signal: AbortSignal) {
  const response = await fetch('/api/world-memory/library/origins?exists=1', { cache: 'no-store', signal });
  if (!response.ok) return false;
  return (await response.json() as { exists?: unknown }).exists === true;
}

/** The named session Resume opens and how many are kept, read with nothing loaded; everything else about sessions
 * (platform/sessions/workspaceSessions.ts) loads after the first paint, so the first bundle does not carry it. */
export function namedSessionSummary(): { active?: string; count: number } {
  try {
    const value = JSON.parse(window.localStorage.getItem('gods-eye:workspace-sessions:v1') || '{}'), list: Array<{ id?: unknown; name?: unknown }> = Array.isArray(value.sessions) ? value.sessions : [];
    const name = list.find(item => item?.id === value.activeId)?.name;
    return { count: list.length, ...(value.activeId && typeof name === 'string' && name ? { active: name } : {}) };
  } catch { return { count: 0 }; }
}
