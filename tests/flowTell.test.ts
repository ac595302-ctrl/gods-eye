import assert from 'node:assert/strict';

/** A workflow that waits says so, and its own message after that still comes; an equal one comes once (22 Dec 2026). */
const kept = new Map<string, string>();
const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), clear: () => kept.clear() };
Object.assign(globalThis, { localStorage: storage, document: { hasFocus: () => true, hidden: false, addEventListener() {}, removeEventListener() {} }, window: Object.assign(new EventTarget(), { localStorage: storage, location: { pathname: '/dashboard' } }) });
const { useNotificationStore } = await import('../src/store/useNotificationStore');
const { appFlowServices } = await import('../src/features/automation/runtime/flowServices');
const message = { title: 'Morning brief', text: 'Ready for you', private: false, runId: 'run-1' };
assert.ok(await appFlowServices.tell({ ...message, about: 'waits', level: 'info' }));
assert.equal(await appFlowServices.tell({ ...message, about: 'waits', level: 'info' }), null, 'told once');
assert.ok(await appFlowServices.tell({ ...message, text: 'The report is done' }));
assert.equal(await appFlowServices.tell({ ...message, text: 'The report is done' }), null, 'told once');
const rows = useNotificationStore.getState().history;
assert.deepEqual(rows.map(row => [row.message, row.level]).sort(), [['Ready for you', 'info'], ['The report is done', 'success']]);
assert.equal(rows.find(row => row.level === 'info')!.personal, true, 'the words of a waiting run stay here and are not copied into Memory');
assert.equal(rows.find(row => row.level === 'success')!.personal, undefined);
console.log('A waiting workflow and its result both arrive, each once.');
process.exit(0); // The services keep handles open.
