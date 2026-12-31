import assert from 'node:assert/strict';
import { captureWorldScene, readWorldScenes, withSituationWatch, WORLD_SCENE_KEY, writeWorldScenes } from '../src/features/world-map/ui/worldScenes';
import { answerSituation, toggleVerified } from '../src/features/world-map/ui/situation';
import {
  acceptWorldViewRecord, assertWorldViewEditable, confirmedWorldViewRecord, confirmWorldView, refreshActiveWorldView, removedWorldViewIds,
  readSituationPin, resolveWorldViewConflict, unlistWorldView, worldViewChangedAt, worldViewPending,
  decodeWorldView, LEGACY_SENT_KEY, legacyWorldViewSourceId, mergeReconciledWorldViews, readWorldViewRecord,
  reconcileWorldViews, REMOVED_KEY, restoreWorldView, retainWorldView, SENT_KEY, withdrawWorldView,
  worldViewItem, worldViewSourceId, type WorldViewDeps,
} from '../src/features/world-map/ui/worldViewsMemory';
import { planAppMemoryWrite, type AdapterPlan } from '../src/platform/memory/adapter/appDataAdapter';
import type { RetainedAppRecordRef } from '../src/platform/memory/adapter/appDataReceiver';
import { setResearchReadableSources } from '../src/platform/memory/adapter/memoryAdapterGate';

// World Map saved views in Unified Memory (18 Dec 2026): one record per view through the shared adapter, read back into
// the device list on opening, older bridge records moved over once, removal withdrawn and undone. Fake transport only.
const view = (name: string, lat: number) => captureWorldScene(name, { camera: { lat, lng: 10, range: 250_000 }, layers: { newsWorld: true }, cameras: [] });
const a = view('Harbour', 1), b = view('Strait', 2), c = view('Other device', 3), d = view('Removed here', 4);

// The record keeps the exact view and a readable sentence; it decodes back to the same view.
const plan = planAppMemoryWrite('world-map-views', worldViewItem(a));
assert.equal(plan.mode, 'retained');
if (plan.mode !== 'retained') throw Error('unreachable');
assert.equal(plan.packet.id, worldViewSourceId(a.id));
assert.equal(plan.packet.title, 'Map view · Harbour');
const payload = JSON.parse(plan.packet.text!);
assert.deepEqual(decodeWorldView(payload), a);
assert.equal(decodeWorldView({ ...payload, id: b.id }), null, 'a different envelope cannot claim the same scene');
assert.equal(decodeWorldView({ ...payload, feature: 'files' }), null);
assert.equal(decodeWorldView(payload, worldViewSourceId(b.id)), null);
assert.match(payload.content.data.summary, /^Saved World Map view "Harbour" \(.+\): camera at 1\.000, 10\.000, 250 km up; 1 public layers on: .+; 0 pinned camera references\.$/);
assert.equal(decodeWorldView({ content: { data: { schema: 'other', scene: a } } }), null, 'another format is not read as a view');
assert.equal(decodeWorldView({ content: { data: { schema: 'gods-eye.world-map-view.v1', scene: { ...a, cameras: [{ id: 'x', name: 'Cam', lat: 0, lng: 0, provider: 'p', image: 'https://example.org/a.jpg?token=secret' }] } } } }), null, 'a camera link with a secret is refused as on the device list');

function harness(memory: typeof a[], legacySent: string[] = []) {
  const values = new Map<string, string>([[LEGACY_SENT_KEY, JSON.stringify(legacySent)]]);
  const writes: string[] = [], withdrawn: string[] = [], restored: string[] = [];
  const hidden = new Set<string>();
  const refs: RetainedAppRecordRef[] = memory.map(scene => ({ recordId: 'obj_' + scene.id, sourceId: worldViewSourceId(scene.id), namespace: 'payload', title: scene.name }));
  const deps: WorldViewDeps = {
    write: async (next: AdapterPlan) => { if (next.mode === 'retained') writes.push(next.packet.id!); return { status: 'queued' }; },
    list: async input => { assert.equal(input.topic, 'world-map-view'); return refs.filter(ref => !hidden.has(ref.sourceId)).slice(0, input.limit); },
    find: async sourceId => refs.find(ref => ref.sourceId === sourceId && !hidden.has(sourceId)) ?? null,
    receive: async (ref, decode) => { const scene = memory.find(item => worldViewSourceId(item.id) === ref.sourceId)!; const value = decode({ content: worldViewItem(scene).content }); return value ? { status: 'received', contract: 'x' as never, ref, value } : { status: 'unsupported', contract: 'x' as never, ref, message: 'no' }; },
    withdraw: async id => { withdrawn.push(id); hidden.add(id); return 'withdrawn'; },
    restore: async id => { restored.push(id); hidden.delete(id); return { status: 'restored', sourceId: id }; },
    storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } },
  };
  return { deps, writes, withdrawn, restored, values, refs, hidden, memory };
}

// Opening: Memory holds a (moved from the older bridge record) and c (saved elsewhere); the device holds a and b.
{
  const h = harness([a, c], [a.id]);
  writeWorldScenes(h.deps.storage, [a, b]);
  const result = await reconcileWorldViews([a, b], h.deps);
  assert.deepEqual(readWorldScenes(h.deps.storage), [a, b, c], 'a successful opening commits its own cache before settling');
  assert.deepEqual(result.added.map(item => item.name), ['Other device'], 'a view Memory keeps is added to the device list');
  assert.deepEqual(result.confirmed.map(item => item.id).sort(), [a.id, c.id].sort(), 'only exact received revisions are confirmed; the queued local view is not');
  assert.deepEqual(h.writes, [worldViewSourceId(b.id)], 'only the view Memory lacks is sent');
  assert.deepEqual(h.withdrawn, [legacyWorldViewSourceId(a.id)], 'the older bridge record is withdrawn once its view has its own record');
  assert.equal(result.moved, 1);
  // The next opening sends nothing again (b is queued) and moves nothing again.
  const again = await reconcileWorldViews([a, b, c], h.deps);
  assert.deepEqual([h.writes.length, h.withdrawn.length, again.added.length], [1, 1, 0]);
}

// A view removed on this device is withdrawn (with its older record) and never added back while the removal is pending.
{
  const h = harness([d], [d.id]);
  await withdrawWorldView(d.id, h.deps);
  assert.deepEqual(h.withdrawn.sort(), [legacyWorldViewSourceId(d.id), worldViewSourceId(d.id)].sort());
  assert.deepEqual((await reconcileWorldViews([], h.deps)).added, [], 'a removed view is not added back');
  await restoreWorldView(d.id, h.deps);
  assert.deepEqual(h.restored.sort(), [legacyWorldViewSourceId(d.id), worldViewSourceId(d.id)].sort());
  assert.deepEqual(readWorldScenes(h.deps.storage), [d], 'undo already installed the confirmed version');
  assert.deepEqual((await reconcileWorldViews([], h.deps)).added, [], 'a stale panel cannot add the same view twice');
}

// The 20-view list: views that do not fit are counted, not dropped silently.
{
  const many = Array.from({ length: 3 }, (_, index) => view(`Kept ${index}`, 10 + index));
  const local = Array.from({ length: 19 }, (_, index) => view(`Local ${index}`, 20 + index));
  const h = harness(many);
  writeWorldScenes(h.deps.storage, local);
  const result = await reconcileWorldViews(local, h.deps);
  assert.equal(result.added.length, 1);
  assert.equal(result.notListed, 2);
}

// Saving queues the view's record; a feature switched off in Settings › Memory is reported, not called saved.
{
  const h = harness([]);
  await retainWorldView(b, h.deps);
  assert.deepEqual(h.writes, [worldViewSourceId(b.id)]);
  await assert.rejects(retainWorldView(b, { ...h.deps, write: async () => ({ status: 'working-state', reason: 'Saving to Memory is off for World Map.' }) }), /off for World Map/);
}

// Unified Files' Open in World Map reads only this feature's own view records.
{
  const h = harness([a]);
  const read = await readWorldViewRecord({ recordId: 'obj_' + a.id, sourceId: worldViewSourceId(a.id), namespace: 'payload' }, undefined, h.deps);
  assert.equal(read.status, 'received');
  assert.equal((await readWorldViewRecord({ recordId: 'x', sourceId: 'wm_app_data_files_x', namespace: 'payload' }, undefined, h.deps)).status, 'unsupported');
}

// Journal acceptance is not a canonical commit. Neither a superseded capture nor a session-only copy is durable.
{
  const h = harness([]);
  for (const result of [{ status: 'not-retained' }, { status: 'superseded' }, { status: 'session-pending' }, {},
    { status: 'stored-pending', sourceId: worldViewSourceId(b.id) }]) {
    await assert.rejects(retainWorldView(a, { ...h.deps, write: async () => result }), /did not queue/);
    assert.equal(h.values.has(SENT_KEY), false);
  }
  await retainWorldView(a, { ...h.deps, write: async () => ({ status: 'stored-pending', sourceId: worldViewSourceId(a.id) }) });
  writeWorldScenes(h.deps.storage, [a]);
  assert.equal((await reconcileWorldViews([a], h.deps)).sent, 0, 'the durable outbox already owns this revision');
}

const edited = withSituationWatch(a, {
  createdAt: a.savedAt, question: 'Has the channel opened?', area: { west: 9, east: 11, south: 0, north: 2 },
  words: ['harbour'], verified: [],
});
const later = withSituationWatch(edited, { ...edited.watch!, words: ['channel'] });

// A failed edit must be retried even if the original revision is still the one in Memory.
{
  const h = harness([a]);
  h.values.set(SENT_KEY, JSON.stringify([a.id])); // older, ID-only marker
  writeWorldScenes(h.deps.storage, [edited]);
  const failure = await reconcileWorldViews([edited], { ...h.deps, write: async () => { throw Error('offline'); } });
  assert.deepEqual([failure.sent, failure.failed], [0, 1]);
  const retry = await reconcileWorldViews([edited], h.deps);
  assert.deepEqual([retry.sent, retry.updated], [1, []]);
  assert.deepEqual(h.writes, [worldViewSourceId(a.id)]);
  assert.equal((await reconcileWorldViews([edited], h.deps)).sent, 0, 'an older catalog response does not downgrade the queue marker');
  writeWorldScenes(h.deps.storage, [later]);
  assert.equal((await reconcileWorldViews([later], h.deps)).sent, 1, 'the next revision still queues under the same ID');
}

// A stale panel cannot replace a newer change, insert a removed view or requeue its old version.
{
  const h = harness([edited, b]);
  writeWorldScenes(h.deps.storage, [a]);
  const result = await reconcileWorldViews([a], h.deps);
  assert.deepEqual(readWorldScenes(h.deps.storage), [edited, b]);
  assert.deepEqual([result.updated, result.added], [[edited], [b]]);
  assert.deepEqual(mergeReconciledWorldViews([a], result, h.deps.storage), [edited, b]);
  assert.deepEqual(mergeReconciledWorldViews([later], result, h.deps.storage), [later, b]);
  await withdrawWorldView(b.id, h.deps);
  assert.deepEqual(mergeReconciledWorldViews([], result, h.deps.storage), [], 'no update resurrects a removed view');
  writeWorldScenes(h.deps.storage, [later]);
  await assert.rejects(retainWorldView(edited, h.deps), /changed/);
  assert.deepEqual(h.writes, []);
  h.refs.length = 0;
  assert.equal((await reconcileWorldViews([edited], h.deps)).sent, 0, 'a previously read record missing from the catalog cannot be republished');
}

// A malformed binding and a failed read neither block a valid neighbour nor trigger repair writes over the source.
{
  const h = harness([a, b, c], [a.id]);
  writeWorldScenes(h.deps.storage, [a, b]);
  const deps: WorldViewDeps = { ...h.deps, receive: async (ref, decode, signal) => {
    if (ref.sourceId === worldViewSourceId(b.id)) throw Error('Temporary read failure.');
    if (ref.sourceId === worldViewSourceId(a.id)) return h.deps.receive(h.refs[1], decode, signal);
    return h.deps.receive(ref, decode, signal);
  } };
  const result = await reconcileWorldViews([a, b], deps);
  assert.deepEqual([result.added, result.failed], [[c], 2]);
  assert.deepEqual(result.confirmed.map(item => item.id), [c.id], 'failed or mismatched reads do not confirm cached rows');
  assert.deepEqual([h.writes, h.withdrawn], [[], []]);
  assert.equal((await readWorldViewRecord(h.refs[0], undefined, deps)).status, 'unsupported');
}

// Missing from one page is not withdrawn. A single exact lookup distinguishes a retired projection from an
// older, still-live view. Neither queued work nor local edits that postdate the check may be discarded.
{
  const h = harness([a, b, c]);
  const before = await reconcileWorldViews([], h.deps);
  assert.deepEqual(before.added, [a, b, c]);
  const [first, second, third] = h.refs.splice(0);
  let lookups = 0;
  const deps: WorldViewDeps = { ...h.deps, byIds: async ids => {
    lookups++;
    assert.deepEqual(ids, [first.recordId, second.recordId, third.recordId]);
    return [second];
  } };
  const result = await reconcileWorldViews([a, b, c], deps);
  assert.equal(lookups, 1);
  assert.deepEqual(result.unavailable.map(item => item.id), [a.id, c.id]);
  assert.deepEqual(readWorldScenes(h.deps.storage), [b]);
  assert.deepEqual(mergeReconciledWorldViews([edited, b, c], result, h.deps.storage), [edited, b]);
  writeWorldScenes(h.deps.storage, [edited, b, c]);
  const unsent = await reconcileWorldViews([edited, b, c], deps);
  assert.equal(unsent.failed, 1);
  assert.deepEqual(unsent.unavailable.map(item => item.id), [c.id]);
  assert.deepEqual(h.writes, [], 'the newer local edit is kept without reviving an unavailable source');
  writeWorldScenes(h.deps.storage, [a, b, c]);
  const offline = await reconcileWorldViews([a, b, c], { ...deps, byIds: async () => { throw Error('offline'); } });
  assert.deepEqual([offline.unavailable, offline.failed], [[], 3]);
  assert.deepEqual(mergeReconciledWorldViews([a, b, c], offline, h.deps.storage), [a, b, c]);
}

// A pending deletion must keep both the tombstone and any legacy recovery mark. Undo is explicit.
{
  const h = harness([a], [a.id]);
  const pending = { ...h.deps, withdraw: async () => 'pending' };
  writeWorldScenes(h.deps.storage, [a]);
  const result = await reconcileWorldViews([a], pending);
  assert.deepEqual([result.moved, result.failed], [0, 1]);
  assert.equal(h.values.get(LEGACY_SENT_KEY), JSON.stringify([a.id]));
  assert.equal((await withdrawWorldView(a.id, pending)).confirmed, false);
  await assert.rejects(restoreWorldView(a.id, { ...h.deps, restore: async () => { throw Error('Refused'); } }), /Refused/);
  assert.deepEqual([...removedWorldViewIds(h.deps.storage)], [a.id]);
  assert.deepEqual((await reconcileWorldViews([], h.deps)).added, []);
  await restoreWorldView(a.id, h.deps);
  assert.deepEqual(readWorldScenes(h.deps.storage), [a]);
  assert.deepEqual((await reconcileWorldViews([a], h.deps)).added, []);
}

// Retiring an opening cancels further reads and prevents writes even if the transport ignores its AbortSignal.
{
  const h = harness([a], [a.id]);
  const owner = new AbortController();
  await assert.rejects(reconcileWorldViews([a, b], { ...h.deps, list: async () => {
    owner.abort();
    return h.refs;
  } }, owner.signal), { name: 'AbortError' });
  assert.deepEqual([h.writes, h.withdrawn], [[], []]);
}
// The adapter's shared opt-in controls new records. Reading or editing a situation never calls a model.
{
  const h = harness([]);
  const grants: unknown[] = [];
  const capture = async (plan: AdapterPlan) => {
    if (plan.mode === 'retained') grants.push(plan.packet.policy?.modelProcessing);
    return { status: 'stored-pending' };
  };
  try {
    for (const sources of [[], ['world-map-views'], ['unrelated']]) {
      setResearchReadableSources(sources);
      await retainWorldView(edited, { ...h.deps, write: capture });
    }
  } finally { setResearchReadableSources([]); }
  assert.deepEqual(grants, ['local_only', 'allowed', 'local_only']);
}

const signal = new AbortController().signal;
const claimed = withSituationWatch(edited, answerSituation(edited.watch!, 'yes', new Date(0)), new Date(0));
const checked = withSituationWatch(edited, toggleVerified(edited.watch!, {
  id: 'press', title: 'Public account', url: 'https://example.org/press',
}, new Date(0)), new Date(0));
assert.equal(worldViewChangedAt(claimed), worldViewChangedAt(checked));

// A passive device follows explicit corrections and cleared checks. A same-tick divergent
// local body, even without a queue receipt, still needs the operator.
for (const base of [claimed, checked]) {
  const h = harness([base]);
  await acceptWorldViewRecord(base, h.refs[0], signal, h.deps);
  const corrected = withSituationWatch(base, edited.watch!, new Date(0));
  h.memory[0] = corrected;
  assert.deepEqual(await refreshActiveWorldView(base, signal, h.deps), corrected);
  assert.deepEqual(readWorldScenes(h.deps.storage), [corrected]);
  const divergent = { ...corrected, name: 'Unsent correction' };
  writeWorldScenes(h.deps.storage, [divergent]);
  h.memory[0] = withSituationWatch(corrected, edited.watch!, new Date(0));
  await assert.rejects(refreshActiveWorldView(divergent, signal, h.deps), /need review/);
}

// A queued or ID-only record outside the page gets the same exact, policy-bound batch.
for (const queued of [true, false]) {
  const h = harness([edited]);
  writeWorldScenes(h.deps.storage, [edited]);
  if (queued) await retainWorldView(edited, h.deps);
  else h.values.set(SENT_KEY, JSON.stringify([edited.id]));
  let calls = 0;
  const result = await reconcileWorldViews([edited], { ...h.deps, list: async () => [], byIds: async ids => {
    calls++;
    assert.match(ids[0], /^wmobj_[\da-f]{24}$/);
    return [{ ...h.refs[0], recordId: ids[0] }];
  } });
  assert.deepEqual([calls, result.failed, worldViewPending(h.deps.storage, edited)], [1, 0, false]);
}

{
  const h = harness([edited]);
  h.values.set(REMOVED_KEY, JSON.stringify([edited.id]));
  const pending = await reconcileWorldViews([], h.deps);
  assert.deepEqual(pending.olderRemovals, [{ id: edited.id, name: edited.name }]);
  assert.deepEqual([pending.added, h.restored, h.withdrawn], [[], [], []]);
  await restoreWorldView(edited.id, h.deps);
  assert.deepEqual(readWorldScenes(h.deps.storage), [edited]);
}

// Ask Map's one-turn choice must still be this exact saved watch at Send, even across equal clocks.
{
  const h = harness([claimed]), version = 'a'.repeat(64);
  const ref = h.refs[0];
  ref.namespace = 'saved-file-' + version;
  ref.recordId = 'wmobj_' + 'b'.repeat(24);
  await assert.rejects(readSituationPin(claimed, signal, h.deps), /unavailable/);
  await acceptWorldViewRecord(claimed, ref, signal, h.deps);
  const expected = { objectId: ref.recordId, sourceId: ref.sourceId, version };
  assert.deepEqual(await readSituationPin(claimed, signal, h.deps), expected);
  assert.deepEqual((await confirmWorldView(claimed,signal,h.deps)).pin, expected);
  await assert.rejects(readSituationPin(a, signal, h.deps), /unavailable/);
  h.memory[0] = checked;
  await assert.rejects(readSituationPin(claimed, signal, h.deps), /changed/);
  h.memory[0] = claimed;
  h.hidden.add(ref.sourceId);
  await assert.rejects(readSituationPin(claimed, signal, h.deps), /unavailable/);
  h.hidden.clear();
  await assert.rejects(readSituationPin(claimed, AbortSignal.abort(), h.deps), { name: 'AbortError' });
  writeWorldScenes(h.deps.storage, [checked]);
  await retainWorldView(checked, h.deps);
  await assert.rejects(readSituationPin(checked, signal, h.deps), /unavailable/);
  assert.deepEqual(h.writes, [ref.sourceId], 'only the explicit edit wrote to Memory');
}

// A cancellation invalidates the outbox receipt even on a successful restore. The retained copy
// remains revision 1 until the transport explicitly delivers the new revision to a second client.
{
  const h = harness([edited]);
  const { storage } = h.deps;
  const received = await acceptWorldViewRecord(edited, h.refs[0], signal, h.deps);
  assert.deepEqual(received, edited);
  assert.equal(confirmedWorldViewRecord(edited, storage), h.refs[0].recordId);
  writeWorldScenes(storage, [checked]);
  await retainWorldView(checked, h.deps);
  assert.equal(confirmedWorldViewRecord(checked, storage), undefined);
  const removal = await withdrawWorldView(edited.id, h.deps, checked);
  assert.equal(removal.confirmed, true);
  assert.deepEqual(readWorldScenes(storage), []);
  assert.equal((await restoreWorldView(removal.scene!, h.deps)).queued, true);
  assert.equal(h.writes.length, 2, 'the cancelled local revision is staged again');
  assert.equal(worldViewPending(storage, checked), true);
  assert.equal((await reconcileWorldViews([checked], h.deps)).sent, 0);
  assert.equal(confirmedWorldViewRecord(checked, storage), undefined);
  h.memory[0] = checked;
  assert.deepEqual(await refreshActiveWorldView(checked, signal, h.deps), checked);
  assert.equal(confirmedWorldViewRecord(checked, storage), h.refs[0].recordId);
  const other = harness(h.memory);
  assert.deepEqual((await reconcileWorldViews([], other.deps)).added, [checked]);
}

// Neither a failed response nor rejection of a confirmed source permits re-publication.
{
  const h = harness([edited]);
  await acceptWorldViewRecord(edited, h.refs[0], signal, h.deps);
  await withdrawWorldView(edited.id, h.deps, edited);
  for (const status of [404, 409, 503]) {
    await assert.rejects(restoreWorldView(edited, { ...h.deps, restore: async () => { throw Object.assign(Error('Restore refused'), { status }); } }), /refused/);
    assert.throws(() => assertWorldViewEditable(edited, h.deps.storage), /pending removal/);
    await assert.rejects(refreshActiveWorldView(edited, signal, h.deps), /pending removal/);
    assert.deepEqual(h.writes, []);
  }
  assert.equal((await restoreWorldView(edited.id, h.deps)).queued, false);
  assert.doesNotThrow(() => assertWorldViewEditable(edited, h.deps.storage));
}

// A newly staged view that was cancelled before its first delivery can still be recovered by explicit undo.
{
  const h = harness([]);
  writeWorldScenes(h.deps.storage, [edited]);
  await retainWorldView(edited, h.deps);
  await withdrawWorldView(edited.id, h.deps, edited);
  assert.equal((await restoreWorldView(edited, { ...h.deps, restore: async () => { throw Object.assign(Error('Not found'), { status: 404 }); } })).queued, true);
  assert.deepEqual(h.writes, [worldViewSourceId(edited.id), worldViewSourceId(edited.id)]);
}

// Model renderer termination after the removal intent, before the local list write and before
// the DELETE. A later opening resumes the pending operation without restoring the row.
{
  const h = harness([edited]);
  writeWorldScenes(h.deps.storage, [edited]);
  let interrupted: Map<string, string> | undefined;
  const storage = { ...h.deps.storage, setItem(key: string, value: string) {
    h.deps.storage.setItem(key, value);
    if (key === REMOVED_KEY && !interrupted) interrupted = new Map(h.values);
  } };
  const stale = await reconcileWorldViews([], h.deps);
  const result = await withdrawWorldView(edited.id, { ...h.deps, storage, withdraw: async () => 'held' }, edited);
  assert.equal(result.confirmed, false);
  assert.deepEqual(mergeReconciledWorldViews([], stale, storage), []);
  assert.ok(interrupted);
  h.values.clear();
  for (const [key, value] of interrupted!) h.values.set(key, value);
  assert.throws(() => assertWorldViewEditable(edited, storage), /pending removal/);
  await reconcileWorldViews([edited], h.deps);
  assert.deepEqual(readWorldScenes(storage), []);
  assert.deepEqual(h.withdrawn, [worldViewSourceId(edited.id)]);
  assert.deepEqual(h.writes, []);
  h.hidden.clear(); // explicit canonical restore on another surface
  assert.deepEqual((await reconcileWorldViews([], h.deps)).added, [edited]);
  assert.equal(removedWorldViewIds(storage).size, 0);
}

// Failing to persist either half cannot dispatch a withdrawal. Stale views cannot be removed.
{
  const h = harness([edited]);
  writeWorldScenes(h.deps.storage, [edited]);
  for (const rejectedKey of [REMOVED_KEY, WORLD_SCENE_KEY]) {
    const storage = { ...h.deps.storage, setItem(key: string, value: string) {
      if (key === rejectedKey) throw Error('Quota');
      h.deps.storage.setItem(key, value);
    } };
    await assert.rejects(withdrawWorldView(edited.id, { ...h.deps, storage }, edited), /Quota/);
    assert.deepEqual(readWorldScenes(storage), [edited]);
    assert.equal(removedWorldViewIds(storage).size, 0);
  }
  await assert.rejects(withdrawWorldView(edited.id, h.deps, checked), /changed/);
  assert.deepEqual(h.withdrawn, []);
}

// Independent decisions must survive equal clocks, clock skew and conflicting answers.
for (const other of [checked, withSituationWatch(checked, checked.watch!, new Date(worldViewChangedAt(checked) + 10_000)),
  withSituationWatch(edited, answerSituation(edited.watch!, 'no', new Date(0)), new Date(0))]) {
  const h = harness([edited]);
  const { storage } = h.deps;
  await acceptWorldViewRecord(edited, h.refs[0], signal, h.deps);
  writeWorldScenes(storage, [claimed]);
  await retainWorldView(claimed, h.deps);
  h.memory[0] = other;
  const conflict = await reconcileWorldViews([claimed], h.deps);
  assert.deepEqual(conflict.updated, []);
  assert.equal(conflict.conflicts.length, 1);
  assert.deepEqual(readWorldScenes(storage), [claimed]);
  await assert.rejects(refreshActiveWorldView(claimed, signal, h.deps), /need review/);
  assert.throws(() => assertWorldViewEditable(claimed, storage), /need review/);
  const both = other.watch!.verified.length > 0;
  const chosen = await resolveWorldViewConflict(conflict.conflicts[0], 'local', both, h.deps);
  assert.equal(chosen.queued, true);
  assert.equal(chosen.scene.watch?.answer, 'yes');
  assert.equal(chosen.scene.watch?.verified.length, both ? 1 : 0);
  assert.ok(worldViewChangedAt(chosen.scene) > worldViewChangedAt(other));
  assert.deepEqual(readWorldScenes(storage), [chosen.scene]);
}

// A cached record outside the first 40 is read, not merely found by ID. A failed policy-bound
// payload blocks further actions and report authorization even if an object still exists.
{
  const h = harness([edited]);
  await acceptWorldViewRecord(edited, h.refs[0], signal, h.deps);
  const page = harness(Array.from({ length: 40 }, (_, i) => view('Other ' + i, 10)));
  h.memory[0] = checked;
  let lookups = 0, reads = 0;
  const deps: WorldViewDeps = { ...h.deps, list: page.deps.list, byIds: async ids => {
    assert.deepEqual(ids, [h.refs[0].recordId]); lookups++;
    return [h.refs[0]];
  }, receive: async (ref, decode, sig) => {
    reads++;
    return ref.recordId === h.refs[0].recordId ? h.deps.receive(ref, decode, sig) : page.deps.receive(ref, decode, sig);
  } };
  const refreshed = await reconcileWorldViews([edited], deps);
  assert.deepEqual(refreshed.updated, [checked]);
  assert.deepEqual([lookups, reads], [1, 40]);
  writeWorldScenes(deps.storage, [checked]);
  const denied: WorldViewDeps = { ...deps, receive: async (ref, decode, sig) => ref.recordId === h.refs[0].recordId
    ? { status: 'unavailable', contract: 'unified-memory-receive/v1', ref, message: 'Denied' } : page.deps.receive(ref, decode, sig) };
  assert.equal((await reconcileWorldViews([checked], denied)).failed, 1);
  assert.equal(confirmedWorldViewRecord(checked, deps.storage), undefined);
  await assert.rejects(refreshActiveWorldView(checked, signal, denied), /confirm access/);
  assert.throws(() => assertWorldViewEditable(checked, deps.storage), /confirm access/);
  assert.deepEqual(h.writes, []);
}

// Exact direct opening, unavailable source, and safe capacity management without withdrawal.
{
  const h = harness([edited, b]);
  writeWorldScenes(h.deps.storage, [b]);
  await assert.rejects(acceptWorldViewRecord(edited, h.refs[1], signal, h.deps), /could not be matched/);
  assert.deepEqual(readWorldScenes(h.deps.storage), [b]);
  await acceptWorldViewRecord(edited, h.refs[0], signal, h.deps);
  assert.deepEqual(readWorldScenes(h.deps.storage), [edited, b]);
  h.hidden.add(h.refs[0].sourceId);
  await assert.rejects(refreshActiveWorldView(edited, signal, h.deps), /confirm access/);
  assert.equal(confirmedWorldViewRecord(edited, h.deps.storage), undefined);
  h.hidden.clear();
  await refreshActiveWorldView(edited, signal, h.deps);
  await unlistWorldView(edited, h.deps);
  assert.deepEqual(readWorldScenes(h.deps.storage), [b]);
  assert.deepEqual(h.withdrawn, []);
}

// Two panels remove different rows while a slow payload read is in flight. The stale result
// cannot drop either intent or insert either removed row, even after both DELETE confirmations.
{
  const h = harness([a, b]);
  writeWorldScenes(h.deps.storage, [a, b]);
  const queues = new Map<string, Promise<unknown>>();
  const locks = { request(name: string, work: () => unknown) {
    const task = (queues.get(name) ?? Promise.resolve()).then(work);
    queues.set(name, task.catch(() => undefined));
    return task;
  } } as unknown as Pick<LockManager, 'request'>;
  let release!: () => void, started!: () => void;
  const waiting = new Promise<void>(done => { release = done; });
  const reading = new Promise<void>(done => { started = done; });
  const deps = { ...h.deps, locks };
  const old = reconcileWorldViews([], { ...deps, receive: async (ref, decode, sig) => {
    const result = await h.deps.receive(ref, decode, sig);
    started(); await waiting; return result;
  } });
  await reading;
  await Promise.all([withdrawWorldView(a.id, deps, a), withdrawWorldView(b.id, deps, b)]);
  release();
  const stale = await old;
  assert.deepEqual(stale.added, []);
  assert.deepEqual([...removedWorldViewIds(h.deps.storage)].sort(), [a.id, b.id].sort());
  assert.deepEqual(readWorldScenes(h.deps.storage), []);
}

// A storage failure between reading a replacement and confirming it cannot change the next edit's base.
{
  const h = harness([edited]);
  await acceptWorldViewRecord(edited, h.refs[0], signal, h.deps);
  const prior = h.values.get(SENT_KEY);
  h.memory[0] = checked;
  const storage = { ...h.deps.storage, setItem(key: string, value: string) {
    if (key === WORLD_SCENE_KEY) throw Error('Storage full');
    h.deps.storage.setItem(key, value);
  } };
  await assert.rejects(reconcileWorldViews([edited], { ...h.deps, storage }), /Storage full/);
  assert.equal(h.values.get(SENT_KEY), prior, 'a failed cache write cannot authorize the unseen replacement as an edit base');
  assert.deepEqual(readWorldScenes(storage), [edited]);
  await reconcileWorldViews([edited], h.deps);
  assert.deepEqual(readWorldScenes(storage), [checked]);
  assert.equal(confirmedWorldViewRecord(checked, storage), h.refs[0].recordId);
}

// A large replacement must not block a smaller, valid update. Capacity never triggers a DELETE.
{
  const large = (name: string, size: number) => ({
    ...view(name, 1), cameras: Array.from({ length: 2 }, (_, i) => ({ id: String(i), name: 'Cam', lat: 1, lng: 2,
      provider: 'Public', image: 'https://news.example/' + 'x'.repeat(size) })),
  });
  const rows = Array.from({ length: 18 }, (_, i) => large('Filled ' + i, 3150));
  const before = [edited, b, ...rows];
  const bigger = { ...checked, cameras: Array.from({ length: 5 }, () => large('More', 3500).cameras[0]) };
  const smaller = withSituationWatch(b, edited.watch!);
  const h = harness([bigger, smaller]);
  writeWorldScenes(h.deps.storage, before);
  const result = await reconcileWorldViews(before, h.deps);
  assert.equal(result.notListed, 1);
  assert.deepEqual(result.updated, [smaller]);
  const next = readWorldScenes(h.deps.storage);
  assert.deepEqual(next.slice(0, 2), [edited, smaller]);
  assert.deepEqual(h.withdrawn, []);
}

console.log('World Map saved views Memory tests passed.');
