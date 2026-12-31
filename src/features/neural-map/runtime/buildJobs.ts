import { buildEndNote, isNodeBuildJob, type NodeBuildJob, type NodeBuildScreen } from '../../../shared/nodeBuildJob';
import { trackRunningWork } from '../../../platform/sessions/runningWork';
import { appAway, notify } from '../../../platform/notifications/notify';
import { useAppStore } from '../../../store/useAppStore';

/** The screen's side of a Build that belongs to the server (../server/nodeBuildJobs.ts, 21 December 2026).
 *
 * A Build goes on when its map tab, its feature or its window goes. This module knows the Builds that this window started
 * or saw at work, names them in the sidebar as running work, and says so once when one ends that no screen shows.
 * Cost: nothing at rest. While Builds run out of sight, one request waits for all of them; there is no polling.
 * `gods-eye:node-builds` in localStorage holds only the IDs of Builds whose end was not told yet, so that a reloaded or
 * reopened app can tell it. The jobs themselves, their bounds and their clean-up are the server's. */
const BASE = '/api/connectors/research/node-scene/jobs';
export const BUILDS_KEY = 'gods-eye:node-builds';

const answer = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const response = await fetch(`${BASE}${path}`, init);
  const body = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok || !body) throw Object.assign(Error(typeof body?.error === 'string' ? body.error : 'The app could not read this Build.'), { status: response.status });
  return body as T;
};
/** The Build of one map tab, if there is one. A server without this route has none; one that does not answer throws, so
 * that a Build at work is never taken for no Build. */
export async function buildOfMap(workspaceId: string, signal: AbortSignal): Promise<NodeBuildJob | null> {
  const body = await answer<{ jobs?: unknown }>(`?workspace=${encodeURIComponent(workspaceId)}`, { signal }).catch((error: { status?: number }) => { if (error?.status === 404) return null; throw error; });
  const job = Array.isArray(body?.jobs) ? body.jobs.find(isNodeBuildJob) : null;
  return job && job.workspaceId === workspaceId ? job : null;
}
export interface BuildInputView { job: NodeBuildJob; screen?: NodeBuildScreen; body: Record<string, unknown> }
export const buildInput = (id: string, signal: AbortSignal) => answer<BuildInputView>(`/${id}`, { signal });
export const openBuildStream = (id: string, after: number, signal: AbortSignal) => fetch(`${BASE}/${id}/events?after=${after}`, { headers: { Accept: 'application/x-ndjson' }, signal });
export const continueBuild = (id: string) => answer<{ job: NodeBuildJob }>(`/${id}/continue`, { method: 'POST' });
/** `keepalive`: the request is sent also when the page goes in the same moment. */
export async function stopBuild(id: string) {
  const job = running.get(id); forget(id);
  const stop = () => answer(`/${id}/stop`, { method: 'POST', keepalive: true }).then(() => true, (error: { status?: number }) => error?.status === 404);
  if (await stop() || await new Promise(done => setTimeout(done, 1_500)).then(stop) || !job) return;
  // It still works on the server: the sidebar names it again, and the person is told.
  keepUntold([...untold().filter(item => item !== id), id]); follow(job); void waitForEnds();
  notify({ featureId: 'neural-map', level: 'warning', title: 'The Build did not stop', message: 'The app’s server did not answer, so the Build can still be at work. Stop it again from its map.', action: { type: 'map', workspaceId: job.workspaceId } });
}
/** False: the server still keeps it. */
export async function removeBuild(id: string): Promise<boolean> { forget(id); return answer(`/${id}`, { method: 'DELETE', keepalive: true }).then(() => true, (error: { status?: number }) => error?.status === 404); }

// --- What runs, and who shows it ---------------------------------------------------------------------------------------
const running = new Map<string, NodeBuildJob>(), shown = new Set<string>();
/** Finished Builds whose scene this page already holds (on the screen or in the tab's session draft). */
const taken = new Set<string>();
export const isBuildTaken = (id: string) => taken.has(id);
export const takeBuild = (id: string) => { taken.add(id); };

const untold = (): string[] => { try { const value = JSON.parse(localStorage.getItem(BUILDS_KEY) || '[]'); return Array.isArray(value) ? value.filter(id => typeof id === 'string').slice(-24) : []; } catch { return []; } };
const keepUntold = (ids: string[]) => { try { if (ids.length) localStorage.setItem(BUILDS_KEY, JSON.stringify(ids.slice(-24))); else localStorage.removeItem(BUILDS_KEY); } catch { /* the end is then told only in this window */ } };
/** True once, over all windows: the first one that learns the end tells it. */
const claim = (id: string) => { const ids = untold(); if (!ids.includes(id)) return false; keepUntold(ids.filter(item => item !== id)); return true; };
const work = (id: string) => `node-build:${id}`;
function follow(job: NodeBuildJob) {
  running.set(job.id, job);
  trackRunningWork(work(job.id), true, { feature: 'neural-map', label: 'Neural Map Build', life: 'server', host: { kind: 'app', feature: 'neural-map' }, stop: () => { void stopBuild(job.id); } });
}
function forget(id: string) { running.delete(id); claim(id); trackRunningWork(work(id), false); }

/** A screen shows this Build at work. */
export function buildShown(job: NodeBuildJob) {
  shown.add(job.id);
  if (job.state !== 'running') return;
  if (!running.has(job.id)) keepUntold([...untold().filter(id => id !== job.id), job.id]);
  follow(job);
}
/** The screen goes; the Build stays. */
export function buildHidden(id: string) { if (shown.delete(id) && running.has(id)) void waitForEnds(); }
/** The end arrived on a screen that shows it: told only when the person looks elsewhere. */
export function buildEndedOnScreen(id: string, end: Pick<NodeBuildJob, 'state'> & { title?: string; error?: string }) {
  const job = running.get(id); running.delete(id); trackRunningWork(work(id), false);
  if (claim(id) && job) tell({ ...job, ...end }, true);
}

let waiting: AbortController | null = null;
async function waitForEnds() {
  waiting?.abort(); waiting = null;
  const ids = [...running.keys()].filter(id => !shown.has(id));
  if (!ids.length) return;
  const owner = waiting = new AbortController();
  for (let failures = 0; !owner.signal.aborted;) {
    try {
      const body = await answer<{ ended: NodeBuildJob[]; gone: string[] }>(`/ended?ids=${ids.join(',')}`, { signal: owner.signal });
      for (const job of body.ended) { running.delete(job.id); trackRunningWork(work(job.id), false); if (claim(job.id)) tell(job, false); }
      for (const id of body.gone) forget(id);
      void waitForEnds();
      return;
    } catch {
      if (owner.signal.aborted) return;
      // The app's server restarts, or is gone: the next start of the app looks again.
      if (++failures > 5) { for (const id of ids) { running.delete(id); trackRunningWork(work(id), false); } return; }
      await new Promise(done => setTimeout(done, 1_000 * failures));
    }
  }
}
/** After a reload, or when the app opens again: Builds whose end was not told yet (components/layout/DashboardLayout.tsx). */
export async function recallBuilds() {
  const ids = untold();
  if (!ids.length) return;
  const body = await answer<{ jobs: NodeBuildJob[] }>('').catch(() => null);
  if (!body) return;
  for (const id of ids) {
    const job = body.jobs.find(item => item.id === id);
    if (!job) { claim(id); continue; }
    if (running.has(id)) continue;
    if (job.state === 'running') follow(job);
    else if (!shown.has(id) && claim(id)) tell(job, false);
  }
  void waitForEnds();
}

// --- Telling it --------------------------------------------------------------------------------------------------------
function tell(job: NodeBuildJob, onScreen: boolean) {
  if (onScreen && !appAway()) return;
  const note = buildEndNote(job);
  // Kept in the app's own list only: a finished run is not research, so it does not go to Unified Memory.
  notify({ key: work(job.id), featureId: 'neural-map', level: note.level, personal: true, title: note.title, message: note.message, action: { type: 'map', workspaceId: job.workspaceId } });
}

// --- Opening its map -----------------------------------------------------------------------------------------------------
/** An open Neural Map takes the request itself: a window would take its place on its own page. */
const maps = new Set<(workspaceId: string) => void>();
export function onBuildMapRequest(take: (workspaceId: string) => void) { maps.add(take); return () => { maps.delete(take); }; }
export function openBuildMap(workspaceId: string) {
  const store = useAppStore.getState(), floating = store.windows.find(item => item.type === 'neural-map');
  if (floating) { store.restoreWindow(floating.id); store.focusWindow(floating.id); }
  if (maps.size && (floating || globalThis.location?.pathname === '/dashboard/neural-map')) { for (const take of maps) take(workspaceId); return; }
  store.openWindow('neural-map', 'Neural Map', { sessionLaunch: { kind: 'map', workspaceId } });
}
