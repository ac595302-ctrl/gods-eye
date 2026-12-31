import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// F-014: the Library migration built its own packet with sensitivity 'internal' and a fixed
// policy, so a restricted saved file (for example a biometric report) was retained as internal.
// It now takes sensitivity, policy and intent from the same adapter as live saves; the final
// server-side source policy is checked here.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-library-policy-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'), GODS_EYE_WORLD_MEMORY_KEY: 'library-policy-disposable-world-memory-key' });
const values = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, String(v)), removeItem: (k: string) => void values.delete(k), clear: () => values.clear(), key: () => null, get length() { return values.size; } } });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { useAppStore } = await import('../src/store/useAppStore');
const { migrateSavedFiles } = await import('../src/features/unified-files/ui/libraryMigration');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite')) as any;
const policyOf = (id: string) => { const source = store.getWorldMemorySourceById('wm_app_data_files_' + id); return source && { sensitivity: source.sensitivity, ...source.metadata.policyEnvelope }; };
try {
  let originals = 0;
  const sent:Record<string,string>={};
  Object.assign(globalThis, { fetch: async (url: string, init: any) => {
    if (url.startsWith('/api/workspace/originals')) { originals++; return new Response(JSON.stringify({ original: { id: 'synthetic-original-' + originals } }), { status: 200 }); }
    sent[JSON.parse(init.body).packet.id]=init.body;
    return new Response(JSON.stringify(store.retainLibraryCapture(JSON.parse(init.body))), { status: 200 });
  } });
  const file = (id: string, extra: Record<string, unknown> = {}, body = 'Synthetic body ' + id) => ({ id, type: 'note', timestamp: 1, content: { name: 'Saved ' + id, data: { text: body } }, ...extra });
  useAppStore.setState((state: any) => ({ storage: { ...state.storage, files: [
    file('plain'),
    file('scoped',{content:{name:'Allowed title',data:{text:'Selected text',secret:'Never migrate this',originalId:'never-attach'}},
      memoryContract:{fields:['content.data.text'],titleFields:['content.name']}}),
    file('hidden-title',{content:{name:'Omitted private name',data:{text:'Known field'}},
      memoryContract:{fields:['content.data.text']}}),
    file('mid-restricted',{memoryContract:{sensitivity:'restricted'}},'y'.repeat(510_000)),
    file('oversize-attached',{content:{originalIds:['first','second'],data:{text:'p'.repeat(1_100_000)}}}),
    file('large-scoped',{memoryContract:{fields:['content.data.text'],policy:{allowedApplications:['files']}}},'p'.repeat(260_000)),
    file('restricted-report', { memoryContract: { sensitivity: 'restricted' } }),
    file('declared-sensitive', { content: { name: 'Saved declared', sensitivity: 'sensitive', data: { text: 'Synthetic sensitive body' } } }),
    file('explicit-cloud', { memoryContract: { policy: { modelProcessing: 'allowed' } } }),
    file('working', { memoryContract: { intent: 'working-state' } }),
    file('large-restricted', { memoryContract: { sensitivity: 'restricted' } }, 'x'.repeat(1_100_000)),
  ] } }));
  const result = await migrateSavedFiles(new AbortController().signal);
  assert.equal(result.workingState, 1, 'working state is not migrated');
  assert.equal(store.getWorldMemorySourceById('wm_app_data_files_working'), null);

  const plain = policyOf('plain');
  assert.equal(plain.sensitivity, 'internal'); assert.equal(plain.modelProcessing, 'local_only', 'the F-066 default is unchanged');
  for (const id of ['restricted-report']) {
    const restricted = policyOf(id);
    assert.equal(restricted.sensitivity, 'restricted', `${id} stays restricted`);
    assert.equal(restricted.modelProcessing, 'prohibited'); assert.equal(restricted.exportPolicy, 'prohibited');
  }
  assert.equal(originals,0,'no unprotected copy of restricted bodies or selected fields');
  assert.equal(result.omitted,2);
  assert.equal(policyOf('mid-restricted').sensitivity,'restricted');
  assert.deepEqual(policyOf('large-scoped').allowedApplications,['files']);
  assert.ok(sent['wm_app_data_files_large-scoped'].includes('p'.repeat(260_000)));
  assert.doesNotMatch(sent['wm_app_data_files_hidden-title'],/Omitted private/);
  for(const id of ['large-restricted','oversize-attached'])assert.equal(store.getWorldMemorySourceById('wm_app_data_files_'+id),null);
  assert.match(sent.wm_app_data_files_scoped,/Selected text/);
  assert.doesNotMatch(sent.wm_app_data_files_scoped,/Never migrate this|never-attach/);
  assert.equal(policyOf('declared-sensitive').sensitivity, 'sensitive', 'a payload declaration raises sensitivity');
  assert.equal(policyOf('explicit-cloud').modelProcessing, 'allowed', 'an explicit per-file choice is kept');
  for (const id of ['restricted-report'])
    assert.equal(store.listWorldMemoryObjects({ query: 'Saved', limit: 50, includeTotal: false, policyProfile: 'investigative', modelUse: 'local' }).objects.some((o: any) => o.metadata?.appDataId === id), false, `${id} never enters model context`);
  const update=(files:unknown[])=>useAppStore.setState((state:any)=>({storage:{...state.storage,files}}) as any);
  const migrate=()=>migrateSavedFiles(new AbortController().signal);
  // The restricted title is absent on *both* the legacy and the normal route.
  update([file('one-conflict'),file('after')]);
  const send=globalThis.fetch;
  globalThis.fetch=async (url,init)=>String(init?.body).includes('one-conflict')?new Response('{}',{status:409}):send(url,init);
  assert.equal((await migrate()).retained,1);
  assert.ok(store.getWorldMemorySourceById('wm_app_data_files_after'));
  update([file('retry')]);
  for(const answer of ['','{}','{"skipped":true,"reason":"unknown"}','{"result":{"source":{}}}']){
    globalThis.fetch=async()=>new Response(answer,{status:200});
    await assert.rejects(migrate(),/could not confirm/);
  }
  globalThis.fetch=send;
  assert.equal((await migrate()).retained,1);
  update([...Array.from({length:400},(_,i)=>file('session-'+i,{type:'session'})),file('end-of-list')]);
  assert.equal((await migrate()).remaining,1);
  assert.equal((await migrate()).retained,1);
  assert.ok(store.getWorldMemorySourceById('wm_app_data_files_end-of-list'));
  console.log('Library migration keeps each saved file’s declared sensitivity, policy and working-state intent.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
