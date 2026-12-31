import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Live dataset store and revisions (F-407 Phase A). SYNTHETIC port files in a temporary workspace; the worker runs for
// real. Expected counts are worked out by hand from the files below.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-live-datasets-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-live-dataset-test-key';

const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');

const csv = (rows: string[]) => Buffer.from(rows.join('\n') + '\n', 'utf8');
const header = 'Port code,Date,Calls,Operator,Volume (t)';
const v1 = csv([header, 'NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,39,Synthetic Terminals,1150', 'SGSIN,2026-12-01,88,Example Port Group,3400', 'SGSIN,2026-12-02,90,Example Port Group,3500']);

try {
  const store = liveDatasets();
  const ingest = new LiveDatasetIngest(store);
  const events: string[] = [];
  store.subscribe(event => events.push(`${event.kind}:${event.revision ?? ''}`));

  const staged = await ingest.stage(v1, 'ports.csv', 'text/csv');
  const preview = await ingest.preview({ original: staged.sha256 });
  assert.equal(preview.totalRows, 4);
  assert.deepEqual(preview.keys[0].columns, ['c1', 'c2']);
  const columns = preview.columns.map(column => ({ ...column, confirmed: true }));
  const created = await ingest.create({ name: 'Port calls (synthetic)', original: staged.sha256, read: preview.read, transaction: 'snapshot', columns, key: ['c1', 'c2'], source: { kind: 'upload' }, checks: [], sensitivity: 'normal' }).work;
  const id = created.dataset.id;
  assert.equal(created.revision?.status, 'accepted');
  assert.equal(created.revision?.rows, 4);
  assert.equal(created.dataset.acceptedRevision, 1);
  const page1 = store.rowsPage(id, 1, 0, 100);
  assert.equal(page1.rows.length, 4);
  assert.equal(page1.rows[0].values.c3, 41);
  assert.equal(page1.rows[0].key, 'NLRTM\u001f2026-12-01');

  // Rows are sealed: the key and values are not in the database file as text.
  const raw = getWorkspaceDb().prepare('SELECT cipher FROM live_dataset_rows LIMIT 1').get() as { cipher: Buffer };
  assert.ok(!raw.cipher.toString('latin1').includes('NLRTM'));

  // Revision 2: Rotterdam 12-02 changed, Singapore 12-01 gone, Rotterdam 12-03 added.
  const v2 = csv([header, 'NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,12,Synthetic Terminals,380', 'SGSIN,2026-12-02,90,Example Port Group,3500', 'NLRTM,2026-12-03,40,Synthetic Terminals,1190']);
  const s2 = await ingest.stage(v2, 'ports.csv', 'text/csv');
  const r2 = await ingest.revise(id, s2.sha256, { actor: 'source', observedAt: '2026-12-07T10:00:00.000Z', background: true });
  assert.equal(r2.revision?.status, 'accepted');
  assert.deepEqual({ added: r2.revision!.diff.added, removed: r2.revision!.diff.removed, changed: r2.revision!.diff.changed, unchanged: r2.revision!.diff.unchanged }, { added: 1, removed: 1, changed: 1, unchanged: 2 });
  assert.equal(r2.revision?.rows, 4);
  assert.equal(r2.revision?.examples.length, 3);
  const changed = r2.revision!.examples.find(example => example.kind === 'changed')!;
  assert.equal(changed.before?.c3, 39);
  assert.equal(changed.after?.c3, 12);

  // Time travel: revision 1 still reads its own rows; revision 2 reads the new ones.
  assert.deepEqual(store.rowsPage(id, 1, 0, 100).rows.map(row => row.values.c3).sort(), [39, 41, 88, 90]);
  assert.deepEqual(store.rowsPage(id, 2, 0, 100).rows.map(row => row.values.c3).sort(), [12, 40, 41, 90]);
  assert.equal(store.rowsPage(id, 2, 0, 100).rows.find(row => row.values.c3 === 41)?.since, 1, 'an unchanged row keeps its first revision');

  // The same file again is not a revision.
  const again = await ingest.revise(id, s2.sha256, { actor: 'source', observedAt: '2026-12-07T11:00:00.000Z', background: true });
  assert.equal(again.unchanged, true);
  assert.equal(store.get(id).latestRevision, 2);

  // A consumer uses Calls. A file without Calls is held; nothing a consumer reads changes.
  store.bind(id, { consumer: { feature: 'report-studio', id: 'report-1', label: 'Weekly port brief' }, mode: 'latest', columns: ['c3'] });
  const v3 = csv(['Port code,Date,Operator,Volume (t)', 'NLRTM,2026-12-01,Synthetic Terminals,1200']);
  const s3 = await ingest.stage(v3, 'ports.csv', 'text/csv');
  const r3 = await ingest.revise(id, s3.sha256, { actor: 'source', observedAt: '2026-12-07T12:00:00.000Z', background: true });
  assert.equal(r3.revision?.status, 'held');
  assert.ok(r3.revision!.heldReasons.some(reason => reason.includes('“Calls” is missing and something uses it')), r3.revision!.heldReasons.join(' | '));
  assert.equal(store.get(id).acceptedRevision, 2);
  assert.equal(store.list()[0].held, 1);
  const rejected = await ingest.decide(id, 3, { decision: 'reject', note: 'Wrong export' });
  assert.equal(rejected.revision?.status, 'rejected');
  assert.equal(store.get(id).acceptedRevision, 2);

  // A renamed bound header is held as removed + added; accepting with the rename continues the same column.
  const v4 = csv(['Port code,Date,Vessel calls,Operator,Volume (t)', 'NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,12,Synthetic Terminals,380', 'SGSIN,2026-12-02,91,Example Port Group,3500', 'NLRTM,2026-12-03,40,Synthetic Terminals,1190']);
  const s4 = await ingest.stage(v4, 'ports.csv', 'text/csv');
  const r4 = await ingest.revise(id, s4.sha256, { actor: 'source', observedAt: '2026-12-07T13:00:00.000Z', background: true });
  assert.equal(r4.revision?.status, 'held');
  assert.equal(r4.revision?.revision, 4);
  const accepted = await ingest.decide(id, 4, { decision: 'accept', renames: { c3: 'Vessel calls' } });
  assert.equal(accepted.revision?.status, 'accepted');
  assert.equal(accepted.dataset.acceptedRevision, 4);
  assert.equal(accepted.dataset.columns.length, 5, 'no column was added for the renamed header');
  assert.equal(accepted.dataset.columns.find(column => column.id === 'c3')?.sourceHeader, 'Vessel calls');
  assert.equal(accepted.revision?.diff.changed, 1, 'Singapore 12-02 went from 90 to 91');
  assert.equal(accepted.dataset.schemaVersion, 2);

  // A failed hold check holds; a type change is held and accepting it re-types the column.
  const checked = await ingest.update(id, { checks: [{ id: 'k1', kind: 'range', column: 'c3', min: 20, severity: 'hold' }] });
  assert.equal(checked.dataset.checks.length, 1);
  const v5 = csv(['Port code,Date,Vessel calls,Operator,Volume (t)', 'NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,8,Synthetic Terminals,380']);
  const r5 = await ingest.revise(id, (await ingest.stage(v5, 'ports.csv', 'text/csv')).sha256, { actor: 'source', observedAt: '2026-12-07T14:00:00.000Z', background: true });
  assert.equal(r5.revision?.status, 'held');
  assert.ok(r5.revision!.heldReasons.some(reason => reason.startsWith('Check failed: Calls at least 20'), 'the column keeps its name after the source header was renamed'));
  // A newer passing file supersedes the held one.
  const v6 = csv(['Port code,Date,Vessel calls,Operator,Volume (t)', 'NLRTM,2026-12-01,41,Synthetic Terminals,1200', 'NLRTM,2026-12-02,30,Synthetic Terminals,380', 'SGSIN,2026-12-02,91,Example Port Group,3500', 'NLRTM,2026-12-03,40,Synthetic Terminals,1190']);
  const r6 = await ingest.revise(id, (await ingest.stage(v6, 'ports.csv', 'text/csv')).sha256, { actor: 'source', observedAt: '2026-12-07T15:00:00.000Z', background: true });
  assert.equal(r6.revision?.status, 'accepted');
  assert.equal(store.revision(id, 5)?.status, 'superseded');

  // An interrupted save is undone at the next start.
  const writing = { ...store.revision(id, 6)!, revision: 7, status: 'writing' as const };
  store.putRevision(writing);
  store.writeRows(id, 7, [], [store.rowsPage(id, 6, 0, 1).rows.length ? (getWorkspaceDb().prepare('SELECT id FROM live_dataset_rows WHERE dataset_id=? AND valid_to IS NULL LIMIT 1').get(id) as { id: number }).id : 0]);
  assert.equal(store.recoverInterrupted().length, 1);
  assert.equal(store.revision(id, 7)?.status, 'rejected');
  assert.equal((getWorkspaceDb().prepare('SELECT COUNT(*) AS n FROM live_dataset_rows WHERE dataset_id=? AND valid_to=7').get(id) as { n: number }).n, 0);
  assert.equal(store.rowsPage(id, 6, 0, 100).rows.length, 4);

  // Events in order, for replay.
  assert.deepEqual(events, ['dataset-created:', 'revision-accepted:1', 'revision-accepted:2', 'revision-held:3', 'revision-rejected:3', 'revision-held:4', 'revision-accepted:4', 'dataset-updated:', 'revision-held:5', 'revision-accepted:6']);
  assert.equal(store.eventsAfter(store.latestEventSeq() - 2).length, 2);

  // Originals: kept for the newest revisions; a withdrawn dataset takes no new files.
  assert.equal(store.revision(id, 1)?.originalKept, true);
  assert.ok(store.originalsUsage().storedBytes < store.originalsUsage().bytes + 200, 'originals are stored compressed');
  ingest.withdraw(id);
  await assert.rejects(ingest.revise(id, s2.sha256, { actor: 'source', observedAt: '2026-12-07T16:00:00.000Z', background: true }), /withdrawn/);

  console.log('live dataset store: sealed rows, revisions by key, time travel, same-file skip, holds (bound column, check), rename accept, supersede, interrupted save, events, originals');
} finally {
  getWorkspaceDb().close();
  fs.rmSync(dir, { recursive: true, force: true });
}
