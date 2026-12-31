import assert from 'node:assert/strict';
import { runDatasetWorker } from '../src/platform/datasets/server/datasetWorker';

/** A small file can lie in Node's shared pool, and that memory cannot be handed to a worker. The reader copies it first, so
 * the file is read, and the caller's own bytes stay as they were. */
const text = 'Date,Port,Calls\n2026-12-01,Rotterdam,41\n2026-12-02,Rotterdam,38\n';
const bytes = Buffer.from(text, 'utf8');
assert.ok(bytes.buffer.byteLength > bytes.byteLength, 'the test needs a Buffer in the shared pool');
const preview = await runDatasetWorker({ operation: 'preview', bytes, name: 'ports.csv', read: {}, sha256: 'a'.repeat(64) });
assert.deepEqual(preview.columns.map(column => column.name), ['Date', 'Port', 'Calls']);
assert.equal(bytes.toString('utf8'), text, 'the bytes of the caller are not taken away');
console.log('datasetWorkerBytes passed');
