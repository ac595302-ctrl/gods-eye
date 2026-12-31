import assert from 'node:assert/strict';
import { answerSituation, type SituationWatch } from '../src/features/world-map/ui/situation';
import { ACTIVE_SITUATION_KEY, changeSituation, commitSituationChange, revalidateActiveSituation } from '../src/features/world-map/ui/situationStore';
import { captureWorldScene, readWorldScenes, withSituationWatch, writeWorldScenes, WORLD_SCENE_KEY } from '../src/features/world-map/ui/worldScenes';
import { SENT_KEY, worldViewChangedAt } from '../src/features/world-map/ui/worldViewsMemory';

// An isolated device; no Memory service or operator profile is opened.
const time = new Date('2026-12-27T12:00:00.000Z');
const watch: SituationWatch = { question: 'Is the harbour open?', words: ['harbour'], verified: [],
  area: { north: 10, south: 0, west: 0, east: 10 }, createdAt: time.toISOString() };
const view = { ...captureWorldScene('Harbour', { camera: { lat: 5, lng: 5 }, layers: {}, cameras: [] }, watch), savedAt: time.toISOString() };
const values = new Map<string, string>();
const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
let release: (() => void) | undefined;
let queue = Promise.resolve();
const locks = { request(name: string, action: () => unknown) {
  assert.equal(name, WORLD_SCENE_KEY);
  const result = queue.then(action);
  queue = result.then(() => undefined, () => undefined);
  return result;
} } as unknown as Pick<LockManager, 'request'>;
const confirmedReceipt = () => [view.id, `${view.id}#${worldViewChangedAt(view)}:record_1`, `${view.id}~${'a'.repeat(64)}`];
const answer = (before: SituationWatch) => answerSituation(before, 'yes', time);
const expected = () => ({ scene: view, isCurrent: () => true });
writeWorldScenes(storage, [view]);
storage.setItem(ACTIVE_SITUATION_KEY, JSON.stringify({ id: view.id, focus: true }));
storage.setItem(SENT_KEY, JSON.stringify(confirmedReceipt()));
const original = storage.getItem(WORLD_SCENE_KEY);

// An invalidation while a writer waits for the scene lock must not apply the click.
queue = new Promise<void>(resolve => { release = resolve; });
let current = true;
const waiting = commitSituationChange(storage, locks, view.id, answer, { scene: view, isCurrent: () => current });
current = false;
release!();
await assert.rejects(waiting, /changed or is waiting/);
assert.equal(storage.getItem(WORLD_SCENE_KEY), original);

// A second writer, even at the same timestamp, and a newly queued edit invalidate the checked base.
const other = { ...view, name: 'Revised elsewhere' };
writeWorldScenes(storage, [other]);
await assert.rejects(commitSituationChange(storage, locks, view.id, answer, expected()), /changed or is waiting/);
assert.deepEqual(readWorldScenes(storage), [other]);
writeWorldScenes(storage, [view]);
storage.setItem(SENT_KEY, JSON.stringify([...confirmedReceipt(), `${view.id}@${worldViewChangedAt(view) + 1}`]));
await assert.rejects(commitSituationChange(storage, locks, view.id, answer, expected()), /waiting for Unified Memory/);
assert.deepEqual(readWorldScenes(storage), [view]);

storage.setItem(SENT_KEY, JSON.stringify(confirmedReceipt()));
const result = await commitSituationChange(storage, locks, view.id, answer, expected());
assert.equal(result.watch?.answer, 'yes');
assert.ok(worldViewChangedAt(result) > worldViewChangedAt(view));

// A new local-only draft has no canonical confirmation. The check and durable edit must fail
// without replacing it, leaving Saved views able to retry its delivery.
const local = withSituationWatch(view, { ...watch, question: 'Local draft' }, time);
writeWorldScenes(storage, [local]);
values.delete(SENT_KEY);
Object.assign(globalThis, { localStorage: storage, window: { localStorage: storage, navigator: { locks } } });
await assert.rejects(revalidateActiveSituation(view.id), /waiting for Unified Memory/);
await assert.rejects(changeSituation(answer, view.id), /before editing/);
assert.deepEqual(readWorldScenes(storage), [local]);

console.log('Situation confirmation guards preserve pending, invalidated and concurrent revisions.');
