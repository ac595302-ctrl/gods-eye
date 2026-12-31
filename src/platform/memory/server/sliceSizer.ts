/** Write-slice size from a time target, for background jobs on the server's single writer connection (registry
 * imports, dataset figures, storage conversions). A cold database makes the same slice cost 10-100x more than a warm
 * one: measured 27 Nov 2026 on a copy of the operator profile, 300 GeoNames places took 1.9 s at the median and 5.7 s
 * at worst, blocking every view meanwhile. So the size follows the measured time: halve after a slice over 1.5x the
 * target, grow by half after one under half the target, never below `min` or above `max`. */
export class SliceSizer {
  private size: number;
  private readonly min: number;
  private readonly max: number;
  readonly targetMs: number;
  constructor(options: { start?: number; min?: number; max?: number; targetMs?: number } = {}) {
    this.min = Math.max(1, Math.floor(options.min ?? 1));
    this.max = Math.max(this.min, Math.floor(options.max ?? 500));
    this.targetMs = Math.max(5, options.targetMs ?? 40);
    this.size = Math.min(this.max, Math.max(this.min, Math.floor(options.start ?? 8)));
  }
  get current() { return this.size; }
  record(elapsedMs: number) {
    if (elapsedMs > this.targetMs * 1.5) this.size = Math.max(this.min, Math.floor(this.size / 2));
    else if (elapsedMs < this.targetMs / 2) this.size = Math.min(this.max, Math.ceil(this.size * 1.5));
    return this.size;
  }
  /** Runs `work` on the next `current` items of `items` from `start`, records its time, returns how many it took. */
  take<T>(items: readonly T[], start: number, work: (slice: readonly T[]) => void) {
    const slice = items.slice(start, start + this.size);
    const began = performance.now();
    work(slice);
    this.record(performance.now() - began);
    return slice.length;
  }
}

/** A pause that waits only once `budgetMs` of work has passed since the last wait: call it as often as convenient
 * (every row) and it costs a clock read until the budget is spent. */
export function pauseAfter(pause: () => Promise<void>, budgetMs = 30) {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < budgetMs) return;
    await pause();
    since = performance.now();
  };
}
