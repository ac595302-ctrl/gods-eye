type Environment = { setTimer(callback: () => void, ms: number): number; clearTimer(id: number): void; now?: () => number;
  frame?: (callback: () => void) => number; cancelFrame?: (id: number) => void };

/** Width animations notify every card on every frame. Fit the final geometry,
 * not every intermediate pixel. No caption data or algorithm is truncated. */
export function createCaptionFitScheduler(environment: Environment, delay = 100) {
  const pending = new Set<() => void>();
  let timer: number | null = null;
  let continuation: number | null = null;
  let started: number | null = null;
  const now = () => environment.now?.() ?? performance.now();
  const clear = () => { if (timer !== null) environment.clearTimer(timer); timer = null; };
  const stopContinuation = () => {
    if (continuation !== null) {
      if (environment.frame && environment.cancelFrame) environment.cancelFrame(continuation);
      else environment.clearTimer(continuation);
    }
    continuation = null;
  };
  const runSlice = () => {
    timer = null; continuation = null; started = null;
    const began = now();
    // A whole feed's DOM probes can take >1s in one timer. Yield after at most
    // two jobs or 6ms; a single job remains the unchanged complete-word fitter.
    let count = 0;
    while (pending.size && count < 2) {
      const task = pending.values().next().value!;
      pending.delete(task); count++; task();
      if (now() - began >= 6) break;
    }
    if (pending.size) {
      continuation = environment.frame && environment.cancelFrame
        ? environment.frame(runSlice) : environment.setTimer(runSlice, 0);
    }
  };
  return {
    schedule(job: () => void) {
      const at = now();
      if (started === null) started = at;
      pending.add(job); clear(); stopContinuation();
      timer = environment.setTimer(runSlice, Math.min(delay, Math.max(0, 500 - (at - started))));
    },
    cancel(job: () => void) { pending.delete(job); if (!pending.size) { clear(); stopContinuation(); started = null; } },
  };
}

export const captionFitScheduler = createCaptionFitScheduler({
  setTimer: (callback, ms) => window.setTimeout(callback, ms),
  clearTimer: id => window.clearTimeout(id),
  frame: callback => window.requestAnimationFrame(callback),
  cancelFrame: id => window.cancelAnimationFrame(id),
});
