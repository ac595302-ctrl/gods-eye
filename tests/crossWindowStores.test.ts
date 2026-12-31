import assert from 'node:assert/strict';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

// Two windows share one storage. A fake window and storage stand in for the browser's (storage events come from the other
// window only, as in the browser).
const data = new Map<string, string>();
const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
const listeners: Array<(event: { key: string | null; storageArea: unknown }) => void> = [];
Object.assign(globalThis, { localStorage: storage, window: { addEventListener: (type: string, listener: never) => { if (type === 'storage') listeners.push(listener); } } });
const otherWindowSaves = (key: string, value: unknown) => { data.set(key, JSON.stringify(value)); for (const listener of listeners) listener({ key, storageArea: storage }); };

const { followOtherWindows, followedStoreNames } = await import('../src/platform/sessions/crossWindowStores');

interface Notes { notes: string[]; view: string; add(note: string): void; show(view: string): void }
let startUps = 0;
const useNotes = create<Notes>()(persist(set => ({
  notes: [], view: 'none',
  add: note => set(state => ({ notes: [...state.notes, note] })),
  show: view => set({ view }),
}), { name: 'notes', storage: createJSONStorage(() => storage), partialize: state => ({ notes: state.notes, view: state.view }), onRehydrateStorage: () => () => { startUps += 1; } }));
assert.equal(startUps, 1, 'the store starts once');
followOtherWindows(useNotes, ['view']);
assert.deepEqual(followedStoreNames(), ['notes']);

// This window makes a note and shows it.
useNotes.getState().add('mine'); useNotes.getState().show('mine');
// The other window saved its copy, which already had this note, with its own note and its own view.
otherWindowSaves('notes', { state: { notes: ['mine', 'theirs'], view: 'theirs' }, version: 0 });
await new Promise(resolve => setTimeout(resolve, 0));
assert.deepEqual(useNotes.getState().notes, ['mine', 'theirs'], 'the other window\'s note is read');
assert.equal(useNotes.getState().view, 'mine', 'this window keeps its own view');
assert.equal(startUps, 1, 'reading another window\'s save starts no start-up work again');
// Reading the save wrote nothing back (no back-and-forth between windows).
assert.equal(JSON.parse(data.get('notes')!).state.view, 'theirs');

// This window's next save keeps both notes.
useNotes.getState().add('later');
assert.deepEqual(JSON.parse(data.get('notes')!).state.notes, ['mine', 'theirs', 'later']);

// Other keys and other storage areas are ignored.
for (const listener of listeners) listener({ key: 'unrelated', storageArea: storage });
for (const listener of listeners) listener({ key: 'notes', storageArea: {} });
assert.deepEqual(useNotes.getState().notes, ['mine', 'theirs', 'later']);
console.log('crossWindowStores: ok');
