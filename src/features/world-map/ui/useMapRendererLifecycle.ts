import { useCallback, useEffect, useMemo, useState } from 'react';

export const MAP_RENDER_TIMEOUT_MESSAGE = 'The 3D map has not rendered yet. Search and app records remain available. Check Maps access/network or retry the map.';
export const MAP_RENDER_ERROR_MESSAGE = 'The 3D map reported an error. Search remains available; review Maps configuration and network access.';

/** Each renderer attempt owns its deadline and callbacks; stopped attempts cannot revive it. */
export function useMapRendererLifecycle(timeoutMs = 30_000) {
  const [attempt, setAttempt] = useState(0);
  const [issue, setIssue] = useState('');
  const lease = useMemo(() => ({ active: true, ready: false, failed: false, timer: null as number | null }), [attempt]);
  const clearDeadline = useCallback(() => {
    if (lease.timer !== null) window.clearTimeout(lease.timer);
    lease.timer = null;
  }, [lease]);
  const fail = useCallback((message: string) => {
    if (!lease.active) return;
    lease.failed = true;
    lease.active = false;
    clearDeadline();
    setIssue(message);
  }, [lease, clearDeadline]);
  const markSteady = useCallback(() => {
    if (!lease.active) return false;
    lease.ready = true;
    clearDeadline();
    return true;
  }, [lease, clearDeadline]);
  useEffect(() => {
    // React StrictMode replays setup/cleanup for the same attempt.
    lease.active = !lease.failed;
    if (lease.active && !lease.ready) {
      lease.timer = window.setTimeout(() => {
        if (!lease.ready) fail(MAP_RENDER_TIMEOUT_MESSAGE);
      }, timeoutMs);
    }
    return () => { lease.active = false; clearDeadline(); };
  }, [lease, fail, clearDeadline, timeoutMs]);
  const retry = useCallback(() => {
    lease.active = false;
    clearDeadline();
    setIssue('');
    setAttempt(value => value + 1);
  }, [lease, clearDeadline]);
  return { attempt, issue, markSteady, fail, retry };
}
