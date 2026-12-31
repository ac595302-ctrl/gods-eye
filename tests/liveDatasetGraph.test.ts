import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A live dataset on Neural Map (F-407 A4), on SYNTHETIC ports and operators with real isolated stores: nodes keyed by
// what their column means, links with the operator's words, figures from each node's latest row; a new version updates
// the same records (no new node per refresh); a code others share joins the same record across datasets; names are
// never matched; removing a column or the graph, or withdrawing the dataset, withdraws what the graph wrote.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-graph-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-graph-key';

const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { createDatasetMemory } = await import('../src/platform/datasets/server/datasetMemory');
const { createDatasetGraphMemory, graphNodeIdentity, previewDatasetGraph } = await import('../src/platform/datasets/server/datasetGraphMemory');
const { GraphPlanner, graphMappingProblem, graphNodeValue } = await import('../src/platform/datasets/shared/datasetGraph');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { canonicalObjectId } = await import('../src/platform/memory/server/identity/canonicalObjectId');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');

// ---------- pure planning ----------
{
  const columns = [
    { id: 'c1', name: 'Port code', type: 'text', role: 'place', place: { match: 'un-locode' } },
    { id: 'c2', name: 'Operator', type: 'text', role: 'entity', entity: { kind: 'organization', scheme: 'name' } },
    { id: 'c3', name: 'Calls', type: 'number', role: 'measure' },
    { id: 'c4', name: 'Date', type: 'date', role: 'time' },
    { id: 'c5', name: 'Port name', type: 'text', role: 'dimension' },
  ];
  assert.equal(graphNodeValue(columns[0], ' nl rtm '), 'NLRTM', 'a code is read as that kind of code');
  assert.equal(graphNodeValue(columns[1], '  Example   Port Group '), 'Example Port Group', 'a name keeps its case');
  assert.equal(graphNodeValue({ id: 'x', name: 'IMO', type: 'text', role: 'entity', entity: { kind: 'vessel', scheme: 'imo' } }, 'IMO 9321483'), '9321483');
  assert.equal(graphNodeValue({ id: 'x', name: 'CIK', type: 'number', role: 'entity', entity: { kind: 'organization', scheme: 'cik' } }, 320193), '0000320193');
  assert.match(graphMappingProblem(columns, { nodes: [{ column: 'c3' }], links: [], numbers: [] })!, /“Calls” is not marked as a Thing or a Place/);
  assert.match(graphMappingProblem(columns, { nodes: [{ column: 'c1' }], links: [{ from: 'c1', to: 'c2', label: 'at' }], numbers: [] })!, /“Operator” is not one/);
  assert.match(graphMappingProblem(columns, { nodes: [{ column: 'c1' }], links: [], numbers: ['c5'] })!, /“Port name” is not a number column/);
  assert.equal(graphMappingProblem(columns, { nodes: [{ column: 'c1', label: 'c5' }, { column: 'c2' }], links: [{ from: 'c2', to: 'c1', label: 'operates at' }], numbers: ['c3'] }), null);
  const planner = new GraphPlanner(columns, { nodes: [{ column: 'c1', label: 'c5' }, { column: 'c2' }], links: [{ from: 'c2', to: 'c1', label: 'operates at' }], numbers: ['c3'] });
  planner.add({ key: 'NLRTM\u001f2026-12-02', values: { c1: 'NLRTM', c2: 'Synthetic Terminals', c3: 39, c4: '2026-12-02', c5: 'Rotterdam' } });
  planner.add({ key: 'NLRTM\u001f2026-12-01', values: { c1: 'NLRTM', c2: 'Synthetic Terminals', c3: 41, c4: '2026-12-01', c5: 'Rotterdam' } });
  planner.add({ key: 'SGSIN\u001f2026-12-01', values: { c1: 'SGSIN', c2: null, c3: 88, c4: '2026-12-01', c5: 'Singapore' } });
  const plan = planner.finish();
  assert.equal(plan.nodes.length, 3);
  assert.deepEqual(plan.nodes.find(node => node.ref === 'c1:NLRTM')!.latest, { rowKey: 'NLRTM\u001f2026-12-02', time: '2026-12-02', numbers: { c3: 39 } }, 'the latest row by date, not by file order');
  assert.equal(plan.nodes.find(node => node.ref === 'c1:NLRTM')!.label, 'Rotterdam');
  assert.equal(plan.blank.c2, 1);
  assert.deepEqual(plan.links.map(link => [link.from, link.to, link.rows]), [['c2:Synthetic Terminals', 'c1:NLRTM', 2]]);
  // Without a time column, a node on several rows has no single latest row.
  const noTime = new GraphPlanner(columns.filter(column => column.id !== 'c4'), { nodes: [{ column: 'c1' }], links: [], numbers: ['c3'] });
  noTime.add({ key: 'a', values: { c1: 'NLRTM', c3: 1 } }); noTime.add({ key: 'b', values: { c1: 'NLRTM', c3: 2 } }); noTime.add({ key: 'c', values: { c1: 'SGSIN', c3: 3 } });
  const noTimePlan = noTime.finish();
  assert.equal(noTimePlan.nodes.find(node => node.value === 'NLRTM')!.latest, null);
  assert.equal(noTimePlan.nodes.find(node => node.value === 'SGSIN')!.latest!.numbers.c3, 3);
  // Identity: a shared code joins by registry key; a name, a ticker or a bad code stays with the dataset.
  assert.equal(graphNodeIdentity('ds_x', columns[0] as never, 'NLRTM').key, 'registry:unlocode:NLRTM');
  assert.equal(graphNodeIdentity('ds_x', columns[1] as never, 'Synthetic Terminals').scope, 'dataset');
  assert.equal(graphNodeIdentity('ds_x', columns[0] as never, 'NL1').note, 'not a valid port or location code');
  assert.deepEqual(graphNodeIdentity('ds_x', { id: 'c9', role: 'entity', entity: { kind: 'instrument', scheme: 'ticker' } } as never, 'AAPL').identifiers, { ticker: 'AAPL' });
  assert.equal(graphNodeIdentity('ds_x', { id: 'c9', role: 'entity', entity: { kind: 'instrument', scheme: 'ticker' } } as never, 'AAPL').scope, 'dataset');
  assert.equal(graphNodeIdentity('ds_x', { id: 'c9', role: 'place', place: { match: 'country' } } as never, 'NLD').scope, 'registry');
}

// ---------- Memory ----------
const memory = new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB);
try {
  const store = liveDatasets(), ingest = new LiveDatasetIngest(store);
  let refused: string | null = null;
  const record = createDatasetMemory({ store: () => store, memory: () => memory, refusal: () => refused, modelsMayRead: () => false });
  const graphs = createDatasetGraphMemory({ store: () => store, memory: () => memory, refusal: () => refused, modelsMayRead: () => false });
  const settle = async () => { record.flushNow(); await graphs.settled(); record.flushNow(); await graphs.settled(); };
  const header = 'Port code,Port name,Date,Calls,Operator\n';
  const create = async (name: string, text: string, extra: Record<string, object> = {}) => {
    const staged = await ingest.stage(Buffer.from(text), 'ports.csv', 'text/csv');
    const preview = await ingest.preview({ original: staged.sha256 });
    const columns = preview.columns.map(column => ({ ...column, confirmed: true,
      ...(column.name === 'Port code' ? { role: 'place' as const, place: { match: 'un-locode' as const } } : {}),
      ...(column.name === 'Operator' ? { role: 'entity' as const, entity: { kind: 'organization' as const, scheme: 'name' as const } } : {}),
      ...(column.name === 'Port name' ? { role: 'dimension' as const } : {}), ...(extra[column.name] ?? {}) }));
    const { dataset } = ingest.create({ name, original: staged.sha256, read: preview.read, transaction: 'snapshot', columns, key: [columns.find(c => c.name === 'Port code')!.id, columns.find(c => c.name === 'Date')!.id], source: { kind: 'upload' }, checks: [], sensitivity: 'normal' } as never);
    for (let wait = 0; wait < 200 && !store.get(dataset.id).acceptedRevision; wait++) await new Promise(resolve => setTimeout(resolve, 20));
    return store.get(dataset.id);
  };
  const v1 = header + 'NLRTM,Rotterdam,2026-12-01,41,Synthetic Terminals\nNLRTM,Rotterdam,2026-12-02,39,Synthetic Terminals\nSGSIN,Singapore,2026-12-01,88,Example Port Group\nDEHAM,Hamburg,2026-12-01,12,Example Port Group\n';
  const dataset = await create('Port calls (synthetic)', v1);
  const id = (name: string) => dataset.columns.find(column => column.name === name)!.id;
  const graph = { nodes: [{ column: id('Port code'), label: id('Port name') }, { column: id('Operator') }], links: [{ from: id('Operator'), to: id('Port code'), label: 'operates at' }], numbers: [id('Calls')] };

  // A record with the same name as one operator is in Memory already (another feature's record): counted, never merged.
  memory.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Example Port Group', canonicalKey: 'test:other-feature:example-port-group', sensitivity: 'internal' } as never);

  const preview = await previewDatasetGraph(store, memory, dataset.id, graph);
  assert.equal(preview.problem, undefined);
  assert.deepEqual(preview.nodes.map(node => [node.name, node.total, node.found, node.created, node.kept, node.sameName]), [['Port code', 3, 0, 3, 0, 0], ['Operator', 2, 0, 0, 2, 1]]);
  assert.deepEqual(preview.links, [{ from: 'Operator', to: 'Port code', label: 'operates at', pairs: 3 }]);
  assert.equal(preview.latestBy, 'Date');

  // Saving the graph lists Neural Map under Used in and writes the graph after the dataset's record.
  await ingest.update(dataset.id, { graph });
  assert.deepEqual(store.bindings(dataset.id).map(binding => [binding.consumer.feature, binding.consumer.label]), [['neural-map', 'Neural Map graph']]);
  await settle();
  const state = store.graphRecord(dataset.id)!;
  assert.equal(state.state.status, 'written', JSON.stringify(state.state));
  assert.deepEqual([state.state.nodes, state.state.links, state.state.described, state.state.created, state.state.kept, state.state.found], [5, 3, 5, 3, 2, 0]);
  const rotterdam = memory.getWorldMemoryObject(canonicalObjectId('registry:unlocode:NLRTM')) as { id: string; displayLabel: string; kind: string; identifiers: Record<string, string> };
  assert.equal(rotterdam.displayLabel, 'Rotterdam');
  assert.equal(rotterdam.kind, 'location');
  assert.equal(rotterdam.identifiers.unlocode, 'NLRTM');
  const datasetRecord = store.memoryLink(dataset.id)!.objectId!;
  const relationsOf = (objectId: string) => (memory.listWorldMemoryRelations({ objectIds: [objectId], limit: 50 }) as unknown as { relations?: any[] } | any[]);
  const list = (objectId: string): any[] => { const value = relationsOf(objectId); return Array.isArray(value) ? value : value.relations ?? []; };
  const figure = list(rotterdam.id).find(relation => relation.relationType === 'describes');
  assert.ok(figure, 'Rotterdam has its figures');
  assert.equal(figure.sourceObjectId, datasetRecord, 'figures hang from the dataset record');
  assert.deepEqual(figure.metadata.observations.map((item: any) => [item.label, item.value, item.period, item.revision]), [['Calls', 39, '2026-12-02', 1]]);
  const link = list(rotterdam.id).find(relation => relation.relationType === 'linked_to');
  assert.equal(link.label, 'operates at');
  const objectCount = () => (getWorkspaceDb() as any) && (memory as any).db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_objects WHERE deleted_at IS NULL AND (canonical_key LIKE 'registry:unlocode:%' OR canonical_key LIKE 'live-dataset:%')").get().n;
  assert.equal(objectCount(), 5);

  // Version 2: Rotterdam's latest calls change and Hamburg leaves the file. The same records; figures follow the version.
  const v2 = header + 'NLRTM,Rotterdam,2026-12-01,41,Synthetic Terminals\nNLRTM,Rotterdam,2026-12-02,44,Synthetic Terminals\nSGSIN,Singapore,2026-12-01,88,Example Port Group\n';
  const s2 = await ingest.stage(Buffer.from(v2), 'ports.csv', 'text/csv');
  await ingest.revise(dataset.id, s2.sha256, { actor: 'source', observedAt: new Date().toISOString(), background: true });
  await settle();
  assert.equal(store.graphRecord(dataset.id)!.state.revision, 2);
  assert.equal(objectCount(), 5, 'no node per refresh');
  const figure2 = list(rotterdam.id).find(relation => relation.relationType === 'describes');
  assert.deepEqual(figure2.metadata.observations.map((item: any) => [item.value, item.revision]), [[44, 2]]);
  assert.equal(figure2.id, figure.id, 'the same relation, revised');
  const hamburg = canonicalObjectId('registry:unlocode:DEHAM');
  assert.equal(list(hamburg).filter(relation => relation.relationType === 'describes' || relation.relationType === 'linked_to').length, 0, 'what the version no longer has is removed');
  assert.ok(memory.getWorldMemoryObject(hamburg), 'the node stays: it was in version 1');

  // A second dataset keyed by the same port code joins the same Rotterdam record and references it.
  const other = await create('Berth occupancy (synthetic)', header + 'NLRTM,Rotterdam,2026-12-03,40,Synthetic Terminals\n');
  const otherId = (name: string) => other.columns.find(column => column.name === name)!.id;
  const otherPreview = await previewDatasetGraph(store, memory, other.id, { nodes: [{ column: otherId('Port code') }], links: [], numbers: [] });
  assert.deepEqual(otherPreview.nodes.map(node => [node.found, node.created]), [[1, 0]]);
  await ingest.update(other.id, { graph: { nodes: [{ column: otherId('Port code') }, { column: otherId('Operator') }], links: [], numbers: [otherId('Calls')] } });
  await settle();
  assert.equal(store.graphRecord(other.id)!.state.found, 1);
  assert.equal(list(rotterdam.id).filter(relation => relation.relationType === 'describes').length, 2, 'one figure relation per dataset');
  const operators = (memory as any).db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_objects WHERE deleted_at IS NULL AND display_label='Synthetic Terminals'").get().n;
  assert.equal(operators, 2, 'a name in two datasets is two nodes: never matched by name');

  // Two datasets that link the same vessel to the same port with the same words support one link (two sources); other
  // words make another link. Taking one dataset off leaves the other's support; the last one off removes the link.
  const imo = { 'Vessel IMO': { role: 'entity', entity: { kind: 'vessel', scheme: 'imo' }, type: 'text' } };
  const voyage = (name: string) => create(name, 'Vessel IMO,Port code,Date,Calls\n9074729,NLRTM,2026-12-01,1\n', imo);
  const linkGraph = (target: typeof dataset, words: string) => { const col = (name: string) => target.columns.find(column => column.name === name)!.id; return { nodes: [{ column: col('Vessel IMO') }, { column: col('Port code') }], links: [{ from: col('Vessel IMO'), to: col('Port code'), label: words }], numbers: [] }; };
  const voyagesA = await voyage('Voyages A (synthetic)'), voyagesB = await voyage('Voyages B (synthetic)'), voyagesC = await voyage('Voyages C (synthetic)');
  await ingest.update(voyagesA.id, { graph: linkGraph(voyagesA, 'called at') });
  await ingest.update(voyagesB.id, { graph: linkGraph(voyagesB, 'Called  at') });
  await ingest.update(voyagesC.id, { graph: linkGraph(voyagesC, 'berthed at') });
  await settle();
  for (const target of [voyagesA, voyagesB, voyagesC]) assert.equal(store.graphRecord(target.id)!.state.status, 'written', JSON.stringify(store.graphRecord(target.id)!.state));
  const vessel = canonicalObjectId('registry:imo:9074729');
  assert.ok(memory.readMemoryRecord({ id: vessel }), 'the vessel is keyed by its IMO number');
  const vesselLinks = () => list(vessel).filter(relation => relation.relationType === 'linked_to' && relation.targetObjectId === rotterdam.id);
  assert.equal(vesselLinks().length, 2, 'same words share one link; other words make another');
  const sharedLink = vesselLinks().find(relation => /called/i.test(relation.label))!;
  const sourcesOf = (relationId: string) => (memory as any).db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_relation_sources WHERE relation_id=?').get(relationId).n;
  assert.equal(sourcesOf(sharedLink.id), 2, 'both datasets support it');
  await ingest.update(voyagesA.id, { graph: null });
  await settle();
  assert.equal(sourcesOf(sharedLink.id), 1, 'the other dataset still supports it');
  assert.ok(vesselLinks().some(relation => relation.id === sharedLink.id), 'the link stays while another dataset holds it');
  assert.ok(memory.readMemoryRecord({ id: vessel }), 'the vessel stays: another dataset references it');
  await ingest.update(voyagesB.id, { graph: null });
  await settle();
  assert.equal(vesselLinks().some(relation => relation.id === sharedLink.id), false, 'the last dataset off removes the link');
  assert.equal(vesselLinks().length, 1, 'the other words stay');
  await ingest.update(voyagesC.id, { graph: null });
  await settle();

  // The Memory switch off: nothing is written and the state says why.
  refused = 'Saving to Memory is off for Analytics.';
  await ingest.update(dataset.id, { graph: { ...graph, numbers: [] } });
  await settle();
  assert.equal(store.graphRecord(dataset.id)!.state.status, 'refused');
  assert.match(store.graphRecord(dataset.id)!.state.message!, /off for Analytics/);
  refused = null;
  await ingest.update(dataset.id, { graph });
  await settle();
  assert.equal(store.graphRecord(dataset.id)!.state.status, 'written');

  // A column edit that would break the graph is refused with the reason.
  await assert.rejects(ingest.update(dataset.id, { columns: [{ id: id('Operator'), role: 'note' }] }), /Neural Map graph: change the graph first/);

  // Taking Operator out of the graph withdraws its own nodes; the ports stay.
  await ingest.update(dataset.id, { graph: { nodes: [{ column: id('Port code'), label: id('Port name') }], links: [], numbers: [id('Calls')] } });
  await settle();
  const firstOperators = (memory as any).db.prepare("SELECT id FROM intel_world_memory_objects WHERE canonical_key LIKE ?").all(`live-dataset:${dataset.id}:${id('Operator')}:%`) as Array<{ id: string }>;
  assert.equal(firstOperators.length, 2);
  for (const row of firstOperators) assert.equal(memory.readMemoryRecord({ id: row.id }), null, 'an operator node of the removed column is not readable');
  assert.ok(memory.readMemoryRecord({ id: rotterdam.id }), 'Rotterdam stays');
  assert.equal(list(rotterdam.id).filter(relation => relation.relationType === 'linked_to' && relation.metadata?.liveDataset?.datasetId === dataset.id).length, 0);

  // Taking the dataset off Neural Map withdraws the rest; Used in no longer lists it.
  await ingest.update(dataset.id, { graph: null });
  await settle();
  assert.equal(store.graphRecord(dataset.id), undefined);
  assert.deepEqual(store.bindings(dataset.id), []);
  assert.equal(memory.readMemoryRecord({ id: canonicalObjectId('registry:unlocode:SGSIN') }), null, 'Singapore was only on this graph');
  assert.ok(memory.readMemoryRecord({ id: rotterdam.id }), 'Rotterdam stays: the other dataset references it… and keeps its own figure');

  // Withdrawing the second dataset withdraws its graph too.
  ingest.withdraw(other.id);
  await settle();
  assert.equal(store.graphRecord(other.id), undefined);
  graphs.stop(); record.stop();
  console.log('live dataset graph: planning, identity by meaning, preview, figures from the latest row, updates without new nodes, shared codes across datasets, links shared by their words and kept while another dataset holds them, names never matched, Memory switch, column and graph removal, withdrawal');
} finally {
  memory.close();
  getWorkspaceDb().close();
  fs.rmSync(dir, { recursive: true, force: true });
}
