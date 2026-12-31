import type Database from 'better-sqlite3';

/** Keeps the write-ahead log short without the app thread paying for it (30 Nov 2026).
 *
 * SQLite's automatic checkpoint runs inside whichever commit finds the log past 1,000 pages. While any reader holds an
 * older snapshot the log cannot restart, so every later commit tried again and waited for two disk flushes: ten flushes a
 * second on an idle app collecting news, with screens waiting behind them. The app thread's commits now only append; the
 * archive worker copies the log into the database once enough has gathered, which also writes a page once that changed
 * many times. Measured on a clone: 1,092 pages copied in 0.34 s with the app thread's reads unaffected.
 *
 * How much has gathered is asked of SQLite (frames written, frames already copied), not read from the file's size, which
 * keeps its high-water mark. If the worker fails three times in a row the commits take it over again.
 *
 * Copying alone does not start the log over: that happens when a writer begins right after a complete copy, and under
 * steady writes there is no such moment (a 105,000-record import left a 15.8 GB log, 1 Dec 2026). Once the log itself is
 * `restartAt` frames long, the worker also asks for a restart, which takes the write lock for an instant. */
export interface WalFrames { pending: number; total: number }
export interface WalCheckpointConnection { path: string; checkpointElsewhere(on: boolean): void; walFrames(): WalFrames }
export interface WalCheckpointOptions {
  connection: WalCheckpointConnection;
  run: (signal: AbortSignal, options: { restart: boolean }) => Promise<unknown>;
  after?: Promise<unknown>;
  /** 4 KB frames. */
  startAt?: number; quietAt?: number; restartAt?: number; quietMs?: number; pollMs?: number;
  /** A run waits for `viewQuietMs` without a view request, unless `urgentAt` frames wait (17 Dec 2026). */
  urgentAt?: number; viewQuietMs?: number;
  lastActivityAt?: () => number;
  /** When a view request last ended (now while one is in flight): foregroundPriority's lastForegroundActivityAt. */
  viewActivityAt?: () => number;
  /** `restart` says whether a restart was asked for, `result` is what the run returned (walCheckpoint.ts). */
  onSettled?: (outcome: { frames: number; restart: boolean; ranMs: number; result?: unknown; error?: unknown }) => void;
}
/** At a quiet moment 16 MB is enough to start: at 2 MB (until 30 Nov 2026) an idle app collecting news copied the same
 * index pages into the database every few seconds. */
export const WAL_LANE_DEFAULTS = { startAt: 8_192, quietAt: 4_096, restartAt: 32_768, quietMs: 60_000, pollMs: 15_000, urgentAt: 32_768, viewQuietMs: 2_000 };

/** Frames in the log, and how many of them the database does not hold yet. NOOP copies nothing and takes no lock.
 *
 * Never read them from the `-shm` file (as until 21 Dec 2026), nor open and close the database or its log with `fs`:
 * POSIX drops every lock a process holds on a file when the process closes any descriptor of it, so SQLite's own locks were
 * gone every 15 seconds. The next program to open the database then took it for unused and cut the index short under the
 * running app, which crashed (SIGBUS) when the log grew past what was left. */
export function walFrames(db: Database.Database): WalFrames {
  try {
    const [{ log, checkpointed }] = db.pragma('main.wal_checkpoint(NOOP)') as Array<{ log: number; checkpointed: number }>;
    return { total: Math.max(0, log), pending: Math.max(0, log - checkpointed) };
  } catch { return { pending: 0, total: 0 }; } // inside a transaction, or closed: asked again at the next poll
}

export function scheduleWalCheckpoints(options: WalCheckpointOptions) {
  const { connection } = options;
  if (connection.path === ':memory:') return { stop() {}, get runs() { return 0; } };
  const timing = { ...WAL_LANE_DEFAULTS, ...Object.fromEntries(Object.entries(options).filter(([key, value]) => key in WAL_LANE_DEFAULTS && typeof value === 'number')) };
  let stopped = false, running = false, runs = 0, failures = 0;
  let timer: ReturnType<typeof setInterval> | undefined, controller: AbortController | undefined;
  const poll = () => {
    if (stopped || running) return;
    const { pending: frames, total } = connection.walFrames(), quiet = options.lastActivityAt ? Date.now() - options.lastActivityAt() >= timing.quietMs : false;
    const restart = total >= timing.restartAt;
    // A long log that is copied already is tried again only with new frames: a reader may hold it, and then nothing helps.
    if (frames < timing.startAt && !(quiet && frames >= timing.quietAt) && !(restart && frames > 0)) return;
    // Not in the middle of what the person is doing (17 Dec 2026): while a run writes into the database file, the app
    // thread's reads of that file wait for it (seconds on the operator's store; 4 of 8 logged runs fell in a stall). A run
    // waits until no view has asked for anything for a moment, unless the log has grown long.
    if (options.viewActivityAt && frames < timing.urgentAt && Date.now() - options.viewActivityAt() < timing.viewQuietMs) return;
    running = true; runs++;
    controller = new AbortController();
    const startedAt = Date.now();
    const settle = (error?: unknown, result?: unknown) => {
      running = false;
      if (stopped) return;
      failures = error ? failures + 1 : 0;
      options.onSettled?.({ frames, restart, ranMs: Date.now() - startedAt, ...(error ? { error } : { result }) });
      if (failures >= 3) stop();
    };
    options.run(controller.signal, { restart }).then((result) => settle(undefined, result), (error) => settle(error ?? Error('The checkpoint failed.')));
  };
  const begin = () => {
    if (stopped) return;
    connection.checkpointElsewhere(true);
    timer = setInterval(poll, timing.pollMs);
    timer.unref?.();
  };
  function stop() {
    if (stopped) return;
    stopped = true;
    if (timer) clearInterval(timer);
    controller?.abort();
    try { connection.checkpointElsewhere(false); } catch { /* the store closed during shutdown */ }
  }
  if (options.after) options.after.then(begin, begin); else begin();
  return { stop, get runs() { return runs; } };
}
