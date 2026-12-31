import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useOwnerWindow } from '../windows/ownerWindow';
import { WidgetInViewContext } from './inView';

/** The last answer of a dashboard widget (22 Dec 2026). It is on screen at once when the page opens again, also after a
 * restart, and the widget's own read replaces it. A display copy only: the feature's service owns the data. One small
 * record per answer in this browser, `KEPT_CHARS` at most and `KEPT` of them; an answer that does not fit is held only
 * while the page is open. The page lets go of the held ones when it closes (`releaseAnswers`). */
const PREFIX = 'gods-eye:widget-answer:', KEPT_CHARS = 60_000, KEPT = 24;
type Kept<T> = { at: number; value: T };
const session = new Map<string, Kept<unknown>>();

export function keptAnswer<T>(name: string): Kept<T> | null {
  const held = session.get(name);
  if (held) return held as Kept<T>;
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + name) || 'null') as Kept<T> | null;
    if (saved && typeof saved.at === 'number' && 'value' in saved) { session.set(name, saved); return saved; }
  } catch { /* read again from its service */ }
  return null;
}
/** The page that shows widgets closed: what it held in memory goes; the next opening reads this browser's copy. */
export const releaseAnswers = () => session.clear();
/** An answer under a name that is no longer used (an older watchlist) makes room for a newer one. */
function dropOldest(names: string[]) {
  const at = (name: string) => { try { return Number(/^\{"at":(\d+)/.exec(localStorage.getItem(name) || '')?.[1]) || 0; } catch { return 0; } };
  for (const name of names.sort((a, b) => at(a) - at(b)).slice(0, Math.max(0, names.length - KEPT))) localStorage.removeItem(name);
}
export function keepAnswer<T>(name: string, value: T, at = Date.now()) {
  session.delete(name); session.set(name, { at, value });
  if (session.size > KEPT) session.delete(session.keys().next().value!);
  try {
    const text = JSON.stringify({ at, value });
    if (text.length <= KEPT_CHARS) {
      const known = localStorage.getItem(PREFIX + name) !== null;
      localStorage.setItem(PREFIX + name, text);
      if (!known) dropOldest(Object.keys(localStorage).filter(key => key.startsWith(PREFIX)));
    } else localStorage.removeItem(PREFIX + name);
  } catch { /* kept for this session */ }
}

/** Words for a person: a service's own sentence, never the browser's ("Failed to fetch") or the code's. */
const CODE_ERRORS = [TypeError, SyntaxError, ReferenceError, RangeError, DOMException];
export const plainProblem = (reason: unknown) => reason instanceof Error && reason.message && !CODE_ERRORS.some(kind => reason instanceof kind) ? reason.message
  : typeof navigator !== 'undefined' && navigator.onLine === false ? 'This computer is offline.' : 'It could not be read now.';

export interface WidgetRead<T> { value: T | null; at: number; state: 'reading' | 'ready' | 'failed'; problem: string; refreshing: boolean; retry(): void }
/** One read for a widget: the kept answer first, a new one when it is older than `freshMs`, on Refresh and on Try again.
 * A failed read keeps what is on screen. Only explicitly opted-in widgets refresh while visible. No read while the widget is out of view or its window is hidden:
 * what became old meanwhile is read when it is seen again. */
export function useWidgetRead<T>(name: string, read: (signal: AbortSignal, refresh: boolean) => Promise<T>, options: { /** Results admitted by a current grant must not be replayed on another visit. */ transient?: boolean; freshMs?: number; refreshWhileVisible?: boolean; /** Another value reads again. */ refreshKey?: number | string } = {}): WidgetRead<T> {
  const { freshMs = 5 * 60_000, refreshKey = 0, transient = false, refreshWhileVisible = false } = options;
  const [shown, setShown] = useState<{ name: string; kept: Kept<T> | null }>(() => ({ name, kept: transient ? null : keptAnswer<T>(name) }));
  const [status, setStatus] = useState<{ state: 'reading' | 'ready' | 'failed'; problem: string }>({ state: shown.kept ? 'ready' : 'reading', problem: '' });
  const [attempt, setAttempt] = useState(0), [cycle, setCycle] = useState(0), [refreshing, setRefreshing] = useState(false), latest = useRef(read), asked = useRef<{ refreshKey: number | string; attempt: number }>({ refreshKey, attempt: 0 });
  latest.current = read;
  const ownerWindow = useOwnerWindow();
  const visibility = useContext(WidgetInViewContext);
  const inView = visibility !== false;
  // Another choice inside the widget (a channel, a set of symbols) shows its own kept answer at once.
  const kept = transient && !inView ? null : shown.name === name ? shown.kept : transient ? null : keptAnswer<T>(name);
  useEffect(() => {
    const held = transient ? null : keptAnswer<T>(name);
    setShown({ name, kept: held });
    setRefreshing(false);
    if (!inView) return;
    const refresh = asked.current.refreshKey !== refreshKey || asked.current.attempt !== attempt;
    asked.current = { refreshKey, attempt };
    if (held && !refresh && Date.now() - held.at < freshMs) { setStatus({ state: 'ready', problem: '' }); return; }
    const owner = new AbortController();
    setRefreshing(true);
    setStatus({ state: held ? 'ready' : 'reading', problem: '' });
    latest.current(owner.signal, refresh).then(value => {
      if (owner.signal.aborted) return;
      if (transient) setShown({ name, kept: { at: Date.now(), value } });
      else {
        keepAnswer(name, value);
        setShown({ name, kept: keptAnswer<T>(name) });
      }
      setStatus({ state: 'ready', problem: '' }); setRefreshing(false);
    }).catch((reason: unknown) => {
      if (!owner.signal.aborted) { setStatus({ state: 'failed', problem: plainProblem(reason) }); setRefreshing(false); }
    });
    return () => owner.abort();
  }, [name, freshMs, refreshKey, attempt, inView, transient, cycle]);
  // Opt-in only for ordinary public, low-cost widget reads. The feature
  // service retains its own transport budget. Failure retries at the same
  // interval instead of waking a hidden widget or forcing the upstream cache.
  useEffect(() => {
    if (visibility !== true || transient || !refreshWhileVisible || refreshing) return;
    const interval = Math.max(60_000, freshMs);
    const delay = status.state === 'failed' ? interval : Math.max(1000, interval - (Date.now() - (kept?.at ?? Date.now())));
    const timer = ownerWindow.setTimeout(() => setCycle(value => value + 1), delay);
    return () => ownerWindow.clearTimeout(timer);
  }, [ownerWindow, name, visibility, transient, refreshWhileVisible, refreshing, kept?.at, freshMs, status.state, cycle]);
  return { value: kept?.value ?? null, at: kept?.at ?? 0, ...status, refreshing, retry: useCallback(() => setAttempt(value => value + 1), []) };
}

/** Same-origin JSON for a widget; the service's own words when it refuses. */
export async function widgetJsonReceipt<T>(url: string, signal: AbortSignal, fallback: string): Promise<{ value: T; calendarStatus: string | null }> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal });
  const body = await response.json().catch(() => null) as (T & { error?: unknown }) | null;
  if (!response.ok || body === null) throw new Error(typeof body?.error === 'string' && body.error.length < 200 ? body.error : navigator.onLine === false ? 'This computer is offline.' : fallback);
  return { value: body, calendarStatus: response.headers.get('X-GodsEye-Calendar-Status') };
}
export async function widgetJson<T>(url: string, signal: AbortSignal, fallback: string): Promise<T> { return (await widgetJsonReceipt<T>(url, signal, fallback)).value; }

/** Reports to the host whether the widget has anything to show, once it knows. */
export function useReportEmpty(empty: boolean | null, onEmpty?: (empty: boolean) => void) {
  useEffect(() => { if (empty !== null) onEmpty?.(empty); }, [empty, onEmpty]);
}
