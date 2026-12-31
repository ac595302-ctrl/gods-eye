import { placeCode } from '../shared/datasetPlaces';
import type { DatasetCell, LiveDataset } from '../shared/datasetContract';
import type { LiveDatasetStore } from './datasetStore';

/**
 * A places list read as code → the cells a dependent reads (F-407 B2): the list's accepted version in keyset slices
 * with a pause between them and a deadline. A code whose rows disagree on any of those cells is not chosen between: its
 * entry is null and it counts as ambiguous. A row the reader does not accept (for map points: no valid latitude and
 * longitude) is skipped. The last few complete reads are kept by list, version, code column, reader and columns; a read
 * cut short by the deadline is not kept, so the next read tries again in full.
 */
export type PlacesIndex = { entries: Map<string, Record<string, DatasetCell> | null>; ambiguous: number; cut: boolean };

const SLICE = 2_000;
const DEADLINE_MS = 8_000;
const KEPT = 4;
const kept = new Map<string, PlacesIndex>();
const closed = () => Object.assign(new Error('Request closed.'), { statusCode: 499 });

export async function readPlacesIndex(store: LiveDatasetStore, list: LiveDataset, key: string, columns: readonly string[], options: {
  /** Names the reader in the cache key ("point", "cells"). */
  reader: string;
  /** The cells kept for a row, or null to skip it. The default keeps a row with at least one cell filled. */
  accept?: (cells: Record<string, DatasetCell>) => Record<string, DatasetCell> | null;
  signal?: AbortSignal;
  pause?: () => Promise<void>;
}): Promise<PlacesIndex> {
  const cacheKey = `${list.id}:${list.acceptedRevision}:${key}:${options.reader}:${columns.join(',')}`;
  const cached = kept.get(cacheKey);
  if (cached) { kept.delete(cacheKey); kept.set(cacheKey, cached); return cached; }
  const accept = options.accept ?? (cells => Object.values(cells).some(value => value !== null && value !== undefined && value !== '') ? cells : null);
  const pause = options.pause ?? (() => new Promise<void>(resolve => setImmediate(resolve)));
  const entries = new Map<string, Record<string, DatasetCell> | null>();
  const seen = new Map<string, string>();
  const started = Date.now();
  let after = 0, ambiguous = 0, cut = false;
  for (;;) {
    if (options.signal?.aborted) throw closed();
    const slice = store.rowSlice(list.id, list.acceptedRevision, after, SLICE);
    for (const row of slice.rows) {
      const code = placeCode(row.values[key]);
      if (!code) continue;
      const cells = accept(Object.fromEntries(columns.map(id => [id, row.values[id] ?? null])));
      if (!cells) continue;
      const text = JSON.stringify(columns.map(id => cells[id] ?? null));
      const before = seen.get(code);
      if (before === undefined) { seen.set(code, text); entries.set(code, cells); continue; }
      // The same code with different cells is not chosen between; repeated identical rows are one.
      if (before !== text && entries.get(code) !== null) { entries.set(code, null); ambiguous += 1; }
    }
    if (slice.last === null || slice.rows.length < SLICE) break;
    after = slice.last;
    if (Date.now() - started > DEADLINE_MS) { cut = true; break; }
    await pause();
  }
  const index = { entries, ambiguous, cut };
  if (!cut) {
    kept.set(cacheKey, index);
    while (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  }
  return index;
}
