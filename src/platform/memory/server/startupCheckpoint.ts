import fs from 'node:fs';

/** Owner of the one start-up WAL checkpoint (26 Nov 2026).
 *
 * After an install the profile backup is an APFS clone of the database, so the first checkpoint must copy every block
 * it writes (22 ms to 126 s, measured on installs). It runs in a worker connection (see memoryArchive.worker.ts), and
 * it waits for a quiet moment so the first route loads and Memory reads do not share the disk with it.
 *
 * Until it settles, the app connection's automatic checkpoint is off: otherwise the first request commit takes the
 * checkpoint lock and pays the whole copy on the main thread (2.3 s for a 206 MB WAL on a scratch clone). Nothing is
 * lost while it waits: committed frames stay in the WAL and every reader sees them. The wait is bounded twice: by
 * `latestMs`, and by `walGrowthCapBytes` of WAL written since scheduling. */
export type StartupCheckpointConnection = { path: string; setAutomaticCheckpoint(enabled: boolean): void };
export type StartupCheckpointReason = 'idle' | 'deadline' | 'wal-cap';
export type StartupCheckpointOutcome = { reason: StartupCheckpointReason; waitedMs: number; ranMs: number; result?: unknown; error?: unknown };
export type StartupCheckpointOptions = {
  connection: StartupCheckpointConnection;
  run: (signal: AbortSignal) => Promise<unknown>;
  /** Epoch ms of the most recent request; the checkpoint waits for `quietMs` without one. */
  lastActivityAt: () => number;
  earliestMs?: number;
  quietMs?: number;
  latestMs?: number;
  walGrowthCapBytes?: number;
  pollMs?: number;
  onSettled?: (outcome: StartupCheckpointOutcome) => void;
};
export type StartupCheckpointHandle = { stop(): void; settled: Promise<StartupCheckpointOutcome | undefined> };

export const STARTUP_CHECKPOINT_DEFAULTS = { earliestMs: 15_000, quietMs: 5_000, latestMs: 90_000, walGrowthCapBytes: 256 * 1024 * 1024, pollMs: 1_000 };

function walBytes(databasePath: string) {
  try { return fs.statSync(databasePath + '-wal').size; } catch { return 0; }
}

export function scheduleStartupCheckpoint(options: StartupCheckpointOptions): StartupCheckpointHandle {
  const { connection } = options;
  if (connection.path === ':memory:') return { stop() {}, settled: Promise.resolve(undefined) };
  const { earliestMs, quietMs, latestMs, walGrowthCapBytes, pollMs } = { ...STARTUP_CHECKPOINT_DEFAULTS, ...definedOnly(options) };
  const scheduledAt = Date.now(), initialWal = walBytes(connection.path);
  const controller = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined, finished = false;
  let resolveSettled!: (outcome: StartupCheckpointOutcome | undefined) => void;
  const settled = new Promise<StartupCheckpointOutcome | undefined>((resolve) => { resolveSettled = resolve; });
  const restore = () => { try { connection.setAutomaticCheckpoint(true); } catch { /* the store closed during shutdown */ } };
  const finish = (outcome: StartupCheckpointOutcome | undefined) => {
    if (finished) return;
    finished = true;
    if (timer) clearInterval(timer);
    restore();
    if (outcome) options.onSettled?.(outcome);
    resolveSettled(outcome);
  };
  const reasonNow = (): StartupCheckpointReason | undefined => {
    const now = Date.now(), elapsed = now - scheduledAt;
    if (walBytes(connection.path) - initialWal >= walGrowthCapBytes) return 'wal-cap';
    if (elapsed >= latestMs) return 'deadline';
    if (elapsed >= earliestMs && now - options.lastActivityAt() >= quietMs) return 'idle';
    return undefined;
  };
  const start = (reason: StartupCheckpointReason) => {
    if (timer) clearInterval(timer);
    timer = undefined;
    const startedAt = Date.now(), waitedMs = startedAt - scheduledAt;
    options.run(controller.signal).then(
      (result) => finish({ reason, waitedMs, ranMs: Date.now() - startedAt, result }),
      (error) => finish({ reason, waitedMs, ranMs: Date.now() - startedAt, error }),
    );
  };
  connection.setAutomaticCheckpoint(false);
  timer = setInterval(() => { const reason = reasonNow(); if (reason) start(reason); }, pollMs);
  timer.unref?.();
  return {
    stop() { controller.abort(); finish(undefined); },
    settled,
  };
}

function definedOnly(options: StartupCheckpointOptions) {
  const picked: Partial<typeof STARTUP_CHECKPOINT_DEFAULTS> = {};
  for (const key of Object.keys(STARTUP_CHECKPOINT_DEFAULTS) as Array<keyof typeof STARTUP_CHECKPOINT_DEFAULTS>) {
    if (typeof options[key] === 'number') picked[key] = options[key];
  }
  return picked;
}
