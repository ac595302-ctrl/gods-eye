import assert from 'node:assert/strict';
import { answerSituation, clearVerified, toggleVerified, type SituationWatch } from '../src/features/world-map/ui/situation';
import { ACTIVE_SITUATION_KEY, commitSituationChange } from '../src/features/world-map/ui/situationStore';
import { captureWorldScene, readWorldScenes, withSituationWatch, writeWorldScenes, WORLD_SCENE_KEY } from '../src/features/world-map/ui/worldScenes';
import { REMOVED_KEY, SENT_KEY, worldViewChangedAt, worldViewItem } from '../src/features/world-map/ui/worldViewsMemory';
import { planAppMemoryWrite } from '../src/platform/memory/adapter/appDataAdapter';

// Synthetic device shared by two writers. Nothing is delivered to a service.
const time = new Date('2026-12-27T12:00:00.000Z');
const watch: SituationWatch = {
  question: 'Is the harbour open?', area: { north: 10, south: 0, west: 0, east: 10 },
  words: ['harbour'], verified: [], createdAt: time.toISOString(),
};
const scene = (name: string) => ({
  ...captureWorldScene(name, { camera: { lat: 5, lng: 5 }, layers: {}, cameras: [] }, watch),
  savedAt: time.toISOString(),
});
const first = scene('First watch'), second = scene('Second watch');
const values = new Map<string, string>();
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); },
};
let queue = Promise.resolve();
const locks = {
  request(name: string, action: () => unknown) {
    assert.equal(name, WORLD_SCENE_KEY);
    const pending = queue.then(action);
    queue = pending.then(() => undefined, () => undefined);
    return pending;
  },
} as unknown as Pick<LockManager, 'request'>;
const select = (id: string) => storage.setItem(ACTIVE_SITUATION_KEY, JSON.stringify({ id, focus: false }));
const mark = { id: 'article', title: 'Harbour inspection', url: 'https://news.example/inspection' };
writeWorldScenes(storage, [first, second]);
select(first.id);
for (const [key, entry] of [[REMOVED_KEY, first.id], [SENT_KEY, first.id + '!conflict'], [SENT_KEY, first.id + '!unavailable']]) {
  const prior = storage.getItem(WORLD_SCENE_KEY);
  values.set(key, JSON.stringify([entry]));
  await assert.rejects(commitSituationChange(storage, locks, first.id, before => answerSituation(before, 'yes', time)),
    /pending removal|need review|confirm access/);
  assert.equal(storage.getItem(WORLD_SCENE_KEY), prior, 'an unresolved lifecycle or policy check blocks edits');
  values.delete(key);
}
const [answer, verification] = await Promise.all([
  commitSituationChange(storage, locks, first.id, before => answerSituation(before, 'yes', time)),
  commitSituationChange(storage, locks, first.id, before => toggleVerified(before, mark, time)),
]);
assert.ok(worldViewChangedAt(verification) > worldViewChangedAt(answer));
assert.equal(verification.watch?.answer, 'yes', 'the queued edit reads the answer committed by the previous writer');
assert.deepEqual(verification.watch?.verified.map(entry => entry.id), [mark.id]);
assert.equal(JSON.parse(storage.getItem(ACTIVE_SITUATION_KEY)!).focus, false);
assert.deepEqual(readWorldScenes(storage)[1], second);

// Same-clock changes and a clock turning back still produce strictly ordered revisions. Never rewrite evidence dates.
const answered = withSituationWatch(first, answerSituation(watch, 'yes', time), time);
const marked = withSituationWatch(answered, toggleVerified(answered.watch!, mark, time), time);
const unmarked = withSituationWatch(marked, clearVerified(marked.watch!, mark.id), new Date(0));
const cleared = withSituationWatch(unmarked, answerSituation(unmarked.watch!, undefined), time);
const edited = withSituationWatch(cleared, { ...cleared.watch!, words: ['channel'] }, time);
const plain = withSituationWatch(edited, undefined, time);
assert.equal(marked.watch?.checkedAt, time.toISOString());
assert.equal(edited.savedAt, time.toISOString());
assert.equal(cleared.watch?.checkedAt, undefined);
assert.equal(plain.version, 1);
for (const [index, entry] of [first, answered, marked, unmarked, cleared, edited, plain].entries()) {
  const plan = planAppMemoryWrite('world-map-views', worldViewItem(entry));
  if (plan.mode !== 'retained') throw Error('The view should be retained.');
  assert.equal(plan.packet.id, 'wm_app_data_world-map-views_' + first.id);
  assert.equal(plan.packet.metadata?.sourceRevisionNumber, time.getTime() + index);
}

// A queued action is scoped to its original situation, including while another window changes the active selection.
const beforeSwitch = storage.getItem(WORLD_SCENE_KEY);
const pending = commitSituationChange(storage, locks, first.id, before => answerSituation(before, 'no', time));
select(second.id);
await assert.rejects(pending, /watched situation changed/);
assert.equal(storage.getItem(WORLD_SCENE_KEY), beforeSwitch);
assert.equal(JSON.parse(storage.getItem(ACTIVE_SITUATION_KEY)!).id, second.id);
const removed = commitSituationChange(storage, locks, second.id, before => answerSituation(before, 'no', time));
writeWorldScenes(storage, [first]);
await assert.rejects(removed, /no longer/);
assert.deepEqual(readWorldScenes(storage), [first], 'an edit cannot resurrect a removed view');

select(first.id);
const full = { ...watch, verified: Array.from({ length: 24 }, (_, i) => ({ id: String(i), title: 'Item ' + i, at: time.toISOString() })) };
writeWorldScenes(storage, [{ ...first, watch: full }]);
const original = storage.getItem(WORLD_SCENE_KEY);
await assert.rejects(commitSituationChange(storage, locks, first.id, before => toggleVerified(before, mark, time)), /Clear a mark/);
assert.equal(storage.getItem(WORLD_SCENE_KEY), original, 'an edit cannot silently evict an older operator decision');
const denied = { ...storage, setItem: () => { throw Error('Quota exceeded'); } };
await assert.rejects(commitSituationChange(denied, locks, first.id, before => clearVerified(before, '0')), /Quota/);
assert.equal(storage.getItem(WORLD_SCENE_KEY), original);
await commitSituationChange(storage, locks, first.id, before => clearVerified(before, '0'));
const added = await commitSituationChange(storage, locks, first.id, before => toggleVerified(before, mark, time));
assert.deepEqual(added.watch?.verified.map(entry => entry.id), [mark.id, ...Array.from({ length: 23 }, (_, i) => String(i + 1))]);
console.log('World Map situation revisions, concurrent edits, selection changes, removal and failure checks passed.');
