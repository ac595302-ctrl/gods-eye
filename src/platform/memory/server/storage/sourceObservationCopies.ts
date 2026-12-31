import type Database from 'better-sqlite3';

/** A news source lists who reported its article and when. Until 30 November 2026 each entry also carried a copy of that
 * observation's whole metadata (2 KB of a 6.3 KB source; 280 MB on the operator's store). The observation's own row
 * holds it, so the copy goes and the entry keeps what it is now written with: the category. A source whose observations
 * are not all present keeps its copies. Its revision, time and content hash do not change. */
export type SourceCopyMigration = { scanned: number; trimmed: number; removedBytes: number; complete: boolean; cursor: number };

type Entry = { id?: unknown; metadata?: unknown };
const keptOf = (metadata: Record<string, unknown>) => (metadata.category === undefined ? {} : { category: metadata.category });

export function trimSourceMetadata(text: string, present: (id: string) => boolean): string | null {
  let metadata: { observations?: unknown };
  try { metadata = JSON.parse(text); } catch { return null; }
  if (!metadata || !Array.isArray(metadata.observations)) return null;
  let changed = false;
  const observations = (metadata.observations as Entry[]).map(entry => {
    const own = entry?.metadata as Record<string, unknown> | undefined;
    if (!own || typeof own !== 'object' || Object.keys(own).every(key => key === 'category')) return entry;
    if (typeof entry.id !== 'string' || !present(entry.id)) return entry;
    changed = true;
    return { ...entry, metadata: keptOf(own) };
  });
  return changed ? JSON.stringify({ ...metadata, observations }) : null;
}

export async function trimSourceObservationCopies(db: Database.Database, options: { after?: number; sliceRows?: number; pauseMs?: number; deadline?: number; signal?: AbortSignal } = {}): Promise<SourceCopyMigration> {
  const result: SourceCopyMigration = { scanned: 0, trimmed: 0, removedBytes: 0, complete: false, cursor: options.after ?? 0 };
  const exists = db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table' AND name IN ('intel_world_memory_sources','intel_news_observations')").get() as { n: number };
  if (exists.n !== 2) return { ...result, complete: true };
  const sliceRows = options.sliceRows ?? 40, pauseMs = options.pauseMs ?? 25;
  const last = Number((db.prepare('SELECT COALESCE(MAX(rowid), 0) n FROM intel_world_memory_sources').get() as { n: number }).n);
  const page = db.prepare('SELECT rowid, metadata_json FROM intel_world_memory_sources NOT INDEXED WHERE rowid > ? ORDER BY rowid LIMIT ?');
  const observation = db.prepare('SELECT 1 FROM intel_news_observations WHERE id = ?'), write = db.prepare('UPDATE intel_world_memory_sources SET metadata_json = ? WHERE rowid = ?');
  const slice = db.transaction(() => {
    const rows = page.all(result.cursor, sliceRows) as Array<{ rowid: number; metadata_json: string }>;
    for (const row of rows) {
      result.scanned++;
      const trimmed = trimSourceMetadata(row.metadata_json, id => Boolean(observation.get(id)));
      if (trimmed === null) continue;
      write.run(trimmed, row.rowid);
      result.trimmed++; result.removedBytes += Buffer.byteLength(row.metadata_json) - Buffer.byteLength(trimmed);
    }
    result.cursor = rows.length ? rows[rows.length - 1].rowid : last;
    return rows.length;
  });
  while (result.cursor < last) {
    if (options.signal?.aborted || (options.deadline !== undefined && Date.now() >= options.deadline)) return result;
    if (!slice()) break;
    if (pauseMs) await new Promise(resolve => setTimeout(resolve, pauseMs));
  }
  return { ...result, complete: true };
}
