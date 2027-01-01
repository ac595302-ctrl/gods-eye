import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A drop of many files (24 Dec 2026): every file is read in its turn. Before, the reader's own queue refused the rest and
// they failed one by one. SYNTHETIC files; the real reader; no model.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-intake-queue-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'), GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { AnalyticsIntakeService } = await import('../src/features/analytics/server/intakeService');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { intakeWorkerStats } = await import('../src/features/analytics/server/intakeWorker');
const service = new AnalyticsIntakeService({ run: async () => { throw new Error('no model here'); } } as never, new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB!));
const FILES = 40;
const ids = Array.from({ length: FILES }, (_, index) => service.create({ name: `port-${index}.csv`, text: `Org,Amount\nHarbor ${index},${index}\n` }).source.id as string);
const stopped = ids[FILES - 1]; service.cancel(stopped);
assert.equal(ids.slice(0, -1).filter(id => /Waiting for the files before it/.test(service.sources.get(id).progress || '')).length, FILES - 3, 'two are with the reader, one was stopped, the others wait and say so');
let most = 0;
for (let turn = 0; turn < 600; turn += 1) {
  most = Math.max(most, intakeWorkerStats().queued + Number(intakeWorkerStats().active));
  if (ids.slice(0, -1).every(id => !['extracting', 'queued', 'pending'].includes(service.sources.get(id).status)) ) break;
  await new Promise(resolve => setTimeout(resolve, 20));
}
assert.deepEqual([...new Set(ids.slice(0, -1).map(id => service.sources.get(id).status))].filter(status => status === 'failed'), [], 'no file is refused');
assert.ok(ids.slice(0, -1).every(id => service.sources.units(id).length === 1), 'each file has its own row');
for (const [index,id] of ids.slice(0,-1).entries()) {
  assert.deepEqual(service.sources.units(id)[0].values, [`Harbor ${index}`,String(index)], 'the worker returned this file’s own data');
}
assert.deepEqual(intakeWorkerStats(), {queued:0,queuedBytes:0,active:false,worker:false,retiring:false});
assert.ok(most <= 2, `at most two originals are loaded at once (${most})`);
assert.equal(service.sources.units(stopped).length, 0, 'the one that was stopped is not read');
console.log(`analyticsIntakeQueue: ${FILES - 1} files read in turn, at most ${most} loaded at once`);
fs.rmSync(root, { recursive: true, force: true });
process.exit(0);
