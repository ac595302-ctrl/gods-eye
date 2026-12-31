import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runDatasetWorker } from '../src/platform/datasets/server/datasetWorker';

test('a small file, whose bytes lie in Node\'s shared pool, is read, stays whole, and does not block the queue', async () => {
  const bytes = Buffer.from('Port,Calls\nNLRTM,41\nSGSIN,88\n'), before = bytes.toString();
  assert.ok(bytes.buffer.byteLength > bytes.byteLength, 'the fixture lies in the shared pool');
  const job = { operation: 'preview' as const, bytes, name: 'ports.csv', read: {}, sha256: 'a'.repeat(64) };
  const first = await runDatasetWorker(job);
  assert.equal(first.columns.length, 2);
  assert.equal(bytes.toString(), before);
  assert.equal((await runDatasetWorker(job)).columns.length, 2);
});
