/** Measures the live result beside a workflow step (22 Dec 2026) on a SYNTHETIC store of real size: the time from the
 * request to the answer, over HTTP and through the background reader, as in the app.
 *
 *   GODS_EYE_DATA_DIR=<folder made by buildSyntheticStore.mts> node --import tsx scripts/memory/measureFlowPreview.mts [stories=110000]
 *
 * It adds a Feed search index of that many made-up stories over 90 days (110,000 make about the size that the operator's
 * index has), then asks as a person types: other words each time, so no answer comes from what was kept. No network. */
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const folder = process.env.GODS_EYE_DATA_DIR, stories = Number(process.argv[2] || 110_000);
if (!folder || /GodsEyeDesktop/.test(folder) || !fs.existsSync(path.join(folder, 'workspace.sqlite'))) throw Error('Set GODS_EYE_DATA_DIR to a scratch folder made by buildSyntheticStore.mts.');
process.env.GODS_EYE_WORLD_MEMORY_DIR ||= path.join(folder, 'memory');
const { default: express } = await import('express');
const { FeedResearchSourceIndex } = await import('../../src/features/ask-ai/server/research/feedSources');
const { getIntelRuntimeStore } = await import('../../src/platform/memory/server/intelRuntimeStore');
const { WorldMemoryReadService } = await import('../../src/platform/memory/server/worldMemoryReadService');
const { retainMarketReadEvidence } = await import('../../src/features/stock-desk/server/market/workspaceMemory');
const { AlcoMarketStore } = await import('../../src/features/stock-desk/server/market/store');
const { getWorkspaceDb } = await import('../../src/platform/workspace/server/workspaceStore');
const { registerFlowRoutes } = await import('../../src/features/automation/server/flowRoutes');

const store = getIntelRuntimeStore(), feedFile = path.join(folder, 'feed-research.sqlite'), now = Date.now();
let state = 11; const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
const syllables = 'ban tor lin mek sol var den pri kos ula net fir gal hom rus tav wel zor cam bri'.split(' '), made = Array.from({ length: 2_400 }, (_, n) => Array.from({ length: 3 }, (_, k) => syllables[Math.floor(n * 7 / 20 ** k) % 20]).join(''));
const common = 'council leaders approve transport plan after talks over budget security trade energy climate election court ruling market rates growth harbour workers strike factory opens line border treaty vote minister panama ports taiwan chip lithium oil'.split(' ');
// A few words are in many stories and most are in few, as in the news.
const word = () => random() < 0.55 ? common[Math.floor(common.length * random() ** 1.6)] : made[Math.floor(made.length * random() ** 2.2)], say = (count: number) => Array.from({ length: count }, word).join(' ');
const publishers = Array.from({ length: 60 }, (_, n) => `Example Paper ${n}`);
if (!fs.existsSync(feedFile)) {
  const index = new FeedResearchSourceIndex(feedFile, () => store), started = performance.now();
  for (let from = 0; from < stories; from += 500) index.register(Array.from({ length: Math.min(500, stories - from) }, (_, k) => {
    const n = from + k; // the newest last, as they come in
    return { id: `measure-${n}`, title: `${say(9)} ${n}`, source: publishers[n % publishers.length], link: `https://news.example/${n}`, pubDate: new Date(now - (stories - n) / stories * 90 * 86_400_000).toISOString(), contentSnippet: say(45) };
  }));
  await index.search('panama', 5, false, false); // what waits is written first
  index.close();
  console.log(`feed index: ${stories} stories in ${Math.round((performance.now() - started) / 1000)} s`);
}
const reads = new WorldMemoryReadService(store), app = express();
registerFlowRoutes(app, { read: (_req, _res, next) => next(), mutate: (_req, _res, next) => next(), store: () => { throw new Error('Not used here.'); }, models: {} as never, preview: (ask, signal) => reads.flowPreview(feedFile, ask, signal) });
const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tools/flows/preview`;
const ask = async (body: object, signal?: AbortSignal) => { const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }); const value = await response.json() as any; if (!response.ok) throw new Error(value.error); return value; };
const market = new AlcoMarketStore(path.join(folder, 'market.sqlite'));
retainMarketReadEvidence({ endpoint: '/alco/market/quotes?symbols=AAPL', data: Object.fromEntries('AAPL MSFT NVDA TSLA AMZN GOOGL META AMD INTC NFLX'.split(' ').map((symbol, n) => [symbol, { c: 100 + n, dp: n - 4, name: symbol, marketTimestamp: now - 3_600_000, source: 'Example Exchange' }])) }, market, store);
// Stories, as "Find news" gives them. The names that they share are in up to 500 stories each.
const objects = (getWorkspaceDb().prepare("SELECT id FROM intel_world_memory_objects WHERE subtype='news_article' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 2000").all() as { id: string }[]), hours = [24, 72, 168, 720], symbols = 'AAPL MSFT NVDA TSLA AMZN GOOGL META AMD INTC NFLX'.split(' ');
const kinds: Record<string, (n: number) => object> = {
  'news, one common word': n => ({ read: 'news', words: `${common[n % common.length]}`, hours: hours[n % 4], limit: 10, choices: [6, 24, 72, 168, 720] }),
  'news, two words': n => ({ read: 'news', words: `${common[n % common.length]} ${made[(n * 13) % 300]}`, hours: hours[n % 4], limit: 10, choices: [6, 24, 72, 168, 720] }),
  'news, with publishers and words left out': n => ({ read: 'news', words: `${common[(n * 5) % common.length]}, ${made[(n * 17) % 300]}`, without: common[(n + 3) % common.length], publishers: publishers[n % 60], hours: 720, limit: 40, choices: [6, 24, 72, 168, 720] }),
  'Memory records': n => ({ read: 'records', words: n % 2 ? common[n % common.length] : `${common[n % common.length]} ${common[(n * 3) % common.length]}`, kind: 'all', limit: 20 }),
  'names and places of 40 results': n => ({ read: 'names', items: Array.from({ length: 40 }, (_, k) => objects[(n * 40 + k) % Math.max(1, objects.length)]).filter(Boolean).map(object => ({ id: object.id, objectId: object.id })) }),
  'prices of 10 stocks': () => ({ read: 'prices', symbols }),
};
const at = (sorted: number[], share: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)] * 10) / 10;
const delay = monitorEventLoopDelay({ resolution: 5 }), first = performance.now();
await ask(kinds['news, one common word'](0));
const result: Record<string, unknown> = { feedMegabytes: Math.round(fs.statSync(feedFile).size / 1048576), memoryMegabytes: Math.round(fs.statSync(path.join(folder, 'workspace.sqlite')).size / 1048576), firstAnswerMs: Math.round(performance.now() - first) }, all: number[] = [];
delay.enable();
for (const [name, body] of Object.entries(kinds)) {
  const times: number[] = [];
  for (let n = 1; n <= 120; n += 1) { const started = performance.now(); await ask(body(n)); times.push(performance.now() - started); }
  times.sort((a, b) => a - b); all.push(...times);
  result[name] = { p50: at(times, 0.5), p95: at(times, 0.95), most: at(times, 1) };
}
delay.disable(); all.sort((a, b) => a - b);
result.all = { asked: all.length, p50: at(all, 0.5), p95: at(all, 0.95), most: at(all, 1) };
result.mainThreadPauseMs = { p99: Math.round(delay.percentile(99) / 1e5) / 10, most: Math.round(delay.max / 1e5) / 10 };
// Typing: each letter ends the question before it. The time that counts is from the last letter to its answer.
const typed: number[] = [];
for (let round = 0; round < 25; round += 1) {
  const text = `${common[round % common.length]} ${made[round * 3]}`; let stop = new AbortController(), last = 0, answer: Promise<unknown> = Promise.resolve();
  for (let length = 3; length <= text.length; length += 1) { stop.abort(); stop = new AbortController(); last = performance.now(); answer = ask({ read: 'news', words: text.slice(0, length), hours: 720, limit: 10, choices: [6, 24, 72, 168, 720] }, stop.signal); answer.catch(() => undefined); if (length < text.length) await new Promise(resolve => setTimeout(resolve, 40)); }
  await answer; typed.push(performance.now() - last);
}
typed.sort((a, b) => a - b); result['typing, last letter to answer'] = { p50: at(typed, 0.5), p95: at(typed, 0.95), most: at(typed, 1) };
// Where the time of "names and places" goes, without HTTP: the links of 40 stories, then the linked records in two ways.
const parts: Record<string, number[]> = { links: [], 'records with the count of their sources': [], 'records without it': [] }, timed = <T,>(name: string, work: () => T) => { const started = performance.now(), value = work(); parts[name].push(performance.now() - started); return value; };
for (let n = 1; n <= 40; n += 1) {
  const batch = Array.from({ length: 40 }, (_, k) => objects[(n * 40 + k) % objects.length].id), linked = timed('links', () => [...new Set(batch.flatMap(id => store.listWorldMemoryRelations({ objectIds: [id], limit: 80, includeTotal: false }).relations.flatMap(relation => [relation.sourceObjectId, relation.targetObjectId])))]);
  // In turns, so that neither always finds the pages that the other one read.
  const ways = [() => timed('records with the count of their sources', () => linked.forEach(id => store.getWorldMemoryObject(id))), () => timed('records without it', () => linked.forEach(id => store.getWorldMemoryObjectIdentity(id)))];
  for (const way of n % 2 ? ways : ways.reverse()) way();
}
result['names, its parts'] = Object.fromEntries(Object.entries(parts).map(([name, times]) => { times.sort((a, b) => a - b); return [name, { p50: at(times, 0.5), p95: at(times, 0.95) }]; }));
console.log(`FLOW-PREVIEW ${JSON.stringify(result)}`);
server.close(); reads.close();
process.exit(0);
