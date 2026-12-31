import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { FLOW_LIMITS, STEP_KINDS, describeStatus, makeFlow, needsModelAnswer, makeStep, type Flow, type FlowItem, type FlowOpen, type FlowRun, type FlowStepRun, type StepKindId } from '../src/features/automation/runtime/flowModel';
import { createFlowRunner, wordsFor, type FlowServer } from '../src/features/automation/runtime/flowRunner';
import { StepProblem, type FlowServices } from '../src/features/automation/runtime/flowSteps';
import { createFlowStore, FlowError } from '../src/features/automation/server/flowStore';

/** Every step, end to end: the real runner and the real store in a file, with the app's services replaced. No network and
 * no model: `calls` says what a step asked for. */
const directory = mkdtempSync(path.join(tmpdir(), 'ge-flow-runner-'));
const db = new Database(path.join(directory, 'flows.sqlite'));
const clock = { now: Date.parse('2026-12-21T09:00:00.000Z') };
const store = createFlowStore(db, () => clock.now);
const ago = (hours: number) => new Date(clock.now - hours * 3_600_000).toISOString();
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

const calls: { name: string; ask?: unknown }[] = [];
const called = (name: string) => calls.filter(call => call.name === name);
const story = (id: number, hours: number, title = `Panama port story ${id}`, source = `Paper ${id % 3}`): FlowItem => ({ id: `story:news.test/${id}`, kind: 'article', title, text: 'A first sentence. A second one.', source, at: ago(hours), url: `https://news.test/${id}?utm_source=x`, open: { app: 'reader', title: 'Article Reader', label: 'Read the story' } });
let stories: FlowItem[] = [], apps: FlowItem[] = [], fail: Partial<Record<string, Error | number>> = {}, known = new Set<string>();
const place = (app: string): FlowOpen => ({ app, title: app, label: `Open ${app}` });
/** Fails as often as `fail` says (a number), or always (an error). */
function serve<T>(name: string, answer: (ask: any) => T) {
  return async (ask: any, ...rest: unknown[]) => {
    calls.push({ name, ask });
    const signal = rest.find(value => value instanceof AbortSignal) as AbortSignal | undefined;
    signal?.throwIfAborted();
    const problem = fail[name];
    if (typeof problem === 'number' && problem > 0) { fail[name] = problem - 1; throw new StepProblem('No news source answered. Check the connection and try again.'); }
    if (problem instanceof Error) throw problem;
    return answer(ask);
  };
}
const chosen = { choice: { engine: 'codex' as const, model: 'test' }, name: 'Test model' };
const answer = (text: string) => ({ text, items: [{ id: 'story:web.test/1', kind: 'article' as const, title: 'A source from the web', url: 'https://web.test/1' }], citations: [{ id: 'C1', provider: 'news' as const, remoteId: 'web.test/1', title: 'A source from the web', url: 'https://web.test/1' }], left: 0 });
const told: { title: string; text: string; open?: FlowOpen; private: boolean }[] = [], reports = new Map<string, { markdown: string; citations: unknown[] }>(), files = new Map<string, { name: string; text: string }>(), sets = new Map<string, FlowItem[]>(), timelines = new Map<string, Set<string>>(), layers = new Map<string, FlowItem[]>();
const services: FlowServices = {
  findNews: serve('findNews', () => stories),
  keepNews: serve('keepNews', items => items.map((item: FlowItem) => item.kind === 'article' ? { ...item, memory: { articleId: `a-${item.id}`, revisionId: 'r1' } } : item)),
  readPage: serve('readPage', ({ url, item }) => ({ ...(item || { id: 'story:page.test', kind: 'article', title: 'A page', url, source: 'page.test' }), text: 'The full text of the page.' })),
  watchlist: () => ['AAPL', 'NVDA'],
  quotes: serve('quotes', symbols => symbols.map((symbol: string, index: number): FlowItem => ({ id: `quote:${symbol}`, kind: 'quote', title: symbol, symbol, source: 'Exchange', at: ago(1), figures: [{ label: 'Price', value: '100' }, { label: 'Change', value: index ? '-3.10%' : '+0.40%' }] }))),
  companyNews: serve('companyNews', symbols => symbols.map((symbol: string, index: number) => ({ ...story(90 + index, 2, `${symbol} story`), symbol }))),
  trading: serve('trading', symbols => ({ checked: symbols.length, items: symbols.map((symbol: string, index: number) => ({ id: `trade:${symbol}`, kind: 'trade' as const, title: symbol, symbol, at: '2026-12-18', times: index ? 3.2 : 1.1 })) })),
  appItems: serve('appItems', () => apps),
  records: serve('records', () => [{ id: 'record:1', kind: 'record', title: 'A record', source: 'Memory', memory: { objectId: 'object-1' } }]),
  record: serve('record', () => null),
  names: serve('names', () => ({ untyped: 1, items: [{ id: 'n1', kind: 'entity', title: 'Ana Ruiz', figures: [{ label: 'Kind', value: 'Person' }] }, { id: 'n2', kind: 'entity', title: 'Ports Authority', figures: [{ label: 'Kind', value: 'Organization' }] }, { id: 'n3', kind: 'place', title: 'Balboa' }, { id: 'n4', kind: 'entity', title: 'Something' }] })),
  places: serve('places', items => items.map((item: FlowItem, index: number) => index ? item : { ...item, place: { lat: 8.95, lon: -79.56, label: 'Balboa' } })),
  model: serve('model', () => chosen) as FlowServices['model'],
  research: serve('research', () => answer('It is so [C1].')) as FlowServices['research'],
  ask: serve('ask', () => answer('A summary [1].')) as FlowServices['ask'],
  saveReport: serve('saveReport', ({ id, markdown, citations }) => { reports.set(id, { markdown, citations }); return { open: { ...place('report-studio'), data: { reportId: id } }, made: [{ kind: 'report', id, title: 'Report' }] }; }) as FlowServices['saveReport'],
  saveRecords: serve('saveRecords', ({ id, items }) => { sets.set(id, items); return { open: place('files'), made: [{ kind: 'record', id: `object-${id}`, title: 'Results' }] }; }) as FlowServices['saveRecords'],
  saveTimeline: serve('saveTimeline', ({ flowId, items }) => { const all = timelines.get(flowId) || new Set(); for (const item of items) all.add(item.id); timelines.set(flowId, all); return { open: place('timeline'), total: all.size }; }) as FlowServices['saveTimeline'],
  saveFile: serve('saveFile', ({ id, name, text }) => { files.set(id, { name, text }); return { open: place('files'), made: [{ kind: 'file', id, title: name }] }; }) as FlowServices['saveFile'],
  saveMap: serve('saveMap', ({ flowId, items }) => { layers.set(flowId, items); return { open: place('world-map') }; }) as FlowServices['saveMap'],
  tell: async message => { calls.push({ name: 'tell' }); told.push(message); return `note-${told.length}`; },
  newestCause: serve('newestCause', () => stories.length ? { items: [stories[0]], cause: stories[0].title } : { items: [] }) as FlowServices['newestCause'],
  fresh: async (_flow, keys) => keys.filter(key => !known.has(key)),
};
const WRITES = ['keepNews', 'saveReport', 'saveRecords', 'saveTimeline', 'saveFile', 'saveMap', 'tell'], MODEL = ['model', 'research', 'ask'];

function open(owner: string, change: Partial<FlowServer> = {}) {
  const runs = new Map<string, FlowRun>(), waits: number[] = [], beats = { on: 0, now: 0 }, shown = { on: 0, now: 0 }, heard: [string, string][] = [];
  const call = async <T>(work: () => T) => { try { return work(); } catch (error) { throw Object.assign(new Error((error as Error).message), error instanceof FlowError ? { status: error.status } : {}); } };
  const server: FlowServer = {
    begin: (flow, input) => call(() => store.begin(flow, input, owner)), claim: () => call(() => store.claim(owner)), renew: id => call(() => store.renew(id, owner)),
    step: (id, step, items) => call(() => store.step(id, owner, JSON.parse(JSON.stringify(step)), JSON.parse(JSON.stringify(items)))), end: (id, end) => call(() => store.end(id, owner, end)), resume: (id, how) => call(() => store.resume(id, owner, how)), stop: id => call(() => store.stop(id)), ...change,
  };
  let minute: (() => void) | null = null;
  const runner = createFlowRunner({
    server, services, now: () => clock.now, keep: run => { runs.set(run.id, run); }, wait: async ms => { waits.push(ms); },
    beat: work => { beats.on += 1; beats.now += 1; minute = work; return () => { beats.now -= 1; minute = null; }; }, show: () => { shown.on += 1; shown.now += 1; return () => { shown.now -= 1; }; },
    tell: (run, words) => { heard.push([words.text, words.open.label]); },
  });
  const ended = async (id: string) => { for (let turn = 0; turn < 400; turn += 1) { const run = runs.get(id); if (run && run.state !== 'working' && !runner.isRunningHere(id)) return run; await settle(); } throw new Error(`The run ${id} did not end: ${JSON.stringify(runs.get(id))}`); };
  return { runner, runs, waits, beats, shown, heard, ended, minute: () => minute?.() };
}
const flow = (steps: Flow['steps'], change: Partial<Flow> = {}) => makeFlow({ name: 'Panama ports', steps, ...change }, clock.now);
const reset = () => { calls.length = 0; told.length = 0; fail = {}; known = new Set(); apps = []; stories = [story(1, 1), story(2, 30), story(3, 5), story(4, 24 * 40)]; };

try {
  const app = open('window-a'), { runner, ended } = app;
  const go = async (item: Flow, options: Parameters<typeof runner.startRun>[1] = {}) => ended(await runner.startRun(item, options));

  // --- News to a report, a file, a timeline, the map, Memory and a message: real counts, real places to open. ------------
  reset();
  const whole = flow([makeStep('find-news', { words: 'Panama ports' }), makeStep('timeline'), makeStep('report', { by: 'outline' }), makeStep('save-memory', { what: 'all' }), makeStep('save-file'), makeStep('show-map'), makeStep('tell-me')]);
  const run = await go(whole);
  assert.equal(run.state, 'done', run.problem?.message);
  assert.deepEqual(run.steps.map(step => [step.kind, step.state, step.count]), [['find-news', 'done', 3], ['timeline', 'done', 3], ['report', 'done', 1], ['save-memory', 'done', 4], ['save-file', 'done', 1], ['show-map', 'done', 1], ['tell-me', 'done', 1]]);
  assert.equal(run.steps[0].sentence, '3 stories from 3 publishers.', 'the story of last month is out');
  assert.equal(run.result!.sentence, 'Found 3 stories from 3 publishers. Added 3 events to the timeline “Panama ports”. Made a plain list with 3 sources. Saved the report and 3 stories to Memory. Saved the file “Panama ports 2026-12-21.md”. Put 1 result on the map.');
  assert.equal(told[0].text, run.result!.sentence, 'the message says what really happened');
  assert.equal(run.result!.open!.app, 'report-studio', 'the report is what the end opens');
  assert.equal(run.result!.parts!.length, 6);
  assert.match(run.steps[5].note!, /^2 results have no place/);
  const report = [...reports.values()][0];
  assert.match(report.markdown, /Panama port story 1/); assert.match(report.markdown, /\[C1\]/); assert.equal(report.citations.length, 3);
  assert.match(run.steps[2].preview[0].text!, /Panama port story 1/, 'the report body is in the preview');
  // Each number opens its own source, and the counts agree in the list, the page and the report.
  const page = run.steps[2].preview[0];
  assert.deepEqual([...page.text!.matchAll(/\[(\d+)\](?!\()/g)].map(match => Number(match[1])), [1, 2, 3]); assert.doesNotMatch(page.text!, /\[C\d/);
  assert.deepEqual(page.sources!.map(source => source.url), (report.citations as { url: string }[]).map(citation => citation.url)); assert.match(page.text!, new RegExp(`${page.sources![1].title}[^\\n]*\\[2\\]`));
  assert.equal(run.steps[2].sentence, 'A plain list with 3 sources, made without an AI model.');
  assert.equal(called('readPage').length, 3, 'the full text of the first stories');
  assert.deepEqual(MODEL.filter(name => called(name).length), [], 'an outline uses no model');
  assert.deepEqual(store.run(run.id)!.steps.map(step => step.state), Array(7).fill('done'), 'the server has the same run');
  assert.deepEqual([app.beats.on, app.beats.now, app.shown.on, app.shown.now], [1, 0, 1, 0], 'the lease and the running work end with the run');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM flow_run_items').get() as { n: number }).n, 0, 'what steps passed on is dropped when a run is done');

  // --- Try (F-033): every kind reads, shows and says what it would do; it writes nothing and uses no model. ---------------
  for (const kind of STEP_KINDS) {
    reset(); apps = [{ id: 'app:1', kind: 'event', title: 'A message about Panama', at: ago(1), private: true }];
    const step = makeStep(kind.id, { words: 'Panama', question: 'Who runs the ports?', address: 'page.test/a', by: 'model' }), before = kind.takes.length ? [makeStep('find-news', { words: 'Panama ports' })] : [];
    const tried = await go(flow([...before, step]), { try: true });
    assert.equal(tried.try, true, kind.id); assert.equal(tried.state, 'done', `${kind.id}: ${tried.problem?.message}`);
    assert.deepEqual([...WRITES, ...MODEL].filter(name => called(name).length), [], `${kind.id} changes nothing in a try`);
    assert.equal(store.run(tried.id), null, 'and the server knows nothing of it');
    const last = tried.steps.at(-1)!;
    assert.ok(last.sentence.length > 5, kind.id);
    if (kind.writes || kind.model !== 'never' || kind.id === 'tell-me') { assert.equal(last.state, 'waiting', kind.id); assert.match(last.sentence, /^It will /, kind.id); }
    else assert.equal(last.state, 'done', kind.id);
  }

  // --- Every kind also runs. ---------------------------------------------------------------------------------------------
  for (const kind of STEP_KINDS) {
    reset(); apps = [{ id: 'app:1', kind: 'event', title: 'A message about Panama', at: ago(1), private: true }];
    const step = makeStep(kind.id, { words: 'Panama', question: 'Who runs the ports?', address: 'page.test/a', by: 'model' }), before = kind.takes.length ? [makeStep('find-news', { words: 'Panama ports' })] : [];
    const done = await go(flow([...before, step]));
    assert.equal(done.state, 'done', `${kind.id}: ${done.problem?.message}`);
    assert.equal(done.steps.at(-1)!.state, 'done', kind.id);
    assert.ok(done.steps.at(-1)!.count! > 0, `${kind.id} gives a real count`);
    if (kind.model === 'always') assert.equal(called('model').length, 1, `${kind.id} by hand needs no second press`);
  }

  // --- "Save to Memory" keeps the result of the step before it. ------------------------------------------------------------
  reset(); services.research = serve('research', () => ({ ...answer('First [C3]. Then [C1, C3] and [C9].'), items: [1, 2, 3].map(id => story(id, id)), citations: [1, 2, 3].map(id => ({ id: `C${id}`, provider: 'news' as const, remoteId: `r${id}`, title: `Panama port story ${id}`, url: `https://news.test/${id}` })) })) as FlowServices['research'];
  const kept = await go(flow([makeStep('find-news', { words: 'Panama ports' }), makeStep('research', { question: 'Who?' }), makeStep('tell-me'), makeStep('save-memory')]));
  assert.deepEqual([...sets.values()].at(-1)!.map(item => item.kind), ['text'], 'only the answer, also with a message in between'); assert.equal(kept.steps[3].count, 1);
  const said = kept.steps[1].preview[0];
  assert.equal(said.text, 'First [1]. Then [2][1] and.'); assert.deepEqual(said.sources!.map(source => source.title), ['Panama port story 3', 'Panama port story 1']); assert.equal(kept.steps[1].sentence, 'An answer by an AI model (Test model) with 2 sources.');
  const inReport = await go(flow([makeStep('find-news', { words: 'Panama ports' }), makeStep('research', { question: 'Who?' }), makeStep('report', { by: 'outline' }), makeStep('save-memory')])), list = [...reports.values()].at(-1)!;
  assert.match(list.markdown, /First \[C1\]\. Then \[C2\]\[C1\] and\./, 'an answer inside a list has the numbers of the list'); assert.equal(list.citations.length, 3); assert.equal(inReport.steps[2].preview[0].sources!.length, 3);
  assert.equal(inReport.steps[3].sentence, 'The report is in Memory.'); assert.equal(inReport.steps[3].count, 1);
  await go(flow([makeStep('find-news', { words: 'Panama ports' }), makeStep('people-places'), makeStep('save-memory')]));
  assert.ok([...sets.values()].at(-1)!.every(item => item.id.startsWith('n')), 'the names, not the stories');
  services.research = serve('research', () => answer('It is so [C1].')) as FlowServices['research'];

  // --- A failed step keeps the results; "Try again" goes on from it, and "without this step" from the next one. ----------
  reset(); fail = { saveReport: new StepProblem('Report Studio has no room.', place('report-studio')) };
  const plan = flow([makeStep('find-news', { words: 'Panama ports', read: false }), makeStep('report', { by: 'outline' }), makeStep('save-file')]);
  const broken = await go(plan);
  assert.equal(broken.state, 'failed'); assert.equal(broken.problem!.fix!.app, 'report-studio');
  assert.deepEqual(broken.steps.map(step => step.state), ['done', 'failed', 'waiting']);
  assert.equal(broken.result!.sentence, 'Step 2 did not work: Report Studio has no room.');
  assert.deepEqual(store.run(broken.id)!.steps.map(step => step.state).slice(0, 1), ['done']);
  fail = {}; calls.length = 0;
  await runner.tryAgain(broken.id);
  const repaired = await ended(broken.id);
  assert.equal(repaired.state, 'done'); assert.equal(called('findNews').length, 0, 'the stories were kept'); assert.equal(called('saveReport').length, 1);
  fail = { saveReport: new Error('No.') };
  const second = await go(plan); calls.length = 0;
  await runner.tryAgain(second.id, plan.steps[2].id);
  const without = await ended(second.id);
  assert.equal(without.state, 'done'); assert.deepEqual(without.steps.map(step => step.state), ['done', 'stopped', 'done']);
  assert.equal(called('findNews').length + called('saveReport').length, 0);
  assert.match([...files.values()].at(-1)!.text, /Panama port story 1/, 'the next step works with the last results there are');

  // --- Stop: at once, also when a service does not listen; the results so far stay. --------------------------------------
  reset();
  const slow = services.findNews; let release = () => {};
  const long = flow([makeStep('check-stocks'), makeStep('find-news', { words: 'Panama ports' }), makeStep('tell-me')]);
  services.findNews = () => new Promise(resolve => { release = () => resolve([]); });
  const id = await runner.startRun(long);
  while (app.runs.get(id)!.steps[1].state !== 'working') await settle();
  await runner.stopRun(id);
  const stopped = await ended(id); release(); services.findNews = slow;
  assert.equal(stopped.state, 'stopped'); assert.deepEqual(stopped.steps.map(step => step.state), ['done', 'stopped', 'waiting']);
  assert.equal(store.run(id)!.state, 'stopped'); assert.equal(told.length, 0);
  await runner.tryAgain(id);
  const after = await ended(id);
  assert.equal(after.state, 'done'); assert.equal(called('quotes').length, 1, 'the finished step is not done again');
  assert.equal(after.steps[1].count, 3); assert.match(told[0].text, /^Checked 2 stocks: 1 up, 1 down, with 2 stories about them\. Found 3 stories/, 'two steps that get something add up');

  // --- An automation: only new stories, nothing is reported twice, and nothing found costs nothing. ----------------------
  reset();
  const morning = flow([makeStep('find-news', { words: 'Panama ports' }), makeStep('report', { by: 'model' }), makeStep('tell-me')], { when: { kind: 'daily', at: '09:30', days: [] }, on: true, name: 'Morning ports' });
  assert.equal(needsModelAnswer(morning), true); assert.throws(() => store.save(morning), /do it by itself each time, or ask you first/, 'no hidden default');
  const daily = store.save({ ...morning, allowModelAlone: false });
  assert.match(describeStatus(daily, clock.now), /^On\. Next: (today|tomorrow) 09:30\. It asks you before it writes the report\.$/); assert.match(describeStatus({ ...daily, allowModelAlone: true }, clock.now), /The report will be ready without you\.$/);
  const due = () => { clock.now = store.get(daily.id)!.nextRunAt!; return store.takeDue(); };
  const newest = () => store.run(store.runs(daily.id)[0].id)!;
  assert.equal(due(), 1);
  assert.equal(await runner.takeWaiting(), 1);
  const waiting = newest();
  assert.equal(waiting.state, 'needs-you', 'a model does not start by itself');
  assert.deepEqual(app.heard.splice(0), [['Ready for you. The next step uses an AI model.', 'Go on']], 'the person hears of it, whatever feature is open');
  assert.deepEqual(waiting.steps.map(step => step.state), ['done', 'needs-you', 'waiting']);
  assert.deepEqual(MODEL.filter(name => called(name).length), []);
  // The workflow is changed while a run waits: that run stays, says so, and goes on with the steps it started with.
  assert.deepEqual(store.get(daily.id)!.waiting.map(brief => [brief.id, brief.beforeChange]), [[waiting.id, undefined]]);
  store.save({ ...store.get(daily.id)!, steps: [...daily.steps, makeStep('save-file')] });
  assert.deepEqual(store.get(daily.id)!.waiting.map(brief => [brief.id, brief.beforeChange]), [[waiting.id, true]]);
  store.save({ ...store.get(daily.id)!, steps: daily.steps });
  await runner.continueRun(waiting.id);
  const went = await ended(waiting.id);
  assert.equal(went.state, 'done'); assert.equal(called('research').length, 1); assert.equal(told.length, 1);
  assert.equal(went.steps[1].sentence, 'A report by an AI model (Test model) with 1 source.');
  assert.equal(store.runs(daily.id)[0].open?.app, 'report-studio', 'a line of "Last runs" opens its result');
  assert.equal(store.fresh(daily.id, ['page:news.test/1', 'page:news.test/9']).length, 1, 'its stories count as reported now');
  clock.now += 1_000; known = new Set(['page:news.test/1', 'page:news.test/2', 'page:news.test/3']); calls.length = 0; told.length = 0;
  const renew = () => { stories = stories.slice(0, 3).map((item, index) => ({ ...item, at: new Date(clock.now - index * 1_000).toISOString() })); };
  due(); renew(); await runner.takeWaiting();
  const quiet = newest();
  assert.equal(quiet.state, 'done', 'no question for the person when there is nothing to write about');
  assert.deepEqual(quiet.steps.map(step => step.sentence), ['Nothing new since the last run.', 'Nothing to work on.', 'Nothing was found, so no message was shown.']);
  assert.equal(told.length + called('model').length, 0);
  store.save({ ...daily, allowModelAlone: true }); known = new Set();
  due(); renew(); await runner.takeWaiting();
  assert.equal(newest().state, 'done'); assert.equal(called('research').length, 1, 'allowed: it goes on alone');

  // A source that does not answer once (a computer that just woke) is read again; twice is a failure that says why.
  fail = { findNews: 1 }; app.waits.length = 0; due(); renew(); await runner.takeWaiting();
  assert.equal(newest().state, 'done'); assert.deepEqual(app.waits, [20_000]);
  fail = { findNews: 2 }; due(); renew(); await runner.takeWaiting();
  assert.equal(newest().state, 'failed'); assert.equal(newest().problem!.message, 'No news source answered. Check the connection and try again.');
  assert.deepEqual(app.heard.splice(0), [['It stopped. No news source answered. Check the connection and try again.', 'See why']], 'a workflow with its own message says the good runs itself');
  fail = { findNews: 2 }; due(); renew(); await runner.takeWaiting();
  assert.equal(newest().state, 'failed'); assert.deepEqual(app.heard, [], 'the same failure is told once');
  // A daily report without "Tell me": the person hears that it is there, and nothing when there was nothing new.
  store.save({ ...store.get(daily.id)!, steps: daily.steps.slice(0, 2) }); due(); renew(); await runner.takeWaiting();
  assert.equal(newest().state, 'done'); assert.equal(app.heard.length, 1); assert.equal(app.heard[0][0], newest().steps[1].line || newest().steps[1].sentence); app.heard.length = 0;
  known = new Set(['page:news.test/1', 'page:news.test/2', 'page:news.test/3']); due(); renew(); await runner.takeWaiting();
  assert.equal(newest().state, 'done'); assert.deepEqual(app.heard, []); known = new Set();
  // One message for one run: after its own "Tell me" it says no more, and a run of each hour or of the person says nothing.
  const part = (kind: StepKindId, state: FlowStepRun['state'], count: number | null = 1) => ({ stepId: `s-${kind}`, kind, title: '', state, count, sentence: 'Written.', preview: [], startedAt: null, endedAt: null }) as FlowStepRun;
  const runAs = (state: FlowRun['state'], steps: FlowStepRun[], more: Partial<FlowRun> = {}) => ({ ...newest(), try: false, why: 'time', state, steps, result: null, problem: { message: 'The disk is full.' }, ...more }) as FlowRun, dailyAt = { steps: [], when: { kind: 'daily' as const, at: '07:00', days: [] } };
  assert.equal(wordsFor(runAs('failed', [part('tell-me', 'done'), part('save-file', 'failed')]), dailyAt), null);
  assert.equal(wordsFor(runAs('needs-you', [part('tell-me', 'done'), part('ask-model', 'needs-you')]), dailyAt), null);
  assert.deepEqual([wordsFor(runAs('needs-you', [part('ask-model', 'needs-you')]), dailyAt)!.about, wordsFor(runAs('failed', [part('save-file', 'failed')]), dailyAt)!.about, wordsFor(runAs('done', [part('report', 'done')]), dailyAt)!.about], ['asks:s-ask-model', 'stopped:s-save-file', 'done'], 'each moment of a run is told once');
  assert.equal(wordsFor(runAs('done', [part('report', 'done')]), { steps: [], when: { kind: 'every', minutes: 60 } }), null);
  assert.equal(wordsFor(runAs('failed', [part('save-file', 'failed')], { why: 'hand' }), dailyAt), null);
  store.save({ ...store.get(daily.id)!, on: false });

  // An item of the former builder has the watchlist beside its own stocks: "watchlist" is that list, not a stock of this name.
  const both = await go(flow([makeStep('check-stocks', { symbols: 'watchlist, TSLA, NVDA', news: false })]));
  assert.deepEqual(both.steps[0].preview.map(item => item.symbol).sort(), ['AAPL', 'NVDA', 'TSLA']);

  // --- A stock that stays over the limit is told once a day, and again when it turns. ---------------------------------------
  reset();
  const priced = services.quotes, seenBefore = services.fresh;
  let change = '-5.20%', priceDay = new Date(clock.now).toISOString();
  services.fresh = async (flowId, keys) => store.fresh(flowId, keys);
  services.quotes = async () => [{ id: 'quote:NVDA', kind: 'quote', title: 'NVDA', symbol: 'NVDA', source: 'Exchange',
    changePercent: 4.9999, figures: [{ label: 'Change', value: '+5.00%' }] }];
  const below = await go(flow([makeStep('check-stocks', {symbols:'NVDA', moved:5, news:false})]), {try:true});
  assert.equal(below.steps[0].count,0,'a rounded display value must not trigger a movement alert');
  const quoteOne: typeof services.quotes = async () => [{ id: 'quote:NVDA', kind: 'quote', title: 'NVDA', symbol: 'NVDA', source: 'Exchange', at: priceDay, figures: [{ label: 'Change', value: change }] }];
  services.quotes = quoteOne;
  const limit = store.save(flow([makeStep('check-stocks', { symbols: 'NVDA', moved: 5, news: false }), makeStep('tell-me')], { when: { kind: 'every', minutes: 30 }, on: true, name: 'NVDA moved' }));
  const half = async () => { clock.now += 31 * 60_000; store.takeDue(); await runner.takeWaiting(); return store.run(store.runs(limit.id)[0].id)!; };
  const first = await half(); assert.equal(first.steps[0].count, 1); assert.equal(told.length, 1);
  assert.equal(first.steps[0].sentence, '1 stock moved 5% or more: 1 down.');
  services.quotes = priced;
  assert.equal((await go(flow([makeStep('check-stocks', { symbols: 'NVDA, TSLA', moved: 2, news: false })]), { try: true })).steps[0].sentence, '1 of 2 stocks moved 2% or more: 1 down.', 'a limit says how many it looked at');
  services.quotes = quoteOne;
  change = '-5.90%';
  assert.equal((await half()).steps[0].sentence, 'Nothing new since the last run.'); assert.equal(told.length, 1, 'half an hour later it is no news');
  change = '+6.00%'; await half(); assert.equal(told.length, 2, 'the other direction is');
  priceDay = new Date(Date.parse(priceDay) + 86_400_000).toISOString(); await half(); assert.equal(told.length, 3, 'and so is the next day');
  store.save({ ...limit, on: false });
  // Without a limit every run gives every price: that is a list, not news about a move.
  const prices = store.save(flow([makeStep('check-stocks', { symbols: 'NVDA', news: false }), makeStep('tell-me')], { when: { kind: 'every', minutes: 30 }, on: true, name: 'Prices' }));
  for (let turn = 0; turn < 2; turn += 1) { clock.now += 31 * 60_000; store.takeDue(); await runner.takeWaiting(); }
  assert.deepEqual(store.runs(prices.id).map(brief => store.run(brief.id)!.steps[0].count), [1, 1]);
  store.save({ ...prices, on: false }); services.quotes = priced; services.fresh = seenBefore;

  // --- Two windows: one due time is one run, and a run that another window took over is left alone. -----------------------
  reset();
  // The order of the stocks: as written, or the largest move, rise or fall first.
  reset();
  for (const [sort, expected] of [['given', ['AAPL', 'NVDA', 'TSLA']], ['moved', ['NVDA', 'TSLA', 'AAPL']], ['up', ['AAPL', 'NVDA', 'TSLA']], ['down', ['NVDA', 'TSLA', 'AAPL']]] as const) {
    const sorted = await go(flow([makeStep('check-stocks', { symbols: 'AAPL, NVDA, TSLA', sort, news: false })]), { try: true });
    assert.deepEqual(sorted.steps[0].preview.map(item => item.symbol), expected, sort);
  }
  const two = open('window-b'), hourly = store.save(flow([makeStep('check-stocks'), makeStep('tell-me')], { when: { kind: 'every', minutes: 60 }, on: true, name: 'Hourly' }));
  clock.now += 61 * 60_000; store.takeDue();
  const took = await Promise.all([runner.takeWaiting(), two.runner.takeWaiting()]);
  assert.equal(took[0] + took[1], 1); assert.equal(told.length, 1);
  store.save({ ...hourly, on: false });
  let hold = () => {}; const quotes = services.quotes;
  services.quotes = async () => { await new Promise<void>(resolve => { hold = resolve; }); return []; };
  const lost = await runner.startRun(flow([makeStep('check-stocks'), makeStep('tell-me')]));
  while (app.runs.get(lost)!.steps[0].state !== 'working') await settle();
  store.release('window-a'); services.quotes = quotes;
  const taken = two.runner.takeWaiting();
  app.minute(); await settle(); hold();
  await taken;
  assert.equal(two.runs.get(lost)!.state, 'done'); assert.equal(store.run(lost)!.state, 'done');
  while (runner.isRunningHere(lost)) await settle();
  assert.equal(told.length, 2, 'the first window did not tell a second time');

  // --- A story or an alert that starts it: by hand, the newest one stands in; with none, it says so. ----------------------
  reset();
  const watch = flow([makeStep('timeline'), makeStep('tell-me')], { when: { kind: 'story', words: ['taiwan chips'], match: 'any', topics: [] }, name: 'Taiwan chips' });
  const seenOnce = await go(watch, { try: true });
  assert.equal(seenOnce.cause, 'Panama port story 1'); assert.equal(seenOnce.steps[0].preview.length, 1);
  assert.match(seenOnce.steps[1].preview[0].text!, /Panama port story 1/);
  const really = await go(watch, { input: [story(7, 1, 'Taiwan chips story')] });
  assert.equal(really.state, 'done'); assert.equal(told[0].text, 'Added 1 event to the timeline “Taiwan chips”.');
  stories = [];
  const none = await go(watch, { try: true });
  assert.equal(none.state, 'done'); assert.match(none.result!.sentence, /^No story from the last 30 days would start this\. It starts by itself when a new story has taiwan chips\.$/);

  // --- Private messages: no model, report or file gets them; Memory and the message do. ----------------------------------
  reset(); apps = [{ id: 'app:1', kind: 'event', title: 'Dinner at eight', text: 'Secret words', at: ago(1), private: true }];
  const mine = await go(flow([makeStep('read-apps'), makeStep('ask-model'), makeStep('report', { by: 'outline' }), makeStep('save-file'), makeStep('save-memory'), makeStep('tell-me')]));
  assert.equal(mine.state, 'done', mine.problem?.message);
  assert.equal(called('ask').length + called('model').length + called('saveReport').length + called('saveFile').length, 0);
  assert.equal([...sets.values()].at(-1)![0].title, 'Dinner at eight'); assert.equal(told[0].private, true);
  assert.match(mine.steps[1].sentence, /^Only private messages/);

  // --- Limits and questions. ----------------------------------------------------------------------------------------------
  await assert.rejects(runner.startRun(flow([makeStep('find-news')])), /What should the news be about\?/);
  await assert.rejects(runner.startRun(flow([makeStep('timeline')])), /nothing to work with/);
  await assert.rejects(runner.startRun(flow([])), /Add a step first/);
  reset(); stories = Array.from({ length: 200 }, (_, index) => ({ ...story(index, 1), text: 'Long text. '.repeat(3_000) }));
  const much = await go(flow([makeStep('find-news', { words: 'Panama', count: 40, read: false }), makeStep('keep-only')]));
  assert.equal(much.state, 'done', much.problem?.message); assert.equal(much.steps[0].count, 40); assert.equal(much.steps[0].preview.length, FLOW_LIMITS.preview);
  assert.match(much.steps[0].note!, /^160 more stories matched/); assert.equal(much.steps[1].note, 'Without a word or a time, this step keeps everything.');
  assert.ok(JSON.stringify(much).length < 60_000, 'a run on the screen stays small');
  assert.equal(new Set(STEP_KINDS.map(kind => kind.id)).size, 16, 'every kind of the catalogue ran and was tried');
} finally {
  db.close();
  rmSync(directory, { recursive: true, force: true });
}
