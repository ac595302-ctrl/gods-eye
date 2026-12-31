import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import * as cheerio from 'cheerio';
import { registerReaderRoutes } from '../src/features/article-reader/server/legacyRoutes';
import { ReaderParseService } from '../src/features/article-reader/server/ReaderParseService';
import { clearReaderFetchCachesForTests, normalizeReaderCacheKey, recallReaderFetchedHtml } from '../src/features/article-reader/server/fetchCache';
import { clearReaderPrefetchStateForTests, getReaderBundle, peekReaderBundle } from '../src/utils/readerPrefetch';

// Synthetic publisher data and transport, with the old read deliberately finishing last.
const url = 'https://publisher.test/retry-race';
const title = 'Public retry fixture';
const documentFor = (version: string) => `<html><head><title>${title}</title></head><body><article><h1>${title}</h1>${Array.from({ length: 6 }, (_, index) => `<p>${version} observation ${index + 1} reports a dated public record and explains the limits of its source. The account separates the observed event from interpretation and preserves context for review.</p>`).join('')}</article></body></html>`;
const oldHtml = documentFor('OLD_FIXTURE'), freshHtml = documentFor('FRESH_FIXTURE'), frameHtml = documentFor('FRAME_FIXTURE');
const parser = new ReaderParseService();
const releases: Array<() => void> = [];
let reads = 0;
const originalFetch = globalThis.fetch;
const app = express(); app.use(express.json());
const server = http.createServer(app);
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const port = (server.address() as { port: number }).port, origin = `http://127.0.0.1:${port}`;
const safe = async (raw: string) => { assert.equal(raw, url); return raw; };
const transport = async (raw: string) => {
  await safe(raw);
  const index = reads++;
  assert.ok(index < 3, 'a duplicate refresh must not start another publisher read');
  if (index < 2) await new Promise<void>(resolve => { releases[index] = resolve; });
  return { response: new Response(index === 0 ? oldHtml : index === 1 ? freshHtml : frameHtml, { headers: { 'content-type': 'text/html' } }), finalUrl: url };
};
registerReaderRoutes(app, {
  readerApiLimiter: (_req, _res, next) => next(), requireSensitiveRead: (_req, _res, next) => next(), serverPort: port,
  getEnv: () => '', readerParseService: parser,
  escapeArticleHtml: value => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  textFromHtml: value => cheerio.load(String(value || ''))('body').text().replace(/\s+/g, ' ').trim(),
  assertSafeExternalUrl: safe, safeExternalFetch: transport, readerSafeExternalFetch: transport,
  readLimitedText: async response => response.text(), readLimitedJson: async response => response.json(),
  isGoogleNewsArticleUrl: () => false, resolveGoogleNewsArticleUrl: async raw => raw, resolveSportsLeague: () => null,
  resolveReaderFetchUrl: async raw => ({ safeUrl: await safe(raw), inputUrl: raw, resolvedVia: 'direct', unresolvedGoogleNews: false }),
});
globalThis.fetch = ((input, init) => originalFetch(typeof input === 'string' && input.startsWith('/api/') ? origin + input : input, init)) as typeof fetch;
const waitFor = async (condition: () => boolean) => {
  for (let i = 0; i < 400 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(condition(), 'the synthetic request reached the expected stage');
};
clearReaderFetchCachesForTests(); clearReaderPrefetchStateForTests();
try {
  const article = { url, title, contentSnippet: 'Synthetic feed preview.', source: 'Fixture News' };
  const old = getReaderBundle(article);
  await waitFor(() => reads === 1 && Boolean(releases[0]));
  const retry = getReaderBundle(article, undefined, { refresh: true });
  const sharedRetry = getReaderBundle(article, undefined, { refresh: true });
  await waitFor(() => reads === 2 && Boolean(releases[1]));
  // A separate client also joins the server's already-running refresh.
  const serverRetry = originalFetch(origin + '/api/news/reader-bundle', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, fallbackTitle: title, fallbackContent: article.contentSnippet, source: article.source, refresh: true }),
  });
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(reads, 2);
  releases[1]();
  const fresh = await retry;
  assert.equal(await sharedRetry, fresh);
  assert.match(String((fresh?.parsed as { content?: string })?.content), /FRESH_FIXTURE/);
  assert.match(String(((await (await serverRetry).json()) as any).parsed.content), /FRESH_FIXTURE/);
  releases[0]();
  assert.match(String(((await old)?.parsed as { content?: string })?.content), /OLD_FIXTURE/);
  assert.equal(peekReaderBundle(article), fresh, 'older completion cannot replace the newer client result');
  assert.match(recallReaderFetchedHtml(normalizeReaderCacheKey(url, undefined, '*'))?.html || '', /FRESH_FIXTURE/, 'older publisher bytes cannot replace fresh server bytes');
  assert.equal(reads, 2);
  const frame = await originalFetch(origin + '/api/news/source-frame', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, fallbackTitle: title, fallbackContent: article.contentSnippet, source: article.source, refresh: true }),
  });
  assert.match(String(((await frame.json()) as any).text), /FRAME_FIXTURE/, 'a direct source-frame refresh reaches the publisher instead of the cached page');
  assert.equal(reads, 3);
} finally {
  releases.forEach(release => release?.());
  globalThis.fetch = originalFetch; parser.close(); clearReaderPrefetchStateForTests(); clearReaderFetchCachesForTests();
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
}
console.log('Reader refresh separates old work, shares concurrent retries and protects both caches from late completion.');
