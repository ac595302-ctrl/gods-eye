import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// F-018: the Library capture route answers HTTP 200 {skipped:true} for a withdrawn record or a
// stale browser copy, and the migration counted and cached both as retained. Skips now name
// their reason and are counted apart. A large file whose original bytes are in Originals Trash
// (409) no longer aborts the whole migration.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-library-skips-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'), GODS_EYE_WORLD_MEMORY_KEY: 'library-skips-disposable-world-memory-key' });
const values = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, String(v)), removeItem: (k: string) => void values.delete(k), clear: () => values.clear(), key: () => null, get length() { return values.size; } } });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const { useAppStore } = await import('../src/store/useAppStore');
const { migrateSavedFiles } = await import('../src/features/unified-files/ui/libraryMigration');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite')) as any;
const packet = (id: string, timestamp: number) => ({ id: 'wm_app_data_files_' + id, title: 'Saved ' + id, sourceApp: 'files', sourceKind: 'app_data' as const, scopeKey: 'retained-file:' + id, sensitivity: 'internal' as const,
  text: JSON.stringify({ content: { name: 'Saved ' + id, data: { text: 'Body ' + id } } }), metadata: { appDataId: id, timestamp } });
try {
  // Server: each skip names its reason.
  store.retainLibraryCapture(createWorldMemoryIngressEnvelope(packet('withdrawn', 1)));
  store.deleteWorldMemorySource('wm_app_data_files_withdrawn');
  assert.deepEqual(store.retainLibraryCapture(createWorldMemoryIngressEnvelope(packet('withdrawn', 2))), { skipped: true, reason: 'withdrawn' });
  store.retainLibraryCapture(createWorldMemoryIngressEnvelope(packet('newer', 5)));
  assert.deepEqual(store.retainLibraryCapture(createWorldMemoryIngressEnvelope(packet('newer', 4))), { skipped: true, reason: 'newer-revision' });

  // Client: the store's real answers, routed through a fetch stub.
  const calls: string[] = [];
  Object.assign(globalThis, { fetch: async (url: string, init: any) => {
    calls.push(url.split('?')[0]);
    if (url.startsWith('/api/workspace/originals')) return new Response(JSON.stringify({ error: 'These bytes are in Originals Trash.' }), { status: 409 });
    return new Response(JSON.stringify(store.retainLibraryCapture(JSON.parse(init.body))), { status: 200 });
  } });
  const file = (id: string, timestamp: number, body = 'Body ' + id) => ({ id, type: 'note', timestamp, content: { name: 'Saved ' + id, data: { text: body } } });
  useAppStore.setState((state: any) => ({ storage: { ...state.storage, files: [file('withdrawn', 2), file('newer', 4), file('large', 6, 'x'.repeat(300_000)), file('fresh', 7)] } }));
  const first = await migrateSavedFiles(new AbortController().signal);
  assert.deepEqual(first, { retained: 1, withdrawn: 2, stale: 1, workingState: 0, omitted: 0 }, 'only the fresh file counts as retained; the trashed large file does not stop the others');
  assert.ok(store.getWorldMemorySourceById('wm_app_data_files_fresh'), 'the file after the trashed one is retained');
  assert.ok(store.getWorldMemorySourceById('wm_app_data_files_withdrawn').deletedAt, 'a withdrawn record stays withdrawn');
  const posted = calls.length;
  assert.deepEqual(await migrateSavedFiles(new AbortController().signal), first, 'acknowledged outcomes keep their meaning');
  assert.equal(calls.length, posted, 'and are not re-posted in the same session');
  console.log('Library migration counts withdrawn and stale skips apart from retained files and continues past trashed originals.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
