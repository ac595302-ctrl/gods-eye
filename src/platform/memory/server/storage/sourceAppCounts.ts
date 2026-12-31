import type Database from 'better-sqlite3';

/** How many live, clear sources each app has: one row per app in `intel_world_memory_source_apps` (22 Dec 2026).
 *
 * Every screen's Memory button and the Library's app filter ask for it. Counting walked the whole live-source index each
 * time (1.4 to 1.9 s cold on the owner's store). It is a derived tally that triggers keep in the same transaction as each
 * write; one small row per app. Owner: intelRuntimeStore (readMemoryOrigins).
 *
 * An existing store is counted once, at quiet moments, in slices of the live-source index. The one row of
 * `intel_world_memory_source_apps_fill` holds the place reached; it is written with each slice, so a stop loses nothing.
 * Meanwhile the triggers count only changes up to that place, because the slices still come to the rest. No row there means
 * the tally is complete; until then readMemoryOrigins counts as before.
 * Recovery: empty the first table and put the START row into the second one; the next quiet moment counts again. */
const PLACE = ['source_kind', 'sensitivity', 'quarantine_status', 'source_app', 'created_at'] as const;
const place = (row = '') => `(${PLACE.map(column => row + column).join(',')})`;
const START = `SELECT 1${",''".repeat(PLACE.length)}`;

/** Migration 80. It reads one row, whatever the size of the store. */
export function createSourceAppCounts(db: Pick<Database.Database, 'exec'>) {
  const counted = (row: 'NEW' | 'OLD') => `(${row}.deleted_at IS NULL AND ${row}.quarantine_status='clear' AND ${row}.source_app>''
      AND (NOT EXISTS (SELECT 1 FROM intel_world_memory_source_apps_fill) OR ${place(row + '.')} <= (SELECT ${PLACE.join(',')} FROM intel_world_memory_source_apps_fill)))`;
  const less = 'UPDATE intel_world_memory_source_apps SET n = n - 1 WHERE source_app = OLD.source_app;';
  const more = 'INSERT INTO intel_world_memory_source_apps(source_app, n) VALUES (NEW.source_app, 1) ON CONFLICT(source_app) DO UPDATE SET n = n + 1;';
  const change = `AFTER UPDATE OF deleted_at, ${PLACE.join(', ')} ON intel_world_memory_sources`;
  db.exec(`
    CREATE TABLE IF NOT EXISTS intel_world_memory_source_apps(source_app TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS intel_world_memory_source_apps_fill(id INTEGER PRIMARY KEY CHECK(id = 1), ${PLACE.map(column => column + ' TEXT NOT NULL').join(', ')});
    INSERT OR IGNORE INTO intel_world_memory_source_apps_fill ${START} WHERE EXISTS (SELECT 1 FROM intel_world_memory_sources);
    CREATE TRIGGER IF NOT EXISTS trg_wm_source_apps_ai AFTER INSERT ON intel_world_memory_sources WHEN ${counted('NEW')} BEGIN ${more} END;
    CREATE TRIGGER IF NOT EXISTS trg_wm_source_apps_ad AFTER DELETE ON intel_world_memory_sources WHEN ${counted('OLD')} BEGIN ${less} END;
    CREATE TRIGGER IF NOT EXISTS trg_wm_source_apps_out ${change} WHEN ${counted('OLD')} AND NOT (NEW.source_app = OLD.source_app AND ${counted('NEW')}) BEGIN ${less} END;
    CREATE TRIGGER IF NOT EXISTS trg_wm_source_apps_in ${change} WHEN ${counted('NEW')} AND NOT (NEW.source_app = OLD.source_app AND ${counted('OLD')}) BEGIN ${more} END;
  `);
}

export const sourceAppCountsComplete = (db: Database.Database) => !db.prepare('SELECT 1 FROM intel_world_memory_source_apps_fill').get();

export type SourceAppCounting = { slices: number; longestMs: number; complete: boolean };
/** Counts the sources that were there before the triggers. Each slice is one short transaction. */
export async function fillSourceAppCounts(db: Database.Database, options: { signal?: AbortSignal; deadline?: number; sliceRows?: number; pauseMs?: number; maxSlices?: number } = {}): Promise<SourceAppCounting> {
  const result: SourceAppCounting = { slices: 0, longestMs: 0, complete: sourceAppCountsComplete(db) };
  if (result.complete) return result;
  const live = 'FROM intel_world_memory_sources INDEXED BY idx_world_memory_sources_live_summary WHERE deleted_at IS NULL', marks = `(${PLACE.map(() => '?').join(',')})`;
  const reached = db.prepare(`SELECT ${PLACE.join(',')} FROM intel_world_memory_source_apps_fill`).raw();
  const end = db.prepare(`SELECT ${PLACE.join(',')} ${live} AND ${place()} > ${marks} ORDER BY ${PLACE.join(',')} LIMIT 1 OFFSET ?`).raw();
  const add = (upTo: string) => db.prepare(`INSERT INTO intel_world_memory_source_apps(source_app, n) SELECT source_app, COUNT(*) ${live} AND ${place()} > ${marks} ${upTo}
      AND quarantine_status = 'clear' AND source_app > '' GROUP BY source_app ON CONFLICT(source_app) DO UPDATE SET n = n + excluded.n`);
  const some = add(`AND ${place()} <= ${marks}`), rest = add('');
  const save = db.prepare(`UPDATE intel_world_memory_source_apps_fill SET ${PLACE.map(column => column + ' = ?').join(', ')}`), done = db.prepare('DELETE FROM intel_world_memory_source_apps_fill');
  const slice = db.transaction(() => {
    const from = reached.get() as string[], to = end.get(...from, (options.sliceRows ?? 2000) - 1) as string[] | undefined;
    if (to) { some.run(...from, ...to); save.run(...to); return false; }
    rest.run(...from); done.run(); return true;
  });
  while (!result.complete && !options.signal?.aborted && Date.now() < (options.deadline ?? Infinity) && result.slices < (options.maxSlices ?? Infinity)) {
    const started = performance.now();
    result.complete = slice.immediate();
    result.slices++; result.longestMs = Math.max(result.longestMs, performance.now() - started);
    if (!result.complete) await new Promise(resolve => setTimeout(resolve, options.pauseMs ?? 10));
  }
  return result;
}
