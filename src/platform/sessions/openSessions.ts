import { useSyncExternalStore } from 'react';
import { currentFeatureLabel } from '../featureCompatibility';
import { runningWork, stopRunningWork, subscribeRunningWork } from './runningWork';
import { onWindowSession, setSessionResting, windowSessionId } from './windowSession';

/**
 * Every open session and what it works on (owner, 26 Dec 2026: "in the sessions menu, I can see if something's working and
 * what ... if I want to cancel it, or open that"). A session can go on while its window is out of sight
 * (desktop/backgroundSessions.cjs): the person leaves it, a new window opens in its place, and the session stays in this list
 * until its work is done.
 *
 * On the desktop the app's own shell knows its windows. In a browser each tab tells the other tabs its name and its running
 * work over a channel of the app's own address; a tab cannot be hidden, so a session that is kept working stays in its tab.
 * Only names and times are told here. What a session shows is shared only by the switch in ./sessionsTogether.
 */
/** The first sentence, or whole words up to 140 letters. */
export const aboutWork = (text = '') => { const line = text.trim().split('\n')[0].replace(/\s+/g, ' '), first = /^.{12,140}?[.!?](?=\s|$)/.exec(line)?.[0] || line; return first.length <= 140 ? first.replace(/\.$/, '') : first.slice(0, 141).replace(/[\s,;:(]+\S*$/, ''); };
export interface OpenWork { id: string; label: string; about?: string; feature: string; startedAt: number; stoppable: boolean }
export interface OpenSession {
  id: number; session: string | null; page: string; name: string; running: OpenWork[];
  /** This window. */ here: boolean;
  /** It works out of sight. */ background: boolean;
  /** It ended out of sight and holds something unsaved, so it waits to be opened. */ draft: boolean;
  doneAt: number | null;
}
type Kept = { kept: boolean; reason?: string };
interface Bridge {
  report(state: unknown): void; list(): Promise<OpenSession[]>; keep(address: string): Promise<Kept>; show(id: number, inPlace: boolean): Promise<boolean>;
  stop(id: number, work: string | null): Promise<boolean>; onChange(listener: () => void): () => void; onStop(listener: (work: string | null) => void): () => void;
}
/** Names this page to the other pages; ./sessionLink uses the same name for the screens it sends. */
export const PAGE_ID = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);
const SESSIONS = 'gods-eye:workspace-sessions:v1', CHANNEL = 'gods-eye:open-sessions';
const words = (value: unknown, most = 120) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '';

/** The name of the session this window shows. */
export function windowSessionName(): string {
  try {
    const id = windowSessionId(), stored = JSON.parse(localStorage.getItem(SESSIONS) || '{}') as { activeId?: string; sessions?: Array<{ id?: string; name?: string }> };
    return words(stored.sessions?.find(item => item?.id === (id || stored.activeId))?.name, 80) || 'Unnamed session';
  } catch { return 'Unnamed session'; }
}
/** On the desktop the window goes out of sight; in a browser the session stays in its tab and a new tab opens. */
export const sessionsHide = () => Boolean((globalThis as { desktopSessions?: Bridge }).desktopSessions);
const mine = () => ({ session: windowSessionId(), page: PAGE_ID, name: windowSessionName(),
  running: runningWork().slice(0, 12).map((item): OpenWork => ({ id: item.id, label: item.label, about: aboutWork(item.about), feature: item.feature, startedAt: item.startedAt, stoppable: Boolean(item.stop) })) });

/** The same list for browser tabs. */
function tabs(): Bridge | null {
  if (typeof BroadcastChannel === 'undefined' || typeof window === 'undefined') return null;
  const channel = new BroadcastChannel(CHANNEL), others = new Map<string, { id: number; at: number; state: ReturnType<typeof mine> }>(), change = new Set<() => void>(), stops = new Set<(work: string | null) => void>();
  let state = mine(), next = 1;
  const emit = () => { for (const listener of change) listener(); }, tell = () => channel.postMessage({ type: 'here', state });
  channel.onmessage = (event: MessageEvent<{ type?: string; to?: string; work?: string | null; state?: ReturnType<typeof mine> }>) => {
    const { type, to, work, state: other } = event.data || {};
    if (type === 'here' && other?.page && other.page !== PAGE_ID) { others.set(other.page, { id: others.get(other.page)?.id ?? next++, at: Date.now(), state: { ...other, name: words(other.name, 80) || 'Unnamed session', running: Array.isArray(other.running) ? other.running.slice(0, 12) : [] } }); emit(); }
    else if (type === 'who') tell();
    else if (type === 'bye' && to) { others.delete(to); emit(); }
    else if (type === 'stop' && to === PAGE_ID) for (const listener of stops) listener(typeof work === 'string' ? work : null);
  };
  channel.postMessage({ type: 'who' });
  window.addEventListener('pagehide', () => channel.postMessage({ type: 'bye', to: PAGE_ID }));
  const pageOf = (id: number) => [...others.values()].find(item => item.id === id)?.state.page;
  return {
    report(value) { state = value as ReturnType<typeof mine>; tell(); emit(); },
    async list() { return [{ id: 0, ...state, here: true, background: false, draft: false, doneAt: null }, ...[...others.values()].map(item => ({ id: item.id, ...item.state, here: false, background: false, draft: false, doneAt: null }))]; },
    async keep(address) { return window.open(address, '_blank', 'noopener') === undefined ? { kept: false } : { kept: true }; },
    async show() { return false; },
    async stop(id, work) { if (!id) { for (const listener of stops) listener(work); return true; } const page = pageOf(id); if (page) channel.postMessage({ type: 'stop', to: page, work }); return Boolean(page); },
    onChange(listener) { change.add(listener); return () => { change.delete(listener); }; },
    onStop(listener) { stops.add(listener); return () => { stops.delete(listener); }; },
  };
}
let kept: Bridge | null | undefined;
const bridge = () => kept === undefined ? kept = (globalThis as { desktopSessions?: Bridge }).desktopSessions || tabs() : kept;

let sessions: readonly OpenSession[] = [], reading = false, again = false;
const listeners = new Set<() => void>();
async function read() {
  if (reading) { again = true; return; }
  reading = true;
  try {
    do {
      again = false;
      const next = await bridge()?.list().catch(() => null);
      // Out of sight, this session keeps its place in the list of sessions; back in sight, it follows the person again.
      if (next) { setSessionResting(next.some(item => item.here && item.background)); if (JSON.stringify(next) !== JSON.stringify(sessions)) { sessions = next; for (const listener of listeners) listener(); } }
    } while (again);
  } finally { reading = false; }
}
/** Tells this window's session and its work, and stops the work when the list of another window asks. Runs while the app is open. */
export function reportOpenSession(): () => void {
  const link = bridge();
  if (!link) return () => undefined;
  let last = '', timer = 0;
  const report = () => { timer = 0; const state = mine(), text = JSON.stringify(state); if (text !== last) { last = text; link.report(state); } };
  // Work that starts in one moment is told once.
  const soon = () => { timer ||= window.setTimeout(report, 60); };
  // Authority changes cross the native boundary immediately. Only running-work
  // summaries and cosmetic names can wait for the coalescing timer.
  const switchSession = () => { window.clearTimeout(timer); report(); };
  const renamed = (event: StorageEvent) => { if (event.key === SESSIONS) soon(); };
  report(); void read();
  const release = [subscribeRunningWork(soon), onWindowSession(switchSession), link.onChange(() => void read()), link.onStop(stopRunningWork)];
  window.addEventListener('storage', renamed);
  return () => { window.clearTimeout(timer); window.removeEventListener('storage', renamed); for (const stop of release) stop(); };
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useOpenSessions = () => useSyncExternalStore(subscribe, () => sessions, () => sessions);
/** Whether another session is open or works: the sidebar shows its button then. One word, so the sidebar draws again only when it changes. */
export const useOtherSessions = () => useSyncExternalStore(subscribe, () => sessions.some(item => !item.here && item.running.length) ? 'working' : sessions.some(item => !item.here) ? 'open' : 'none', () => 'none');

/** The session goes on out of sight, and a new window opens at `address` in its place. A session without a name gets one, so
 * it can be found again. */
export async function keepSessionWorking(address: string): Promise<Kept> {
  const link = bridge();
  if (!link) return { kept: false, reason: 'This browser cannot keep a session working out of sight.' };
  const named = await import('./workspaceSessions'), place = globalThis.location?.pathname || '/dashboard';
  if (!windowSessionId()) named.nameWindowSession();
  named.noteWorkspaceSession(place); link.report(mine());
  return link.keep(address).catch((error: unknown) => ({ kept: false, reason: error instanceof Error ? error.message : undefined }));
}
/** Opens an open session. `inPlace`: the start screen makes room for it. False: a browser tab, which only the person can choose. */
export const showOpenSession = (item: OpenSession, inPlace = false) => bridge()?.show(item.id, inPlace).catch(() => false) ?? Promise.resolve(false);
export const stopOpenSession = (item: OpenSession, work: string | null = null) => bridge()?.stop(item.id, work).catch(() => false) ?? Promise.resolve(false);
/** "Intel Search answer · Intel Search". */
export const workPlace = (work: OpenWork) => { const place = currentFeatureLabel(work.feature); return work.label.startsWith(place) ? '' : place; };
export function resetOpenSessionsForTests() { kept = undefined; sessions = []; }
