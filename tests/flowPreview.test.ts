import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

// The live result beside a step (22 Dec 2026): read by the background reader from a real temporary Memory and Feed index.
// No network, no model, nothing written.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-flow-preview-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { default: express } = await import('express');
const { FeedResearchSourceIndex } = await import('../src/features/ask-ai/server/research/feedSources');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
const { automaticallyProjectUnifiedNewsArticles } = await import('../src/features/global-feed/server/canonical/canonicalNewsBridge');
const { registerFlowRoutes } = await import('../src/features/automation/server/flowRoutes');
const { newsMatch, previewAsk } = await import('../src/features/automation/server/flowPreviewRead');
const { retainMarketReadEvidence } = await import('../src/features/stock-desk/server/market/workspaceMemory');
const { AlcoMarketStore } = await import('../src/features/stock-desk/server/market/store');

const feedFile = path.join(root, 'feed.sqlite'), store = new IntelRuntimeStore(path.join(root, 'runtime.sqlite')), index = new FeedResearchSourceIndex(feedFile, () => store), reads = new WorldMemoryReadService(store), market = new AlcoMarketStore(path.join(root, 'market.sqlite'));
const now = Date.now(), at = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
const story = (n: number, title: string, hours: number, more: Record<string, unknown> = {}) => ({ id: `s${n}`, title, source: ['Example Daily', 'Harbour Post', 'City Wire'][n % 3], link: `https://news.example/${n}`, pubDate: at(hours), contentSnippet: 'Synthetic summary.', ...more });
const stories = [
  ...Array.from({ length: 6 }, (_, n) => story(n, `Panama port talks, part ${n}`, 2 + n * 3)), // six in a day
  ...Array.from({ length: 7 }, (_, n) => story(20 + n, `New ports for Panama ${n}`, 30 + n * 5)), // seven more in three days
  story(40, 'Panama port talks, part 0', 2, { id: 's0-again', link: 'https://www.news.example/0/?utm_source=x' }), // the same page
  story(41, 'Panama port strike ends in court', 5, { source: 'Harbour Post' }), story(42, 'Panama harbour and other ports', 200), story(43, 'Football in Panama', 1), story(44, 'Côte d’Ivoire cocoa exports', 4),
];
const requests: { url: string; body: any; aborted: boolean }[] = [];
const app = express();
let hold: Promise<void> | null = null;
registerFlowRoutes(app, { read: (_req, _res, next) => next(), mutate: (_req, _res, next) => next(), store: () => { throw new Error('A preview does not use the saved workflows.'); }, preview: async (ask, signal) => { const entry = { url: 'read', body: ask, aborted: false }; requests.push(entry); signal.addEventListener('abort', () => { entry.aborted = true; }); await hold; return reads.flowPreview(feedFile, ask, signal); } });
app.get('/api/alerts', (_req, res) => { res.json({ alerts: [] }); });
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, real = globalThis.fetch, outside: string[] = [];
globalThis.fetch = ((url: string, init?: RequestInit) => { if (!/^\/api\/tools\/flows\/preview$/.test(String(url))) outside.push(String(url)); return String(url).startsWith('/') ? real(origin + url, init) : Promise.reject(new Error(`An outside request: ${url}`)); }) as typeof fetch;
const kept = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } } });
const { makeFlow, makeStep, previewStep } = await import('../src/features/automation/runtime/flowClient');
const { forgetPreviews } = await import('../src/features/automation/runtime/flowPreview');

try {
  index.register(stories);
  await index.search('panama', 5, false, false); // what waits is written first
  const writes = () => (store as any).db.prepare('SELECT total_changes() n').get().n as number, before = writes();

  // --- News: true counts, one page once, a count for each choice ---
  const news = makeStep('find-news', { words: 'panama ports', hours: 72, count: 5 }), flow = makeFlow({ name: 'Ports', steps: [news, makeStep('keep-only', { words: 'talks' }), makeStep('timeline'), makeStep('report', { by: 'outline' }), makeStep('tell-me')] });
  const [found] = [await previewStep(flow, news.id)];
  assert.equal(found.total, 14, JSON.stringify(found)); assert.equal(found.count, 5); assert.equal(found.items.length, 5); assert.equal(found.more, 0); assert.equal(found.sources, 3);
  assert.match(found.sentence, /^5 stories from 3 publishers\.$/); assert.match(found.note!, /9 more matched; this step keeps 5/);
  assert.deepEqual(found.choices, { hours: { 6: 3, 24: 7, 72: 14, 168: 14, 720: 15 } }, 'one read counts every choice, "port" and "ports" alike, and the same page once');
  assert.equal(found.items[0].open?.app, 'reader'); assert.equal(requests.length, 1);
  // Every later step uses the same read; a try of a step that writes says what it will do.
  const [keep, line, report, tell] = await Promise.all(flow.steps.slice(1).map(step => previewStep(flow, step.id)));
  assert.equal(keep.count, 4); assert.equal(keep.choices!.hours['0'], 4); assert.equal(keep.choices!.hours['6'], 2);
  assert.equal(line.plan, true); assert.match(line.sentence, /add these 4 to the timeline “Ports”/); assert.equal(line.items.length, 4);
  assert.equal(report.plan, true); assert.match(report.sentence, /plain list about Ports, with 4 sources/); assert.match(tell.sentence, /^It will tell you: Found 5 stories/);
  assert.equal(requests.length, 1, 'five previews made one read');
  // Save to Memory says exactly what each choice keeps, also for a report that is not written yet.
  const saves = (what: string, by = 'model') => makeFlow({ id: `flow-save-${what}-${by}`, name: 'Ports', steps: [news, makeStep('report', { by, title: 'Port talks' }), makeStep('save-memory', { what })] });
  const one = saves('last'), every = saves('all'), [report1, both] = [await previewStep(one, one.steps[2].id), await previewStep(every, every.steps[2].id)];
  assert.deepEqual(report1.items.map(item => [item.kind, item.title, item.plan]), [['report', 'Port talks', true]]); assert.equal(report1.sentence, 'It will keep the report in Memory.'); assert.equal(report1.plan, true);
  assert.deepEqual([both.count, both.items.length, both.items[0].kind, both.items[1].kind, both.sentence], [6, 6, 'report', 'article', 'It will keep the report and 5 stories in Memory.']);
  assert.deepEqual(report1.choices, { what: { last: 1, all: 6 } }); assert.deepEqual(both.choiceWords, { what: { last: 'the report', all: 'the report and 5 stories' } });
  const direct = makeFlow({ id: 'flow-direct', steps: [news, makeStep('save-memory')] });
  assert.deepEqual((await previewStep(direct, direct.steps[1].id)).choiceWords, { what: { last: '5 stories', all: '5 stories' } }, 'the same thing: there is nothing to choose');
  assert.equal(requests.length, 1, 'and it reads nothing more');
  // A copy has steps of its own: the same read serves it, and "the result of the step before" is still found.
  const copy = makeFlow({ id: 'flow-copy', name: 'A copy', steps: [makeStep('find-news', { ...news.settings }), makeStep('save-memory')] }), copied = await previewStep(copy, copy.steps[1].id);
  assert.notEqual(copy.steps[0].id, news.id); assert.equal(copied.sentence, 'It will keep 5 stories in Memory.');
  assert.ok((await previewStep(copy, copy.steps[0].id)).count === 5); assert.equal(requests.length, 1, 'a copy with the same settings reads nothing again');
  // The other words of the step.
  const only = await previewStep(makeFlow({ id: 'flow-other', steps: [{ ...news, settings: { ...news.settings, without: 'strike, talks', publishers: 'harbour post', hours: 720 } }] }), news.id);
  assert.deepEqual([only.total, only.items.every(item => item.source === 'Harbour Post')], [2, true], JSON.stringify(only));
  const accents = await previewStep(makeFlow({ id: 'flow-accents', steps: [{ ...news, settings: { ...news.settings, words: 'cote ivoire' } }] }), news.id);
  assert.equal(accents.count, 1);
  const none = await previewStep(makeFlow({ id: 'flow-none', steps: [{ ...news, settings: { ...news.settings, words: 'zebra' } }] }), news.id);
  assert.deepEqual([none.count, none.items, none.problem], [0, [], undefined]); assert.match(none.sentence, /No stories about zebra/);
  // A topic of the feed is read by its keywords.
  const topic = await previewStep(makeFlow({ id: 'flow-topic', steps: [{ ...news, settings: { ...news.settings, words: 'sports' } }] }), news.id);
  assert.equal(topic.items[0]?.title, 'Football in Panama');
  // Words that mean something to the search engine stay words.
  for (const words of ['"', 'panama" OR "football', 'NEAR(', 'title:panama', '*', 'AND', 'panama -talks', '((']) await previewStep(makeFlow({ id: 'flow-odd', steps: [{ ...news, settings: { ...news.settings, words } }] }), news.id).then(result => assert.equal(result.problem, undefined, words));
  assert.equal(newsMatch({ words: ',,' }), null); assert.equal(previewAsk({ read: 'drop' }, now), null);

  assert.equal(writes(), before, 'nothing was written');

  // --- A blank word is a question, not a failure ---
  await assert.rejects(previewStep(flow, 'step-gone'), /not in the workflow any more/);
  const empty = makeFlow({ id: 'flow-blank', steps: [makeStep('find-news'), makeStep('report')] });
  assert.match((await previewStep(empty, empty.steps[0].id)).ask!, /What should the news be about/); assert.match((await previewStep(empty, empty.steps[1].id)).sentence, /waits for the words/);
  const page = makeFlow({ steps: [makeStep('read-page', { address: 'https://example.com/a' }), makeStep('research', { question: 'Why?' }), makeStep('report')] });
  assert.match((await previewStep(page, page.steps[0].id)).sentence, /It will read the page/); assert.match((await previewStep(page, page.steps[1].id)).sentence, /It will ask an AI model: Why\?/); assert.match((await previewStep(page, page.steps[2].id)).sentence, /with what the steps before it find/);

  // Behind something that is not read yet: the report has its title, and nothing is counted that nobody has seen.
  const unread = makeFlow({ id: 'flow-unread', steps: [makeStep('read-page', { address: 'https://example.com/a' }), makeStep('report', { title: 'The page' }), makeStep('save-memory', { what: 'all' }), makeStep('tell-me')] }), memoryStep = await previewStep(unread, unread.steps[2].id);
  assert.match((await previewStep(unread, unread.steps[1].id)).sentence, /with what the steps before it find/);
  assert.equal(memoryStep.sentence, 'It will keep the report and what the steps before it find in Memory.'); assert.deepEqual(memoryStep.items.map(item => item.title), ['The page']); assert.equal(memoryStep.choiceWords!.what.last, 'the report');

  // --- Memory, names and places ---
  store.inOneCommit(() => automaticallyProjectUnifiedNewsArticles([story(60, 'Canal authority signs lithium accord', 3, { id: 'kept-60', content: 'Synthetic body.' })] as never, { topic: 'WORLD' as never, writer: store }));
  store.upsertWorldMemoryObject({ canonicalKey: 'test:maria', kind: 'entity', subtype: 'person', displayLabel: 'Maria Lithium', description: 'A synthetic person.', reviewStatus: 'verified', sensitivity: 'internal', confidence: 0.8 });
  const memory = makeFlow({ steps: [makeStep('read-memory', { words: 'lithium' }), makeStep('people-places'), makeStep('show-map')] }), records = await previewStep(memory, memory.steps[0].id);
  assert.equal(records.count, 2, JSON.stringify(records)); assert.deepEqual([records.choices!.kind.all, records.choices!.kind.person, records.choices!.kind.article, records.choices!.kind.event], [2, 1, 1, 0]);
  const people = await previewStep(memory, memory.steps[1].id);
  assert.ok(people.items.some(item => item.title === 'Maria Lithium')); assert.ok(people.choices!.what.person >= 1);
  assert.equal((await previewStep(memory, memory.steps[2].id)).problem, undefined);

  // --- Stocks: the last kept price with its own date, or what it will read ---
  const stocks = makeFlow({ steps: [makeStep('check-stocks', { symbols: 'NVDA, TSLA' })] }), trades = makeFlow({ steps: [makeStep('unusual-trading', { symbols: 'NVDA' })] });
  const later = await previewStep(stocks, stocks.steps[0].id);
  assert.equal(later.plan, true); assert.match(later.sentence, /It will read the price of 2 stocks\. No price of them is on this computer yet/);
  assert.match((await previewStep(trades, trades.steps[0].id)).sentence, /It will compare the volume of 1 stock/);
  retainMarketReadEvidence({ endpoint: '/alco/market/quotes?symbols=NVDA', data: { NVDA: { c: 120.5, dp: 3.25, name: 'Nvidia', marketTimestamp: now - 7_200_000, source: 'Example Exchange' } } }, market, store);
  retainMarketReadEvidence({ endpoint: '/flow?symbol=NVDA', data: { symbol: 'NVDA', latest: { date: '2026-12-21', volume: 900, volumeVsAverage: 2.4, close: 120 } } }, market, store);
  forgetPreviews();
  const priced = await previewStep(stocks, stocks.steps[0].id);
  assert.equal(priced.count, 1); assert.deepEqual(priced.items[0].figures, [{ label: 'Price', value: '120.5' }, { label: 'Change', value: '+3.25%' }]); assert.match(priced.note!, /last prices on this computer/);
  const traded = await previewStep(trades, trades.steps[0].id);
  assert.deepEqual([traded.count, traded.choices!.times], [1, { 1.5: 1, 2: 1, 3: 0 }], JSON.stringify(traded));

  // --- A newer question ends the older one ---
  let go = () => {}; hold = new Promise(resolve => { go = resolve; }); forgetPreviews();
  const seen = requests.length, typed = (words: string) => makeFlow({ id: 'flow-type', steps: [{ ...news, settings: { ...news.settings, words } }] });
  const first = previewStep(typed('pana'), news.id).then(() => 'done', error => (error as Error).name), second = previewStep(typed('panama'), news.id).then(() => 'done', error => (error as Error).name);
  assert.equal(await first, 'AbortError');
  const stop = new AbortController(), third = previewStep(typed('panama port'), news.id, stop.signal).then(() => 'done', error => (error as Error).name);
  assert.equal(await second, 'AbortError'); stop.abort(); assert.equal(await third, 'AbortError');
  const last = previewStep(typed('panama ports'), news.id); await new Promise(resolve => setTimeout(resolve, 60)); go(); hold = null;
  assert.equal((await last).total, 14); assert.ok(requests.slice(seen, -1).every(request => request.aborted), 'the server heard that nobody waits for the older reads');

  assert.equal(outside.filter(url => !/^\/api\/(global-feed\/topics|alerts)/.test(url)).length, 0, `nothing else was asked: ${outside}`);
  console.log(`flowPreview: ${requests.length} reads, all of them on this computer`);
} finally { server.close(); index.close(); reads.close(); market.close?.(); store.close(); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(0);
