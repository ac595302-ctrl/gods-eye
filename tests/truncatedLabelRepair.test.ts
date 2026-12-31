import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// F-072: the old sanitiser stored "Apple (AAPL)" as "Apple (AAPL"; 74 of 8,409 live records in
// the closed operator backup have an unbalanced label. Only a record's own retained article
// revision title may prove the full form. Plan, apply by hash, revert by receipt.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-label-repair-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'label-repair-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { planTruncatedLabelRepair: plan, applyTruncatedLabelRepair: apply, revertTruncatedLabelRepair: revert } = await import('../src/platform/memory/server/sources/truncatedLabelRepair');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite')) as any;
const db = store.db;
const revision = (key: string, title: string) => store.ingestCanonicalNewsObservation({ provider: 'fixture', producerId: 'fixture', externalId: key, url: `https://example.test/${key}`, title, summary: 'Synthetic summary.', publisher: 'Fixture Wire', publishedAt: '2026-10-30T00:00:00Z', topic: 'WORLD' }).revision;
const record = (key: string, label: string, metadata: Record<string, unknown> = {}) => {
  const object = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:' + key, kind: 'evidence', displayLabel: 'placeholder ' + key, metadata });
  db.prepare('UPDATE intel_world_memory_objects SET display_label=?,normalized_label=lower(?) WHERE id=?').run(label, label, object.id);
  return object.id;
};
const row = (id: string) => db.prepare('SELECT display_label,normalized_label,canonical_key,revision,metadata_json FROM intel_world_memory_objects WHERE id=?').get(id);
try {
  const repairable = record('apple', 'Apple (AAPL', { canonicalRevisionId: revision('apple', 'Apple (AAPL)').id });
  const nested = record('nested', 'Report [draft (final', { canonicalRevisionId: revision('nested', 'Report [draft (final)]').id });
  const noEvidence = record('none', 'Quarterly note (draft');
  const changedTitle = record('changed', 'Old headline (part', { canonicalRevisionId: revision('changed', 'Entirely new headline').id });
  const longerTitle = record('longer', 'Harbor (North', { canonicalRevisionId: revision('longer', 'Harbor (North) reopens after inspection').id });
  const publisherForm = record('same', 'Odd title (unclosed', { canonicalRevisionId: revision('same', 'Odd title (unclosed').id });
  const balanced = record('fine', 'Fine (balanced)', { canonicalRevisionId: revision('fine', 'Other title').id });

  const before = plan(db);
  assert.deepEqual(before.eligible.map((item: any) => [item.from, item.to]).sort(), [['Apple (AAPL', 'Apple (AAPL)'], ['Report [draft (final', 'Report [draft (final)]']]);
  const reasons = new Map(before.preserved.map((item: any) => [item.objectId, item.reason]));
  assert.match(String(reasons.get(noEvidence)), /No retained/);
  assert.match(String(reasons.get(changedTitle)), /differs by more/);
  assert.match(String(reasons.get(longerTitle)), /differs by more/, 'never completes a label beyond its closing brackets');
  assert.match(String(reasons.get(publisherForm)), /itself has this form/);
  assert.equal(reasons.has(balanced), false, 'a balanced label is not considered at all');
  assert.equal(row(repairable).display_label, 'Apple (AAPL', 'a plan writes nothing');

  assert.throws(() => apply(db, 'wrong-hash'), /changed since the reviewed plan/);
  const key = row(repairable).canonical_key, startRevision = row(repairable).revision;
  const receipt = apply(db, before.planHash, '2026-10-30T12:00:00.000Z');
  assert.equal(receipt.changed.length, 2);
  const repaired = row(repairable);
  assert.equal(repaired.display_label, 'Apple (AAPL)');
  assert.equal(repaired.normalized_label, 'apple (aapl)');
  assert.equal(repaired.canonical_key, key, 'identity is untouched');
  assert.equal(repaired.revision, startRevision + 1, 'readers see a new revision');
  assert.equal(JSON.parse(repaired.metadata_json).labelHistory[0].from, 'Apple (AAPL');
  assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_mutation_audit WHERE request_id=? AND action='label_repair'").get(receipt.receiptId).n, 2);
  assert.equal(plan(db).eligible.length, 0, 'idempotent: nothing left to repair');
  assert.equal(row(noEvidence).display_label, 'Quarterly note (draft', 'unproved labels are left alone');

  // Revert restores the exact prior label, but keeps a newer value.
  db.prepare('UPDATE intel_world_memory_objects SET display_label=? WHERE id=?').run('Operator renamed this', nested);
  const undone = revert(db, receipt.receiptId, '2026-10-30T13:00:00.000Z');
  assert.deepEqual(undone.changed.map((item: any) => item.objectId), [repairable]);
  assert.match(undone.skipped[0].reason, /newer value is kept/);
  assert.equal(row(repairable).display_label, 'Apple (AAPL');
  assert.equal(row(repairable).revision, startRevision + 2);
  assert.equal(row(nested).display_label, 'Operator renamed this');
  assert.match(revert(db, receipt.receiptId).skipped.find((item: any) => item.objectId === repairable)!.reason, /Already reverted/);
  console.log('Truncated labels are repaired only on retained-title evidence, by reviewed plan, reversibly.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
