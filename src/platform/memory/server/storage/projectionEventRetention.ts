import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { timedWindow } from './timedWindow';
import { coldJson } from './coldJson';

/** Retention of canonical News projection lifecycle events (27 Nov 2026). Off unless the owner turns on
 * `projectionEventRetention` (storageSettings.ts): it deletes audit rows, so it never runs on real data by default.
 *
 * Each article's delivery writes four events: approved, projection_started and projected by the automatic policy,
 * then promoted (about 2.5 KB per article with indexes; 249 MiB on the 16 GB profile). After durable promotion (the
 * projection is projected, its promotion batch completed, and nothing changed for `olderThanMs`), the contiguous
 * prefix of automatic-policy `approved` / `projection_started` / `projected` events before the latest event is
 * replaced by one receipt in `intel_news_projection_event_compactions`: the sequence range and count, first and
 * last times, a SHA-256 over the exact removed rows (chained when a later run extends it), and a compact summary of
 * each removed event (type, actor, time and the identifiers in its details). Kept: the projection receipt row itself,
 * the latest event, every operator event, and every failure, rejection or retry (compaction stops at the first). The
 * remaining events still form a contiguous sequence that continues after the receipt's range. */
export const COMPACTABLE_EVENT_TYPES = new Set(['approved', 'projection_started', 'projected']);
const SUMMARY_KEYS = ['revisionId', 'sourceId', 'ingressReceiptId', 'deliveryKey', 'automaticPolicyId', 'deliveryMode', 'promotionBatchId', 'previousStatus'];
const MAX_SUMMARY = 32;

type EventRow = { id: string; sequence: number; event_type: string; actor: string; reason: string; details_json: string; created_at: string };
type Receipt = { projection_id: string; first_sequence: number; last_sequence: number; event_count: number; first_at: string; last_at: string; summary_json: string; sha256: string };
export type ProjectionEventCompaction = { scanned: number; compactedProjections: number; removedEvents: number; removedBytes: number; complete: boolean; cursor: number; stoppedBy?: 'deadline' | 'signal' };

const exactRows = (rows: EventRow[]) => JSON.stringify(rows.map((row) => [row.id, row.sequence, row.event_type, row.actor, row.reason, row.details_json, row.created_at]));
function summary(row: EventRow) {
  let details: Record<string, unknown> = {};
  try { details = JSON.parse(row.details_json) || {}; } catch { /* kept in the digest */ }
  const ids = Object.fromEntries(SUMMARY_KEYS.filter((key) => typeof details[key] === 'string').map((key) => [key, details[key]]));
  return { s: row.sequence, t: row.event_type, a: row.actor, at: row.created_at, ...(Object.keys(ids).length ? { ids } : {}) };
}

/** Connections whose store has the receipts' table (migration 70 makes it, and nothing drops it). Asked once: the question
 * reads the whole schema, and each article's delivery reads its projection six times. */
const receiptsKept = new WeakSet<Database.Database>();
/** The receipt of compacted events for one projection, for the projection detail view. */
export function projectionEventCompaction(db: Database.Database, projectionId: string) {
  if (!receiptsKept.has(db)) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_news_projection_event_compactions'").get()) return undefined;
    receiptsKept.add(db);
  }
  const row = db.prepare('SELECT * FROM intel_news_projection_event_compactions WHERE projection_id = ?').get(projectionId) as (Receipt & { compacted_at: string }) | undefined;
  if (!row) return undefined;
  let events: unknown[] = [];
  try { events = JSON.parse(row.summary_json); } catch { events = []; }
  return { firstSequence: row.first_sequence, lastSequence: row.last_sequence, eventCount: row.event_count, firstAt: row.first_at, lastAt: row.last_at, sha256: row.sha256, compactedAt: row.compacted_at, events };
}

export async function compactProjectionEvents(db: Database.Database, options: { olderThanMs: number; now?: number; after?: number; batchProjections?: number; windowRows?: number; pauseMs?: number; deadline?: number; signal?: AbortSignal }): Promise<ProjectionEventCompaction> {
  const result: ProjectionEventCompaction = { scanned: 0, compactedProjections: 0, removedEvents: 0, removedBytes: 0, complete: false, cursor: options.after ?? 0 };
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_news_projection_event_compactions'").get()) return { ...result, complete: true };
  const cutoff = new Date((options.now ?? Date.now()) - options.olderThanMs).toISOString();
  const batch = Math.max(1, Math.min(500, options.batchProjections ?? 100)), pauseMs = options.pauseMs ?? 25;
  // A rowid window per statement (bounded main-thread work); compacted projections are skipped.
  const window = timedWindow(Math.min(10, batch), Math.max(batch, options.windowRows ?? 5_000));
  const last = Number((db.prepare('SELECT COALESCE(MAX(rowid), 0) n FROM intel_news_memory_projections').get() as { n: number }).n);
  const candidates = db.prepare(`SELECT p.rowid, p.id FROM intel_news_memory_projections p NOT INDEXED
    WHERE p.rowid > ? AND p.rowid <= ? AND p.status = 'projected' AND p.promotion_batch_id IS NOT NULL AND p.updated_at < ?
      AND EXISTS (SELECT 1 FROM intel_world_memory_staging_batches b WHERE b.id = p.promotion_batch_id AND b.status = 'completed')
      AND NOT EXISTS (SELECT 1 FROM intel_news_projection_event_compactions c WHERE c.projection_id = p.id)
    ORDER BY p.rowid LIMIT ?`);
  const events = db.prepare('SELECT id, sequence, event_type, actor, reason, details_json, created_at FROM intel_news_memory_projection_events WHERE projection_id = ? ORDER BY sequence');
  const lane = coldJson(db);
  const existing = db.prepare('SELECT * FROM intel_news_projection_event_compactions WHERE projection_id = ?');
  const remove = db.prepare('DELETE FROM intel_news_memory_projection_events WHERE id = ? AND projection_id = ?');
  const upsert = db.prepare(`INSERT INTO intel_news_projection_event_compactions(projection_id, first_sequence, last_sequence, event_count, first_at, last_at, summary_json, sha256, compacted_at)
    VALUES (@projection_id, @first_sequence, @last_sequence, @event_count, @first_at, @last_at, @summary_json, @sha256, @compacted_at)
    ON CONFLICT(projection_id) DO UPDATE SET last_sequence = excluded.last_sequence, event_count = excluded.event_count, last_at = excluded.last_at,
      summary_json = excluded.summary_json, sha256 = excluded.sha256, compacted_at = excluded.compacted_at`);
  for (;;) {
    if (options.signal?.aborted) return { ...result, stoppedBy: 'signal' };
    if (options.deadline !== undefined && Date.now() >= options.deadline) return { ...result, stoppedBy: 'deadline' };
    const windowRows = window.rows, most = Math.min(batch, windowRows), began = performance.now();
    const done = db.transaction(() => {
      const rows = candidates.all(result.cursor, result.cursor + windowRows, cutoff, most) as Array<{ rowid: number; id: string }>;
      for (const projection of rows) {
        result.scanned++;
        // Details are read as text whether packed or not (coldJson.ts), so a receipt's digest and summary do not depend on it.
        const all = (events.all(projection.id) as EventRow[]).map((row) => ({ ...row, details_json: lane.text(row.details_json) ?? '{}' }));
        if (all.length < 2 || all[all.length - 1].created_at >= cutoff) continue;
        const prior = existing.get(projection.id) as Receipt | undefined;
        const prefix: EventRow[] = [];
        let expected = prior ? prior.last_sequence + 1 : 1;
        for (const row of all.slice(0, -1)) {
          if (row.sequence !== expected || !COMPACTABLE_EVENT_TYPES.has(row.event_type) || !row.actor.startsWith('server-policy:')) break;
          prefix.push(row); expected++;
        }
        if (!prefix.length) continue;
        const digest = createHash('sha256').update(prior ? prior.sha256 + '\n' : '').update(exactRows(prefix)).digest('hex');
        let earlier: unknown[] = [];
        try { earlier = prior ? JSON.parse(prior.summary_json) : []; } catch { earlier = []; }
        upsert.run({
          projection_id: projection.id, first_sequence: prior?.first_sequence ?? prefix[0].sequence, last_sequence: prefix[prefix.length - 1].sequence,
          event_count: (prior?.event_count ?? 0) + prefix.length, first_at: prior?.first_at ?? prefix[0].created_at, last_at: prefix[prefix.length - 1].created_at,
          summary_json: JSON.stringify([...earlier, ...prefix.map(summary)].slice(-MAX_SUMMARY)), sha256: digest, compacted_at: new Date().toISOString(),
        });
        for (const row of prefix) {
          remove.run(row.id, projection.id);
          result.removedBytes += row.id.length + row.event_type.length + row.actor.length + row.reason.length + row.details_json.length + row.created_at.length;
        }
        result.compactedProjections++; result.removedEvents += prefix.length;
      }
      result.cursor = rows.length === most ? rows[rows.length - 1].rowid : Math.min(last, result.cursor + windowRows);
      return result.cursor >= last;
    })();
    window.took(performance.now() - began);
    if (done) return { ...result, complete: true };
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}
