import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// What a saved record says is its text in Memory: research, search and the record view read it.
const root = await mkdtemp(path.join(os.tmpdir(), 'godseye-record-text-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { appRecordText } = await import('../src/platform/memory/server/sources/appRecordText');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const { planAppMemoryWrite } = await import('../src/platform/memory/adapter/appDataAdapter');

const prediction = { content: { title: 'x', data: { kind: 'prediction', status: 'committed', question: { text: 'Will the bridge open in May?', horizon: '2027-05-31T23:59:59.000Z', outcomes: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] },
  outcome: 'no', probabilities: { yes: 0.2, no: 0.8 }, band: 'medium', model: 'test', cutoff: '2026-12-01T00:00:00.000Z', argument: 'The contractor reported a delay [wm_source_1]. A date was set [wm_source_2].' } } };
assert.equal(appRecordText('prediction', prediction), 'Question: Will the bridge open in May? Predicted: No (Yes 20%, No 80%). Settles by 2027-05-31, evidence to 2026-12-01, medium band, test. The contractor reported a delay. A date was set. A model claim, not reviewed and not a finding.');
assert.equal(appRecordText('note', { content: { title: 'Harbour', body: 'Crane 4 may fail.', attachments: [] } }), 'Crane 4 may fail.');
assert.match(appRecordText('recommendation', { content: { data: { action: 'verify_claim', rationale: 'Confirm the date [P1]', expectedEffect: 'A confirmed date', risk: 'Low', status: 'proposed', tripwires: [] } } }), /^verify claim\. Confirm the date\. Expected effect: A confirmed date\. Risk: Low\. Status: proposed\.$/);
assert.match(appRecordText('evidence_bundle', { content: { title: 'x', cutoff: '2026-12-01T00:00:00Z', question: 'Will it open?', subjects: [{ displayLabel: 'Bridge' }], members: [{}, {}], exclusions: [] } }), /about Bridge\. Question: Will it open\? 2 sources, 0 left out\./);
assert.match(appRecordText('report', { content: { name: 'R', data: { question: 'What now?', answer: '# Overview\nIt is late.' } } }), /It is late/);
assert.equal(appRecordText('app_snapshot', { content: { layout: { x: 1, id: 'abc' }, symbols: ['NVDA'] } }), '', 'ids and numbers are not text');
assert.ok(appRecordText('note', { content: { body: 'x'.repeat(50_000) } }).length <= 12_000);
// A live dataset says where its versions come from: a sheet's table, or a filer's SEC company facts (not "upload").
assert.match(appRecordText('live_dataset', { content: { data: { name: 'Calls', rows: 3, revision: 2, source: { kind: 'sheet', document: 'd1', table: 'Visits', sheet: 'Port book' } } } }), /3 rows at revision 2, kept up to date from the table Visits in the sheet Port book\./);
assert.match(appRecordText('live_dataset', { content: { data: { name: 'Facts', rows: 40, revision: 1, source: { kind: 'filings', cik: '0000320193', filer: 'Example Corp' } } } }), /40 rows at revision 1, read from the SEC company facts of Example Corp\./);

const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
try {
  const save = (body: string, timestamp: number) => {
    const plan = planAppMemoryWrite('notepad-notes', { id: 'n1', type: 'notepad-note', timestamp, content: { title: 'Harbour', kind: 'note', body, tags: [], attachments: [] } }, { memory: { record: 'note' } });
    if (plan.mode !== 'retained') throw Error('No packet');
    return store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as { objectId?: string };
  };
  const id = save('Crane 4 may fail the load test.', 1).objectId!;
  assert.equal(store.getWorldMemoryObject(id)!.description, 'Crane 4 may fail the load test.');
  save('Crane 4 passed.', 2);
  assert.equal(store.getWorldMemoryObject(id)!.description, 'Crane 4 passed.', 'an edit replaces the text');
  // A record from before has its text filled once, at a quiet pass, and stays the same record.
  (store as any).db.prepare("UPDATE intel_world_memory_objects SET description='' WHERE id=?").run(id);
  (store as any).db.prepare("UPDATE intel_world_memory_staging_batches SET idempotency_key='before:'||id WHERE producer_id='library-source-project'").run();
  assert.equal(store.giveEarlierRecordsText(20), 1);
  assert.equal(store.getWorldMemoryObject(id)!.description, 'Crane 4 passed.');
  assert.equal(store.giveEarlierRecordsText(20), 0);
  assert.equal(store.listWorldMemoryObjects({ query: 'passed', limit: 5, policyProfile: 'operator-catalog' } as any).objects[0]?.id, id, 'and it is found by what it says');
} finally { store.close(); await rm(root, { recursive: true, force: true }); }
console.log('Saved records have readable text: notes, predictions, recommendations, packs, reports, earlier records.');
