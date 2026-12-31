type IdleEnvironment = {
  setTimer: (callback: () => void, delay: number) => number;
  clearTimer: (handle: number) => void;
  requestIdle?: (callback: () => void, timeout: number) => number;
  cancelIdle?: (handle: number) => void;
};

/** A one-shot deferred task whose timer and idle callback belong to one mount. */
export function scheduleOwnedIdleTask(task: () => void, delay: number, idleTimeout: number,
  environment: IdleEnvironment = {
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: handle => window.clearTimeout(handle),
    requestIdle: typeof window.requestIdleCallback === 'function'
      ? (callback, timeout) => window.requestIdleCallback(callback, { timeout }) : undefined,
    cancelIdle: handle => window.cancelIdleCallback?.(handle),
  }) {
  let stopped = false, idle: number | null = null;
  const run = () => {
    idle = null;
    if (!stopped) task();
  };
  const timer = environment.setTimer(() => {
    if (stopped) return;
    if (environment.requestIdle) idle = environment.requestIdle(run, idleTimeout);
    else run();
  }, delay);
  return () => {
    if (stopped) return;
    stopped = true;
    environment.clearTimer(timer);
    if (idle !== null) environment.cancelIdle?.(idle);
    idle = null;
  };
}
