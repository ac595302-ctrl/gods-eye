/** Clicks and key presses that took long to show on the screen (20 Dec 2026, owner: "the sidebar can lag"). In a test
 * profile the sidebar moves at 60 frames a second in every view, also on a processor slowed four times, so only the
 * operator's app can say when it lags. The browser measures each press itself, from the press to the frame that shows it;
 * this keeps the slow ones, at most one in ten seconds: the open feature, what kind of control it was and where the time
 * went (waiting for other work, the app's own work, drawing). Never text, names or what was typed. */
export const SLOW_ACTION_MS = 200, EVERY_MS = 10_000;
export type SlowAction = { feature: string; on: 'sidebar' | 'text' | 'view'; ms: number; waitMs: number; workMs: number };
type Press = { name: string; startTime: number; duration: number; processingStart: number; processingEnd: number; target?: Node | null };

export function slowActionFrom(press: Press, feature: string): SlowAction | null {
  if (!['click', 'pointerup', 'pointerdown', 'keydown'].includes(press.name) || press.duration < SLOW_ACTION_MS) return null;
  const element = press.target && 'closest' in press.target ? press.target as Element : null;
  const on = element?.closest('[data-testid^="sidebar-"], [data-sidebar-foot]') ? 'sidebar' : element?.closest('input, textarea, [contenteditable="true"]') ? 'text' : 'view';
  return { feature, on, ms: Math.round(press.duration), waitMs: Math.max(0, Math.round(press.processingStart - press.startTime)), workMs: Math.max(0, Math.round(press.processingEnd - press.processingStart)) };
}

export function watchSlowActions(feature: () => string, send: (action: SlowAction) => void): () => void {
  if (typeof PerformanceObserver !== 'function' || !PerformanceObserver.supportedEntryTypes?.includes('event')) return () => undefined;
  let sentAt = -Infinity, worst: SlowAction | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => { timer = undefined; if (worst) { sentAt = performance.now(); send(worst); } worst = null; };
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      const action = slowActionFrom(entry as unknown as Press, feature());
      if (action && action.ms > (worst?.ms || 0)) worst = action;
    }
    if (worst && !timer) timer = setTimeout(flush, Math.max(1_000, sentAt + EVERY_MS - performance.now()));
  });
  observer.observe({ type: 'event', durationThreshold: SLOW_ACTION_MS } as PerformanceObserverInit);
  return () => { observer.disconnect(); clearTimeout(timer); };
}
