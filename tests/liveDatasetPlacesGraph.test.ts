import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Neural Map nodes through a places list (F-407 B2b), on SYNTHETIC ports with real isolated stores. Daily port calls
// that name ports only by the source's own port ID make port nodes keyed by the list's UN/LOCODE, so they join the same
// records a UN/LOCODE file makes. A new list version rewrites the graph; a code the list does not have makes no node;
// the list records the columns the graph reads (a version that drops one waits); stopping or moving the list while the
// graph reads it is refused; a withdrawn list leaves the graph failed with the reason.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-places-graph-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-places-graph-key';

const T = await import('../src/platform/datasets/shared/datasetTemplates');
const P = await import('../src/platform/datasets/shared/datasetPlaces');
const { datasetGraphSchema } = await import('../src/platform/datasets/shared/datasetContract');
const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { createDatasetMemory } = await import('../src/platform/datasets/server/datasetMemory');
const { createDatasetGraphMemory, previewDatasetGraph } = await import('../src/platform/datasets/server/datasetGraphMemory');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { canonicalObjectId } = await import('../src/platform/memory/server/identity/canonicalObjectId');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');

const ports = T.datasetTemplate('port-activity')!;
const callsTable = T.templateTable(ports, 'port_calls')!, listTable = T.templateTable(ports, 'port_places')!;
const memory = new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB);
const store = liveDatasets(), ingest = new LiveDatasetIngest(store);
const record = createDatasetMemory({ store: () => store, memory: () => memory, refusal: () => null, modelsMayRead: () => false });
const graphs = createDatasetGraphMemory({ store: () => store, memory: () => memory, refusal: () => null, modelsMayRead: () => false });
const settle = async () => { for (let pass = 0; pass < 3; pass++) { record.flushNow(); await graphs.settled(); } };
const csv = (lines: string[]) => Buffer.from(lines.join('\n') + '\n', 'utf8');
const refused = async (run: () => unknown, pattern: RegExp) => {
  try { await run(); } catch (reason) { assert.match((reason as Error).message, pattern); return; }
  assert.fail(`expected a refusal matching ${pattern}`);
};

try {
  async function make(table: typeof callsTable, name: string, lines: string[], places?: (match: ReturnType<typeof T.matchTemplateTable>) => { from: string; column: string; key: string }) {
    const staged = await ingest.stage(csv(lines), `${name}.csv`, 'text/csv');
    const preview = await ingest.preview({ original: staged.sha256 });
    const match = T.matchTemplateTable(table, preview.columns);
    assert.ok(T.tableMatchReady(match), JSON.stringify(match));
    const input = T.templateCreateInput(ports, table, { original: staged.sha256, read: preview.read, columns: preview.columns }, match,
      { name, sensitivity: 'normal', source: { kind: 'upload' }, ...(places ? { places: places(match) } : {}) });
    const { dataset, work } = ingest.create(input);
    assert.equal((await work).revision?.status, 'accepted');
    return { dataset: store.get(dataset.id), match };
  }
  const header = 'portid,LOCODE,portname,country,lat,lon';
  const list = await make(listTable, 'Port locations (synthetic)', [header,
    'port9001,TLHRA,Example Harbour A,Testland,10.5,20.25',
    'port9002,TLHRB,Example Harbour B,Testland,-12.75,45.5']);
  const calls = await make(callsTable, 'Port calls by port ID (synthetic)', ['date,portid,portname,n_total',
    '2026-12-01,port9001,Example A,40', '2026-12-02,port9001,Example A,41', '2026-12-01,port9002,Example B,50', '2026-12-01,port9005,Example E,7'],
    match => ({ from: list.dataset.id, column: match.mapping.port_id!, key: list.match.mapping.port_id! }));
  // Another dataset already keyed by UN/LOCODE: Example Harbour A is in Memory through it.
  const byCode = await make(callsTable, 'Port calls by UN/LOCODE (synthetic)', ['Port code,Date,Port calls,Latitude,Longitude', 'TLHRA,2026-12-01,39,10.5,20.25']);
  await ingest.update(byCode.dataset.id, { graph: { nodes: [{ column: byCode.match.mapping.port_code! }], links: [], numbers: [] } });
  await settle();
  assert.equal(store.graphRecord(byCode.dataset.id)!.state.status, 'written');
  const harbourA = memory.getWorldMemoryObject(canonicalObjectId('registry:unlocode:TLHRA')) as { id: string };
  assert.ok(harbourA, 'the UN/LOCODE file made the port record');

  // ---------- the graph reads the list's UN/LOCODE and name ----------
  const code = P.PLACES_REF + list.match.mapping.port_code!, name = P.PLACES_REF + list.match.mapping.port_name!;
  const graph = { nodes: [{ column: code, label: name }], links: [], numbers: [calls.match.mapping.calls!] };
  assert.doesNotThrow(() => datasetGraphSchema.parse(graph), 'a places column is a valid graph column');
  assert.throws(() => datasetGraphSchema.parse({ ...graph, numbers: [code] }), 'numbers come from the dataset’s own columns');
  const preview = await previewDatasetGraph(store, memory, calls.dataset.id, graph);
  assert.equal(preview.problem, undefined, preview.problem);
  assert.deepEqual(preview.nodes.map(node => [node.name, node.total, node.found, node.created, node.kept, node.blank]),
    [['Port code (from “Port locations (synthetic)”)', 2, 1, 1, 0, 1]], 'port9005 is not in the list: its row makes no node');
  assert.deepEqual(preview.nodes[0].examples.sort(), ['Example Harbour A', 'Example Harbour B']);

  await ingest.update(calls.dataset.id, { graph });
  // Its own binding names only its own columns; the list's use names the list columns the graph reads.
  assert.deepEqual(store.bindings(calls.dataset.id).map(binding => binding.columns), [[calls.match.mapping.calls]]);
  const use = () => store.bindings(list.dataset.id).find(binding => binding.consumer.id === P.placesConsumerId(calls.dataset.id))!;
  assert.deepEqual(new Set(use().columns), new Set([list.match.mapping.port_id, list.match.mapping.lat, list.match.mapping.lng, list.match.mapping.port_code, list.match.mapping.port_name]));
  assert.equal(use().consumer.label, 'Places and Neural Map nodes for “Port calls by port ID (synthetic)”', 'the list’s Used in names both uses');
  await settle();
  const written = store.graphRecord(calls.dataset.id)!;
  assert.equal(written.state.status, 'written', JSON.stringify(written.state));
  assert.deepEqual([written.state.nodes, written.state.found, written.state.created, written.state.described], [2, 1, 1, 2]);
  assert.equal(written.nodes[`${code}:TLHRA`].objectId, harbourA.id, 'the port-ID file joins the record the UN/LOCODE file made');
  const harbourB = memory.getWorldMemoryObject(canonicalObjectId('registry:unlocode:TLHRB')) as { displayLabel: string; identifiers: Record<string, string> };
  assert.equal(harbourB.displayLabel, 'Example Harbour B');
  assert.equal(harbourB.identifiers.unlocode, 'TLHRB');

  // ---------- a new list version: port9002's UN/LOCODE is corrected, so the graph is rewritten ----------
  const staged = await ingest.stage(csv([header, 'port9001,TLHRA,Example Harbour A,Testland,10.5,20.25', 'port9002,TLHRZ,Example Harbour B,Testland,-12.75,45.5']), 'ports-v2.csv', 'text/csv');
  assert.equal((await ingest.revise(list.dataset.id, staged.sha256, { actor: 'operator', observedAt: new Date().toISOString(), background: false })).revision?.status, 'accepted');
  await settle();
  const rewritten = store.graphRecord(calls.dataset.id)!;
  assert.equal(rewritten.state.status, 'written');
  assert.notEqual(rewritten.state.mappingHash, written.state.mappingHash, 'the list version is part of what was written');
  assert.ok(rewritten.nodes[`${code}:TLHRZ`], 'the corrected code is a node');
  assert.ok(memory.getWorldMemoryObject(canonicalObjectId('registry:unlocode:TLHRZ')));
  assert.equal(Object.keys(rewritten.describes).some(ref => ref === `${code}:TLHRB`), false, 'the old code no longer carries the figures');

  // ---------- refusals while the graph reads the list ----------
  await refused(() => ingest.update(calls.dataset.id, { places: null }), /Its Neural Map graph reads columns of this places list: take them off the graph first\./);
  const other = await make(listTable, 'Other port locations (synthetic)', [header, 'port9001,TLHRA,Example Harbour A,Testland,10.5,20.25']);
  await refused(() => ingest.update(calls.dataset.id, { places: { ...store.get(calls.dataset.id).places!, from: other.dataset.id, key: other.match.mapping.port_id! } }), /take them off the graph before choosing another list/);
  await refused(() => ingest.update(byCode.dataset.id, { graph: { nodes: [{ column: code }], links: [], numbers: [] } }), /choose the places list in Columns first/);
  // A list version that drops a column the graph reads waits for the operator.
  const noCode = await ingest.stage(csv(['portid,portname,country,lat,lon', 'port9001,Example Harbour A,Testland,10.5,20.25']), 'ports-no-code.csv', 'text/csv');
  assert.equal((await ingest.revise(list.dataset.id, noCode.sha256, { actor: 'operator', observedAt: new Date().toISOString(), background: false })).revision?.status, 'held');

  // ---------- the list withdrawn: the graph says why and keeps what it wrote ----------
  ingest.withdraw(list.dataset.id);
  await settle();
  const after = store.graphRecord(calls.dataset.id)!;
  assert.equal(after.state.status, 'failed');
  assert.match(after.state.message ?? '', /^Its places list “Port locations \(synthetic\)” was withdrawn, so the nodes it gives are not updated\./);
  assert.ok(memory.getWorldMemoryObject(canonicalObjectId('registry:unlocode:TLHRA')), 'a record another dataset holds stays');

  // Taking the graph off, then the places, works in that order.
  await ingest.update(calls.dataset.id, { graph: null });
  await ingest.update(calls.dataset.id, { places: null });
  assert.equal(store.get(calls.dataset.id).places, undefined);
} finally {
  graphs.stop();
  record.stop();
  memory.close();
  getWorkspaceDb().close();
}
console.log('live dataset places graph: port-ID rows become UN/LOCODE nodes through the list and join the record a UN/LOCODE file made, missing codes make no node, own and list columns recorded on their uses, a new list version rewrites the graph, stop/move/no-list refused, a version dropping a read column waits, withdrawn list fails the graph with the reason');
