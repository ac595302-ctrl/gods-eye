import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import YahooFinance from 'yahoo-finance2';

// Refresh must reach the sources and say what it did (owner, 26 Nov 2026: "when I try to refresh sources, it says feed
// refreshed, and it's not refreshed"). The actual service is bundled with only DNS replaced and fetch stubbed, so no
// network is used. Each publisher answers with reports labelled by the current read generation.
const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/features/global-feed/server/ingestion/unifiedNewsService.ts', import.meta.url))],
  bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', logLevel: 'silent',
  plugins: [{ name: 'fixture-dns', setup(builder) {
    builder.onResolve({ filter: /^(?:node:)?dns\/promises$/ }, () => ({ path: 'dns', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const lookup=async()=>[{address:"93.184.216.34",family:4}];export default {lookup};', loader: 'js' }));
  } }],
});
const module = { exports: {} as typeof import('../src/features/global-feed/server/ingestion/unifiedNewsService') };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)((id: string) => id === 'yahoo-finance2' ? YahooFinance : require(id), module, module.exports);
const service = module.exports;
const sources = Array.from({ length: 5 }, (_, index) => ({ id: 'refresh-source-' + index, name: 'Publisher ' + index, url: `https://publisher${index}.example/rss.xml`, topics: ['WORLD'] as ['WORLD'], tags: ['global'] }));
service.UNIFIED_NEWS_SOURCES.splice(0, service.UNIFIED_NEWS_SOURCES.length, ...sources);

const realNow = Date.now, originalFetch = globalThis.fetch;
let offset = 0, generation = 0, stall = false;
let lateDesk: Promise<void> | undefined;
let releaseLate: (() => void) | undefined;
const requests: string[] = [];
Date.now = () => realNow() + offset;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input), index = sources.findIndex((source) => source.url === url);
  if (index < 0) throw Error('Unexpected request ' + url);
  requests.push(url);
  // A stalled read answers only by being cancelled, as a dead socket after sleep would.
  if (stall) return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
  if (lateDesk && index === 4) await lateDesk;
  const when = new Date(Date.now() - (lateDesk && index !== 4 ? 86_400_000 : 60_000)).toUTCString();
  return new Response('<rss version="2.0"><channel><title>Headlines</title><description>Fixture</description><link>https://publisher.example/</link>'
    + Array.from({ length: 3 }, (_, n) => `<item><title>Public report g${generation} ${index}-${n}</title><link>https://publisher${index}.example/g${generation}/${n}</link><pubDate>${when}</pubDate><description>Independent synthetic reporting on regional events.</description></item>`).join('')
    + '</channel></rss>', { headers: { 'content-type': 'application/rss+xml' } });
}) as typeof fetch;
const within = async <T>(promise: Promise<T>, label: string, ms = 2_000) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error(`${label}: still waiting after ${ms} ms`)), ms); })]); }
  finally { clearTimeout(timer); }
};
const refreshReport = (page: Awaited<ReturnType<typeof service.getUnifiedNewsFeedPage>>) => (page.diagnostics as { refresh?: unknown }).refresh;

try {
  const first = await within(service.getUnifiedNewsFeedPage('WORLD', 0, 12), 'first read');
  assert.equal(first.articles.length, 12);
  assert.equal(requests.length, 5);
  assert.equal(refreshReport(first), undefined, 'an ordinary read makes no refresh claim');

  // A refresh seconds after a read reuses those reads and says so; it does not call them new.
  const quick = await within(service.getUnifiedNewsFeedPage('WORLD', 0, 12, {}, true), 'quick refresh');
  assert.equal(requests.length, 5);
  assert.deepEqual(refreshReport(quick), { sourcesRead: 0, readsReused: 5, sourcesFailed: 0 });

  // Ninety seconds later the per-source cache (three minutes) still holds, but a refresh reads every source again.
  offset += 90_000; generation = 1;
  const later = await within(service.getUnifiedNewsFeedPage('WORLD', 0, 12, {}, true), 'later refresh');
  assert.equal(requests.length, 10, 'each source was read again');
  assert.deepEqual(refreshReport(later), { sourcesRead: 5, readsReused: 0, sourcesFailed: 0 });
  assert.ok(later.articles.every((article) => article.title.includes(' g1 ')), 'the page shows the new reads');

  // Minutes later an ordinary read answers from the retained reads while its refresh behind the page stalls. An explicit
  // refresh must not join that stalled refresh.
  offset += 4 * 60_000; stall = true;
  const retained = await within(service.getUnifiedNewsFeedPage('WORLD', 0, 12), 'read with a stalled refresh behind it');
  assert.ok(retained.articles.every((article) => article.title.includes(' g1 ')));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(requests.length, 15, 'each source is being read again behind the page');
  stall = false; generation = 2;
  const past = await within(service.getUnifiedNewsFeedPage('WORLD', 0, 12, {}, true), 'refresh past a stalled refresh behind the page');
  assert.ok(past.articles.every((article) => article.title.includes(' g2 ')));
  assert.equal(requests.length, 20);

  // After a long idle (the retained reads are gone) an ordinary read answers at once with the last first page it built
  // (owner, 30 Nov 2026: after hours away the feed did not load) and says it is refreshing, while every source hangs
  // behind it. An explicit refresh must not wait behind that, and the next ordinary read is the refreshed one.
  offset += 40 * 60_000; stall = true;
  const idle = await within(service.getUnifiedNewsFeedPage('WORLD', 0, 12), 'read after a long idle');
  assert.ok(idle.articles.every((article) => article.title.includes(' g2 ')), 'the last first page, at once');
  assert.equal((idle.diagnostics as { refreshing?: boolean } | undefined)?.refreshing, true, 'it says a newer one is being read');
  while (requests.length < 25) await new Promise((resolve) => setImmediate(resolve));
  stall = false; generation = 3;
  const recovered = await within(service.getUnifiedNewsFeedPage('WORLD', 0, 12, {}, true), 'refresh behind a stalled build');
  assert.ok(recovered.articles.length > 0 && recovered.articles.every((article) => article.title.includes(' g3 ')));
  assert.deepEqual(refreshReport(recovered), { sourcesRead: 5, readsReused: 0, sourcesFailed: 0 });
  const next = await within(service.getUnifiedNewsFeedPage('WORLD', 0, 12), 'read after the refresh');
  assert.ok(next.articles.every((article) => article.title.includes(' g3 ')), 'the next read is the refreshed one');
  // A separate, cold session. The first four sources fill the page before
  // the publisher with the breaking reports arrives. A normal follow-up
  // must reconcile that same window without another publisher request.
  offset += 4 * 60_000; generation = 4;
  lateDesk = new Promise(resolve => { releaseLate = resolve; });
  const started = performance.now();
  const preview = await within(service.getUnifiedNewsFeedPage('ALL', 0, 12), 'cold preview');
  assert.equal(preview.diagnostics.refreshing, true);
  assert.equal(preview.articles.length, 12);
  assert.ok(preview.articles.every(article => article.sourceId !== sources[4].id));
  const reads = requests.length;
  releaseLate!();
  const pageTwo = await within(service.getUnifiedNewsFeedPage('ALL', 1, 12), 'remaining reports');
  const completed = await within(service.getUnifiedNewsFeedPage('ALL', 0, 12), 'preview completed');
  assert.ok(!completed.diagnostics.refreshing);
  assert.deepEqual(completed.articles.slice(0, 3).map(article => article.sourceId), Array(3).fill(sources[4].id));
  assert.equal(new Set([...completed.articles, ...pageTwo.articles].map(article => article.link)).size, 15);
  assert.equal(requests.length, reads, 'a reconciliation must make no second source reads');
  const elapsed = performance.now() - started;
  const repeatStart = performance.now();
  await Promise.all(Array.from({ length: 6 }, () => service.getUnifiedNewsFeedPage('ALL', 0, 12)));
  assert.equal(requests.length, reads, 'repeat reads share the same publisher results');
  console.log('Synthetic window including its late desk and second page', elapsed.toFixed(1), 'ms, six repeats', (performance.now() - repeatStart).toFixed(1), 'ms');

  // A manual check waits for the delayed desk and reports the full window.
  offset += 90_000; generation = 5;
  lateDesk = new Promise(resolve => { releaseLate = resolve; });
  const manual = service.getUnifiedNewsFeedPage('ALL', 0, 12, {}, true);
  await new Promise(resolve => setTimeout(resolve, 25));
  releaseLate!();
  const refreshed = await within(manual, 'manual completeness');
  assert.deepEqual(refreshReport(refreshed), { sourcesRead: 5, readsReused: 0, sourcesFailed: 0 });
  assert.equal(refreshed.articles[0].sourceId, sources[4].id);
  const report = refreshed.articles[0];
  const invalid = { ...report, title: 'Invalid', link: 'http://[', id: 'invalid' };
  const relative = { ...report, title: 'Relative', link: '/news/item', id: 'relative' };
  const scheduled = { ...report, id: 'later', pubDate: new Date(Date.now() + 30_000).toISOString() };
  assert.deepEqual(service.dedupeArticles([scheduled, report, invalid, relative]).map(item => item.id),
    [report.id, invalid.id, relative.id], 'future variants cannot displace valid publications or break parsing');
} finally {
  releaseLate?.();
  Date.now = realNow; globalThis.fetch = originalFetch;
}
console.log('Forced refresh reuses only sub-minute reads, reads every source otherwise, reports it, and never waits behind a stalled build.');
