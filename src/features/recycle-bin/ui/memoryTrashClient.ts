import { forgetKeptRecords } from '../../../platform/keptState';
import { storageCall } from '../../ask-ai/ui/research/chatStorageClient';
import { notifyWorldMemoryRevoked } from '../../unified-memory/runtime/worldMemoryInvalidation';

/** Client for the Unified Memory Trash routes (server: platform/memory/server/sources/appDataTrash.ts), shared by the
 * Recycle Bin, Unified Files → Removed and Settings → Data. The server acts on one short batch per call; the helpers
 * here repeat the call while more remain, report progress and stop when asked. Nothing here starts a model. */
export interface TrashRecord { sourceId: string; title: string; sourceApp: string; deletedAt: string; version: string }
export interface TrashCounts { apps: Array<{ sourceApp: string; count: number }>; total: number; capped: boolean }
export interface TrashPage { records: TrashRecord[]; next: string | null; counts?: TrashCounts }
export type TrashSelection = { ids: string[]; expectedVersion?: string } | { sourceApp: string } | { all: true };
interface BatchResult { restored?: number; deleted?: number; moved?: number; refused?: Array<{ sourceId: string; message: string }>; more: boolean; next?: string | null }

const recordsBase = '/api/world-memory/restorable-records';
export const invalidateMemory = () => { forgetKeptRecords(); notifyWorldMemoryRevoked(); };

export function readTrashPage(input: { app?: string; cursor?: string | null; counts?: boolean; signal?: AbortSignal } = {}) {
  const query = new URLSearchParams();
  if (input.app) query.set('app', input.app);
  if (input.cursor) query.set('cursor', input.cursor);
  if (input.counts) query.set('counts', '1');
  return storageCall<TrashPage>(`${recordsBase}${query.size ? `?${query}` : ''}`, undefined, input.signal);
}

export const trashVersionValid = (row: TrashRecord) => /^[a-f0-9]{64}$/.test(row.version);
export const trashReadDenied = (reason: unknown) => [401, 403, 404, 409, 410].includes(Number((reason as {status?: unknown})?.status));
export interface TrashBatchOutcome {
  done: number;
  refused: string[];
  incomplete: boolean;
  stopped: boolean;
  failure?: string;
}
export function trashBatchNotice(result: TrashBatchOutcome) {
  return [result.refused.length ? result.refused.join(' ') : '', result.failure,
    result.stopped ? 'Stopped before the end.' : result.incomplete ? 'Some records may remain. Refresh Trash and try again.' : ''].filter(Boolean).join(' ');
}

/** Mutations have a definite result only once the server replies. Stop between requests; refresh even after an
 * uncertain response. A scoped cursor advances on scanned records, including an entirely refused page. */
async function repeat(call: (cursor?: string) => Promise<BatchResult>, field: 'restored' | 'deleted' | 'moved',
  progress?: (done: number) => void, stop?: () => boolean, scopedCursor = false): Promise<TrashBatchOutcome> {
  let done = 0, cursor: string | undefined, incomplete = true, attempted = false, failure: string | undefined;
  const refused = new Set<string>(), seen = new Set<string>();
  const until = Date.now() + 120_000;
  try {
    for (let round = 0; round < 2000 && !stop?.() && Date.now() < until; round++) {
      attempted = true;
      const result = await call(cursor);
      done += result[field] ?? 0;
      for (const item of result.refused ?? []) if (refused.size < 20) refused.add(item.message);
      progress?.(done);
      if (!result.more) { incomplete = false; break; }
      if (!scopedCursor) {
        if (!(result[field] ?? 0)) break;
        continue;
      }
      if (!result.next || seen.has(result.next)) { failure = 'Trash did not return an advancing continuation.'; break; }
      cursor = result.next;
      seen.add(cursor);
    }
  } catch (reason) {
    if (!done && !refused.size) throw reason;
    failure = reason instanceof Error ? reason.message : 'A later batch could not be confirmed.';
  } finally { if (attempted) invalidateMemory(); }
  return { done, refused: [...refused], incomplete, stopped: incomplete && Boolean(stop?.()), ...(failure ? { failure } : {}) };
}

async function changeTrash(selection: TrashSelection, action: 'restore' | 'delete', progress?: (done: number) => void, stop?: () => boolean): Promise<TrashBatchOutcome> {
  const field = action === 'restore' ? 'restored' : 'deleted';
  const url = `${recordsBase}/${action}`;
  const confirm = action === 'delete' ? { confirm: true } : {};
  if (!('ids' in selection)) return repeat(cursor => storageCall<BatchResult>(url, { ...selection, ...confirm, ...(cursor ? { cursor } : {}) }), field, progress, stop, true);
  const ids = [...new Set(selection.ids)];
  if (selection.expectedVersion !== undefined && (ids.length !== 1 || !/^[a-f0-9]{64}$/.test(selection.expectedVersion))) throw new Error('This selected record needs to be refreshed.');
  let done = 0;
  const refused = new Set<string>(), until = Date.now() + 120_000;
  for (let at = 0; at < ids.length; at += 25) {
    if (stop?.() || Date.now() >= until) return { done, refused: [...refused], incomplete: true, stopped: Boolean(stop?.()) };
    try {
      const result = await repeat(() => storageCall<BatchResult>(url, { ...confirm, ids: ids.slice(at, at + 25), ...(selection.expectedVersion ? { expectedVersion: selection.expectedVersion } : {}) }), field,
        count => progress?.(done + count), stop);
      done += result.done;
      for (const message of result.refused) if (refused.size < 20) refused.add(message);
      if (result.incomplete) return { ...result, done, refused: [...refused] };
    } catch (reason) {
      if (!done && !refused.size) throw reason;
      return { done, refused: [...refused], incomplete: true, stopped: false, failure: reason instanceof Error ? reason.message : 'A later batch could not be confirmed.' };
    }
  }
  return { done, refused: [...refused], incomplete: false, stopped: false };
}

export const restoreFromTrash = (selection: TrashSelection, progress?: (done: number) => void, stop?: () => boolean) =>
  changeTrash(selection, 'restore', progress, stop);
export const deleteFromTrash = (selection: TrashSelection, progress?: (done: number) => void, stop?: () => boolean) =>
  changeTrash(selection, 'delete', progress, stop);

export const readSavedRecordsByApp = () => storageCall<{ apps: Array<{ sourceApp: string; count: number }>; files?: { count: number; bytes: number } }>('/api/world-memory/saved-records/by-app');
export const moveAppToTrash = (sourceApp: string, progress?: (done: number) => void, stop?: () => boolean) =>
  repeat(() => storageCall<BatchResult>('/api/world-memory/saved-records/trash', { confirm: true, sourceApp }), 'moved', progress, stop);

/** Every kept file with its record, in short batches. */
export async function moveFilesToTrash(progress?: (files: number, records: number) => void, stop?: () => boolean) {
  let done = 0, records = 0, attempted = false;
  try {
    for (let round = 0; round < 200 && !stop?.(); round++) {
      attempted = true;
      const batch = await storageCall<{ moved: number; records: number; more: boolean }>('/api/world-memory/saved-records/trash', { confirm: true, files: true });
      done += batch.moved; records += batch.records; progress?.(done, records);
      if (!batch.more || !batch.moved) break;
    }
  } finally {
    // A failed response may have committed; refresh after any attempted mutation.
    if (attempted) invalidateMemory();
  }
  return { done, records };
}
/** A chosen record that did not move, and whose it is. */
export interface KeptRecord { objectId: string; title: string; reason: 'news' | 'other-owner' | 'made-from-sources' | 'gone' }
/** Chosen library records, each with its source file. `preview` only asks which would move and which stay. */
export async function moveRecordsToTrash(objectIds: string[], preview = false) {
  const all = { moved: [] as Array<{ sourceId: string; title: string }>, files: 0, kept: [] as KeptRecord[], stopped: undefined as { left: number; reason: string } | undefined };
  for (let at = 0; at < objectIds.length; at += 20) {
    let batch: typeof all;
    try { batch = await storageCall<typeof all>('/api/world-memory/saved-records/trash', { ...(preview ? { preview } : { confirm: true }), objectIds: objectIds.slice(at, at + 20) }); }
    catch (error) {
      // What moved before the failure is in Trash: it is told, with Undo, and not lost behind the message.
      if (preview || !all.moved.length) throw error;
      all.stopped = { left: objectIds.length - at, reason: error instanceof Error ? error.message : 'The connection was lost.' };
      break;
    }
    all.moved.push(...batch.moved); all.files += batch.files; all.kept.push(...batch.kept);
  }
  if (all.moved.length && !preview) invalidateMemory();
  return all;
}
