import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { build } from 'esbuild';
import YahooFinance from 'yahoo-finance2';
import { regionalNewsWindows } from '../src/features/world-map/runtime/regionalNewsWindows';

// The real paged publisher service, with only transport/DNS replaced.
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
const baseline = () => regionalNewsWindows(service.getUnifiedNewsSources());
assert.deepEqual(service.getRegionalNewsWindows(), baseline(), 'all regional/specialty windows retain exact catalog order and selected IDs');
const timings = [];
for (let repeat = 0; repeat < 8; repeat++) {
  const start = performance.now(); baseline();
  const mid = performance.now(); service.getRegionalNewsWindows();
  timings.push([mid - start, performance.now() - mid].map(value => Math.round(value * 10) / 10));
}
console.log('Full and lightweight regional catalog elapsed ms', service.UNIFIED_NEWS_SOURCES.length, JSON.stringify(timings));

const sources = Array.from({ length: 48 }, (_, index) => ({ id: 'fixture-' + index, name: 'Publisher ' + index,
  url: `https://publisher${index}.example/rss.xml`, topics: ['WORLD'] as ['WORLD'], tags: ['global'] }));
service.UNIFIED_NEWS_SOURCES.splice(0, service.UNIFIED_NEWS_SOURCES.length, ...sources);
const calls: string[] = [], originalFetch = globalThis.fetch;
globalThis.fetch = async input => {
  const url = String(input), index = sources.findIndex(source => source.url === url);
  if (index < 0) throw Error('Unexpected transport request: ' + url);
  calls.push(url);
  return new Response(`<rss version="2.0"><channel><title>News from source ${index}</title><description>Fixture</description><link>https://publisher${index}.example/</link><item><title>Public report from synthetic publisher ${index}</title><guid>${index}</guid><link>https://publisher${index}.example/story/${index}</link><pubDate>Mon, 19 Oct 2026 10:00:00 GMT</pubDate><enclosure url="https://publisher${index}.example/media/${index}.jpg" type="image/jpeg"/></item></channel></rss>`, { headers: { 'content-type': 'application/rss+xml' } });
};
const options = { region: 'global', language: 'any' };
try {
  const first = await service.getUnifiedNewsFeedPage('WORLD', 0, 36, options, false, undefined, false, false);
  assert.equal(first.articles.length, 36);
  assert.equal(first.pagination.hasMore, true);
  await sleep(250);
  assert.equal(calls.length, 36, 'a page-zero-only reader leaves the second source window alone');
  assert.equal(service.feedSessionArticles('WORLD', 36, options)?.pages, 1);
  const ordinary = await service.getUnifiedNewsFeedPage('WORLD', 0, 36, options);
  assert.equal(ordinary.generatedAt, first.generatedAt, 'the scheduling hint does not create a second provider session');
  assert.deepEqual(ordinary.articles.map(article => article.id), first.articles.map(article => article.id));
  for (let attempt = 0; attempt < 100 && service.feedSessionArticles('WORLD', 36, options)?.pages !== 2; attempt++) await sleep(10);
  assert.equal(service.feedSessionArticles('WORLD', 36, options)?.pages, 2, 'an ordinary page-zero read still warms its next page');
  const second = await service.getUnifiedNewsFeedPage('WORLD', 1, 36, options);
  assert.equal(new Set([...first.articles, ...second.articles].map(article => article.id)).size, 48);
  assert.equal(new Set(calls).size, 48); assert.equal(calls.length, 48);
  console.log('Page-zero-only read 36 publishers; ordinary Feed paging reached the same 48 from the shared session.');
} finally { globalThis.fetch = originalFetch; }
