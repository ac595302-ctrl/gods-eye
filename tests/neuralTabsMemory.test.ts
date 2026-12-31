import assert from 'node:assert/strict';
import { decodeNeuralTab, openRetainedNeuralTab, neuralTabHasSettings, neuralTabItem, neuralTabSignature, neuralTabSourceId, neuralTabSummary, portableNeuralTab, reconcileNeuralTabs, REMOVED_KEY, SENT_KEY, syncNeuralTabs, withdrawNeuralTab, type NeuralMapTab, type NeuralTabDeps } from '../src/features/neural-map/ui/neuralTabsMemory';
import { planAppMemoryWrite, type AdapterPlan } from '../src/platform/memory/adapter/appDataAdapter';
import type { RetainedAppRecordRef } from '../src/platform/memory/adapter/appDataReceiver';
import { memoryAdapterFeatureForSource } from '../src/shared/memoryAdapterContracts';
import { memoryOriginLabel } from '../src/shared/memoryOriginLabel';
import { parseNeuralTabLaunch } from '../src/shared/neuralTabLaunch';

// Neural Map tabs in Unified Memory (18 Dec 2026): one record per tab through the shared adapter, revised when the tab
// settles on a change, read back into the device list on opening, withdrawn only when the tab is deleted. Fake transport.
const SUBS = { entity: 'graph', logistics: 'flows', causality: 'drivers', appdata: 'browse' };
const workspace = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, scope: 'entity', tabs: SUBS, graphSource: 'world-memory', searchQuery: '', isIsolated: true, sourceIds: [], createdAt: 1_700_000_000_000, updatedAt: 1_700_000_100_000, ...more });
const primary = workspace('map-1-aaaaaa', 'Primary Map', { isIsolated: false });
const ports = workspace('map-2-bbbbbb', 'Port delays', { rootObjectIds: ['wmobj_a', 'wmobj_b', 'wmobj_a'], includeNeighbours: false, searchQuery: 'strait',
  selections: [{ objectId: 'wmobj_c', key: 'record:wmobj_c', label: 'Harbour authority' }, { query: 'topic:shipping', key: 'topic:shipping', label: '#shipping' }],
  provenance: { apps: ['global-feed', 'global-feed'], publishedFrom: '2026-12-01' }, excludedRecordIds: ['wmobj_x'], nodeConstruct: { recordId: 'r', sourceId: 's', namespace: 'n', action: 'open' },
  camera: { x: 1 }, loadedPages: 4 });

// What is kept: the map's settings, bounded and checked. Device presentation (camera, loaded pages, graph source) is not.
const tab = portableNeuralTab(ports)!;
assert.deepEqual(tab.rootObjectIds, ['wmobj_a', 'wmobj_b'], 'roots are unique');
assert.deepEqual(tab.selections, [{ objectId: 'wmobj_c', key: 'record:wmobj_c', label: 'Harbour authority' }, { query: 'topic:shipping', key: 'topic:shipping', label: '#shipping' }]);
assert.deepEqual(tab.provenance, { apps: ['global-feed'], publishedFrom: '2026-12-01' });
assert.equal(tab.includeNeighbours, false);
assert.ok(!('camera' in tab) && !('loadedPages' in tab) && !('graphSource' in tab));
for (const [why, bad] of Object.entries({ 'no id': { ...ports, id: '' }, 'an id that is not a plain token': { ...ports, id: 'map 2/../x' }, 'no name': { ...ports, name: '  ' },
  'a search longer than its limit': { ...ports, searchQuery: 'x'.repeat(2_001) }, 'an unknown sub-tab shape': { ...ports, tabs: { entity: 'graph' } },
  'a source filter with an unknown field': { ...ports, provenance: { anything: 1 } }, 'a selection that is not a record, topic or text': { ...ports, selections: [{ query: 'drop table', key: 'k', label: 'l' }] },
  'nine selections': { ...ports, selections: Array.from({ length: 9 }, (_, at) => ({ objectId: 'o' + at, key: 'k' + at, label: 'l' })) } }))
  assert.equal(portableNeuralTab(bad), null, `refused: ${why}`);
assert.equal(portableNeuralTab(null), null);
assert.equal(portableNeuralTab({ ...ports, nodeConstruct: { recordId: 'r', extra: 1 } })!.nodeConstruct, undefined, 'a construct pointer of another shape is left out, the tab is kept');

// Hidden records: the device keeps up to 100,000; a record keeps 5,000 and says how many it left out.
const many = portableNeuralTab({ ...ports, excludedRecordIds: Array.from({ length: 5_250 }, (_, at) => 'wmobj_' + at) })!;
assert.equal(many.excludedRecordIds!.length, 5_000);
assert.equal(many.excludedRecordsNotKept, 250);
assert.match(neuralTabSummary(many), /5,250 hidden records \(the first 5,000 are kept\)/);
assert.equal(portableNeuralTab(many)!.excludedRecordsNotKept, 250, 'the count survives a round trip');

// The record: stable ID, readable title and sentence, and it decodes back to the same tab.
const plan = planAppMemoryWrite('neural-map-tabs', neuralTabItem(tab));
assert.equal(plan.mode, 'retained');
if (plan.mode !== 'retained') throw Error('unreachable');
assert.equal(plan.packet.id, neuralTabSourceId('map-2-bbbbbb'));
assert.equal(plan.packet.id, 'wm_app_data_neural-map-tabs_map-2-bbbbbb');
assert.equal(plan.packet.title, 'Neural map · Port delays');
const payload = JSON.parse(plan.packet.text!);
assert.deepEqual(decodeNeuralTab(payload), tab);
assert.equal(payload.content.data.summary, `Neural Map tab "Port delays" (changed ${new Date(1_700_000_100_000).toUTCString()}): entity graph; 2 root records without their neighbours; selections: Harbour authority, #shipping; search "strait"; its own sources only; 2 source filters; 1 hidden record; a saved construct.`);
assert.equal(decodeNeuralTab({ content: { data: { schema: 'other', tab } } }), null, 'another format is not read as a tab');
assert.equal(decodeNeuralTab({ content: { data: { schema: 'gods-eye.neural-map-tab.v1', tab: { ...tab, provenance: { anything: 1 } } } } }), null, 'a kept tab is checked again when it is read');
assert.equal(memoryAdapterFeatureForSource('neural-map-tabs')?.id, 'neural-map', 'Settings > Memory: the Neural Map switch covers the tabs');
assert.equal(memoryOriginLabel('neural-map-tabs'), 'Neural Map tabs');

// A tab that was only looked at is not a change; a changed setting is.
assert.equal(neuralTabSignature(portableNeuralTab({ ...ports, updatedAt: 1_800_000_000_000 })!), neuralTabSignature(tab));
assert.notEqual(neuralTabSignature(portableNeuralTab({ ...ports, searchQuery: 'canal' })!), neuralTabSignature(tab));
assert.notEqual(neuralTabSignature(portableNeuralTab({ ...ports, name: 'Port delays 2' })!), neuralTabSignature(tab));
// The first tab with no settings is the app-wide map every device has.
assert.equal(neuralTabHasSettings(portableNeuralTab(primary)!, 0), false);
assert.equal(neuralTabHasSettings(portableNeuralTab({ ...primary, searchQuery: 'x' })!, 0), true);
assert.equal(neuralTabHasSettings(portableNeuralTab(workspace('map-9-zzzzzz', 'Investigation 2'))!, 1), true, 'a later tab is the operator\'s own, also when empty');

function harness(memory: NeuralMapTab[] = [], refuse: string[] = []) {
  const values = new Map<string, string>(), writes: string[] = [], withdrawn: [string, string][] = [];
  const refs = (): RetainedAppRecordRef[] => memory.map(item => ({ recordId: 'obj_' + item.id, sourceId: neuralTabSourceId(item.id), namespace: 'payload', title: item.name }));
  const deps: NeuralTabDeps = {
    write: async (next: AdapterPlan) => { if (next.mode !== 'retained') return { status: next.mode, reason: next.reason }; if (refuse.includes(next.packet.id!)) throw Error('offline'); writes.push(next.packet.id!); return { status: 'queued' }; },
    list: async input => { assert.equal(input.topic, 'neural-map-tab'); assert.ok(input.limit <= 60); return refs().slice(0, input.limit); },
    receive: async (ref, decode) => { const item = memory.find(entry => neuralTabSourceId(entry.id) === ref.sourceId)!; const value = decode({ content: neuralTabItem(item).content }); return value ? { status: 'received', contract: 'x' as never, ref, value } : { status: 'unsupported', contract: 'x' as never, ref, message: 'no' }; },
    withdraw: async (id, reason) => { withdrawn.push([id, reason]); },
    storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } },
  };
  return { deps, writes, withdrawn, values };
}

// A settled change: only tabs that differ from what was sent are written; a second pass writes nothing.
{
  const h = harness();
  assert.deepEqual(await syncNeuralTabs([primary, ports], h.deps), { sent: 1, failed: 0, notKept: 0, more: false, reason: '' });
  assert.deepEqual(h.writes, [neuralTabSourceId('map-2-bbbbbb')], 'the untouched first tab is not sent');
  assert.equal((await syncNeuralTabs([primary, { ...ports, updatedAt: Date.now() }], h.deps)).sent, 0, 'looking at a tab writes nothing');
  assert.equal((await syncNeuralTabs([primary, { ...ports, searchQuery: 'canal' }], h.deps)).sent, 1, 'a changed tab revises its record');
  assert.equal(h.writes.length, 2);
  assert.equal((await syncNeuralTabs([{ ...primary, searchQuery: 'tariffs' }, { ...ports, searchQuery: 'canal' }], h.deps)).sent, 1, 'the first tab is sent once it has a setting');
  // A tab that cannot be kept is counted, and the others still go (here with the first tab, whose setting was removed).
  assert.deepEqual(await syncNeuralTabs([primary, { ...ports, id: 'bad id' }, workspace('map-3-cccccc', 'Third')], h.deps), { sent: 2, failed: 0, notKept: 1, more: false, reason: '' });
}
// A tab renamed from the sidebar keeps its change time. Its new version still has a number of its own: Memory refuses other
// content under a number it has (F-819, the "http-409" of 24 Dec 2026).
{
  const h = harness(), numbers: number[] = [], { write } = h.deps;
  h.deps.write = async plan => { if (plan.mode === 'retained') numbers.push(Number((plan.packet.metadata as Record<string, unknown>).sourceRevisionNumber)); return write(plan); };
  await syncNeuralTabs([primary, ports], h.deps); await new Promise(resolve => setTimeout(resolve, 5));
  await syncNeuralTabs([primary, { ...ports, name: 'Ports, second look' }], h.deps);
  assert.equal(numbers.length, 2); assert.ok(numbers.every(Number.isSafeInteger) && numbers[1] > numbers[0], `the second version is newer: ${numbers}`);
}
// The first tab, once sent, is revised when its last setting is removed; otherwise Memory keeps the old words.
{
  const h = harness();
  await syncNeuralTabs([{ ...primary, cleared: true }], h.deps);
  assert.equal((await syncNeuralTabs([primary], h.deps)).sent, 1);
  assert.equal((await syncNeuralTabs([primary], h.deps)).sent, 0);
}
// A failed send is not marked as sent, so the next pass sends it; one pass is bounded.
{
  const h = harness([], [neuralTabSourceId('map-2-bbbbbb')]);
  const first = await syncNeuralTabs([primary, ports], h.deps);
  assert.deepEqual([first.sent, first.failed, first.reason], [0, 1, 'offline']);
  assert.equal(h.values.get(SENT_KEY), undefined);
  const lots = Array.from({ length: 65 }, (_, at) => workspace(`map-${at}-many`, `Investigation ${at}`));
  const pass = await syncNeuralTabs([primary, ...lots], harness().deps);
  assert.deepEqual([pass.sent, pass.more], [60, true]);
}
// The operator paused the Neural Map contribution: nothing is written and the reason is given.
{
  const h = harness();
  h.deps.write = async () => ({ status: 'working-state', reason: 'Neural Map does not send to Unified Memory (Settings > Memory).' });
  const paused = await syncNeuralTabs([primary, ports], h.deps);
  assert.deepEqual([paused.sent, paused.failed], [0, 1]);
  assert.match(paused.reason, /Settings > Memory/);
}
// Opening: Memory holds a tab saved on another device and one this device deleted; the device holds its own two.
{
  const elsewhere = portableNeuralTab(workspace('map-7-other', 'Other device', { searchQuery: 'grain' }))!, deleted = portableNeuralTab(workspace('map-8-gone', 'Deleted here'))!;
  const h = harness([elsewhere, deleted, tab]);
  h.values.set(REMOVED_KEY, JSON.stringify(['map-8-gone']));
  const result = await reconcileNeuralTabs([primary, ports], h.deps);
  assert.deepEqual(result.added.map(item => item.id), ['map-7-other'], 'the tab from the other device is added; the deleted one is not');
  assert.deepEqual(h.writes, [neuralTabSourceId('map-2-bbbbbb')], 'the device copy of a shared tab is the working copy and is sent once');
  // The added tab then sits in the device list: it is not written straight back, and nothing is sent twice.
  const again = await reconcileNeuralTabs([primary, ports, { ...workspace('x', 'x'), ...elsewhere }], h.deps);
  assert.deepEqual([again.added.length, again.sent], [0, 0]);
  assert.equal(h.writes.length, 1);
}
// A restored older store: a tab this device sent is missing from Memory, so it is sent again.
{
  const h = harness();
  await syncNeuralTabs([primary, ports], h.deps);
  const result = await reconcileNeuralTabs([primary, ports], h.deps);
  assert.equal(result.sent, 1);
  assert.equal(h.writes.length, 2);
}
// A lost or unreadable device list never withdraws anything: only the delete action does.
{
  const h = harness([tab]);
  await syncNeuralTabs([primary, ports], h.deps);
  const result = await reconcileNeuralTabs([primary], h.deps);
  assert.deepEqual(result.added.map(item => item.id), ['map-2-bbbbbb'], 'the tab comes back from Memory');
  assert.deepEqual(h.withdrawn, []);
  assert.equal(await withdrawNeuralTab('map-2-bbbbbb', h.deps), true);
  assert.deepEqual(h.withdrawn, [[neuralTabSourceId('map-2-bbbbbb'), 'operator_deleted_map_tab']]);
  assert.deepEqual((await reconcileNeuralTabs([primary], h.deps)).added, [], 'a deleted tab is not added back while its record is still listed');
  assert.equal(await withdrawNeuralTab('map-never-sent', h.deps), false, 'a tab that was never sent has no record to withdraw');
  assert.equal(h.withdrawn.length, 1);
  assert.deepEqual(JSON.parse(h.values.get(REMOVED_KEY)!), ['map-2-bbbbbb', 'map-never-sent']);
}
// A map tab's record opened from the Library: the tab is read from its own record. A tab this device lacks gets its
// sent mark and loses its removed mark; a tab it holds changes nothing on the device. Opening writes nothing.
{
  const launch = { recordId: 'obj_' + tab.id, sourceId: neuralTabSourceId(tab.id), namespace: 'payload' };
  const h = harness([tab]);
  h.values.set(REMOVED_KEY, JSON.stringify([tab.id, 'other']));
  const opened = await openRetainedNeuralTab(launch, () => false, h.deps);
  assert.equal(opened?.id, tab.id);
  assert.equal(opened?.name, 'Port delays');
  assert.equal(JSON.parse(h.values.get(SENT_KEY)!)[tab.id], neuralTabSignature(tab));
  assert.deepEqual(JSON.parse(h.values.get(REMOVED_KEY)!), ['other']);
  await syncNeuralTabs([primary, ports], h.deps);
  assert.deepEqual(h.writes, [], 'the opened tab is not written straight back');
  const held = harness([tab]);
  assert.equal((await openRetainedNeuralTab(launch, () => true, held.deps))?.id, tab.id);
  assert.equal(held.values.has(SENT_KEY), false, 'a tab this device holds keeps its own sent state');
  // A record whose content is another tab than its source names is refused; so is a record that is unavailable.
  const foreign = harness([{ ...tab, id: 'map-9-zzzzzz' }]);
  foreign.deps.receive = async (ref, decode) => ({ status: 'received', contract: 'x' as never, ref, value: decode({ content: neuralTabItem({ ...tab, id: 'map-9-zzzzzz' }).content })! });
  assert.equal(await openRetainedNeuralTab(launch, () => false, foreign.deps), null);
  const gone = harness([tab]);
  gone.deps.receive = async ref => ({ status: 'unavailable', contract: 'x' as never, ref, message: 'withdrawn' });
  assert.equal(await openRetainedNeuralTab(launch, () => false, gone.deps), null);
  assert.deepEqual([...held.writes, ...foreign.writes, ...gone.writes, ...held.withdrawn, ...h.withdrawn], []);
}
// The launch value: three bounded identifiers and a map tab's own source. Other keys are dropped.
assert.deepEqual(parseNeuralTabLaunch({ recordId: 'r', sourceId: 'wm_app_data_neural-map-tabs_map-2', namespace: 'n', title: 'x' }), { recordId: 'r', sourceId: 'wm_app_data_neural-map-tabs_map-2', namespace: 'n' });
for (const bad of [null, [], {}, 'wm_app_data_neural-map-tabs_a', { recordId: 'r', sourceId: 'wm_app_data_world-map-views_a', namespace: 'n' }, { recordId: 'r', sourceId: 'wm_app_data_neural-map-tabs_', namespace: 'n' },
  { recordId: '', sourceId: 'wm_app_data_neural-map-tabs_a', namespace: 'n' }, { recordId: 'r'.repeat(181), sourceId: 'wm_app_data_neural-map-tabs_a', namespace: 'n' }, { recordId: 'r', sourceId: 'wm_app_data_neural-map-tabs_a', namespace: 7 }])
  assert.equal(parseNeuralTabLaunch(bad), null);
console.log('Neural Map tabs: kept settings are bounded and checked, a settled change revises one record, opening adds tabs kept elsewhere, a tab record opens its map, only delete withdraws');
