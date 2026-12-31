import assert from 'node:assert/strict';
import { mock } from 'node:test';

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const oldCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const originalStringify = JSON.stringify;
const data = new Map<string, string>();
let writes = 0;
let failWrites = false;
const win = new EventTarget();
const doc = new EventTarget();
const storage: Storage = {
  get length() { return data.size; },
  key: index => [...data.keys()][index] ?? null,
  getItem: key => data.get(key) ?? null,
  removeItem: key => { data.delete(key); },
  clear: () => { data.clear(); },
  setItem: (key, value) => {
    if (failWrites) {
      const error = new Error('synthetic quota full');
      error.name = 'QuotaExceededError';
      throw error;
    }
    writes++;
    data.set(key, value);
  },
};
Object.defineProperty(win, 'localStorage', { value: storage });
Object.defineProperty(doc, 'visibilityState', { value: 'visible' });
Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
let uuid = 0;
Object.defineProperty(globalThis, 'crypto', { value: { randomUUID: () => `fixture-${++uuid}` }, configurable: true });
mock.timers.enable({ apis: ['setTimeout'] });

let serializations = 0;
JSON.stringify = ((...args: unknown[]) => {
  const value = args[0] as { state?: { notes?: unknown[] } } | undefined;
  if (Array.isArray(value?.state?.notes)) serializations++;
  return Reflect.apply(originalStringify, JSON, args);
}) as typeof JSON.stringify;

try {
  const { useNotepadStore } = await import('../src/store/useNotepadStore');
  for (let index = 0; index < 23; index++) {
    useNotepadStore.getState().createNote({ title: `Note ${index}`, body: 'x'.repeat(20_000) });
  }
  win.dispatchEvent(new Event('pagehide'));
  serializations = 0;
  writes = 0;

  const activeNoteId = useNotepadStore.getState().activeNoteId!;
  for (let index = 0; index < 100; index++) {
    useNotepadStore.getState().updateNote(activeNoteId, { body: `revision-${index}-${'y'.repeat(2_000)}` });
  }
  assert.equal(serializations, 0, 'Notepad typing does not encode the durable notebook in the foreground');
  assert.equal(writes, 0);
  mock.timers.tick(399);
  assert.equal(writes, 0);
  mock.timers.tick(1);
  assert.equal(writes, 1);
  assert.equal(serializations, 2, 'one deferred projection encode plus one backing compaction encode is required');
  const persisted = JSON.parse(data.get('gods-eye-notepad-store')!);
  assert.equal(persisted.state.notes.length, 24);
  assert.equal(persisted.state.activeNoteId, activeNoteId);
  assert.match(persisted.state.notes.find((note: { id: string }) => note.id === activeNoteId).body, /^revision-99-/);

  const durable = data.get('gods-eye-notepad-store');
  failWrites = true;
  useNotepadStore.getState().updateNote(activeNoteId, { body: 'quota attempt' });
  mock.timers.tick(400);
  assert.equal(data.get('gods-eye-notepad-store'), durable, 'quota failure retains the prior durable notebook');

  failWrites = false;
  useNotepadStore.getState().updateNote(activeNoteId, { body: 'recovered' });
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(
    JSON.parse(data.get('gods-eye-notepad-store')!).state.notes.find((note: { id: string }) => note.id === activeNoteId).body,
    'recovered',
  );
  await useNotepadStore.persist.rehydrate();
  assert.equal(useNotepadStore.getState().notes.find((note) => note.id === activeNoteId)?.body, 'recovered');
  const { trashNotepadItem } = await import('../src/features/notepad/runtime/notepadTrash');
  const { listLocalTrash, moveToLocalTrash } = await import('../src/features/recycle-bin/runtime/localTrash');
  const { restoreLocalTrash } = await import('../src/features/recycle-bin/runtime/localTrashRestore');
  const savedNotes = () => JSON.parse(data.get('gods-eye-notepad-store')!).state.notes as { id: string; body: string }[];
  assert.equal(await trashNotepadItem(activeNoteId), true);
  assert.equal(savedNotes().some(item => item.id === activeNoteId), false);
  const [entry] = listLocalTrash();
  failWrites = true;
  const attempt = await restoreLocalTrash([entry.id]);
  assert.equal(attempt.restored, 0);
  assert.match(attempt.reasons.join(' '), /confirm a saved copy/);
  assert.deepEqual(listLocalTrash(), [entry]);
  assert.equal(savedNotes().some(item => item.id === activeNoteId), false);
  failWrites = false;
  assert.equal((await restoreLocalTrash([entry.id])).restored, 1);
  assert.equal(savedNotes().find(item => item.id === activeNoteId)?.body, 'recovered', 'a retry verifies the recovered copy before returning');
  assert.deepEqual(listLocalTrash(), []);
  assert.ok(moveToLocalTrash([{ ...entry, id: activeNoteId }]));
  useNotepadStore.getState().updateNote(activeNoteId, { body: 'a newer edit' });
  const duplicate = await restoreLocalTrash([listLocalTrash()[0].id]);
  assert.equal(duplicate.restored, 0);
  assert.match(duplicate.reasons.join(' '), /different copy/);
  assert.equal(useNotepadStore.getState().notes.find(item => item.id === activeNoteId)?.body, 'a newer edit');
  assert.equal(listLocalTrash().length, 1);
  while(useNotepadStore.getState().notes.length<48)useNotepadStore.getState().createNote({title:'Capacity fixture'});
  win.dispatchEvent(new Event('pagehide'));
  const full=useNotepadStore.getState().notes,fullSelected=useNotepadStore.getState().activeNoteId,fullDurable=data.get('gods-eye-notepad-store'),writesAtCapacity=writes;
  assert.throws(()=>useNotepadStore.getState().createNote({title:'Must not evict another note'}),/48-item limit/);
  mock.timers.tick(400);assert.equal(useNotepadStore.getState().notes,full);assert.equal(useNotepadStore.getState().activeNoteId,fullSelected);assert.equal(data.get('gods-eye-notepad-store'),fullDurable);assert.equal(writes,writesAtCapacity,'refused creation does not schedule a persistence write');
  const recoveredNotes=[...full,{...full[0],id:'recovered-over-cap',title:'Recovered extra note'}];
  data.set('gods-eye-notepad-store',originalStringify({version:2,state:{notes:recoveredNotes,activeNoteId:fullSelected}}));await useNotepadStore.persist.rehydrate();assert.equal(useNotepadStore.getState().notes.length,49,'hydration never trims an older over-cap notebook');useNotepadStore.getState().updateNote(fullSelected!,{body:'Retain all recovered notes'});win.dispatchEvent(new Event('pagehide'));assert.equal(JSON.parse(data.get('gods-eye-notepad-store')!).state.notes.length,49,'later compaction never drops recovered primary notes');

} finally {
  JSON.stringify = originalStringify;
  mock.timers.reset();
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
  else Reflect.deleteProperty(globalThis, 'document');
  if (oldCrypto) Object.defineProperty(globalThis, 'crypto', oldCrypto);
  else Reflect.deleteProperty(globalThis, 'crypto');
}

console.log('Notepad defers typing-time encoding and preserves lifecycle flush, quota recovery, and reload state.');
