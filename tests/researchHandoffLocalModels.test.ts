import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Owner, 3 Dec 2026: "local models only" must not stop the app's workflows. A handoff of notes or files (kept for local
// models by the app adapter's default) to Intel Search or a report failed with "unavailable for this model". Research now
// accepts a selection by the same rule as Memory reads: private (sensitive) local-only, restricted and prohibited stay out.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-research-handoff-local-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: dir, GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'), GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'world') });
const [{ IntelRuntimeStore }, { ResearchMemoryRetention }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'),
  import('../src/features/ask-ai/server/research/researchMemory'),
]);
const store = new IntelRuntimeStore(path.join(dir, 'workspace.sqlite'));
try {
  const record = (id: string, sensitivity: string, modelProcessing: string, grant: Record<string, unknown> = {}) => {
    const policy = { sensitivity, retention: 'indefinite', exportPolicy: 'restricted', modelProcessing, piiClassification: 'none', ...grant };
    const source = store.ingestWorldMemoryPacket({ id: `wm_rh_${id}`, title: `Harbor ${id}`, sourceApp: 'notepad', sourceKind: 'app_data', scopeKey: `rh:${id}`,
      text: `Harbor note ${id}`, sensitivity, metadata: { policyEnvelope: policy }, policy } as any, { materializeCanonical: false }).source;
    const object = store.upsertWorldMemoryObject({ canonicalKey: `rh:${id}`, kind: 'evidence', subtype: 'memo', displayLabel: `Harbor ${id}`, description: `Harbor note ${id}`, sensitivity } as any, { sourceId: source.id });
    return { objectId: object.id, expectedRevision: object.revision };
  };
  const note = record('note', 'internal', 'local_only');
  const open = record('open', 'internal', 'allowed');
  // Private records are granted to research, so only the model rule decides (a private record stays with its own app otherwise).
  const granted = { allowedApplications: ['notepad', 'intel-search', 'report-studio'] };
  const privateLocal = record('private-local', 'sensitive', 'local_only', granted);
  const privateOpen = record('private-open', 'sensitive', 'allowed', granted);
  const prohibited = record('prohibited', 'internal', 'prohibited');
  const research = new ResearchMemoryRetention(store);
  const accepts = (...records: Array<{ objectId: string; expectedRevision: number }>) => research.matchesSelection(records as any, 'intel-search');

  assert.equal(accepts(note), true, 'a note kept for local models goes to cloud research');
  assert.equal(accepts(open), true);
  assert.equal(accepts(note, open), true);
  assert.equal(accepts(privateOpen), true, 'a granted private record models may read');
  assert.equal(accepts(privateLocal), false, 'a private note kept for local models stays local');
  assert.equal(accepts(prohibited), false, 'a prohibited record stays out');
  assert.equal(accepts(privateOpen, note), true, 'mixed: a private record models may read and an internal local one, decided one by one');
  assert.equal(accepts(privateOpen, note, privateLocal), false, 'one private local record keeps the selection out');
  assert.equal(research.matchesSelection([note] as any, 'report-studio'), true, 'reports alike');
  assert.equal(accepts({ ...note, expectedRevision: note.expectedRevision + 7 }), false, 'a changed record is still refused');
} finally {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('Research accepts handed-off notes and files kept for local models; private local, prohibited and stale records stay out.');
