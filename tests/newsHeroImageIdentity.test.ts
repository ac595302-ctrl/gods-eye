import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import YahooFinance from 'yahoo-finance2';
import type { UnifiedNewsSource } from '../src/features/global-feed/server/ingestion/unifiedNewsService';

// Exercise the actual feed pipeline with synthetic transport/DNS boundaries.
// Image enrichment may discover a publisher URL, but it must not change the
// article's source identity after normalization and topic classification.
const publisherLink = 'https://publisher.example.test/story';
const heroImage = 'https://publisher.example.test/story-hero.jpg?width=320&signature=original';
const source: UnifiedNewsSource = {
  id: 'google-legacy-source-id', name: 'Fixture Publisher',
  url: 'https://publisher.example.test/rss.xml', topics: ['WORLD'], tags: ['global'],
};
const rss = `<?xml version="1.0"?><rss version="2.0"><channel>
  <title>Section feed</title><link>https://publisher.example.test</link><description>Fixture</description>
  <item><title>Researchers announce a specific new discovery</title><guid>${publisherLink}</guid><link>${publisherLink}</link>
  <pubDate>Mon, 07 Sep 2026 12:00:00 GMT</pubDate><description>A retained publisher preview.</description></item></channel></rss>`;

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/features/global-feed/server/ingestion/unifiedNewsService.ts', import.meta.url))],
  bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', logLevel: 'silent',
  plugins: [{
    name: 'isolated-news-dns',
    setup(builder) {
      builder.onResolve({ filter: /^(?:node:)?dns\/promises$/ }, () => ({ path: 'dns', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: 'export const lookup = async () => [{ address: "93.184.216.34", family: 4 }]; export default { lookup };',
        loader: 'js',
      }));
    },
  }],
});
const require = createRequire(import.meta.url);
const module = { exports: {} as typeof import('../src/features/global-feed/server/ingestion/unifiedNewsService') };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
  (id: string) => id === 'yahoo-finance2' ? YahooFinance : require(id), module, module.exports,
);
const service = module.exports;
service.UNIFIED_NEWS_SOURCES.splice(0, service.UNIFIED_NEWS_SOURCES.length, source);

const originalFetch = globalThis.fetch;
const requests: Array<{ url: string; agent: string }> = [];
let publisherAttempts = 0, blockedAttempts = 0;
const blockedUrl="https://publisher.example.test/blocked-story";
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const agent = new Headers(init?.headers).get('user-agent') || '';
  requests.push({ url, agent });
  if (url === source.url) return new Response(source.url.endsWith('blocked.xml')?rss.replaceAll(publisherLink,blockedUrl):rss, { headers: { 'content-type': 'application/rss+xml' } });
  if (url === blockedUrl) {blockedAttempts++;return new Response('Publisher declined public preview',{status:403});}
  if (url === publisherLink) {
    publisherAttempts++;
    return new Response(`<html><head><meta property="og:image" content="${heroImage}"></head></html>`, {
      headers: { 'content-type': 'text/html' },
    });
  }
  throw new Error(`Unexpected network request: ${url}`);
}) as typeof fetch;

try {
  const result = await service.getUnifiedNewsFeed('WORLD', 1);
  assert.equal(result.articles.length, 1);
  const article = result.articles[0];
  assert.equal(article.image, heroImage, `publisher metadata supplies the actual story thumbnail: ${JSON.stringify(requests)}`);
  assert.equal(article.link, publisherLink, 'image discovery cannot rewrite the source link after article identity is assigned');
  assert.equal(article.url, publisherLink);
  assert.equal(article.id, service.normalizeRssItem(source, 'Fixture World News', {
    guid: publisherLink, link: publisherLink, title: 'Researchers announce a specific new discovery',
    contentSnippet: 'Researchers in a named laboratory published a detailed new discovery with independently verifiable evidence.',
    pubDate: 'Mon, 07 Sep 2026 12:00:00 GMT',
  }, 0)?.id);
  assert.equal(article.publisherDisplayName,'Fixture Publisher','A stable legacy ID does not turn direct publisher RSS into an aggregator.');
  assert.equal(publisherAttempts,1,'One publisher metadata read supplies the image; no redundant fetch.');
  assert.ok(requests.every(request=>[source.url,publisherLink].includes(request.url)),'No Google redirect shell, RPC or guessed publisher page is requested.');
  assert.ok(requests.every(request=>request.agent.includes('GodsEye')),'Acquisition identifies itself rather than retrying bot challenges with forged identities.');
  source.url='https://publisher.example.test/blocked.xml';
  const failed=await service.getUnifiedNewsFeed('WORLD',1);assert.equal(failed.articles[0].image,'');
  await service.getUnifiedNewsFeed('WORLD',1);assert.equal(blockedAttempts,1,'A blocked publisher response is cached, not retried on every read.');

} finally {
  globalThis.fetch = originalFetch;
}

console.log('Publisher hero-image discovery preserves canonical source link and article identity.');
