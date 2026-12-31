/** How long a feature took to show its content, on the person's own data (20 Dec 2026, owner: "goal of being instant").
 * A test profile opens every feature in under 0.2 s, so only the operator's app can say which one is slow. From the click
 * (or the change of address) until no loading shape or "Reading…" line is left in the main view. Slow openings only, to the
 * desktop's local log: the feature's name and two durations, never content. The check is one small query every 150 ms and
 * stops when the content is there. */
import type { WindowMemory } from '../windowCache';
import type { MapPace } from './mapPaceLog';
import type { SlowAction } from './slowActionLog';

export const SLOW_OPEN_MS = 800, GIVE_UP_MS = 30_000, CHECK_MS = 150;
const LOADING = '.ge-skeleton, [aria-busy="true"], [data-loading="true"]';
const LOADING_LINE = /^(?:loading|reading|opening|building|searching|refreshing)\b.{0,80}…$/i;

/** True while the view still shows that something is loading. A panel that is out of sight does not count. */
export function showsLoading(root: ParentNode): boolean {
  for (const element of root.querySelectorAll<HTMLElement>(LOADING)) if (visible(element)) return true;
  for (const element of root.querySelectorAll<HTMLElement>('[role="status"]')) if (element.childElementCount < 4 && LOADING_LINE.test((element.textContent || '').trim()) && visible(element)) return true;
  return false;
}
const visible = (element: HTMLElement) => typeof element.checkVisibility !== 'function' || element.checkVisibility({ visibilityProperty: true });

let pressedAt = -Infinity;
if (typeof window !== 'undefined') {
  const press = (event: Event) => { pressedAt = event.timeStamp; };
  window.addEventListener('pointerdown', press, { capture: true, passive: true });
  window.addEventListener('keydown', press, { capture: true, passive: true });
}

export type FeatureOpening = { feature: string; shownMs: number; readyMs: number; left?: true };
/** Sends one measurement to the desktop's local log: names and durations, never content. */
export const reportTiming = (timing: FeatureOpening | SlowAction | MapPace | WindowMemory) => {
  void fetch('/api/diagnostics/ui-timing', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(timing), keepalive: true }).catch(() => undefined);
};

/** Starts timing one opening; the returned function ends it when the person goes elsewhere. */
export function timeFeatureOpen(feature: string, root: () => ParentNode | null, send: (opening: FeatureOpening) => void = reportTiming): () => void {
  const now = performance.now(), started = now - pressedAt < 1_000 ? pressedAt : now;
  let shownAt = 0, busyAt = 0, timer: ReturnType<typeof setTimeout> | undefined, ended = false;
  const end = (left: boolean) => {
    if (ended) return; ended = true; clearTimeout(timer);
    const readyMs = Math.round(Math.max(shownAt, busyAt) - started);
    if (shownAt && readyMs >= SLOW_OPEN_MS && !document.hidden) send({ feature, shownMs: Math.round(shownAt - started), readyMs, ...(left ? { left: true as const } : {}) });
  };
  let clear = 0;
  const check = () => {
    if (ended) return;
    const element = root(), at = performance.now();
    if (element && showsLoading(element)) { busyAt = at; clear = 0; } else clear++;
    // Two clear checks: content often arrives in two steps, with one frame between them.
    if (clear >= 2 || at - started > GIVE_UP_MS) end(false); else timer = setTimeout(check, CHECK_MS);
  };
  requestAnimationFrame(() => requestAnimationFrame(() => { if (ended) return; shownAt = performance.now(); timer = setTimeout(check, CHECK_MS); }));
  return () => end(true);
}
