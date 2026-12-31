import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEmbeddingModelWorker } from '../src/platform/memory/server/embedding/embeddingModelWorker';
import { EMBEDDINGGEMMA_2_CONTRACT } from '../src/platform/memory/server/embedding/embeddingSpace';

// B5: background indexing runs in chunks, so a search that arrives mid-job is answered before the job ends,
// and the job's vectors still come back complete and in input order.
const root = await mkdtemp(path.join(os.tmpdir(), 'godseye-embedding-chunking-'));
await writeFile(path.join(root, 'fixture.cjs'), `process.on('message',job=>setTimeout(()=>process.send({id:job.id,vectors:job.inputs.map(input=>new Float32Array([Number(String(input.text).split('-')[1]??-1),job.inputs.length]))}),40));`);
const provider = createEmbeddingModelWorker({ cacheDir: root, allowDownload: false, contract: EMBEDDINGGEMMA_2_CONTRACT, idleMs: 60_000,
  workerFactory: () => fork(path.join(root, 'fixture.cjs'), [], { execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }) });
try {
  const docs = Array.from({ length: 14 }, (_, index) => ({ modality: 'text' as const, role: 'document' as const, text: `doc-${index}` }));
  const order: string[] = [];
  const background = provider.embed(docs, undefined, { priority: 'background' }).then((vectors) => { order.push('background'); return vectors; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const search = provider.embed([{ modality: 'text', role: 'query', text: 'search' }], undefined, { priority: 'interactive' }).then((vectors) => { order.push('search'); return vectors; });
  const [vectors] = await Promise.all([background, search]);
  assert.deepEqual(order, ['search', 'background'], 'a search arriving mid-job is answered before the job finishes');
  assert.deepEqual(vectors.map((vector) => vector[0]), docs.map((_, index) => index), 'background vectors are complete and in input order');
  assert.ok(vectors.every((vector) => vector[1] <= 6), 'background inputs are sent in chunks of at most six');
  const single = await provider.embed(docs.slice(0, 3), undefined, { priority: 'interactive' });
  assert.equal(single[0][1], 3, 'interactive requests are sent whole');
} finally {
  await provider.dispose?.();
  await rm(root, { recursive: true, force: true });
}
console.log('Embedding chunking tests passed.');
