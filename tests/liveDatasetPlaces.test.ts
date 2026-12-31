import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Places from a reference dataset (F-407 B2), on SYNTHETIC ports in a temporary workspace. A daily port-calls file that
// names ports only by the source's own port ID takes its World Map points from a ports list (port ID, UN/LOCODE,
// latitude, longitude). Both are made through the port activity template, as Analytics makes them. Matching is by an
// exact code; a code the list does not have, or gives two different points for, has no point; a list readable by fewer
// people is refused; the list records the use, so a list version that drops a column it reads waits for the operator.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-places-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-places-test-key';

const T = await import('../src/platform/datasets/shared/datasetTemplates');
const P = await import('../src/platform/datasets/shared/datasetPlaces');
const { datasetCreateSchema, datasetUpdateSchema } = await import('../src/platform/datasets/shared/datasetContract');
const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { readDatasetLayer } = await import('../src/platform/datasets/server/datasetLayerRead');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');

const ports = T.datasetTemplate('port-activity')!;
const callsTable = T.templateTable(ports, 'port_calls')!;
const listTable = T.templateTable(ports, 'port_places')!;
const store = liveDatasets();
const ingest = new LiveDatasetIngest(store);

const csv = (lines: string[]) => Buffer.from(lines.join('\n') + '\n', 'utf8');
async function make(table: typeof callsTable, name: string, file: string, lines: string[], sensitivity: 'normal' | 'private' | 'local_only' = 'normal', places?: (match: ReturnType<typeof T.matchTemplateTable>) => { from: string; column: string; key: string }) {
  const staged = await ingest.stage(csv(lines), file, 'text/csv');
  const preview = await ingest.preview({ original: staged.sha256 });
  const match = T.matchTemplateTable(table, preview.columns);
  assert.ok(T.tableMatchReady(match), JSON.stringify(match));
  const input = T.templateCreateInput(ports, table, { original: staged.sha256, read: preview.read, columns: preview.columns }, match,
    { name, sensitivity, source: { kind: 'upload' }, ...(places ? { places: places(match) } : {}) });
  assert.doesNotThrow(() => datasetCreateSchema.parse(input), 'the input is what the create route accepts');
  return { input, match, create: () => ingest.create(input) };
}

// ---------- the pure rules ----------
assert.equal(P.placeCode(' nl rtm '), 'NLRTM');
assert.equal(P.placeCode(4021), '4021');
assert.equal(P.placeCode(''), null);
assert.equal(P.placeCode(null), null);

// ---------- the ports list: port9003 is given twice at two different points, port9004 twice at the same point ----------
const listLines = ['portid,LOCODE,portname,country,lat,lon',
  'port9001,TLHRA,Example Harbour A,Testland,10.5,20.25',
  'port9002,TLHRB,Example Harbour B,Testland,-12.75,45.5',
  'port9003,TLHRC,Example Harbour C,Testland,30,60',
  'port9003,TLHRC,Example Harbour C (second entry),Testland,31,61',
  'port9004,TLHRD,Example Harbour D,Testland,5,5',
  'port9004,TLHRD,Example Harbour D,Testland,5,5'];
// Two rows per port ID would break a port-ID key, so this list is keyed by its own row order (the file's choice).
const listMade = await make(listTable, 'Port locations (synthetic)', 'ports.csv', listLines.filter((_, index) => index !== 4 && index !== 6));
assert.deepEqual([listMade.match.mapping.port_id, listMade.match.mapping.port_code, listMade.match.mapping.lat, listMade.match.mapping.lng].map(Boolean), [true, true, true, true]);
const { dataset: list, work: listWork } = listMade.create();
assert.equal((await listWork).revision?.status, 'accepted');
assert.ok(P.placesPoint(store.get(list.id).columns), 'the list has a latitude and a longitude by meaning');

// ---------- the calls file: port IDs only, one the list does not have ----------
const callLines = ['date,portid,portname,n_total'];
for (const [id, calls] of [['port9001', 40], ['port9002', 50], ['port9005', 7]] as const) callLines.push(`2026-12-01,${id},Example ${id},${calls}`, `2026-12-02,${id},Example ${id},${calls + 1}`);
const linked = await make(callsTable, 'Port calls (synthetic)', 'calls.csv', callLines, 'normal', match => {
  const link = T.templatePlacesLink(ports, 'port_calls', { port_calls: match.mapping, port_places: listMade.match.mapping });
  assert.deepEqual(link, { from: 'port_places', column: 'port_id', key: 'port_id' });
  return { from: list.id, column: match.mapping[link!.column]!, key: listMade.match.mapping[link!.key]! };
});
const { dataset: calls, work: callsWork } = linked.create();
assert.equal((await callsWork).revision?.status, 'accepted');
assert.deepEqual(store.get(calls.id).places, linked.input.places);

// The list lists the use under World Map, with the columns it reads.
const use = () => store.bindings(list.id).find(binding => binding.consumer.id === P.placesConsumerId(calls.id));
assert.equal(use()?.consumer.feature, 'world-map');
assert.equal(use()?.consumer.label, 'Places for “Port calls (synthetic)”');
assert.deepEqual(new Set(use()?.columns), new Set([listMade.match.mapping.port_id, listMade.match.mapping.lat, listMade.match.mapping.lng]));

// The summary says the dependent can go on the map, though it has no point of its own.
const summary = store.list().find(item => item.id === calls.id)!;
assert.equal(summary.hasPoint, false);
assert.equal(summary.mapReady, true);
assert.equal(store.list().find(item => item.id === list.id)!.hasPoint, true);

// ---------- the layer ----------
const layer = await readDatasetLayer(store, calls.id, undefined);
assert.equal(layer.problem, undefined, layer.problem);
assert.ok(layer.columns && !('problem' in layer.columns));
assert.deepEqual(layer.headers.slice(-2), ['Latitude (from Port locations (synthetic))', 'Longitude (from Port locations (synthetic))']);
assert.deepEqual(layer.columnIds.slice(-2), ['', ''], 'appended points have no column of their own');
assert.equal(layer.placed?.matched, 4);
assert.equal(layer.placed?.unmatched, 2);
assert.deepEqual(layer.placed?.missing, ['port9005'], 'a code the list does not have is named once');
assert.equal(layer.placed?.revision, 1);
const idAt = layer.headers.indexOf('Port ID');
const point = (id: string) => layer.rows.filter(row => row[idAt] === id).map(row => row.slice(-2));
assert.deepEqual(point('port9001'), [['10.5', '20.25'], ['10.5', '20.25']]);
assert.deepEqual(point('port9002'), [['-12.75', '45.5'], ['-12.75', '45.5']]);
assert.deepEqual(point('port9005'), [['', ''], ['', '']], 'no point is guessed');

// ---------- a new list version: a code at two different points is not chosen between; the same point twice is one ----------
{
  const staged = await ingest.stage(csv([...listLines, 'port9005,TLHRE,Example Harbour E,Testland,8,9']), 'ports-v2.csv', 'text/csv');
  // The template keys the list by port ID; a list with repeated port IDs must be keyed otherwise, so this version is a
  // separate dataset keyed by its row number.
  const preview = await ingest.preview({ original: staged.sha256 });
  const match = T.matchTemplateTable(listTable, preview.columns);
  const input = T.templateCreateInput(ports, listTable, { original: staged.sha256, read: preview.read, columns: preview.columns }, match, { name: 'Port locations with repeats (synthetic)', sensitivity: 'normal', source: { kind: 'upload' } });
  const rowKey = preview.columns.find(column => column.sourceHeader === 'portname')!.id;
  const repeated = ingest.create({ ...input, key: [rowKey], checks: [] });
  // Example Harbour D appears twice under one name, so the name key holds the version: accept it as the operator would.
  const outcome = await repeated.work;
  const accepted = outcome.revision?.status === 'held' ? await ingest.decide(repeated.dataset.id, outcome.revision.revision, { decision: 'accept' }) : outcome;
  assert.equal(accepted.revision?.status, 'accepted', JSON.stringify(accepted.revision?.heldReasons));
  await ingest.update(calls.id, { places: { from: repeated.dataset.id, column: linked.input.places!.column, key: match.mapping.port_id! } });
  assert.equal(use(), undefined, 'moving to another list leaves the first');
  assert.ok(store.bindings(repeated.dataset.id).some(binding => binding.consumer.id === P.placesConsumerId(calls.id)));
  const again = await readDatasetLayer(store, calls.id, undefined);
  assert.equal(again.placed?.ambiguous, 1, 'port9003 is at two points');
  assert.equal(again.placed?.matched, 6, 'port9005 is now in the list');
  // Back to the first list for the rest.
  await ingest.update(calls.id, { places: linked.input.places! });
  assert.ok(use());
  assert.equal(store.bindings(repeated.dataset.id).some(binding => binding.consumer.id === P.placesConsumerId(calls.id)), false);
}

// ---------- refusals ----------
const refused = async (run: () => unknown, pattern: RegExp) => {
  try { await run(); } catch (reason) { assert.match((reason as Error).message, pattern); assert.equal((reason as { statusCode?: number }).statusCode, 409); return; }
  assert.fail(`expected a refusal matching ${pattern}`);
};
// A list readable by fewer people cannot put its points where more can read them.
const privateList = (await make(listTable, 'Private port locations (synthetic)', 'private-ports.csv', listLines.slice(0, 3), 'private')).create();
await privateList.work;
await refused(() => ingest.update(calls.id, { places: { ...linked.input.places!, from: privateList.dataset.id, key: privateList.dataset.columns.find(column => column.sourceHeader === 'portid')!.id } }), /may be read by fewer people than this dataset/);
// A private dataset may use a normal list.
const privateCalls = (await make(callsTable, 'Private port calls (synthetic)', 'private-calls.csv', callLines, 'private', match => ({ from: list.id, column: match.mapping.port_id!, key: listMade.match.mapping.port_id! }))).create();
assert.equal((await privateCalls.work).revision?.status, 'accepted');
// Never its own list; never a dataset without points; never a name column.
await refused(() => ingest.update(calls.id, { places: { ...linked.input.places!, from: calls.id } }), /cannot be its own places list/);
await refused(() => ingest.update(list.id, { places: { from: calls.id, column: listMade.match.mapping.port_id!, key: linked.input.places!.column } }), /has its own latitude and longitude columns/);
const nameColumn = store.get(calls.id).columns.find(column => column.sourceHeader === 'portname')!;
await refused(() => ingest.update(calls.id, { places: { ...linked.input.places!, column: nameColumn.id } }), /matched by a code, never by a name|The code column is not in this dataset/);
await refused(() => ingest.update(calls.id, { places: { ...linked.input.places!, key: 'col_missing' } }), /The code column is not in/);
// Turning the code column into a place name while it is used is refused, with the reason.
await refused(() => ingest.update(calls.id, { columns: [{ id: linked.input.places!.column, role: 'place', place: { match: 'name' } }] }), /never by a name.*Its rows are placed with “Port locations \(synthetic\)”: change the places first\./);
assert.throws(() => datasetUpdateSchema.parse({ places: { from: 'not-a-dataset', column: 'a', key: 'b' } }));

// ---------- the list's use holds a version that drops a column it reads ----------
{
  const staged = await ingest.stage(csv(['portid,LOCODE,portname,country,lon', 'port9001,TLHRA,Example Harbour A,Testland,20.25']), 'ports-no-lat.csv', 'text/csv');
  const outcome = await ingest.revise(list.id, staged.sha256, { actor: 'operator', observedAt: new Date().toISOString(), background: false });
  assert.equal(outcome.revision?.status, 'held');
  assert.equal(store.get(list.id).acceptedRevision, 1, 'the points stay at the accepted version');
  assert.equal((await readDatasetLayer(store, calls.id, undefined)).placed?.matched, 4);
}

// ---------- stopping, withdrawing ----------
await ingest.update(calls.id, { places: null });
assert.equal(store.get(calls.id).places, undefined);
assert.equal(use(), undefined, 'stopping removes the use from the list');
assert.match((await readDatasetLayer(store, calls.id, undefined)).problem ?? '', /choose a places list there that gives a point for each code|Mark a latitude and a longitude column/);
assert.equal(store.list().find(item => item.id === calls.id)!.mapReady, false);
await ingest.update(calls.id, { places: linked.input.places! });
assert.ok(use());
ingest.withdraw(list.id);
assert.match((await readDatasetLayer(store, calls.id, undefined)).problem ?? '', /^Its places list “Port locations \(synthetic\)” was withdrawn/);
assert.equal(store.list().find(item => item.id === calls.id)!.mapReady, false);
await refused(() => ingest.update(calls.id, { places: linked.input.places! }), /was withdrawn, so it cannot place rows/);
// A withdrawn dependent leaves the list it used.
const privateUse = () => store.bindings(list.id).some(binding => binding.consumer.id === P.placesConsumerId(privateCalls.dataset.id));
ingest.withdraw(privateCalls.dataset.id);
assert.equal(privateUse(), false);

getWorkspaceDb().close();
console.log('live dataset places: codes compared exactly, ports list made from the template, use recorded on the list, layer points appended (matched, missing, ambiguous), list moved and back, sensitivity/self/name/missing refusals, held list version keeps the points, stop and withdrawal');
