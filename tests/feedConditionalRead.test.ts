import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import YahooFinance from 'yahoo-finance2';

// "Only if changed" feed reads (16 Dec 2026): a publisher feed that sent an ETag or Last-Modified date is asked with it
// next time, and a 304 reply reuses the reports from its last body. A feed without validators is read in full each time.
// The actual service is bundled with only DNS replaced and fetch stubbed, so no network is used.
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
const sources = [
  { id: 'validated-source', name: 'Validated Publisher', url: 'https://validated.example/rss.xml', topics: ['WORLD'] as ['WORLD'], tags: ['global'] },
  { id: 'dated-source', name: 'Dated Publisher', url: 'https://dated.example/rss.xml', topics: ['WORLD'] as ['WORLD'], tags: ['global'] },
  { id: 'plain-source', name: 'Plain Publisher', url: 'https://plain.example/rss.xml', topics: ['WORLD'] as ['WORLD'], tags: ['global'] },
];
service.UNIFIED_NEWS_SOURCES.splice(0, service.UNIFIED_NEWS_SOURCES.length, ...sources);

const realNow = Date.now, originalFetch = globalThis.fetch;
let offset = 0, generation = 0;
const asked: Array<{ url: string; etag: string | null; since: string | null; status: number }> = [];
const lastModified = new Date(realNow() - 3_600_000).toUTCString();
Date.now = () => realNow() + offset;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input), source = sources.find((item) => item.url === url);
  if (!source) throw Error('Unexpected request ' + url);
  const headers = new Headers(init?.headers), etag = headers.get('if-none-match'), since = headers.get('if-modified-since');
  const unchanged = (source.id === 'validated-source' && etag === '"v1"') || (source.id === 'dated-source' && since === lastModified);
  asked.push({ url, etag, since, status: unchanged ? 304 : 200 });
  if (unchanged) return new Response(null, { status: 304 });
  const when = new Date(Date.now() - 60_000).toUTCString();
  const body = '<rss version="2.0"><channel><title>Headlines</title><description>Fixture</description><link>https://publisher.example/</link>'
    + Array.from({ length: 3 }, (_, n) => `<item><title>${source.name} report g${generation} number ${n}</title><link>https://${source.id}.example/g${generation}/${n}</link><pubDate>${when}</pubDate><description>Independent public reporting for the fixture.</description></item>`).join('')
    + '</channel></rss>';
  const validators: Record<string, string> = source.id === 'validated-source' ? { etag: '"v1"' } : source.id === 'dated-source' ? { 'last-modified': lastModified } : {};
  return new Response(body, { headers: { 'content-type': 'application/rss+xml', ...validators } });
}) as typeof fetch;
const titles = (page: Awaited<ReturnType<typeof service.getUnifiedNewsFeedPage>>, name: string) =>
  page.articles.filter((article) => article.title.startsWith(name)).map((article) => article.title).sort();

try {
  const first = await service.getUnifiedNewsFeedPage('WORLD', 0, 20);
  assert.equal(asked.length, 3);
  assert.ok(asked.every((request) => request.etag === null && request.since === null), 'a first read sends no validators');
  assert.deepEqual(titles(first, 'Validated Publisher'), ['Validated Publisher report g0 number 0', 'Validated Publisher report g0 number 1', 'Validated Publisher report g0 number 2']);

  // A refresh after the per-source cache: each feed is read again, with the validators it sent.
  offset += 4 * 60_000; generation = 1;
  const second = await service.getUnifiedNewsFeedPage('WORLD', 0, 20, {}, true);
  const again = asked.slice(3);
  assert.equal(again.length, 3, 'every source was asked again');
  assert.deepEqual(again.find((request) => request.url === sources[0].url), { url: sources[0].url, etag: '"v1"', since: null, status: 304 });
  assert.deepEqual(again.find((request) => request.url === sources[1].url), { url: sources[1].url, etag: null, since: lastModified, status: 304 });
  assert.deepEqual(again.find((request) => request.url === sources[2].url), { url: sources[2].url, etag: null, since: null, status: 200 });
  // The unchanged feeds keep the reports from their last body; the feed without validators shows its new body.
  assert.deepEqual(titles(second, 'Validated Publisher'), titles(first, 'Validated Publisher'));
  assert.deepEqual(titles(second, 'Dated Publisher'), titles(first, 'Dated Publisher'));
  assert.ok(titles(second, 'Plain Publisher').length === 3 && titles(second, 'Plain Publisher').every((title) => title.includes(' g1 ')));
} finally {
  Date.now = realNow; globalThis.fetch = originalFetch;
}
console.log('Feeds with an ETag or Last-Modified date are asked "only if changed"; a 304 keeps their last reports; others are read in full.');
