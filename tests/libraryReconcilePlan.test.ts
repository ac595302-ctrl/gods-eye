import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Opening Unified Files ran these scans on the main thread: 1.6-10 s on the operator's data, with
// every other request waiting. The scans are now a read-only plan for the read worker, and applying
// one only writes what it names.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-reconcile-plan-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'), GODS_EYE_WORLD_MEMORY_KEY: 'reconcile-plan-disposable-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite')) as any;
try {
  const empty = store.planLibraryReconcile();
  assert.deepEqual([empty.originals.length, empty.rows.length, empty.captureRows.length], [0, 0, 0], 'nothing pending on an empty store');
  const nothing = store.reconcileLibrarySources(20, empty);
  assert.deepEqual([nothing.objects.length, nothing.hasMore], [0, false]);
  assert.equal(nothing.sourceOnly, empty.sourceOnly, 'coverage comes from the plan, so applying it runs no scan');

  store.ingestWorldMemoryPacket({ id: 'wm_app_data_files_pending', title: 'Saved pending file', sourceApp: 'files', sourceKind: 'app_data', scopeKey: 'retained-file:pending', sensitivity: 'internal', text: JSON.stringify({ content: { name: 'Saved pending file', data: { text: 'Body' } } }), metadata: { appDataId: 'pending', timestamp: 1 } }, { materializeCanonical: false });
  const plan = store.planLibraryReconcile();
  assert.deepEqual(plan.rows.map((row: any) => row.id), ['wm_app_data_files_pending'], 'the plan names the pending source');
  assert.equal(store.db.prepare('SELECT count(*) n FROM intel_world_memory_object_sources WHERE source_id=?').get('wm_app_data_files_pending').n, 0, 'planning writes nothing');
  const applied = store.reconcileLibrarySources(20, plan);
  assert.equal(applied.objects.length, 1, 'applying the plan projects it');
  assert.equal(store.planLibraryReconcile().rows.length, 0, 'and it is not pending again');
  assert.equal(store.reconcileLibrarySources().objects.length, 0, 'the plain call still works and has nothing left');
  console.log('Library reconcile plans read-only, applies only what the plan names, and reuses its coverage.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
