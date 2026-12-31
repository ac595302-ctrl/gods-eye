/** Runs work when the screen is at rest, or after `timeout` at the latest; 0 runs it at once. Returns its cancel. */
export function whenIdle(work: () => void, timeout: number): () => void {
  if (!timeout) { work(); return () => undefined; }
  if (typeof window.requestIdleCallback === 'function') { const id = window.requestIdleCallback(work, { timeout }); return () => window.cancelIdleCallback(id); }
  const id = window.setTimeout(work, Math.min(timeout, 1_500)); return () => window.clearTimeout(id);
}
