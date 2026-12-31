import assert from 'node:assert/strict';

// Local Trash (3 Dec 2026): items that live only in a feature's own store move to Trash on Delete and come back on
// Restore. A minimal window with app storage stands in for the browser. Synthetic data only; no network, no model.
const values = new Map<string, string>(); let events = 0;
const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { if (value.length > 3_500_000) throw new Error('quota'); values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
Object.assign(globalThis, { window: { localStorage: storage, dispatchEvent: () => { events++; return true; }, addEventListener() {}, removeEventListener() {} } });

const { listLocalTrash, moveToLocalTrash, takeFromLocalTrash } = await import('../src/features/recycle-bin/runtime/localTrash');
const { changeSavedScreeners, restoreScreener, trashScreeners, SAVED_SCREENERS_KEY, SAVED_SCREENERS_LIMIT } = await import('../src/features/stock-desk/ui/lib/screenerTrash');
const { STOCK_LIST_PENDING_KEY } = await import('../src/features/stock-desk/ui/lib/stockListsMemory');

assert.equal(moveToLocalTrash([{ id: 'n1', kind: 'note', title: 'First', detail: 'Notepad note', payload: { id: 'n1' } }]), true);
assert.equal(moveToLocalTrash([{ id: 'n2', kind: 'note', title: 'Second', detail: 'Notepad note', payload: { id: 'n2' } }]), true);
assert.deepEqual(listLocalTrash().map(entry => entry.title), ['Second', 'First'], 'newest first');
assert.ok(events >= 2, 'open views are told');
assert.equal(moveToLocalTrash([{ id: 'big', kind: 'note', title: 'Too large', detail: '', payload: 'x'.repeat(3_100_000) }]), false, 'an item larger than the bound is not kept, and the caller keeps it');
assert.equal(listLocalTrash().length, 2, 'a refused item leaves Trash unchanged');

const [first] = takeFromLocalTrash([listLocalTrash()[1].id]);
assert.equal(first.title, 'First'); assert.equal(listLocalTrash().length, 1, 'taken out');
const { LOCAL_TRASH_KEY } = await import('../src/shared/localTrashKey');
const { restoreLocalTrash } = await import('../src/features/recycle-bin/runtime/localTrashRestore');
const batch = Array.from({length: 200}, (_, i) => ({ id: String(i), kind: 'note' as const, title: 'N', detail: '', payload: {} }));
const before = values.get(LOCAL_TRASH_KEY)!;
const emitted = events;
assert.equal(moveToLocalTrash(batch), false);
assert.equal(moveToLocalTrash([...batch, {...batch[0], id:'extra'}]), false);
assert.equal(moveToLocalTrash([{ ...batch[0], payload: 'x'.repeat(2_999_870) }]), false);
assert.equal(values.get(LOCAL_TRASH_KEY), before, 'overflow must not evict an older item or partially write a batch');
assert.equal(events, emitted, 'refusals do not publish a change');
values.set(LOCAL_TRASH_KEY, '{broken');
assert.equal(moveToLocalTrash([batch[0]]), false);
assert.throws(() => takeFromLocalTrash(['any']), /Could not read/);
assert.equal(values.get(LOCAL_TRASH_KEY), '{broken');
values.set(LOCAL_TRASH_KEY, before);
const write = storage.setItem;
storage.setItem = (key, value) => { if (key === LOCAL_TRASH_KEY) throw new Error('quota'); write(key, value); };
assert.throws(() => takeFromLocalTrash([listLocalTrash()[0].id]), /still there/);
assert.equal(values.get(LOCAL_TRASH_KEY), before);
storage.setItem = write;


// Saved screeners: Delete moves them to Trash; Restore puts one back and marks the list changed for Unified Memory.
const screener = { id: 's1', title: 'Low valuation', results: [{ symbol: 'AAA' }] };
assert.equal(trashScreeners([screener]), true);
const entry = listLocalTrash().find(item => item.kind === 'screener')!;
assert.equal(entry.detail, 'Stock Desk screener · 1 result');
assert.equal(restoreScreener(entry.payload), null, 'restored');
assert.deepEqual(JSON.parse(values.get(SAVED_SCREENERS_KEY)!).map((item: { id: string }) => item.id), ['s1']);
assert.ok(JSON.parse(values.get(STOCK_LIST_PENDING_KEY)!).screeners > 0, 'the next Stock Desk open sends the restored list');
assert.equal(restoreScreener(entry.payload), null, 'restoring twice does not duplicate');
assert.equal(JSON.parse(values.get(SAVED_SCREENERS_KEY)!).length, 1);
values.set(SAVED_SCREENERS_KEY, JSON.stringify(Array.from({ length: SAVED_SCREENERS_LIMIT }, (_, index) => ({ id: `full-${index}` }))));
assert.match(restoreScreener({ id: 's2' }) ?? '', /keeps 24 saved screeners/, 'a full list refuses with a reason');
assert.match(restoreScreener(null) ?? '', /could not be read/);
// Restore keeps the old copy through an owner refusal, including storage errors on both sides.
const oldTrash = values.get(LOCAL_TRASH_KEY)!;
const refused = await restoreLocalTrash([entry.id]);
assert.equal(refused.restored, 0);
assert.match(refused.reasons[0], /24 saved screeners/);
assert.equal(values.get(LOCAL_TRASH_KEY), oldTrash);
values.set(SAVED_SCREENERS_KEY, '{broken');
assert.equal((await restoreLocalTrash([entry.id])).restored, 0);
assert.equal(values.get(SAVED_SCREENERS_KEY), '{broken');
values.set(SAVED_SCREENERS_KEY, '[]');
storage.setItem = (key, value) => { if (key === LOCAL_TRASH_KEY) throw new Error('quota'); write(key, value); };
const partial = await restoreLocalTrash([entry.id]);
assert.equal(partial.restored, 1);
assert.match(partial.reasons[0], /still appear/);
assert.equal(values.get(LOCAL_TRASH_KEY), oldTrash);
storage.setItem = write;
const [retried, concurrent] = await Promise.all([restoreLocalTrash([entry.id]), restoreLocalTrash([entry.id])]);
assert.deepEqual(retried, { restored: 1, reasons: [] });
assert.equal(concurrent.restored, 0);
assert.match(concurrent.reasons[0], /in progress/);
assert.equal(JSON.parse(values.get(SAVED_SCREENERS_KEY)!).length, 1, 'a second restore must not duplicate the screener');
assert.equal(values.get(LOCAL_TRASH_KEY), before, 'remove only the confirmed entry');
assert.match(restoreScreener({ ...screener, title: 'Newer' }) ?? '', /different version/);
assert.match((await changeSavedScreeners([], [], [])) ?? '', /changed/);
assert.equal(await changeSavedScreeners([screener], [], [screener]), null);
assert.equal(values.get(SAVED_SCREENERS_KEY), '[]');
assert.equal(listLocalTrash().filter(item => item.kind === 'screener').length, 1);
console.log('Local Trash: bounded, newest first; refused items are kept; screeners restore once and mark the list changed. No network/model calls.');
