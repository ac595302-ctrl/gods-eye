import { createContext, createElement, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';

/**
 * Work that runs now, feature by feature (owner, 6 Dec 2026: "Running work should flag a user that things are running and
 * switching sessions could have issues ... go feature by feature and subfeature to link this").
 *
 * Each feature reports its own work while it runs: a research answer, a Build, an export, a look-up. The sidebar shows it on
 * the feature's row, and the app asks before an action would stop it: moving the feature into a window, closing a window,
 * leaving the session, closing the app. Opening another feature stops nothing (keptScreens.ts). This module starts, stops and copies nothing by itself; Stop calls the feature's own stop.
 * Work that names its end is told to a person who left it (`ended`).
 *
 * Where work lives decides what stops it:
 * - 'host': it belongs to the screen that shows it (a route or a window). Closing that screen stops it; a routed screen with
 *   running work stays open out of sight while other features are on view.
 * - 'app': it lives in this app window (a module-level job) and keeps running across screens; closing the app stops it.
 * - 'server': it runs in the app's own server and keeps running when this window closes. Shown, never in the way.
 */
export type RunningWorkLife = 'host' | 'app' | 'server';
/** The screen that shows a piece of work: the routed page, a floating window, or neither (dialogs, module jobs). */
export type FeatureHost = { kind: 'route'; feature: string } | { kind: 'window'; feature: string; windowId: string } | { kind: 'app'; feature?: string };
export interface RunningWorkInput {
  /** The feature's id as the sidebar knows it (`intel-search`, `neural-map`, …). */
  feature: string;
  /** What runs, in the person's words: "Intel Search answer". */
  label: string;
  /** What it is about, in full words: the question, the title of the build. Another session's list shows it (26 Dec 2026). */
  about?: string;
  life: RunningWorkLife;
  host: FeatureHost;
  /** The feature's own stop. Without one, closing the screen is what stops the work. */
  stop?: () => void;
}
/** What a finished piece of work says to a person who left it. */
export interface WorkEnd {
  title: string; message?: string; failed?: boolean;
  /** Names the item, for when the screen it was on is gone: the feature opens with this. */
  data?: Record<string, unknown>;
}
export interface RunningWork extends RunningWorkInput { id: string; startedAt: number }
/**
 * An action that closes a screen. 'route': a feature's routed page moves into a window (opening another feature does not
 * close it: keptScreens keeps a screen with running work open out of sight). 'session': leaving the session's screens for
 * the launch screen closes every routed page. 'window': one window. 'unload': the whole app window.
 */
export type ScreenChange = { kind: 'route'; feature: string } | { kind: 'session' } | { kind: 'window'; windowId: string } | { kind: 'unload' };

let items: readonly RunningWork[] = [];
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
let next = 0;

export function startRunningWork(input: RunningWorkInput, now = Date.now()): () => void {
  const id = `work-${++next}`;
  items = [...items, { ...input, id, startedAt: now }];
  emit();
  return () => finishRunningWork(id);
}
export function finishRunningWork(id: string) {
  if (!items.some(item => item.id === id)) return;
  items = items.filter(item => item.id !== id);
  emit();
}
/** For module-level work (a store, not a component): reports it while `active`, once per key. */
const tracked = new Map<string, { finish: () => void; input: RunningWorkInput; startedAt: number }>();
/** `end` is what to tell a person who is no longer looking (platform/notifications/workEnds.ts); none for work they stopped. */
export function trackRunningWork(key: string, active: boolean, input?: RunningWorkInput, end?: WorkEnd | null) {
  const held = tracked.get(key);
  if (active && !held && input) tracked.set(key, { finish: startRunningWork(input), input, startedAt: Date.now() });
  else if (!active && held) {
    tracked.delete(key); held.finish();
    if (end) void import('../notifications/workEnds').then(({ tellWorkEnd }) => tellWorkEnd({ feature: held.input.feature, host: held.input.host, startedAt: held.startedAt }, end));
  }
}
export const runningWork = () => items;
export function subscribeRunningWork(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export const useRunningWorkList = () => useSyncExternalStore(subscribeRunningWork, runningWork, runningWork);

/**
 * Features whose one live screen moves whole between its routed page and its window (platform/GlobalFeedTransfer.tsx):
 * moving or closing their window takes the screen back to its route, kept out of sight if another feature is on view, so
 * their work goes on.
 */
export const MOVES_WHOLE: ReadonlySet<string> = new Set(['global-feed']);

/** The work an action would stop. Unload stops all but server work. */
export function workStoppedBy(change: ScreenChange, list: readonly RunningWork[] = items): RunningWork[] {
  return list.filter(item => {
    if (item.life === 'server') return false;
    if (change.kind === 'unload') return true;
    if (item.life !== 'host') return false;
    if (change.kind === 'session') return item.host.kind === 'route';
    if (change.kind === 'route') return item.host.kind === 'route' && item.host.feature === change.feature;
    return item.host.kind === 'window' && item.host.windowId === change.windowId && !MOVES_WHOLE.has(item.host.feature);
  });
}

/** "42 s", "3 min", "1 h 5 min": how long it has run. */
export function runningFor(startedAt: number, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

// --- Asking before an action stops work -------------------------------------------------------------------------------
/** `elsewhere`: the address that the change leads to, when the session may go on out of sight and a new window opens there. */
export interface StopPrompt { stopping: RunningWork[]; action: string; proceed(): void; elsewhere?: string }
let prompt: StopPrompt | null = null;
const promptListeners = new Set<() => void>();
const setPrompt = (value: StopPrompt | null) => { prompt = value; for (const listener of promptListeners) listener(); };
export const useStopPrompt = () => useSyncExternalStore(listener => { promptListeners.add(listener); return () => { promptListeners.delete(listener); }; }, () => prompt, () => prompt);

/**
 * True when the change stops nothing: the caller goes on at once. Otherwise asks first and returns false; `proceed` runs
 * after the person chooses to stop the work (by then the work has left the list, so the caller's own check passes).
 * `action` names what they asked for: "Open Global Feed", "Close Neural Map".
 */
export function askBeforeStopping(change: ScreenChange, action: string, proceed: () => void, elsewhere?: string): boolean {
  const stopping = workStoppedBy(change);
  if (!stopping.length) return true;
  if (!prompt) setPrompt({ stopping, action, proceed, ...(elsewhere ? { elsewhere } : {}) }); // One question at a time; a second action waits for the first answer.
  return false;
}
/** Keep working: nothing stops and the action does not happen. */
export function keepRunningWork() { setPrompt(null); }
/** Stop the listed work with each feature's own stop, then do the action. */
export function stopWorkAndProceed() {
  const current = prompt;
  if (!current) return;
  setPrompt(null);
  for (const item of current.stopping) {
    try { item.stop?.(); } catch { /* a feature's stop must not keep the person here */ }
    finishRunningWork(item.id);
  }
  current.proceed();
}

/** Stops one piece of work, or all that a close of the window would stop: the Sessions list of another window asked for it. */
export function stopRunningWork(id: string | null) {
  for (const item of id ? items.filter(item => item.id === id) : items) {
    try { item.stop?.(); } catch { /* the work ends by its own rules */ }
    if (item.stop) finishRunningWork(item.id);
  }
}
/** Stops the work a change stops, without asking: the person already chose to leave (an OS window's own close question). */
export function stopWorkFor(change: ScreenChange) {
  for (const item of workStoppedBy(change)) {
    try { item.stop?.(); } catch { /* a feature's stop must not keep the window open */ }
    finishRunningWork(item.id);
  }
}

// --- Hosts and the hook features call -----------------------------------------------------------------------------------
const HostContext = createContext<FeatureHost>({ kind: 'app' });
export const FeatureHostProvider = ({ host, children }: { host: FeatureHost; children: ReactNode }) => createElement(HostContext.Provider, { value: host }, children);
export const useFeatureHost = () => useContext(HostContext);
/** The host of a floating window's content (a window, a dialog window). */
export function WindowWorkHost({ type, windowId, children }: { type: string; windowId: string; children: ReactNode }) {
  const host = useMemo<FeatureHost>(() => ({ kind: 'window', feature: type, windowId }), [type, windowId]);
  return createElement(HostContext.Provider, { value: host }, children);
}

/**
 * Reports work while `active` is true. The feature defaults to the screen it is shown in; `stop` is read when it is called,
 * so it may change between renders.
 */
export function useRunningWork(active: boolean, work: { label: string; about?: string; feature?: string; life?: RunningWorkLife; stop?: () => void;
  /** Read when `active` goes off: what to tell a person who is no longer looking (platform/notifications/workEnds.ts). Null
   * tells nothing, for work that the person stopped. */
  ended?: () => WorkEnd | null }) {
  const host = useFeatureHost(), latest = useRef(work);
  latest.current = work;
  const feature = work.feature || host.feature || 'app', life = work.life || 'host';
  const hostKey = host.kind === 'window' ? `window:${host.windowId}` : `${host.kind}:${host.feature || ''}`;
  useEffect(() => {
    if (!active) return;
    return startRunningWork({ feature, label: work.label, about: work.about, life, host, stop: () => latest.current.stop?.() });
    // The host object is described by hostKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, feature, work.label, work.about, life, hostKey]);
  const since = useRef(0);
  useEffect(() => {
    const startedAt = since.current;
    since.current = active ? startedAt || Date.now() : 0;
    if (active || !startedAt) return;
    const end = latest.current.ended?.();
    if (end) void import('../notifications/workEnds').then(({ tellWorkEnd }) => tellWorkEnd({ feature, host, startedAt }, end));
    // The host object is described by hostKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}

export function resetRunningWorkForTests() { items = []; prompt = null; next = 0; tracked.clear(); emit(); }
