import Database from 'better-sqlite3';

export type CheckpointInput = { databasePath: string; truncate?: boolean; restart?: boolean };

/** Copies the write-ahead log into the database on a connection of its own, in a worker, so that no commit pays for it.
 *
 * - Always: one passive pass, which waits for nobody.
 * - `restart` (walCheckpointLane.ts): the log starts over, so it stops growing under steady writes. That needs the write
 *   lock for the frames that came in since the passive pass. It waits 20 ms for its turn, a few times, each after another
 *   passive pass, so the app thread's commits wait for that last bit only.
 * - `truncate` (storage maintenance): the log file also returns to zero bytes when nothing newer is pending. It waits at
 *   most a second for readers and writers; when it cannot finish it changes nothing and says so. */
export async function checkpointDatabase(input: CheckpointInput) {
  const db = new Database(input.databasePath, { fileMustExist: true });
  const checkpoint = (mode: 'PASSIVE' | 'RESTART' | 'TRUNCATE') => (db.pragma(`wal_checkpoint(${mode})`) as Array<{ busy: number; log: number; checkpointed: number }>)[0];
  try {
    db.pragma('busy_timeout = 1000');
    const startedAt = Date.now(), start = performance.now();
    const row = checkpoint('PASSIVE');
    const restartRun = input.restart ? await restart(db, checkpoint) : undefined, restarted = restartRun?.restarted;
    const truncated = input.truncate ? checkpoint('TRUNCATE')?.busy === 0 : undefined;
    return {
      ...row, checkpointMs: Math.round(performance.now() - start), startedAt, endedAt: Date.now(),
      ...(truncated === undefined ? {} : { truncated }), ...(restartRun === undefined ? {} : { restarted, restartMs: restartRun.longestMs }),
    };
  } finally { db.close(); }
}

/** `longestMs`: the longest RESTART step. It holds the write lock while it copies and syncs, so a commit on the app
 * thread can wait about that long (17 Dec 2026: logged with the run, to tell such waits from cold reads). */
async function restart(db: Database.Database, checkpoint: (mode: 'PASSIVE' | 'RESTART') => { busy: number }) {
  db.pragma('busy_timeout = 20');
  let longestMs = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    checkpoint('PASSIVE');
    const start = performance.now(), busy = checkpoint('RESTART')?.busy;
    longestMs = Math.max(longestMs, Math.round(performance.now() - start));
    if (busy === 0) return { restarted: true, longestMs };
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return { restarted: false, longestMs };
}
