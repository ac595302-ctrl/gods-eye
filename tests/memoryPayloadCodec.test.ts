import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { CODEC_MIN_BYTES, codecDictionaries, decodePayload, encodePayload, isCodecValue, PayloadCodecError, readPayloadText } from '../src/platform/memory/server/storage/payloadCodec';
import { repackStagingBatches, stagingDictionaries } from '../src/platform/memory/server/storage/stagingDictionary';
import { migrateStagingBatchPayloads, stagingBatchPayload, stagingBatchResult } from '../src/platform/memory/server/storage/stagingBatchPayloads';
import { exportMemoryArchive, restoreMemoryArchive } from '../src/platform/memory/server/memoryArchive';

// GZ1 codec for promotion receipts (27 Nov 2026). Independent expectations: zstd frames are checked with Node's zlib
// directly, receipts against the values the store returned when it committed them, and digests over the decoded text.
const sha = (text: string | null) => createHash('sha256').update(text ?? '<null>').digest('hex');

// 1. Format: header, exact round trips, plain values untouched, visible failures.
{
  for (const text of ['', 'x', '{"a":1}', 'é漢字🙂'.repeat(500), JSON.stringify({ rows: Array.from({ length: 2000 }, (_, i) => ({ i, label: 'row ' + i })) })]) {
    const value = encodePayload(text);
    assert.ok(isCodecValue(value));
    assert.equal(value.subarray(0, 3).toString('latin1'), 'GZ1');
    assert.equal(value.readUInt16BE(3), 0, 'no dictionary in this slice');
    assert.equal(zlib.zstdDecompressSync(value.subarray(5)).toString('utf8'), text, 'the body is one standard zstd frame');
    assert.equal(decodePayload(value), text);
  }
  assert.equal(readPayloadText('plain text', null), 'plain text', 'a pre-codec value reads unchanged');
  assert.equal(readPayloadText(null, null), null);
  assert.throws(() => decodePayload(Buffer.from('{"plain":true}')), PayloadCodecError);
  const withDictionary = Buffer.concat([Buffer.from('GZ1', 'latin1'), Buffer.from([0, 7]), zlib.zstdCompressSync(Buffer.from('abc'))]);
  assert.throws(() => decodePayload(withDictionary), /dictionary 7, which is missing/);
  const damaged = encodePayload('{"value":"' + 'a'.repeat(4000) + '"}');
  damaged[damaged.length - 6] ^= 0xff;
  assert.throws(() => decodePayload(damaged), PayloadCodecError, 'a damaged frame fails (zstd checksum), never returns other text');
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-codec-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const file = path.join(directory, 'runtime.sqlite');
const rows = (db: Database.Database) => db.prepare('SELECT id, status, payload_hash, payload_json, payload_z, result_json, result_z FROM intel_world_memory_staging_batches ORDER BY rowid').all() as any[];
const decodedDigest = (db: Database.Database) => sha(JSON.stringify(rows(db).map((row) => [row.id, row.status, row.payload_hash, stagingBatchPayload(db, row), stagingBatchResult(db, row)])));
try {
  let store = new IntelRuntimeStore(file);
  let db = (store as any).db as Database.Database;
  const publish = (n: number) => {
    const ingested = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'unified-news:codec', url: `https://example.com/codec/${n}`, title: `Harbor authority report ${n} on port expansion`, summary: `Port expansion summary ${n} with figures and named officials.`, content: `Evidence body ${n}. `.repeat(40), publisher: 'Example News', topic: 'WORLD' });
    store.reviewCanonicalNewsProjection(ingested.projection.id, { decision: 'approve', actor: 'test-operator', reason: 'codec fixture' });
    return { projectionId: ingested.projection.id, promoted: store.promoteCanonicalNewsProjection(ingested.projection.id, { actor: 'test-operator', reason: 'codec fixture' }) };
  };
  // 2. New completed receipts are written in the codec; the replay returns what the commit returned.
  const published = Array.from({ length: 12 }, (_, n) => publish(n));
  const batch = db.prepare('SELECT * FROM intel_world_memory_staging_batches WHERE id = ?').get(published[0].promoted.promotionBatchId) as any;
  assert.equal(batch.status, 'completed');
  assert.equal(batch.result_json, null); assert.ok(isCodecValue(batch.result_z));
  assert.equal(batch.payload_json, ''); assert.ok(isCodecValue(batch.payload_z));
  const result = JSON.parse(stagingBatchResult(db, batch)!);
  assert.equal(result.batchId, published[0].promoted.promotionBatchId);
  assert.equal(result.objects.length, published[0].promoted.objectCount);
  assert.equal(result.relations.length, published[0].promoted.relationCount);
  assert.ok(result.objects.some((entry: any) => entry.clientRef === 'article' && entry.object.id), 'the promoted article ID that Reader and actor projection read');
  assert.ok(Buffer.byteLength(stagingBatchResult(db, batch)!) > CODEC_MIN_BYTES);
  const replay = store.promoteCanonicalNewsProjection(published[0].projectionId, { actor: 'test-operator' });
  assert.equal(replay.replayed, true);
  assert.equal(replay.objectCount, published[0].promoted.objectCount);
  assert.equal(replay.relationCount, published[0].promoted.relationCount);
  const payload = JSON.parse(stagingBatchPayload(db, batch)!);
  assert.equal(payload.producerId, 'canonical-news-promote', 'the operator-reviewed promotion producer');
  const committedDigest = decodedDigest(db);

  // 3. Rows written before the codec (plain columns) read the same, then the bounded migration converts them with
  // read-back, keeps receipts and hashes, and survives a restart.
  db.prepare("UPDATE intel_world_memory_staging_batches SET payload_json = ?, payload_z = NULL, result_json = ?, result_z = NULL WHERE id = ?").run(stagingBatchPayload(db, batch), stagingBatchResult(db, batch), batch.id);
  for (const row of rows(db).slice(1, 8)) db.prepare('UPDATE intel_world_memory_staging_batches SET payload_json = ?, payload_z = NULL, result_json = ?, result_z = NULL WHERE id = ?').run(stagingBatchPayload(db, row), stagingBatchResult(db, row), row.id);
  const plainBefore = rows(db).filter((row) => row.payload_z === null).length;
  assert.equal(plainBefore, 8, 'eight receipts in the pre-codec shape');
  assert.equal(decodedDigest(db), committedDigest, 'plain and codec rows read identically');
  assert.equal(store.promoteCanonicalNewsProjection(published[0].projectionId, { actor: 'test-operator' }).replayed, true, 'replay of a plain receipt');
  const first = await migrateStagingBatchPayloads(db, { batchRows: 3, pauseMs: 0, deadline: Date.now() + 60_000 });
  assert.equal(first.complete, true); assert.equal(first.converted, 8);
  assert.ok(first.storedBytes < first.plainBytes / 2, `stored ${first.storedBytes} of ${first.plainBytes} plain bytes`);
  assert.equal(rows(db).filter((row) => row.status === 'completed' && row.payload_z === null).length, 0);
  assert.equal(decodedDigest(db), committedDigest, 'identical text after migration');
  const again = await migrateStagingBatchPayloads(db, { pauseMs: 0 });
  assert.equal(again.converted, 0, 'idempotent');
  // A stop between transactions converts a prefix; the cursor resumes it.
  for (const row of rows(db).slice(0, 6)) db.prepare('UPDATE intel_world_memory_staging_batches SET payload_json = ?, payload_z = NULL, result_json = ?, result_z = NULL WHERE id = ?').run(stagingBatchPayload(db, row), stagingBatchResult(db, row), row.id);
  const stopped = await migrateStagingBatchPayloads(db, { batchRows: 2, pauseMs: 0, deadline: Date.now() - 1 });
  assert.deepEqual([stopped.converted, stopped.complete, stopped.stoppedBy], [0, false, 'deadline']);
  const controller = new AbortController();
  const partial = migrateStagingBatchPayloads(db, { batchRows: 2, pauseMs: 5, signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 1)); controller.abort();
  const cut = await partial;
  assert.equal(cut.stoppedBy, 'signal'); assert.equal(cut.converted, 2, 'one transaction of two rows before the stop');
  const resumed = await migrateStagingBatchPayloads(db, { after: cut.cursor, pauseMs: 0 });
  assert.equal(cut.converted + resumed.converted, 6);
  assert.equal(decodedDigest(db), committedDigest);
  // Receipts are packed again with a dictionary of their shapes: smaller, the same text, restartable; new ones use it at once.
  assert.deepEqual(await repackStagingBatches(db, { pauseMs: 0 }), { packed: 0, before: 0, after: 0, cursor: 0, complete: true }, 'too few receipts give no dictionary');
  const repacked = await repackStagingBatches(db, { pauseMs: 0, minimumSamples: 4, sliceRows: 2 });
  assert.equal(repacked.complete, true);
  assert.ok(repacked.packed >= 8, String(repacked.packed));
  assert.ok(repacked.after < repacked.before, `${repacked.before} -> ${repacked.after}`);
  assert.equal(decodedDigest(db), committedDigest, 'the same text with a dictionary');
  assert.equal((await repackStagingBatches(db, { pauseMs: 0, minimumSamples: 4 })).packed, 0, 'a second pass has nothing to do');
  assert.equal(store.promoteCanonicalNewsProjection(published[0].projectionId, { actor: 'test-operator' }).replayed, true, 'replay of a repacked receipt');
  assert.ok(stagingDictionaries(db).payload && stagingDictionaries(db).result);
  // Failed batches stay plain and readable.
  db.prepare(`INSERT INTO intel_world_memory_staging_batches (id, idempotency_key, producer_id, payload_hash, status, payload_json, error_json, created_at, updated_at)
    VALUES ('wm_stage_failed', 'codec-failed', 'test', 'h', 'failed', ?, '{"message":"x"}', '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`).run(JSON.stringify({ big: 'y'.repeat(4000) }));
  await migrateStagingBatchPayloads(db, { pauseMs: 0 });
  assert.equal((db.prepare("SELECT payload_z FROM intel_world_memory_staging_batches WHERE id='wm_stage_failed'").get() as any).payload_z, null);
  const withFailed = decodedDigest(db);
  db.close();
  store = new IntelRuntimeStore(file); db = (store as any).db;
  assert.equal(decodedDigest(db), withFailed, 'identical after restart');
  assert.equal(store.promoteCanonicalNewsProjection(published[3].projectionId, { actor: 'test-operator' }).replayed, true);
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');

  // 4. A damaged stored value fails visibly on replay; it is never read as an empty receipt.
  const victim = rows(db)[5];
  const broken = Buffer.from(victim.result_z); broken[broken.length - 3] ^= 0x55;
  db.prepare('UPDATE intel_world_memory_staging_batches SET result_z = ? WHERE id = ?').run(broken, victim.id);
  const victimProjection = published.find((entry) => entry.promoted.promotionBatchId === victim.id)!;
  assert.throws(() => store.promoteCanonicalNewsProjection(victimProjection.projectionId, { actor: 'test-operator' }), PayloadCodecError);
  db.prepare('UPDATE intel_world_memory_staging_batches SET result_z = ? WHERE id = ?').run(victim.result_z, victim.id);

  // 5. Upgrade from a schema without codec columns: migration 69 adds them, old plain rows stay readable.
  const upgradeFile = path.join(directory, 'upgrade.sqlite');
  db.prepare('VACUUM INTO ?').run(upgradeFile);
  {
    const old = new Database(upgradeFile);
    for (const row of old.prepare('SELECT id FROM intel_world_memory_staging_batches').all() as any[]) {
      const current = old.prepare('SELECT payload_json, payload_z, result_json, result_z FROM intel_world_memory_staging_batches WHERE id = ?').get(row.id) as any;
      old.prepare('UPDATE intel_world_memory_staging_batches SET payload_json = ?, result_json = ? WHERE id = ?').run(readPayloadText(current.payload_json === '' ? null : current.payload_json, current.payload_z, codecDictionaries(old)) ?? '', readPayloadText(current.result_json, current.result_z, codecDictionaries(old)), row.id);
    }
    old.exec('ALTER TABLE intel_world_memory_staging_batches DROP COLUMN payload_z; ALTER TABLE intel_world_memory_staging_batches DROP COLUMN result_z;');
    old.prepare('DELETE FROM intel_schema_migrations WHERE version = 69').run();
    old.close();
  }
  const upgraded = new IntelRuntimeStore(upgradeFile); const upgradedDb = (upgraded as any).db as Database.Database;
  assert.ok((upgradedDb.prepare('PRAGMA table_info(intel_world_memory_staging_batches)').all() as any[]).some((column) => column.name === 'result_z'));
  assert.equal(decodedDigest(upgradedDb), withFailed, 'a schema-67 profile reads every receipt unchanged');
  assert.equal(upgraded.promoteCanonicalNewsProjection(published[2].projectionId, { actor: 'test-operator' }).replayed, true);
  assert.equal((await migrateStagingBatchPayloads(upgradedDb, { pauseMs: 0 })).converted, 12);
  assert.equal(decodedDigest(upgradedDb), withFailed);
  upgradedDb.close();

  // 6. Memory archive export and restore into a new folder: the restored database reads the same receipts.
  db.pragma('wal_checkpoint(TRUNCATE)');
  const memoryKey = fs.readFileSync(path.join(directory, 'world-memory', '.world-memory-key'), 'utf8').trim();
  const exportDir = path.join(directory, 'export'); fs.mkdirSync(exportDir);
  const exported = await exportMemoryArchive({ databasePath: file, directory: exportDir, passphrase: 'codec restore check passphrase', memoryKey });
  const restoreDir = path.join(directory, 'restore');
  const restored = await restoreMemoryArchive({ archive: path.join(exportDir, 'memory.gememory'), directory: restoreDir, passphrase: 'codec restore check passphrase' });
  assert.equal(restored.databaseBytes, exported.databaseBytes, 'the restored database is the exported snapshot (the archive verified its SHA-256)');
  const restoredDb = new Database(restored.databasePath, { readonly: true });
  assert.equal(decodedDigest(restoredDb), withFailed, 'restored receipts decode to the same text');
  restoredDb.close();
  db.close();
  console.log(`memoryPayloadCodec: ok (${first.converted} pre-codec receipts converted: ${first.plainBytes} -> ${first.storedBytes} bytes)`);
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
