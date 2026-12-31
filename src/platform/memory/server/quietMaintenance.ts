import { namedBackgroundWork } from '../../process/server/backgroundWork';
/** Recurring Memory maintenance at quiet moments (27 Nov 2026): vector-table compaction, and later retention and
 * codec migration. One run at a time; each run is bounded by the job itself and runs in the archive worker.
 *
 * A run starts once `after` has settled (the start-up checkpoint), `firstDelayMs` has passed and no request has
 * arrived for `quietMs`. An app that keeps polling is never quiet, so a due run also starts after `latestMs` without
 * waiting longer: the jobs pace themselves in short transactions. After a run, the next one is due after `intervalMs`,
 * or after `soonMs` when the job reports more work left. A failed run waits a full interval. `stop()` aborts a running
 * job and prevents further runs. */
export type QuietMaintenanceReason = 'idle' | 'deadline';
export type QuietMaintenanceOutcome<T> = { reason: QuietMaintenanceReason; run: number; waitedMs: number; ranMs: number; result?: T; error?: unknown };
export type QuietMaintenanceOptions<T> = {
  run: (signal: AbortSignal) => Promise<T>;
  lastActivityAt: () => number;
  after?: Promise<unknown>;
  /** False while this work should wait, whatever the deadline (on battery or hot: backgroundEnergy.ts). */
  allowed?: () => boolean;
  /** True when the job stopped with work left (for example at its time budget). */
  moreWork?: (result: T) => boolean;
  onSettled?: (outcome: QuietMaintenanceOutcome<T>) => void;
  /** Asked while a run works: true stops it through its signal. For runs that can go on later where they stopped. */
  stopWhen?: (startedAt: number) => boolean;
  firstDelayMs?: number; quietMs?: number; latestMs?: number; intervalMs?: number; soonMs?: number; pollMs?: number;
};
export type QuietMaintenanceHandle = { stop(): void; readonly runs: number; readonly running: boolean };

export const QUIET_MAINTENANCE_DEFAULTS = { firstDelayMs: 2 * 60_000, quietMs: 60_000, latestMs: 20 * 60_000, intervalMs: 60 * 60_000, soonMs: 5 * 60_000, pollMs: 5_000 };

export function scheduleQuietMaintenance<T>(options: QuietMaintenanceOptions<T>): QuietMaintenanceHandle {
  const timing = { ...QUIET_MAINTENANCE_DEFAULTS };
  for (const key of Object.keys(timing) as Array<keyof typeof timing>) if (typeof options[key] === 'number') timing[key] = options[key] as number;
  let stopped = false, running = false, runs = 0, startedAt = 0, dueAt = Number.POSITIVE_INFINITY;
  let controller: AbortController | undefined, timer: ReturnType<typeof setInterval> | undefined;
  const begin = () => {
    if (stopped) return;
    dueAt = Date.now() + timing.firstDelayMs;
    timer = setInterval(poll, timing.pollMs);
    timer.unref?.();
  };
  const poll = () => {
    if (stopped) return;
    if (running) { if (options.stopWhen?.(startedAt)) controller?.abort(); return; }
    const now = Date.now();
    if (now < dueAt || options.allowed?.() === false) return;
    const quiet = now - options.lastActivityAt() >= timing.quietMs;
    if (!quiet && now < dueAt + timing.latestMs) return;
    const reason: QuietMaintenanceReason = quiet ? 'idle' : 'deadline', waitedMs = now - dueAt;
    running = true; runs++;
    controller = new AbortController();
    const run = runs;
    startedAt = Date.now();
    const settle = (result: T | undefined, error: unknown) => {
      running = false;
      if (stopped) return;
      dueAt = Date.now() + (error === undefined && result !== undefined && options.moreWork?.(result) ? timing.soonMs : timing.intervalMs);
      options.onSettled?.({ reason, run, waitedMs, ranMs: Date.now() - startedAt, ...(error === undefined ? { result } : { error }) });
    };
    const signal = controller.signal;
    namedBackgroundWork('quiet-maintenance', () => options.run(signal)).then((result) => settle(result, undefined), (error) => settle(undefined, error ?? Error('Maintenance failed.')));
  };
  if (options.after) options.after.then(begin, begin); else begin();
  return {
    stop() { stopped = true; if (timer) clearInterval(timer); controller?.abort(); },
    get runs() { return runs; },
    get running() { return running; },
  };
}
