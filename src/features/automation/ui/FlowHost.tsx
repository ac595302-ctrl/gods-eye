import { useEffect } from 'react';
import type { FlowSignal } from '../runtime/flowClient';

/**
 * Runs the automations that are due while the app is open, whatever feature is on view (21 Dec 2026).
 *
 * It only listens: the server has the one timer and says "due" on the event line that the app keeps open for Alerts. With
 * no automation on, no message comes, the runner is not loaded, and this costs one listener. Several windows may answer the
 * same message; the server gives each run to one of them.
 */
const START_AFTER_MS = 6_000;
export function FlowHost() {
  useEffect(() => {
    let timer: number | undefined;
    const openedAt = Date.now();
    const hear = (event: Event) => {
      const signal = (event as CustomEvent<FlowSignal>).detail;
      if ((signal?.type !== 'ready' && signal?.type !== 'due') || !signal.waiting || timer !== undefined) return;
      // The first runs wait until the app has opened, so they do not slow down its start.
      timer = window.setTimeout(() => {
        timer = undefined;
        void import('../runtime/flowRunner').then(runner => runner.takeWaiting()).catch(error => console.warn('An automation could not start.', error));
      }, Math.max(0, openedAt + START_AFTER_MS - Date.now()));
    };
    window.addEventListener('gods-eye:flows', hear);
    return () => { window.clearTimeout(timer); window.removeEventListener('gods-eye:flows', hear); };
  }, []);
  return null;
}
