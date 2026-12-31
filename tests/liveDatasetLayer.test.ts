import assert from 'node:assert/strict';
import { datasetLayerColumns, datasetLayerCsv, type DatasetLayerAnswer, type DatasetLayerColumn } from '../src/platform/datasets/shared/datasetLayer';
import { applyLayerRule, computedLayerCapture, type LayerRule } from '../src/features/world-map/runtime/computedLayer';
import { carryLayerRule, liveLayerTable } from '../src/features/world-map/runtime/liveLayerTable';
import { readIncomingLayerTable } from '../src/features/world-map/runtime/incomingLayerTable';
import { liveDatasetLayerSource } from '../src/features/world-map/runtime/layerSourceIdentity';

// A live dataset as a World Map layer (F-407 A4), on SYNTHETIC ports. The place comes from the columns the operator
// marked latitude and longitude, never from header names; a rule survives a new version by column ID.
const column = (id: string, name: string, type: string, role: string, extra: Partial<DatasetLayerColumn> = {}): DatasetLayerColumn => ({ id, name, type, role, ...extra });
const ports = [column('c1', 'Port code', 'text', 'place', { place: { match: 'un-locode' } }), column('c2', 'Date', 'date', 'time'), column('c3', 'Calls', 'number', 'measure'),
  column('c4', 'Operator', 'text', 'entity'), column('c5', 'Lat', 'number', 'latitude'), column('c6', 'Lon', 'number', 'longitude'), column('c7', 'Berths', 'number', 'dimension')];

// Columns from meanings: label prefers the thing, measures marked as measures come first, dates are dates.
{
  const found = datasetLayerColumns(ports);
  assert.ok(!('problem' in found));
  assert.deepEqual(found, { lat: 4, lng: 5, label: 3, numeric: [2, 6], dates: [1], categories: [0, 3] });
  // A header named "latitude" without the meaning is not a place.
  const unmarked = datasetLayerColumns([column('c1', 'Port code', 'text', 'place', { place: { match: 'un-locode' } }), column('c2', 'latitude', 'number', 'measure'), column('c3', 'longitude', 'number', 'measure')]);
  assert.ok('problem' in unmarked);
  assert.match(unmarked.problem, /“Port code” holds port codes \(UN\/LOCODE\), which are not guessed into points\. In Analytics \(Live data, Columns\), choose a places list/);
  assert.match((datasetLayerColumns([column('c1', 'Name', 'text', 'dimension')]) as { problem: string }).problem, /^Mark a latitude and a longitude column/);
  // A code is named before a name (only a code can be looked up), and a readable place name labels a point before a code.
  const both = [column('c1', 'Port name', 'text', 'place', { place: { match: 'name' } }), column('c2', 'Port code', 'text', 'place', { place: { match: 'un-locode' } }), column('c3', 'Calls', 'number', 'measure')];
  assert.match((datasetLayerColumns(both) as { problem: string }).problem, /^“Port code” holds port codes/);
  const placedBoth = datasetLayerColumns([...both.slice().reverse(), column('c5', 'Lat', 'number', 'latitude'), column('c6', 'Lon', 'number', 'longitude')]);
  assert.ok(!('problem' in placedBoth) && placedBoth.label === 2, 'Port name labels the point');
  assert.match((datasetLayerColumns([column('c1', 'Lat', 'number', 'latitude'), column('c2', 'Lon', 'number', 'longitude'), column('c3', 'Name', 'text', 'dimension')]) as { problem: string }).problem, /no number or date column/);
}
// The kept input text quotes cells that look like formulas, never negative numbers.
assert.equal(datasetLayerCsv(['Name', 'Value'], [['=SUM(A1)', '-12.5'], ['a,b', '']]), 'Name,Value\n"\'=SUM(A1)",-12.5\n"a,b",\n');

const answer = (revision: number, columnIds: string[], headers: string[], rows: string[][]): DatasetLayerAnswer => {
  const columns = datasetLayerColumns(columnIds.map(id => ports.find(item => item.id === id)!));
  assert.ok(!('problem' in columns));
  return { datasetId: 'ds_00000000-0000-4000-8000-000000000001', name: 'Port calls (synthetic)', revision, latestRevision: revision, acceptedAt: '2026-12-05T10:00:00.000Z', status: 'active', total: rows.length, truncated: false, headers, columnIds, rows, columns };
};
const v1 = answer(1, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'], ['Port code', 'Date', 'Calls', 'Operator', 'Lat', 'Lon', 'Berths'], [
  ['NLRTM', '2026-12-01', '41', 'Synthetic Terminals', '51.95', '4.14', '12'],
  ['SGSIN', '2026-12-01', '88', 'Example Port Group', '1.26', '103.84', '30'],
  ['DEHAM', '2026-12-01', '', 'Example Port Group', '53.54', '9.98', '9'],
]);
const t1 = liveLayerTable(v1, v1.columns!, false);
assert.equal(t1.inputText!.split('\n')[0], 'Port code,Date,Calls,Operator,Lat,Lon,Berths');
const rule: LayerRule = { measure: 2, mode: 'value', filters: [{ column: 3, value: 'Example Port Group' }], order: 'desc', min: 50 };
const r1 = applyLayerRule(t1, v1.columns!, rule);
assert.deepEqual(r1.points.map(point => [point.label, point.value]), [['Example Port Group', 88]]);
assert.equal(r1.unmeasured, 1, 'a blank count is left out and counted, never zero');

// Version 2 reorders the columns and drops Berths: the rule follows Calls and Operator by ID.
const v2 = answer(2, ['c6', 'c5', 'c4', 'c3', 'c2', 'c1'], ['Lon', 'Lat', 'Operator', 'Calls', 'Date', 'Port code'], [
  ['4.14', '51.95', 'Synthetic Terminals', '44', '2026-12-02', 'NLRTM'],
  ['103.84', '1.26', 'Example Port Group', '91', '2026-12-02', 'SGSIN'],
  ['9.98', '53.54', 'Example Port Group', '60', '2026-12-02', 'DEHAM'],
]);
const t2 = liveLayerTable(v2, v2.columns!, false);
const carried = carryLayerRule(rule, t1, t2, { measure: v2.columns!.numeric[0], mode: 'value', filters: [], order: 'desc' });
assert.deepEqual(carried.rule, { measure: 3, mode: 'value', filters: [{ column: 2, value: 'Example Port Group' }], order: 'desc', min: 50 });
assert.deepEqual(carried.dropped, []);
assert.deepEqual(applyLayerRule(t2, v2.columns!, carried.rule).points.map(point => [point.label, point.value]), [['Example Port Group', 91], ['Example Port Group', 60]]);
// A measure that is gone falls back and says so; a filter whose column is gone is removed and named.
const onBerths = carryLayerRule({ measure: 6, mode: 'value', filters: [{ column: 0, value: 'NLRTM' }], order: 'asc', max: 20 }, t1, t2, { measure: 3, mode: 'value', filters: [], order: 'desc' });
assert.deepEqual(onBerths.rule, { measure: 3, mode: 'value', filters: [{ column: 5, value: 'NLRTM' }], order: 'desc' });
assert.deepEqual(onBerths.dropped, ['Berths is not in this version, so the layer measures Calls.']);

// Identity: one layer source per dataset, kept records name the version they came from.
assert.equal(liveDatasetLayerSource({ ...t2, liveDataset: t2.liveDataset! }).instanceId, 'dataset-ds_00000000-0000-4000-8000-000000000001');
const capture = computedLayerCapture(t2, carried.rule, applyLayerRule(t2, v2.columns!, carried.rule), 'synthetic');
assert.deepEqual(capture.liveDataset, { datasetId: 'ds_00000000-0000-4000-8000-000000000001', revision: 2 });
// Hand-offs: a dataset ID or a Memory record; anything else is refused.
assert.deepEqual(readIncomingLayerTable({ liveDatasetId: 'ds_00000000-0000-4000-8000-000000000001', name: 'Ports' }), { liveDatasetId: 'ds_00000000-0000-4000-8000-000000000001', name: 'Ports' });
assert.deepEqual(readIncomingLayerTable({ liveDatasetRecord: 'obj-synthetic-1' }), { liveDatasetRecord: 'obj-synthetic-1', name: 'Live dataset' });
assert.equal(readIncomingLayerTable({ liveDatasetId: '../etc' }), null);
assert.equal(readIncomingLayerTable({ liveDatasetRecord: 'has spaces' }), null);
console.log('live dataset layer: columns from meanings (codes not guessed), csv input, rule carried by column ID across versions, identity, hand-offs');
