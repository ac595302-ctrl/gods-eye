import assert from 'node:assert/strict';
import { applyLayerEdits, decodeMapLayerEdits, describeLayerEdit, layerEditsId, mergeLayerEdits, parseLayerEditLaunch, MAP_LAYER_EDITS_SCHEMA, type LayerEdit } from '../src/shared/mapLayerEdits';
import { layerEditYears } from '../src/shared/mapLayerEditBasics';
import { appMemoryRecordType, APP_MEMORY_RECORD_TYPES } from '../src/shared/memoryRecordContracts';

/** World Map layer edits made in Neural Map: merging keeps the published values and drops edits that return to them;
 * the three views (as published, edited, compare) show exactly the edits; a point whose published values changed since
 * is flagged; malformed sets and launches are refused. Made-up power plants. No network, no model. */
const plant = (id: string, label: string, size: number, lat = 30, lng = -97) => ({ id, label, kind: 'Gas', size, year: 2001, lat, lng, country: 'USA' });
const values = (row: ReturnType<typeof plant>) => ({ label: row.label, kind: row.kind, size: row.size, year: row.year, lat: row.lat, lng: row.lng });
const rows = [plant('P1', 'Alpha', 600), plant('P2', 'Bravo', 300), plant('P3', 'Charlie', 50)];
const at = '2026-11-27T20:00:00.000Z';
const update = (row: ReturnType<typeof plant>, change: Partial<ReturnType<typeof values>>): LayerEdit => ({ pointId: row.id, op: 'update', before: values(row), after: { ...values(row), ...change }, at });

let edits = mergeLayerEdits([], [update(rows[0], { size: 650 }), { pointId: 'P2', op: 'delete', before: values(rows[1]), after: null, at },
  { pointId: 'new-1', op: 'add', before: null, after: { label: 'Delta solar', kind: 'Solar', size: 20, year: 2025, lat: 30.5, lng: -97.5 }, at }]);
assert.equal(edits.length, 3);
// A second change to Alpha keeps the published `before`; changing it back removes the edit.
edits = mergeLayerEdits(edits, [update({ ...rows[0], size: 650 }, { size: 700 })]);
assert.deepEqual(edits.find(edit => edit.pointId === 'P1')!.before!.size, 600);
assert.equal(edits.find(edit => edit.pointId === 'P1')!.after!.size, 700);
assert.equal(mergeLayerEdits(edits, [update({ ...rows[0], size: 700 }, { size: 600 })]).some(edit => edit.pointId === 'P1'), false, 'back to the published value: no edit');
assert.equal(mergeLayerEdits(edits, [{ pointId: 'new-1', op: 'delete', before: { label: 'Delta solar', kind: 'Solar', size: 20, year: 2025, lat: 30.5, lng: -97.5 }, after: null, at }]).some(edit => edit.pointId === 'new-1'), false, 'an added point deleted again leaves nothing');
assert.equal(mergeLayerEdits([], [update(rows[2], {})]).length, 0, 'an update that changes nothing is not an edit');

const box = { west: -100, south: 25, east: -90, north: 35 };
assert.deepEqual(applyLayerEdits(rows, edits, 'original', box).map(row => row.id), ['P1', 'P2', 'P3'], 'as published: untouched');
const edited = applyLayerEdits(rows, edits, 'edited', box);
assert.deepEqual(edited.map(row => [row.id, row.size, row.edit || '']), [['P1', 700, 'updated'], ['P3', 50, ''], ['new-1', 20, 'added']]);
assert.equal(edited[0].original!.size, 600, 'an edited row carries its published values');
assert.equal(edited[2].country, 'USA', 'an added point takes the layer\'s other fields from a row, never undefined');
const compare = applyLayerEdits(rows, edits, 'compare', box);
assert.deepEqual(compare.map(row => [row.id, row.edit || '']), [['P1', 'updated'], ['P2', 'deleted'], ['P3', ''], ['new-1', 'added']]);
assert.equal(applyLayerEdits(rows, edits, 'edited', { west: 0, south: 0, east: 10, north: 10 }).some(row => row.id === 'new-1'), false, 'an added point outside the view is not drawn');
// The publisher revised Alpha since the edit: the edit still applies and says so.
assert.equal(applyLayerEdits([plant('P1', 'Alpha', 610)], edits, 'edited')[0].stale, true);

assert.equal(describeLayerEdit('power-plants', edits.find(edit => edit.pointId === 'P1')!), 'Capacity: 600 MW → 700 MW');
assert.equal(describeLayerEdit('power-plants', edits.find(edit => edit.pointId === 'P2')!), 'Removed Bravo');
assert.equal(describeLayerEdit('power-plants', edits.find(edit => edit.pointId === 'new-1')!), 'Added Delta solar');

const set = { schema: MAP_LAYER_EDITS_SCHEMA, id: layerEditsId('power-plants'), layer: 'power-plants', datasetId: 'wri-power-plants', revision: '2026-11-26-aaaaaaaaaaaa', name: 'Power plants · edits', updatedAt: at, from: { feature: 'neural-map' }, edits };
assert.deepEqual(decodeMapLayerEdits({ content: { data: set } }), set, 'read back through the adapter envelope');
assert.equal(decodeMapLayerEdits({ content: { data: { ...set, edits: [{ ...edits[0], op: 'delete' }] } } }), null, 'a delete that still carries new values is refused');
assert.equal(decodeMapLayerEdits({ content: { data: { ...set, layer: 'satellites' } } }), null, 'only the editable layers');
assert.deepEqual(parseLayerEditLaunch({ layer: 'airports', bbox: [-98, 29, -95, 31] }), { layer: 'airports', bbox: [-98, 29, -95, 31] });
assert.equal(parseLayerEditLaunch({ layer: 'airports', bbox: [-98, 29, -95, 99] }), null);
// The years World Map shows travel with the launch (native, 28 Nov 2026: the editor listed 600 of all 417,968 events
// while World Map showed the last three years), and a year reads as a year in the review.
const conflictLaunch = parseLayerEditLaunch({ layer: 'conflict-events', bbox: [30, 10, 50, 40], recent: 3 })!;
assert.equal(layerEditYears(conflictLaunch), '&recent=3');
assert.equal(layerEditYears(parseLayerEditLaunch({ layer: 'conflict-events', bbox: [30, 10, 50, 40], from: 2014, to: 2014 })!), '&from=2014&to=2014');
assert.equal(layerEditYears(parseLayerEditLaunch({ layer: 'airports', bbox: [30, 10, 50, 40] })!), '');
assert.equal(parseLayerEditLaunch({ layer: 'conflict-events', bbox: [30, 10, 50, 40], recent: 0 }), null);
assert.equal(parseLayerEditLaunch({ layer: 'conflict-events', bbox: [30, 10, 50, 40], from: '2014' }), null);
assert.equal(parseLayerEditLaunch({ layer: 'conflict-events', bbox: [30, 10, 50, 40], toString: 1 }), null, 'no other field passes');
assert.equal(parseLayerEditLaunch({ layer: 'airports', bbox: [30, 10, 50, 40], label: 'x'.repeat(161) }), null);
assert.equal(describeLayerEdit('conflict-events', { pointId: 'ucdp-ged:1', op: 'update', at, before: { label: 'A', kind: 'state-based', size: 1200, year: 2022, lat: 1, lng: 2 },
  after: { label: 'A', kind: 'state-based', size: 1250, year: 2023, lat: 1, lng: 2 } }), 'Deaths (best estimate): 1,200 → 1,250; Year: 2022 → 2023');
assert.deepEqual(APP_MEMORY_RECORD_TYPES.map_layer_edits, { kind: 'claim', label: 'Map layer edits' });
assert.equal(appMemoryRecordType('map_layer_edits'), 'map_layer_edits');
console.log('Map layer edits: merges keep published values, the three views show exactly the edits, stale points are flagged, malformed sets are refused.');
