import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { auditUnifiedIntelligenceRelease } from '../src/platform/memory/server/unifiedIntelligenceReleaseAudit';
import { exportMemoryArchive, restoreMemoryArchive } from '../src/platform/memory/server/memoryArchive';
import { stagingBatchPayload, stagingBatchResult } from '../src/platform/memory/server/storage/stagingBatchPayloads';
import { DEFAULT_STORAGE_SETTINGS } from '../src/platform/memory/server/storage/storageSettings';
import { storageMaintenanceDiagnostic } from '../src/platform/memory/server/storage/storageMaintenance';

// Retention of projection lifecycle events and the maintenance pass (27 Nov 2026). Expectations come from the rows the
// store wrote (captured before maintenance) and from the documented receipt contract, not from the retention code.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-retention-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const file = path.join(directory, 'runtime.sqlite');
const DAY = 86_400_000;
const later = () => Date.now() + 8 * DAY; // every fixture event is then older than the 7-day default
type Row = { id: string; projection_id: string; sequence: number; event_type: string; actor: string; reason: string; details_json: string; created_at: string };
const eventRows = (db: Database.Database, projectionId: string) => db.prepare('SELECT * FROM intel_news_memory_projection_events WHERE projection_id = ? ORDER BY sequence').all(projectionId) as Row[];
const digestOf = (rows: Row[]) => createHash('sha256').update(JSON.stringify(rows.map((row) => [row.id, row.sequence, row.event_type, row.actor, row.reason, row.details_json, row.created_at]))).digest('hex');
const tableDigest = (db: Database.Database, sql: string) => createHash('sha256').update(JSON.stringify(db.prepare(sql).all())).digest('hex');
const receiptsDigest = (db: Database.Database) => tableDigest(db, 'SELECT * FROM intel_news_memory_projections ORDER BY id');
const graphDigest = (db: Database.Database) => tableDigest(db, 'SELECT id, revision, display_label, deleted_at FROM intel_world_memory_objects ORDER BY id') + tableDigest(db, 'SELECT id, relation_type, source_object_id, target_object_id, deleted_at FROM intel_world_memory_relations ORDER BY id');
try {
  let store = new IntelRuntimeStore(file);
  let db = (store as any).db as Database.Database;
  const deliver = (n: number, mode: 'automatic' | 'operator') => {
    const ingested = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'unified-news:retention', url: `https://example.com/retention/${mode}/${n}`, title: `Water board ${mode} report ${n} on reservoir levels`, summary: `Reservoir summary ${n}.`, content: `Evidence body ${n}. `.repeat(20), publisher: 'Example News', topic: 'WORLD' });
    store.reviewCanonicalNewsProjection(ingested.projection.id, mode === 'automatic'
      ? { decision: 'approve', operatorLabel: 'Automatic Global Feed delivery', reason: 'Automatic Memory Review bypass is enabled.', deliveryMode: 'automatic_policy' }
      : { decision: 'approve', actor: 'test-operator', reason: 'Operator review.' });
    store.promoteCanonicalNewsProjection(ingested.projection.id, { operatorLabel: 'Automatic Global Feed delivery', reason: 'retention fixture' });
    return ingested.projection.id;
  };
  const automatic = Array.from({ length: 6 }, (_, n) => deliver(n, 'automatic'));
  const operator = deliver(99, 'operator');
  const pending = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'unified-news:retention', url: 'https://example.com/retention/pending', title: 'Pending council budget item awaiting review', summary: 'Pending.', content: 'Pending body. '.repeat(20), publisher: 'Example News', topic: 'WORLD' }).projection.id;
  const shape = eventRows(db, automatic[0]).map((row) => [row.sequence, row.event_type, row.actor.startsWith('server-policy:')]);
  assert.deepEqual(shape, [[1, 'approved', true], [2, 'projection_started', true], [3, 'projected', true], [4, 'promoted', false]], 'the automatic delivery writes four lifecycle events');
  assert.ok(eventRows(db, operator).every((row) => !row.actor.startsWith('server-policy:')), 'operator review events are by the operator');
  // A delivery that failed and was retried: approved, failed, retry_requested, projection_started, projected, promoted.
  const retried = automatic[5];
  {
    const original = eventRows(db, retried), auto = original[0].actor;
    db.prepare('DELETE FROM intel_news_memory_projection_events WHERE projection_id = ?').run(retried);
    const insert = db.prepare('INSERT INTO intel_news_memory_projection_events (id, projection_id, sequence, event_type, actor, reason, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const types: Array<[string, string]> = [['approved', auto], ['failed', auto], ['retry_requested', auto], ['projection_started', auto], ['projected', auto], ['promoted', original[3].actor]];
    types.forEach(([type, actor], index) => insert.run(`evt_retry_${index}`, retried, index + 1, type, actor, '', index === 1 ? '{"message":"database is locked"}' : '{}', original[0].created_at));
  }
  assert.equal(auditUnifiedIntelligenceRelease(db).ok, true, 'the fixture passes the release audit before retention');
  const before = Object.fromEntries([...automatic, operator, pending].map((id) => [id, eventRows(db, id)]));
  const receipts = receiptsDigest(db), graph = graphDigest(db);

  // 1. Off by default: maintenance converts nothing it should not and removes no event.
  assert.equal(store.readStorageSettings().projectionEventRetention, 'off');
  assert.deepEqual(store.readStorageSettings(), DEFAULT_STORAGE_SETTINGS);
  const off = await store.runStorageMaintenance({ now: later() });
  assert.equal(off.projectionEvents, 'off');
  for (const id of Object.keys(before)) assert.deepEqual(eventRows(db, id), before[id]);
  assert.equal(storageMaintenanceDiagnostic(off), null, 'nothing to report');

  // 2. Settings validate and persist.
  assert.equal(store.saveStorageSettings({ projectionEventRetention: 'maybe', projectionEventRetentionDays: 0, coldTierAfterDays: 2 }).projectionEventRetention, 'off', 'invalid values keep their defaults');
  assert.deepEqual(store.readStorageSettings(), DEFAULT_STORAGE_SETTINGS);
  store.saveStorageSettings({ projectionEventRetention: 'on' });
  // Young events are not eligible yet.
  const young = await store.runStorageMaintenance();
  assert.ok(young.projectionEvents !== 'off'); assert.equal(young.projectionEvents.removedEvents, 0);

  // 3. After the retention window: automatic prefixes become receipts; operator, failure and pending events stay.
  const run = await store.runStorageMaintenance({ now: later() });
  assert.ok(run.projectionEvents !== 'off');
  assert.equal(run.projectionEvents.complete, true);
  for (const id of automatic.slice(0, 5)) {
    const removed = before[id].slice(0, 3), kept = before[id].slice(3);
    assert.deepEqual(eventRows(db, id), kept, 'only the latest event (promoted) remains');
    const detail = store.getCanonicalNewsProjectionDetail(id)!;
    assert.deepEqual(detail.events.map((event) => event.sequence), [4]);
    const receipt = detail.eventCompaction!;
    assert.deepEqual([receipt.firstSequence, receipt.lastSequence, receipt.eventCount, receipt.firstAt, receipt.lastAt], [1, 3, 3, removed[0].created_at, removed[2].created_at]);
    assert.equal(receipt.sha256, digestOf(removed), 'the receipt digest covers the exact removed rows');
    const projected = JSON.parse(removed[2].details_json);
    assert.deepEqual((receipt.events as any[]).map((event) => [event.s, event.t]), [[1, 'approved'], [2, 'projection_started'], [3, 'projected']]);
    assert.equal((receipt.events as any[])[2].ids.sourceId, projected.sourceId, 'the summary keeps the identifiers');
    assert.equal((receipt.events as any[])[2].ids.ingressReceiptId, projected.ingressReceiptId);
  }
  assert.deepEqual(eventRows(db, operator), before[operator], 'operator events are kept');
  assert.equal(store.getCanonicalNewsProjectionDetail(operator)!.eventCompaction, undefined);
  assert.deepEqual(eventRows(db, retried), before[retried].slice(1), 'compaction stops at the failure');
  assert.equal(store.getCanonicalNewsProjectionDetail(retried)!.eventCompaction!.eventCount, 1);
  assert.deepEqual(eventRows(db, pending), before[pending], 'a pending projection is not touched');
  assert.equal(run.projectionEvents.removedEvents, 5 * 3 + 1);
  assert.equal(receiptsDigest(db), receipts, 'projection receipts are unchanged');
  assert.equal(graphDigest(db), graph, 'admitted records and relationships are unchanged');
  { const audit = auditUnifiedIntelligenceRelease(db); assert.equal(audit.ok, true, 'the release audit accepts a compacted prefix: ' + JSON.stringify(audit.findings)); }
  const diagnostic = storageMaintenanceDiagnostic(run) as any;
  assert.equal(diagnostic.projectionEvents.removed, 16);

  // 4. Admissions and replays still work; a later event continues the sequence; a second pass removes nothing.
  const replay = store.promoteCanonicalNewsProjection(automatic[0], { operatorLabel: 'Automatic Global Feed delivery' });
  assert.equal(replay.replayed, true);
  const added = deliver(7, 'automatic');
  assert.equal(eventRows(db, added).length, 4, 'a new delivery after retention writes its full lifecycle');
  const again = await store.runStorageMaintenance({ now: later() });
  assert.ok(again.projectionEvents !== 'off');
  assert.equal(eventRows(db, automatic[1]).length, 1, 'already compacted projections are skipped');
  assert.equal(again.projectionEvents.compactedProjections, 1, 'only the new delivery');
  assert.equal(auditUnifiedIntelligenceRelease(db).ok, true);
  // Tampering is still detected: a receipt that does not meet the remaining events.
  db.prepare('UPDATE intel_news_projection_event_compactions SET last_sequence = 1 WHERE projection_id = ?').run(automatic[2]);
  assert.equal(auditUnifiedIntelligenceRelease(db).findings.some((finding) => finding.code === 'projection_event_sequence_gaps'), true);
  db.prepare('UPDATE intel_news_projection_event_compactions SET last_sequence = 3 WHERE projection_id = ?').run(automatic[2]);

  // 5. The codec migration runs in the same pass and resumes from its cursor.
  const batchIds = (db.prepare("SELECT id FROM intel_world_memory_staging_batches WHERE status = 'completed' ORDER BY rowid").all() as any[]).map((row) => row.id);
  const decoded = () => JSON.stringify(batchIds.map((id) => { const row = db.prepare('SELECT * FROM intel_world_memory_staging_batches WHERE id = ?').get(id); return [stagingBatchPayload(db, row as any), stagingBatchResult(db, row as any)]; }));
  const texts = decoded();
  for (const id of batchIds.slice(0, 4)) { const row = db.prepare('SELECT * FROM intel_world_memory_staging_batches WHERE id = ?').get(id) as any; db.prepare('UPDATE intel_world_memory_staging_batches SET payload_json = ?, payload_z = NULL, result_json = ?, result_z = NULL WHERE id = ?').run(stagingBatchPayload(db, row), stagingBatchResult(db, row), id); }
  db.prepare("DELETE FROM memory_storage_settings WHERE key = 'cursor.stagingCodec'").run();
  const codec = await store.runStorageMaintenance({ now: later() });
  assert.equal(codec.staging.converted, 4); assert.equal(decoded(), texts);
  assert.equal((await store.runStorageMaintenance({ now: later() })).staging.converted, 0);

  // 6. Restart, then export and restore into a new folder: events, receipts and settings come back as they were.
  const eventsDigest = () => tableDigest(db, 'SELECT * FROM intel_news_memory_projection_events ORDER BY id') + tableDigest(db, 'SELECT * FROM intel_news_projection_event_compactions ORDER BY projection_id');
  const afterRetention = eventsDigest();
  db.close();
  store = new IntelRuntimeStore(file); db = (store as any).db;
  assert.equal(eventsDigest(), afterRetention);
  assert.equal(store.readStorageSettings().projectionEventRetention, 'on');
  db.pragma('wal_checkpoint(TRUNCATE)');
  const memoryKey = fs.readFileSync(path.join(directory, 'world-memory', '.world-memory-key'), 'utf8').trim();
  fs.mkdirSync(path.join(directory, 'export'));
  await exportMemoryArchive({ databasePath: file, directory: path.join(directory, 'export'), passphrase: 'retention restore passphrase', memoryKey });
  const restored = await restoreMemoryArchive({ archive: path.join(directory, 'export', 'memory.gememory'), directory: path.join(directory, 'restore'), passphrase: 'retention restore passphrase' });
  const copy = new Database(restored.databasePath, { readonly: true });
  assert.equal(tableDigest(copy, 'SELECT * FROM intel_news_memory_projection_events ORDER BY id') + tableDigest(copy, 'SELECT * FROM intel_news_projection_event_compactions ORDER BY projection_id'), afterRetention);
  assert.equal(auditUnifiedIntelligenceRelease(copy).ok, true, 'the restored copy passes the release audit');
  copy.close(); db.close();
  console.log(`memoryStorageRetention: ok (${run.projectionEvents.removedEvents} events replaced by ${run.projectionEvents.compactedProjections} receipts)`);
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
