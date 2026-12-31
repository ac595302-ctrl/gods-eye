export type IdleDeadlineLike = {
  didTimeout: boolean;
  timeRemaining: () => number;
};

/** Work for a quiet moment of the page, at the latest after 1.2 seconds. */
export function requestGeoIdleCallback(callback: (deadline: IdleDeadlineLike) => void) {
  const requestIdle = (window as any).requestIdleCallback as
    | ((cb: (deadline: IdleDeadlineLike) => void, options?: { timeout: number }) => number)
    | undefined;
  if (requestIdle) return requestIdle(callback, { timeout: 1200 });
  return window.setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 8 }), 32);
}

export function cancelGeoIdleCallback(handle: number) {
  const cancelIdle = (window as any).cancelIdleCallback as ((id: number) => void) | undefined;
  if (cancelIdle) {
    cancelIdle(handle);
    return;
  }
  window.clearTimeout(handle);
}
