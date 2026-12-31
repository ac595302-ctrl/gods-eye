import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { WorldMemoryReadService } from '../src/platform/memory/server/worldMemoryReadService';

// The legacy 384-d recall operation was retired (F-002); the read worker still
// receives the writer's key context for exact-ID record reads. Those reads must
// decrypt with the existing key, match the writer exactly, respect tombstones,
// and keep cancellation/close semantics.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-record-worker-'));
const previous = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const reader = new WorldMemoryReadService(store);
const objectFor = (sourceId: string) => (store as any).db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id = ? ORDER BY object_id LIMIT 1').get(sourceId)?.object_id as string;
try {
  for (let index = 0; index < 12; index++) store.ingestWorldMemoryPacket({
    id: `record-${index}`, title: `Record worker source ${index}`, sourceApp: 'notes', sourceKind: 'manual_packet',
    text: `Encrypted record worker phrase number ${index}. ` + 'A source-backed connection retains its original context. '.repeat(90),
    entities: [`Record Worker Entity ${index}`],
  });
  for (const sourceId of ['record-0', 'record-5', 'record-11']) {
    const query = { id: objectFor(sourceId), sourceId };
    const expected = store.readMemoryRecord(query);
    const actual = await reader.record(query);
    assert.deepEqual(actual, expected, 'worker record reads match the writer exactly');
    assert(JSON.stringify(actual).includes('original context'), 'worker decrypts retained text with the existing key');
  }
  assert.equal(typeof (reader as any).recall, 'undefined', 'the retired recall operation is not reachable through the read service');
  store.deleteWorldMemorySource('record-1', { reason: 'fixture removal' });
  const removed = await reader.record({ id: objectFor('record-1'), sourceId: 'record-1' });
  assert(!JSON.stringify(removed || {}).includes('phrase number 1.'), 'committed tombstones are respected');
  const cancellation = new AbortController();
  const cancelled = reader.record({ id: objectFor('record-2'), sourceId: 'record-2' }, cancellation.signal);
  const survivor = reader.record({ id: objectFor('record-3'), sourceId: 'record-3' });
  cancellation.abort(new DOMException('Fixture cancellation', 'AbortError'));
  await assert.rejects(cancelled, error => (error as Error).name === 'AbortError');
  assert(await survivor, 'cancelling an active read does not reject queued requests');
  reader.close();
  await assert.rejects(reader.record({ id: objectFor('record-4'), sourceId: 'record-4' }), /closed/);
} finally {
  reader.close(); store.close(); fs.rmSync(directory, { recursive: true, force: true });
  if (previous === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR; else process.env.GODS_EYE_WORLD_MEMORY_DIR = previous;
}
console.log('Record worker: exact decrypted record parity, tombstones, cancellation and close passed; recall operation retired.');
