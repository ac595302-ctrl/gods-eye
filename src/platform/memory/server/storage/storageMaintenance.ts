import type Database from 'better-sqlite3';
import { compactProjectionEvents, type ProjectionEventCompaction } from './projectionEventRetention';
import { migrateStagingBatchPayloads, type StagingCodecMigration } from './stagingBatchPayloads';
import { migrateColdJson, type ColdJsonMigration } from './coldJson';
import { repackStagingBatches, type StagingDictionaryRun } from './stagingDictionary';
import { migrateSourceGraphs, type SourceGraphMigration } from './sourceGraphs';
import { trimSourceObservationCopies, type SourceCopyMigration } from './sourceObservationCopies';
import { readCursor, readStorageSettings, saveCursor } from './storageSettings';
import { retireIndexes, type IndexRetirement } from './retiredIndexes';
import { fillSourceAppCounts, type SourceAppCounting } from './sourceAppCounts';
import type { OrganizationRepair } from '../identity/organizationIdentity';
import { packSourcePayloads, type PayloadPacking, type SourcePayloads } from './sourcePayloads';
import { coldOffloadEnabled, offloadColdPayloads, type ColdOffload, type ColdTierContext } from '../coldTier/coldTier';

/** One bounded pass of Memory storage maintenance on the store's own connection (27 Nov 2026), run by the
 * quiet-moment scheduler in serveApplication after vector compaction. Short transactions with pauses; a stop between
 * transactions loses nothing. Cursors persist in memory_storage_settings, so each run resumes where the last ended.
 * 0. Indexes the store no longer keeps (retiredIndexes.ts; once per store).
 * 0b. The live sources of each app, counted once for a store from before the kept tally (sourceAppCounts.ts).
 * 1. Codec migration of completed promotion receipts written before the codec (lossless; always on).
 * 1b. Per-source graph rows into one compressed value per source (lossless, checked per source; always on).
 * 1c. Copies of observations in their sources go (sourceObservationCopies.ts), and cold JSON columns are packed (coldJson.ts).
 * 1e. Saved copies of the first form: each content once and small, checked before the first form goes (sourcePayloads.ts).
 * 1f. Organizations that earlier analyses split: one record, by the rule of admission (organizationIdentity.ts).
 * 2. Projection-event retention, only when the owner turned `projectionEventRetention` on.
 * 3. One Google Drive cold-tier segment, only when the owner turned `coldTier` on and Drive is connected. */
export type StorageMaintenanceRun = {
  ms: number; indexes: IndexRetirement; sourceApps: SourceAppCounting; staging: StagingCodecMigration; sourceGraphs: SourceGraphMigration | 'skipped'; sourceCopies: SourceCopyMigration | 'skipped'; coldJson: ColdJsonMigration | 'skipped'; receipts: StagingDictionaryRun | 'skipped'; savedCopies: PayloadPacking | 'skipped'; organizations: OrganizationRepair | 'skipped'; projectionEvents: ProjectionEventCompaction | 'off'; coldTier: ColdOffload;
  freelistPages: number; pageSize: number;
};

export async function runMemoryStorageMaintenance(db: Database.Database, options: { signal?: AbortSignal; now?: number; maxMs?: number; coldTier?: () => ColdTierContext;
  /** The store's own reader of saved copies: it holds the Memory key. */
  payloads?: SourcePayloads;
  /** The store's identity repair (identity/organizationIdentity.ts): it owns the reversible merge. */
  organizations?: (rest: { after: number; deadline: number; signal?: AbortSignal }) => Promise<OrganizationRepair>;
  /** Off-thread WAL checkpoint, given when the caller turned the connection's automatic checkpoint off for the run. */
  checkpoint?: () => Promise<unknown> } = {}): Promise<StorageMaintenanceRun> {
  const startedAt = Date.now(), deadline = startedAt + (options.maxMs ?? 90_000);
  const settings = readStorageSettings(db);
  const indexes = await retireIndexes(db, { deadline, signal: options.signal });
  const sourceApps = await fillSourceAppCounts(db, { deadline, signal: options.signal });
  const staging = await migrateStagingBatchPayloads(db, { after: readCursor(db, 'stagingCodec'), deadline, signal: options.signal });
  saveCursor(db, 'stagingCodec', staging.cursor);
  let sourceGraphs: StorageMaintenanceRun['sourceGraphs'] = 'skipped';
  if (!options.signal?.aborted && Date.now() < deadline) {
    sourceGraphs = await migrateSourceGraphs(db, { after: readCursor(db, 'sourceGraphs'), deadline, signal: options.signal, checkpoint: options.checkpoint });
    saveCursor(db, 'sourceGraphs', sourceGraphs.cursor);
  }
  let sourceCopies: StorageMaintenanceRun['sourceCopies'] = 'skipped', packed: StorageMaintenanceRun['coldJson'] = 'skipped';
  if (!options.signal?.aborted && Date.now() < deadline) {
    sourceCopies = await trimSourceObservationCopies(db, { after: readCursor(db, 'sourceCopies'), deadline, signal: options.signal });
    saveCursor(db, 'sourceCopies', sourceCopies.cursor);
    if (sourceCopies.trimmed) await options.checkpoint?.();
  }
  if (!options.signal?.aborted && Date.now() < deadline) {
    const place = (table: string) => 'coldJson.' + table;
    packed = await migrateColdJson(db, { after: table => readCursor(db, place(table)), save: (table, rowid) => saveCursor(db, place(table), rowid), deadline, signal: options.signal });
    if (packed.converted) await options.checkpoint?.();
  }
  // 1d. Admission receipts are packed again with a dictionary of their shapes (stagingDictionary.ts).
  let receipts: StorageMaintenanceRun['receipts'] = 'skipped';
  if (!options.signal?.aborted && Date.now() < deadline) {
    receipts = await repackStagingBatches(db, { after: readCursor(db, 'stagingDictionary'), deadline, signal: options.signal });
    saveCursor(db, 'stagingDictionary', receipts.cursor);
    if (receipts.packed) await options.checkpoint?.();
  }
  let savedCopies: StorageMaintenanceRun['savedCopies'] = 'skipped';
  if (options.payloads && !options.signal?.aborted && Date.now() < deadline) {
    savedCopies = await packSourcePayloads(db, options.payloads, { after: readCursor(db, 'savedCopies'), deadline, signal: options.signal });
    saveCursor(db, 'savedCopies', savedCopies.cursor);
    if (savedCopies.packed) await options.checkpoint?.();
  }
  let organizations: StorageMaintenanceRun['organizations'] = 'skipped';
  if (options.organizations && !options.signal?.aborted && Date.now() < deadline) {
    organizations = await options.organizations({ after: readCursor(db, 'organizations'), deadline, signal: options.signal });
    saveCursor(db, 'organizations', organizations.cursor);
  }
  let projectionEvents: StorageMaintenanceRun['projectionEvents'] = 'off';
  if (settings.projectionEventRetention === 'on' && !options.signal?.aborted) {
    projectionEvents = await compactProjectionEvents(db, { olderThanMs: settings.projectionEventRetentionDays * 86_400_000, now: options.now, after: readCursor(db, 'projectionEvents'), deadline, signal: options.signal });
    // Projections become eligible as they age, so a finished pass starts again from the beginning next time
    // (compacted projections are skipped by the scan).
    saveCursor(db, 'projectionEvents', projectionEvents.complete ? 0 : projectionEvents.cursor);
  }
  // Off only when the owner's switch is off; a run that ends before this step says so (27 Nov 2026: nov27c's first run
  // spent its 90 s converting per-source graphs and logged the switched-on tier as off).
  const offload = coldOffloadEnabled(settings);
  let coldTier: ColdOffload = { state: offload ? 'deferred' : 'off' };
  if (offload && !options.signal?.aborted && Date.now() < deadline) {
    const context = options.coldTier?.();
    coldTier = context ? await offloadColdPayloads(db, context, { now: options.now, signal: options.signal, settings }) : { state: 'not-connected' };
    context?.memoryKey?.fill(0);
  }
  return { ms: Date.now() - startedAt, indexes, sourceApps, staging, sourceGraphs, sourceCopies, coldJson: packed, receipts, savedCopies, organizations, projectionEvents, coldTier, freelistPages: Number(db.pragma('freelist_count', { simple: true })), pageSize: Number(db.pragma('page_size', { simple: true })) };
}

/** One diagnostic line when a run converted or removed anything, or failed. Counts and sizes only. */
export function storageMaintenanceDiagnostic(run: StorageMaintenanceRun | undefined, error?: unknown) {
  if (error !== undefined) return { kind: 'memory-storage-maintenance', failed: true, code: (error as { code?: unknown })?.code, message: String((error as Error)?.message || error).slice(0, 200) };
  if (!run) return null;
  const events = run.projectionEvents === 'off' ? null : run.projectionEvents;
  const graphs = run.sourceGraphs === 'skipped' ? null : run.sourceGraphs, copies = run.sourceCopies === 'skipped' ? null : run.sourceCopies, cold = run.coldJson === 'skipped' ? null : run.coldJson, receipts = run.receipts === 'skipped' ? null : run.receipts, saved = run.savedCopies === 'skipped' ? null : run.savedCopies;
  if (!run.indexes.retired.length && !run.sourceApps.slices && !run.staging.converted && !graphs?.converted && !graphs?.kept && !copies?.trimmed && !cold?.converted && !receipts?.packed && !saved?.packed && !events?.removedEvents && run.coldTier.state !== 'offloaded' && run.coldTier.state !== 'failed') return null;
  return {
    kind: 'memory-storage-maintenance', ms: run.ms,
    ...(run.indexes.retired.length ? { indexesRetired: run.indexes.retired.length, longestIndexMs: run.indexes.longestMs } : {}),
    ...(run.sourceApps.slices ? { sourceApps: { slices: run.sourceApps.slices, longestMs: Math.round(run.sourceApps.longestMs), complete: run.sourceApps.complete } } : {}),
    stagingCodec: { converted: run.staging.converted, plainMiB: Math.round(run.staging.plainBytes / 104857.6) / 10, storedMiB: Math.round(run.staging.storedBytes / 104857.6) / 10, complete: run.staging.complete },
    ...(graphs ? { sourceGraphs: { converted: graphs.converted, kept: graphs.kept, rowsRemoved: graphs.rowsRemoved, checkpoints: graphs.checkpoints, plainMiB: Math.round(graphs.plainBytes / 104857.6) / 10, storedMiB: Math.round(graphs.storedBytes / 104857.6) / 10, complete: graphs.complete } } : {}),
    ...(copies?.trimmed ? { sourceCopies: { trimmed: copies.trimmed, removedMiB: Math.round(copies.removedBytes / 104857.6) / 10, complete: copies.complete } } : {}),
    ...(cold?.converted ? { coldJson: { packed: cold.converted, plainMiB: Math.round(cold.plainBytes / 104857.6) / 10, storedMiB: Math.round(cold.storedBytes / 104857.6) / 10, complete: cold.complete } } : {}),
    ...(receipts?.packed ? { receipts: { packed: receipts.packed, beforeMiB: Math.round(receipts.before / 104857.6) / 10, afterMiB: Math.round(receipts.after / 104857.6) / 10, complete: receipts.complete } } : {}),
    ...(saved?.packed ? { savedCopies: { packed: saved.packed, shared: saved.shared, plainMiB: Math.round(saved.plainBytes / 104857.6) / 10, storedMiB: Math.round(saved.storedBytes / 104857.6) / 10, longestMs: Math.round(saved.longestMs), complete: saved.complete } } : {}),
    projectionEvents: events ? { projections: events.compactedProjections, removed: events.removedEvents, complete: events.complete } : 'off',
    coldTier: { state: run.coldTier.state, ...(run.coldTier.kind ? { kind: run.coldTier.kind } : {}), values: run.coldTier.rows, segmentKiB: run.coldTier.segmentBytes === undefined ? undefined : Math.round(run.coldTier.segmentBytes / 1024), ...(run.coldTier.message ? { message: run.coldTier.message.slice(0, 200) } : {}) },
    freeMiB: Math.round(run.freelistPages * run.pageSize / 104857.6) / 10,
  };
}
