import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Live datasets in Unified Memory (F-407 Phase A): one record per dataset, revised per accepted revision, readable
// text for search, withdrawn with the dataset, and the operator's Memory switch honoured. SYNTHETIC data; real stores.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-memory-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-memory-key';

const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { createDatasetMemory } = await import('../src/platform/datasets/server/datasetMemory');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');

const memory = new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB);
try {
  const store = liveDatasets(), ingest = new LiveDatasetIngest(store);
  let refused: string | null = null;
  const writer = createDatasetMemory({ store: () => store, memory: () => memory, refusal: () => refused, modelsMayRead: () => false });
  const v1 = Buffer.from('Port code,Date,Calls,Volume (t)\nNLRTM,2026-12-01,41,1200\nSGSIN,2026-12-01,88,3400\nNLRTM,2026-12-02,39,1150\n');
  const staged = await ingest.stage(v1, 'ports.csv', 'text/csv');
  const preview = await ingest.preview({ original: staged.sha256 });
  const { dataset } = ingest.create({ name: 'Port calls (synthetic)', description: 'Daily vessel calls at two ports.', original: staged.sha256, read: preview.read, transaction: 'snapshot', columns: preview.columns.map(column => ({ ...column, confirmed: true })), key: ['c1', 'c2'], source: { kind: 'upload' }, checks: [], sensitivity: 'normal' });
  await new Promise(resolve => setTimeout(resolve, 0));
  for (let wait = 0; wait < 200 && !store.get(dataset.id).acceptedRevision; wait++) await new Promise(resolve => setTimeout(resolve, 20));
  writer.flushNow();
  const link = store.memoryLink(dataset.id)!;
  assert.ok(link?.objectId, 'the dataset has one Memory record');
  assert.equal(memory.readMemoryRecord({ id: link.objectId! })?.object.id, link.objectId, 'the canonical reader finds it');
  const object = memory.getWorldMemoryObject(link.objectId!) as { displayLabel: string; description: string; kind: string; metadata?: Record<string, unknown> };
  assert.equal(object.kind, 'dataset');
  assert.equal(object.metadata?.recordType, 'live_dataset');
  assert.equal(object.displayLabel, 'Port calls (synthetic)');
  assert.match(object.description, /Live dataset: Port calls \(synthetic\)\./);
  assert.match(object.description, /3 rows at revision 1, updated by upload\./);
  assert.match(object.description, /Each row is identified by Port code \+ Date\./);
  assert.match(object.description, /Date from 2026-12-01 to 2026-12-02\./);
  assert.match(object.description, /Calls \(Number\)/);
  assert.match(object.description, /Volume \(t\) \(Number\);|Volume \(t\) \(Number\)\./, 'a unit the name shows is not said twice');

  // A new accepted revision revises the same record.
  const s2 = await ingest.stage(Buffer.from('Port code,Date,Calls,Volume (t)\nNLRTM,2026-12-01,41,1200\nSGSIN,2026-12-01,90,3400\n'), 'ports.csv', 'text/csv');
  await ingest.revise(dataset.id, s2.sha256, { actor: 'source', observedAt: new Date().toISOString(), background: true });
  writer.flushNow();
  const link2 = store.memoryLink(dataset.id)!;
  assert.equal(link2.objectId, link.objectId, 'the same record, a new revision');
  assert.equal(link2.revision, 2);
  assert.ok(link2.sourceRevision > link.sourceRevision);
  assert.match((memory.getWorldMemoryObject(link.objectId!) as { description: string }).description, /2 rows at revision 2/);
  assert.match((memory.getWorldMemoryObject(link.objectId!) as { description: string }).description, /Latest change: 0 added, 1 changed, 1 removed\./);

  // The operator's Memory switch stops new writes; the dataset keeps working.
  refused = 'Saving to Memory is off for Analytics.';
  const s3 = await ingest.stage(Buffer.from('Port code,Date,Calls,Volume (t)\nNLRTM,2026-12-01,42,1200\n'), 'ports.csv', 'text/csv');
  await ingest.revise(dataset.id, s3.sha256, { actor: 'source', observedAt: new Date().toISOString(), background: true });
  writer.flushNow();
  assert.equal(store.memoryLink(dataset.id)!.revision, 2);
  assert.equal(store.get(dataset.id).acceptedRevision, 3);
  // Switched on again: the catch-up at start brings the record to the accepted revision.
  refused = null;
  writer.catchUp(); writer.flushNow();
  assert.equal(store.memoryLink(dataset.id)!.revision, 3);

  // An append file: the record describes the whole dataset (old and new rows), not only the new file.
  const a1 = await ingest.stage(Buffer.from('Port code,Date,Calls\nDEHAM,2026-12-01,12\nDEHAM,2026-12-02,14\n'), 'hamburg.csv', 'text/csv');
  const aPreview = await ingest.preview({ original: a1.sha256 });
  const appended = await ingest.create({ name: 'Hamburg calls (synthetic)', original: a1.sha256, read: aPreview.read, transaction: 'append', columns: aPreview.columns.map(column => ({ ...column, confirmed: true })), key: ['c1', 'c2'], source: { kind: 'upload' }, checks: [], sensitivity: 'normal' }).work;
  const a2 = await ingest.stage(Buffer.from('Port code,Date,Calls\nDEHAM,2026-12-05,15\n'), 'hamburg.csv', 'text/csv');
  const a2r = await ingest.revise(appended.dataset.id, a2.sha256, { actor: 'source', observedAt: new Date().toISOString(), background: true });
  assert.equal(a2r.revision?.rows, 3);
  writer.flushNow();
  const appendedText = (memory.getWorldMemoryObject(store.memoryLink(appended.dataset.id)!.objectId!) as { description: string }).description;
  assert.match(appendedText, /3 rows at revision 2/);
  assert.match(appendedText, /Date from 2026-12-01 to 2026-12-05\./, appendedText);

  // Withdrawing the dataset withdraws its record.
  ingest.withdraw(dataset.id);
  writer.flushNow();
  assert.equal(memory.readMemoryRecord({ id: link.objectId! }), null, 'a withdrawn dataset is not readable in Memory');
  // A late write (an update event after the withdrawal) does not bring the record back.
  writer.queue(dataset.id); writer.flushNow();
  assert.equal(memory.readMemoryRecord({ id: link.objectId! }), null);
  writer.stop();
  console.log('live dataset Memory: one record, readable text, revised per revision, Memory switch honoured and caught up, withdrawn with the dataset');
} finally {
  memory.close();
  getWorkspaceDb().close();
  fs.rmSync(dir, { recursive: true, force: true });
}
