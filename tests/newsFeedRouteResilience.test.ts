import {regionalNewsWindows} from '../src/features/world-map/runtime/regionalNewsWindows';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { transform } from 'esbuild';

// Execute the actual registered handlers with isolated, injected service owners.
// Never import the composition root or start a DB/provider/live server.
const source = fs.readFileSync('src/features/global-feed/server/newsRoutes.ts', 'utf8');
const from = source.indexOf('  app.get("/api/news/sources",');
const to = source.indexOf('  app.get("/api/news/search",', from);
assert.ok(from > 0 && to > from);
const handlers = new Map<string, Function>();
let reads = 0;
let fullCatalogReads = 0, mapCatalogReads = 0;
const pageHints: unknown[] = [];
const indexed: any[][] = [];
let revision = 'a', headline = 'Full report', provisional = false;
const feed = () => ({ articles: [{ id: 'story', title: headline, image: '/hero.png', summary: revision }],
  analysis: {}, diagnostics: { contentRevision: revision, refreshing: provisional }, generatedAt: '2026-10-01T12:00:00Z', pagination: { imagesEnriched: true } });
const context = {
  app: { get: (route: string, ...callbacks: Function[]) => handlers.set(route, callbacks.at(-1)!) },
  newsApiLimiter: () => {}, requireSensitiveRead: () => {}, console, crypto,
  createHttpRequestLifetime: () => ({ signal: new AbortController().signal, dispose() {} }),
  regionalNewsWindows,
  getUnifiedNewsSources: () => { fullCatalogReads++; return [{ id: 'fixture' }]; },
  getUnifiedNewsFeedPage: async (...args: unknown[]) => { reads++; pageHints.push(args[7]); return feed(); },
  getUnifiedNewsFeed: async () => { reads++; return feed(); },
  toLegacyGlobalArticle: (article: any) => ({ ...article }),
  feedResearchSources: { register: (articles: any[]) => indexed.push(articles), search: () => [] },
  // registerNewsRoutes' own parameter; no topic store here, so no topic keywords apply.
  deps: {}, resolveFeedTopic: () => null,
};
vm.runInNewContext((await transform(source.slice(from, to), { loader: 'ts', format: 'cjs' })).code, context);
function response() {
  const headers = new Map<string, unknown>();
  // `locals` as Express gives it: the route names its read there for the slow-request line.
  return { code: 200, headers, locals: {} as Record<string, unknown>, body: undefined as any, ended: false,
    setHeader(name: string, value: unknown) { headers.set(name, value); },
    status(code: number) { this.code = code; return this; },
    json(body: any) { this.body = body; return this; },
    end() { this.ended = true; return this; } };
}
const request = (query: Record<string, string> = {}, etag?: string, priority?: string) => ({ query,
  headers: { 'if-none-match': etag }, get: () => priority });
const sources = response();
handlers.get('/api/news/sources')!(request({}, '"catalog-a"'), sources);
assert.equal(sources.code, 200); assert.deepEqual(JSON.parse(JSON.stringify(sources.body)), { sources: [{ id: 'fixture' }] });
const compact = response();
handlers.get('/api/news/sources')!(request({projection:'map-windows-v1'}),compact);
assert.deepEqual(JSON.parse(JSON.stringify(compact.body)), {version:1,windows:[]});
(context.deps as {getRegionalNewsWindows?: () => unknown}).getRegionalNewsWindows = () => { mapCatalogReads++; return { version: 1, windows: [{ region: 'fixture', ids: ['source'] }] }; };
const projected = response();
handlers.get('/api/news/sources')!(request({projection:'map-windows-v1'}),projected);
assert.deepEqual(JSON.parse(JSON.stringify(projected.body)), {version:1,windows:[{region:'fixture',ids:['source']}]});
assert.equal(fullCatalogReads, 2); assert.equal(mapCatalogReads, 1, 'a projected request bypasses the full source-catalog work');
const warm = response();
await handlers.get('/api/news/feed')!(request({ page: '0' }), warm);
assert.equal(warm.code, 200); assert.equal(reads, 1);
assert.equal(indexed.length, 1, 'feed reads warm the independently owned full-text index');
assert.equal(indexed[0][0].title, 'Full report');
assert.equal(warm.locals.part, 'first-page', 'a slow read can be told from the others');
assert.equal(pageHints[0], true);
const lean = response();
await handlers.get('/api/news/feed')!(request({page:'0'}, undefined, '0'),lean);
assert.equal(pageHints[1], false);
assert.equal(lean.headers.get('ETag'), warm.headers.get('ETag'), 'the paging hint does not alter the representation');
const refresh = response();
await handlers.get('/api/news/feed')!(request({ page: '0', refresh: '1' }, warm.headers.get('ETag') as string), refresh);
assert.equal(reads, 3);
assert.equal(refresh.code, 304, 'explicit refresh performs a read before conditional comparison');
revision = 'b';
const changed = response();
await handlers.get('/api/news/feed')!(request({ page: '0' }, '"feed-old"'), changed);
assert.equal(changed.code, 200); assert.equal(typeof changed.headers.get('ETag'), 'string');
assert.equal(changed.body.articles[0].summary, 'b');
const legacyA = response();
await handlers.get('/api/news/feed')!(request(), legacyA);
// The restored pre-batch validator tracks metadata and hero-image upgrades.
revision = 'c';
const legacyB = response();
await handlers.get('/api/news/feed')!(request({}, legacyA.headers.get('ETag') as string), legacyB);
assert.equal(legacyB.code, 304);
assert.equal(legacyA.headers.get('ETag'), legacyB.headers.get('ETag'));
provisional = true;
const preview = response();
await handlers.get('/api/news/feed')!(request({ page: '0' }), preview);
assert.equal(preview.headers.get('Cache-Control'), 'no-store');
provisional = false;
const complete = response();
await handlers.get('/api/news/feed')!(request({ page: '0' }, preview.headers.get('ETag') as string), complete);
assert.equal(complete.code, 200, 'provisional metadata cannot survive the completed window');
headline = 'Updated publisher headline';
const updated = response();
await handlers.get('/api/news/feed')!(request({ page: '0' }, complete.headers.get('ETag') as string), updated);
assert.equal(updated.code, 200, 'same page size and images cannot validate a changed headline');
assert.equal(updated.body.articles[0].title, headline);
assert.doesNotMatch(source.slice(from, to), /peekUnifiedNewsFeedPageRepresentation|runUnifiedNewsReadPriority/);
console.log('Restored news handlers preserve source catalog, paging, refresh, index registration and pre-batch validators.');
