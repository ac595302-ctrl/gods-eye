import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ResearchEngine, ResearchEngineRun, ResearchEvent } from '../src/shared/externalResearch';

// Intel Search reads live dataset rows (F-407 A4): a research turn that found a dataset's Memory record reads the rows of
// its latest accepted version (or the version accepted by an as-of day), cites that version, and is refused when the
// dataset's own grants keep its rows from models. SYNTHETIC ports and figures; isolated stores; no model, no network.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-research-dataset-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(dir, 'world');
process.env.GODS_EYE_ENV_DIR = path.join(dir, 'env');
process.env.GODS_EYE_VAULT_KEY = 'isolated-research-dataset-key';

const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { createDatasetMemory } = await import('../src/platform/datasets/server/datasetMemory');
const { createDatasetResearchSource } = await import('../src/platform/datasets/server/datasetResearch');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { ResearchService } = await import('../src/features/ask-ai/server/research/researchService');
const { NeuralResearchSources } = await import('../src/features/ask-ai/server/research/neuralSources');
const { FeedResearchSourceIndex } = await import('../src/features/ask-ai/server/research/feedSources');
const { ENGINE_TOOLS } = await import('../src/features/ask-ai/server/research/engineTools');

const memory = new IntelRuntimeStore(path.join(dir, 'memory.sqlite'));
const store = liveDatasets(), ingest = new LiveDatasetIngest(store);
let modelsMay = true;
const record = createDatasetMemory({ store: () => store, memory: () => memory, refusal: () => null, modelsMayRead: () => modelsMay });
const header = 'Port code,Port name,Date,Calls\n';
const v1 = header + 'NLRTM,Rotterdam,2026-12-01,41\nSGSIN,Singapore,2026-12-01,88\n';
const v2 = header + 'NLRTM,Rotterdam,2026-12-01,41\nSGSIN,Singapore,2026-12-01,88\nNLRTM,Rotterdam,2026-12-02,45\nDEHAM,Hamburg,2026-12-02,12\n';
const accepted = async (id: string, revision: number) => {
  for (let wait = 0; wait < 250 && (store.get(id).acceptedRevision ?? 0) < revision; wait++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(store.get(id).acceptedRevision, revision);
};
const staged = await ingest.stage(Buffer.from(v1), 'ports.csv', 'text/csv');
const preview = await ingest.preview({ original: staged.sha256 });
const columns = preview.columns.map(column => ({ ...column, confirmed: true,
  ...(column.name === 'Port code' ? { role: 'place' as const, place: { match: 'un-locode' as const } } : {}),
  ...(column.name === 'Port name' ? { role: 'dimension' as const } : {}) }));
const { dataset } = ingest.create({ name: 'Port calls (synthetic)', original: staged.sha256, read: preview.read, transaction: 'snapshot', columns,
  key: [columns.find(c => c.name === 'Port code')!.id, columns.find(c => c.name === 'Date')!.id], source: { kind: 'upload' }, checks: [], sensitivity: 'normal' } as never);
await accepted(dataset.id, 1);
const second = await ingest.stage(Buffer.from(v2), 'ports.csv', 'text/csv');
await ingest.revise(dataset.id, second.sha256, { actor: 'source', observedAt: new Date().toISOString(), background: true });
await accepted(dataset.id, 2);
record.flushNow();
const objectId = store.memoryLink(dataset.id)!.objectId!;
assert.ok(objectId, 'the dataset has its Memory record');

// The source alone: the version accepted by a time, and the grants.
const source = createDatasetResearchSource(() => store, () => modelsMay);
assert.equal(source.forRecord(objectId), dataset.id);
const revisions = store.revisions(dataset.id, 10);
const at = (revision: number) => Date.parse(revisions.find(item => item.revision === revision)!.decidedAt ?? revisions.find(item => item.revision === revision)!.receivedAt);
assert.equal(source.versionAsOf(dataset.id, at(2)), 2);
if (at(1) < at(2)) assert.equal(source.versionAsOf(dataset.id, at(1)), 1, 'a time between the two acceptances reads version 1');
assert.equal(source.versionAsOf(dataset.id, at(1) - 1), null, 'before the first acceptance there is no version');
assert.equal(source.refusal(dataset.id), null);

let inspect: (run: ResearchEngineRun) => Promise<string> = async () => '';
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {}, run: run => inspect(run) };
const feed = new FeedResearchSourceIndex(':memory:');
const make = (withDatasets: boolean) => new ResearchService({ engines: [engine], neuralSources: new NeuralResearchSources(memory), feedSources: feed,
  ...(withDatasets ? { datasets: source } : {}),
  scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'dataset-fixture', invoke: async () => { throw Error('No private grants.'); } });
const run = async (service: InstanceType<typeof ResearchService>, extra: Record<string, unknown> = {}) => {
  const events: ResearchEvent[] = [];
  await service.runFeed({ surface: 'intel', engine: 'codex', model: 'fixture', question: 'How many calls did Rotterdam have?', selectedIds: [], requestKey: randomUUID(), ...extra } as never, event => events.push(event), new AbortController().signal);
  return events;
};
const findDataset = async (call: ResearchEngineRun['callTool']) => {
  const found = await call('memory_search', { query: 'Port calls synthetic' }) as any;
  const object = (found.objects ?? []).find((item: any) => item.id === objectId);
  assert.ok(object, 'memory_search finds the dataset record: ' + JSON.stringify(found).slice(0, 600));
  return object;
};

const service = make(true);
try {
  let problem: unknown, answer: any;
  inspect = async turn => {
    try {
      assert.ok(turn.tools.some(tool => tool.name === 'dataset_read'), 'offered in Intel Search when the dataset owner is configured');
      assert.deepEqual(turn.tools.map(tool => tool.name).filter(name => !ENGINE_TOOLS.has(name)), [], 'the Codex adapter accepts every Intel Search tool');
      const early = await turn.callTool('dataset_read', { dataset: objectId }) as any;
      assert.match(String(early.error), /before reading its rows/, 'a record the turn has not found is refused');
      const object = await findDataset(turn.callTool);
      const ref = object.citationId ?? objectId;
      const all = await turn.callTool('dataset_read', { dataset: ref }) as any;
      assert.equal(all.version, 2); assert.equal(all.latestVersion, 2);
      assert.equal(all.rowsInVersion, 4); assert.equal(all.rowsShown, 4); assert.equal(all.complete, true);
      assert.deepEqual(all.columns.map((column: any) => column.name), ['Port code', 'Port name', 'Date', 'Calls']);
      assert.match(all.note, /Every matching row is shown/);
      const one = await turn.callTool('dataset_read', { dataset: objectId, columns: ['Port code', 'Date', 'Calls'], where: { column: 'Port code', equals: ['NLRTM'] }, sort: { column: 'Date', order: 'desc' }, rows: 1 }) as any;
      assert.equal(one.rowsShown, 1); assert.equal(one.rowsMatched, 2);
      assert.deepEqual(one.rows[0].values, { 'Port code': 'NLRTM', Date: '2026-12-02', Calls: 45 });
      assert.match(one.rows[0].key, /NLRTM · 2026-12-02/);
      assert.match(one.note, /Only 1 of 2 matching rows are shown: never total or average rows you did not read/);
      assert.notEqual(one.citationId, all.citationId, 'a different read is a different citation');
      const again = await turn.callTool('dataset_read', { dataset: objectId, columns: ['Port code', 'Date', 'Calls'], where: { column: 'Port code', equals: ['NLRTM'] }, sort: { column: 'Date', order: 'desc' }, rows: 1 }) as any;
      assert.equal(again.citationId, one.citationId, 'the same read keeps its citation');
      const old = await turn.callTool('dataset_read', { dataset: objectId, version: 1 }) as any;
      assert.equal(old.version, 1); assert.equal(old.rowsInVersion, 2); assert.match(old.note, /the latest is 2/);
      const wrong = await turn.callTool('dataset_read', { dataset: objectId, columns: ['Berths'] }) as any;
      assert.ok(wrong.error || (wrong.problems ?? []).length, 'a column that is not there is reported: ' + JSON.stringify(wrong).slice(0, 300));
      answer = one;
      return `Rotterdam had 45 calls on 2 December [${one.citationId}] (version ${one.version}).`;
    } catch (error) { problem = error; throw error; }
  };
  const events = await run(service);
  assert.ifError(problem);
  assert.equal((events.at(-1) as any).state, 'completed', JSON.stringify(events.at(-1)));
  const cited = events.filter(event => event.type === 'citation').map(event => (event as any).citation);
  const rows = cited.find(citation => citation.id === answer.citationId);
  assert.ok(rows, 'the rows read are a citation of the turn');
  assert.equal(rows.provider, 'memory'); assert.equal(rows.remoteId, objectId);
  assert.equal(rows.title, 'Port calls (synthetic) · version 2');
  assert.equal(rows.author, 'Live dataset · 1 of 2 matching rows');
  assert.ok(events.some(event => event.type === 'trace' && (event as any).trace.tool === 'dataset_read' && (event as any).trace.state === 'completed' && /Read Port calls \(synthetic\), version 2/.test((event as any).trace.summary)));

  let blocked: any;
  inspect = async turn => {
    blocked = await turn.callTool('dataset_read', { dataset: objectId });
    return 'No dataset was read.';
  };
  const emptyScope = await run(service, { surface: 'neural', neuralScope: { objectIds: [], selectedIds: [objectId] } });
  assert.match(String(blocked?.error), /outside the current Memory selection/);
  assert.ok(!emptyScope.some(event => event.type === 'citation' && event.citation.remoteId === objectId));
  // As of today: the version accepted by the end of today (the latest); a version named later than that is refused.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  problem = undefined;
  inspect = async turn => {
    try {
      await findDataset(turn.callTool);
      const read = await turn.callTool('dataset_read', { dataset: objectId }) as any;
      assert.equal(read.version, 2, 'as of today the latest accepted version is read');
      return `Read [${read.citationId}].`;
    } catch (error) { problem = error; throw error; }
  };
  const asOfEvents = await run(service, { asOf: today, timeZone: 'UTC' });
  assert.ifError(problem);
  assert.equal((asOfEvents.at(-1) as any).state, 'completed', JSON.stringify(asOfEvents.at(-1)));

  // The dataset's grants decide at read time: a dataset kept from models is not read, even by its record ID.
  const privateStaged = await ingest.stage(Buffer.from(header + 'USNYC,New York,2026-12-01,77\n'), 'private-ports.csv', 'text/csv');
  const privatePreview = await ingest.preview({ original: privateStaged.sha256 });
  const privateColumns = privatePreview.columns.map(column => ({ ...column, confirmed: true, ...(column.name === 'Port code' ? { role: 'place' as const, place: { match: 'un-locode' as const } } : {}) }));
  const kept = ingest.create({ name: 'Private port calls (synthetic)', original: privateStaged.sha256, read: privatePreview.read, transaction: 'snapshot', columns: privateColumns,
    key: [privateColumns.find(c => c.name === 'Port code')!.id, privateColumns.find(c => c.name === 'Date')!.id], source: { kind: 'upload' }, checks: [], sensitivity: 'private' } as never).dataset;
  await accepted(kept.id, 1);
  record.flushNow();
  const keptObject = store.memoryLink(kept.id)?.objectId;
  assert.match(String(source.refusal(kept.id)), /kept from research models/);
  problem = undefined;
  inspect = async turn => {
    try {
      const found = await turn.callTool('memory_search', { query: 'Private port calls synthetic' }) as any;
      assert.ok(keptObject && !(found.objects ?? []).some((item: any) => item.id === keptObject), 'research does not find the record of a dataset kept from models');
      const refused = await turn.callTool('dataset_read', { dataset: keptObject }) as any;
      assert.match(String(refused.error), /before reading its rows/, 'nor reads it by its record ID');
      return 'No rows read.';
    } catch (error) { problem = error; throw error; }
  };
  const keptEvents = await run(service);
  assert.ifError(problem);
  assert.ok(!keptEvents.some(event => event.type === 'citation' && /Private port calls/.test((event as any).citation.title)), 'no citation of the kept rows');
  modelsMay = false;
  assert.match(String(source.refusal(dataset.id)), /may not read Analytics data/, 'the Memory setting for Analytics is honoured too');
  modelsMay = true;
} finally { await service.dispose(); }

// Without the dataset owner the tool is not offered at all.
const bare = make(false);
let offered = true;
inspect = async turn => { offered = turn.tools.some(tool => tool.name === 'dataset_read'); return 'ok'; };
try { await run(bare); assert.equal(offered, false); } finally { await bare.dispose(); feed.close(); memory.close(); }
console.log('Intel Search dataset_read: offered with its owner, needs the record found first, reads latest/as-of/named versions, cites the version, honours grants.');
