import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createReportStudioStore } from '../src/features/report-studio/runtime/reportStore';
import { readRetainedStudioReport, reportMemoryItemId, retainStudioReport } from '../src/features/report-studio/runtime/reportMemory';
import { studioReportSchema } from '../src/features/report-studio/contracts/report';
import { referenceOf, stateOf, type MadeReaders } from '../src/features/automation/runtime/flowMade';
import { makeFlow, makeStep, type FlowItem, type FlowMade, type FlowRun } from '../src/features/automation/runtime/flowModel';
import { createFlowRunner, type FlowServer } from '../src/features/automation/runtime/flowRunner';
import type { FlowServices, Saved } from '../src/features/automation/runtime/flowSteps';
import { firstLine } from '../src/features/automation/runtime/flowText';
import { createFlowStore } from '../src/features/automation/server/flowStore';
import { createWorldMemoryIngressEnvelope } from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import { appDataSourceId, planAppMemoryWrite, type AdapterPlan } from '../src/platform/memory/adapter/appDataAdapter';
import { findRetainedAppRecord, receiveAppRecord } from '../src/platform/memory/adapter/appDataReceiver';

/**
 * What a run made is found again after a new start (22 Dec 2026: "Open in Report Studio" opened an empty new report). The
 * real runner, run store, report library and Memory store in files; the app closes, and everything is read back from them.
 */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-flow-results-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const signal = new AbortController().signal, day = Date.parse('2026-12-22T09:00:00.000Z');
let clock = day;

/** One start of the app: its files opened, its report library read from the storage of the window. */
function start(storage: Map<string, string>) {
  const memory = new IntelRuntimeStore(path.join(root, 'workspace.sqlite')), db = new Database(path.join(root, 'flows.sqlite')), flows = createFlowStore(db, () => clock);
  const library = createReportStudioStore(() => ({ getItem: key => storage.get(key) ?? null, setItem: (key, value) => { storage.set(key, value); } }));
  const write = async (plan: AdapterPlan) => { if (plan.mode !== 'retained') throw new Error(plan.reason); return memory.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)); };
  const memoryDeps = { list: async (query: unknown) => memory.listWorldMemoryObjects(query as never), fetch: (async (url: string) => {
    const { searchParams } = new URL(url, 'http://app'), payload = memory.readStructuredMemoryPayload(searchParams.get('sourceId')!, searchParams.get('namespace')!);
    return new Response(JSON.stringify(payload), { status: payload ? 200 : 404 });
  }) as unknown as typeof fetch };
  const recordOf = async (sourceId: string) => (await findRetainedAppRecord(sourceId, signal, memoryDeps))?.recordId ?? null;
  const readers: MadeReaders = {
    hasReport: id => library.getState().refresh().some(report => report.id === id),
    async bringReport(id) {
      const report = await readRetainedStudioReport(id, { find: source => findRetainedAppRecord(source, signal, memoryDeps), receive: (ref, decode) => receiveAppRecord(ref, decode, signal, memoryDeps), original: async () => { throw new Error('No original in this test.'); } }, signal);
      if (report) library.getState().mergeRetained([report]);
      return Boolean(report);
    },
    records: async ids => new Set(memory.listWorldMemoryObjectsByIds(ids).map(object => object.id)), recordOf, hasMessage: id => messages.has(id),
  };
  return { memory, flows, library, write, readers, recordOf, close() { db.close(); memory.close(); } };
}
type App = ReturnType<typeof start>;
const messages = new Set<string>(), uuid = '6f1c2a4e-1b2d-4c3e-8f9a-0b1c2d3e4f5a';
let stories: FlowItem[] = [
  { id: 'story:news.test/1', kind: 'article', title: 'Panama ports open two more lanes', text: 'The lanes opened on Monday.', source: 'Harbor Paper', at: '2026-12-22T07:00:00.000Z', url: 'https://news.test/1' },
  { id: 'story:news.test/2', kind: 'article', title: 'Longer nights at the ports', text: 'One hundred people more.', source: 'Trade Review', at: '2026-12-22T04:00:00.000Z', url: 'https://news.test/2' },
];
/** The app's owners as `flowServices.ts` uses them, on this start's files. */
function servicesOf(app: App): Partial<FlowServices> {
  const record = async (feature: string, id: string, title: string, kind: 'record' | 'file', content: Record<string, unknown>): Promise<Saved & { total: number }> => {
    await app.write(planAppMemoryWrite(feature, { id, type: kind === 'file' ? 'file' : 'workflow_results', timestamp: day, content }, { memory: { record: kind === 'file' ? 'saved_file' : 'automation_artifact', labels: ['Workflow'] } }));
    const sourceId = appDataSourceId(feature, id), objectId = (await app.recordOf(sourceId))!, open = { app: 'files', title: 'Unified Files', label: 'Open', data: { objectId } };
    return { open, made: [{ kind, id: kind === 'file' ? id : objectId, title, sourceId, open }], total: 2 };
  };
  return {
    findNews: async () => stories, keepNews: async items => items, readPage: async ({ item }) => item!,
    async saveReport({ title, markdown, question }) {
      const report = studioReportSchema.parse({ version: 1, id: uuid, title, question, answer: markdown, citations: [], createdAt: day, updatedAt: day });
      app.library.getState().save(report); await retainStudioReport(report, { write: app.write, retainOriginal: async () => { throw new Error('Not large.'); } });
      const open = { app: 'report-studio', title: 'Report Studio', label: 'Open the report', data: { reportId: uuid } };
      return { open, made: [{ kind: 'report', id: uuid, title, sourceId: appDataSourceId('files', reportMemoryItemId(uuid)), open }] };
    },
    saveRecords: ({ id, title, summary, markdown }) => record('automation-artifacts', id, title, 'record', { title, summary, text: markdown }),
    saveTimeline: ({ flowId, name }) => record('timeline', `flow-${flowId}`, `Timeline: ${name}`, 'record', { title: `Timeline: ${name}`, text: 'Two moments.' }),
    saveFile: ({ id, name, text }) => record('files', id, name, 'file', { name, type: 'text/markdown', data: text }),
    tell: async () => { messages.add('note-1'); return 'note-1'; },
  };
}
const atEnd: string[][] = [];
async function run(app: App, flow: ReturnType<typeof makeFlow>): Promise<FlowRun> {
  const { flows } = app, sent = <T>(value: T): T => JSON.parse(JSON.stringify(value)), owner = 'window-a';
  const server: FlowServer = {
    begin: async (item, input) => flows.begin(item, input, owner), claim: async () => flows.claim(owner), renew: async id => flows.renew(id, owner), step: async (id, step, items) => flows.step(id, owner, sent(step), sent(items)),
    // The run says "done" here: the owner that the list reads has the report already.
    end: async (id, end) => { atEnd.push([end.state, ...app.library.getState().refresh().map(report => report.id)]); return flows.end(id, owner, sent(end)); },
    resume: async (id, how) => flows.resume(id, owner, how), stop: async id => flows.stop(id),
  };
  let last: FlowRun | null = null;
  const runner = createFlowRunner({ server, services: servicesOf(app) as FlowServices, keep: item => { last = item; }, now: () => day });
  const id = await runner.startRun(flow, {});
  for (let turn = 0; turn < 400 && runner.isRunningHere(id); turn += 1) await new Promise(resolve => setTimeout(resolve, 5));
  return last!;
}

const storage = new Map<string, string>();
let app = start(storage);
try {
  const flow = app.flows.save(makeFlow({ name: 'Port report', steps: [makeStep('find-news', { words: 'Panama ports' }), makeStep('timeline'), makeStep('report', { by: 'outline', title: 'Panama ports' }), makeStep('save-memory', { what: 'all' }), makeStep('save-file', { name: 'ports' }), makeStep('tell-me')] }));
  assert.equal(app.flows.list()[0].lastResult, null, 'nothing yet');
  const done = await run(app, flow);
  assert.equal(done.state, 'done', done.problem?.message);
  assert.deepEqual(atEnd, [['done', uuid]], 'the library had the report before the run said done');

  // --- The app closes. A new start reads the run, its references and its first lines from the files. -----------------------
  app.close(); app = start(storage);
  const kept = app.flows.run(done.id)!, made = (kind: string) => kept.steps.find(step => step.kind === kind)!.made!;
  assert.deepEqual(kept.steps.map(step => [step.kind, step.made?.map(item => item.kind)]), [['find-news', undefined], ['timeline', ['record']], ['report', ['report']], ['save-memory', ['record']], ['save-file', ['file']], ['tell-me', ['notification']]]);
  assert.equal(made('report')[0].id, uuid); assert.equal(made('tell-me')[0].id, 'note-1'); assert.match(made('save-file')[0].id, /^run-/); assert.match(made('save-memory')[0].id, /\S/);
  assert.equal(kept.steps[0].line, 'Panama ports open two more lanes', 'the first story'); assert.equal(kept.steps[2].line, 'Panama ports open two more lanes', 'of a plain list the newest story, not the notice that each list starts with');
  const listed = app.flows.list()[0].lastResult!;
  assert.deepEqual([listed.runId, listed.at, listed.sentence, listed.line, listed.open?.data], [done.id, day, done.result!.sentence, kept.steps[2].line, { reportId: uuid }], 'the list has the last result without another request');
  assert.deepEqual(listed.made.map(item => item.kind), ['report', 'record', 'record', 'file', 'notification'], 'the main thing first, each once');
  const states = async (items: FlowMade[] = listed.made) => Promise.all(items.map(item => stateOf(item, app.readers, signal)));
  assert.deepEqual(await states(), Array(5).fill('here'));
  assert.deepEqual(await Promise.all(listed.made.map(item => { const reference = referenceOf(item.open); return reference ? stateOf(reference, app.readers, signal) : 'here'; })), Array(5).fill('here'), 'the place to open answers the same');

  // --- A window without its library (a cleared profile): Memory gives the report back to the owner that the list reads. ------
  app.close(); app = start(new Map());
  assert.equal(app.library.getState().reports.length, 0);
  assert.equal(await stateOf(made('report')[0], app.readers, signal), 'here');
  assert.equal(app.library.getState().refresh().length,0,'canonical discovery never creates an editable draft');
  assert.deepEqual(app.library.getState().retainedReports.map(report => [report.id, report.title]), [[uuid, 'Panama ports']], 'the checked display can open the report');

  // --- A thing that is deleted answers "gone"; an owner that does not answer is not taken for a deleted thing. ----------------
  app.close(); app = start(new Map());
  for (const item of [...made('report'), ...made('save-memory'), ...made('save-file')]) app.memory.deleteWorldMemoryObject((await app.recordOf(item.sourceId!))!, { reason: 'test' });
  messages.clear();
  assert.deepEqual(await states(), ['gone', 'here', 'gone', 'gone', 'gone'], 'only the timeline is left');
  assert.equal(await stateOf(referenceOf(listed.made[2].open)!, app.readers, signal), 'gone', 'also by the record ID in its place to open');
  assert.equal(app.library.getState().reports.length, 0, 'nothing empty was made');
  const silent: MadeReaders = { ...app.readers, hasReport: () => { throw new Error('busy'); }, recordOf: async () => { throw new Error('busy'); } };
  assert.deepEqual([await stateOf(made('report')[0], silent, signal), await stateOf(made('timeline')[0], silent, signal)], ['unknown', 'unknown']);

  // --- A morning without news is the last run; the last result stays the report of the day before. ----------------------------
  stories = []; clock += 24 * 3_600_000;
  const quiet = await run(app, flow);
  assert.equal(quiet.state, 'done'); assert.equal(quiet.result!.line, undefined);
  const after = app.flows.list()[0];
  assert.deepEqual([after.lastRun!.id, after.lastResult!.runId], [quiet.id, done.id]);

  // --- The first line of each kind of result. ---------------------------------------------------------------------------------
  const line = (kind: FlowItem['kind'], text: string, title = 'A title') => firstLine([{ id: 'x', kind, title, text }]);
  assert.equal(line('report', '# Ports\n\n## What happened\n\nThe **queue** grew after rain [1]. Two berths opened.\n'), 'The queue grew after rain. Two berths opened.');
  assert.equal(line('text', '- [Harbor Paper](https://news.test/1) says so [C2].'), 'Harbor Paper says so.');
  assert.equal(line('article', 'Text', 'A headline'), 'A headline'); assert.equal(line('file', '| a | b |', 'ports.csv'), 'ports.csv'); assert.equal(firstLine([]), undefined);
  console.log('flowResults: ok');
} finally { app.close(); fs.rmSync(root, { recursive: true, force: true }); }
