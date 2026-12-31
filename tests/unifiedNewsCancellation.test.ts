import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';
import YahooFinance from 'yahoo-finance2';
import { collectGarbage } from '../src/server/power/idleMemory';
import type { UnifiedNewsArticle, UnifiedNewsSource } from '../src/features/global-feed/server/ingestion/unifiedNewsService';

// Bundle the actual service and body reader, not a copy of their algorithms.
// Only the DNS boundary is replaced. Each case evaluates a
// fresh module, so its RSS/image caches cannot leak into another case or app.
const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/features/global-feed/server/ingestion/unifiedNewsService.ts', import.meta.url))],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  packages: 'external',
  logLevel: 'silent',
  plugins: [{
    name: 'isolated-news-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /^(?:node:)?dns\/promises$/ }, () => ({ path: 'dns', namespace: 'news-fixture' }));
      builder.onResolve({ filter: /better-sqlite3|canonicalNewsStore|unifiedIntelligenceStore/ }, ({ path }) => {
        throw new Error(`The cancellation fixture must never load a database: ${path}`);
      });
      builder.onLoad({ filter: /.*/, namespace: 'news-fixture' }, ({ path }) => ({
        contents: 'export const lookup = (...args) => __newsCancellationFixture.lookup(...args); export default { lookup };',
        loader: 'js',
      }));
    },
  }],
});
const evaluateService = new Function('require', 'module', 'exports', '__newsCancellationFixture', bundle.outputFiles[0].text);
type Service = typeof import('../src/features/global-feed/server/ingestion/unifiedNewsService');

const ROOT = 'https://fixture.news-cancellation.test';
const HERO = `${ROOT}/images/report-photo.jpg`;
const source = (index = 0): UnifiedNewsSource => ({
  id: `cancellation-fixture-${index}`,
  name: `Fixture publisher ${index}`,
  url: `${ROOT}/rss/${index}.xml`,
  topics: ['WORLD'],
  tags: ['english'],
});
const rss = (label = 'fresh', withImage = true, count = 1) => `<?xml version="1.0"?>
  <rss version="2.0"><channel><title>Fixture publisher</title><link>${ROOT}</link><description>Isolated test</description>
  ${Array.from({ length: count }, (_, index) => `<item>
    <title>${label} report ${index}</title><guid>${ROOT}/articles/${label}-${index}</guid>
    <link>${ROOT}/articles/${label}-${index}</link><pubDate>Mon, 07 Sep 2026 12:00:00 GMT</pubDate>
    <description>Independent synthetic reporting on science and international events.</description>
    ${withImage ? `<enclosure url="${HERO}" type="image/jpeg" length="12345"/>` : ''}
  </item>`).join('')}</channel></rss>`;
const rssResponse = (label = 'fresh', withImage = true, count = 1) => new Response(rss(label, withImage, count), {
  headers: { 'content-type': 'application/rss+xml' },
});
const heroResponse = () => new Response(`<html><head><meta property="og:image" content="${HERO}"></head></html>`, {
  headers: { 'content-type': 'text/html' },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function within<T>(promise: Promise<T>, label: string, ms = 1_500): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}: did not settle within ${ms}ms`)), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
async function until(predicate: () => boolean, label: string) {
  const end = Date.now() + 1_500;
  while (!predicate()) {
    assert.ok(Date.now() < end, `${label}: expected fixture event did not happen`);
    await turn();
  }
}
const rejectsAbort = (promise: Promise<unknown>, label: string) => assert.rejects(within(promise, label), { name: 'AbortError' }, label);

type RequestRecord = {
  url: string;
  signal: AbortSignal | null | undefined;
  aborts: number;
  replied: boolean;
  // Deliberately model a transport that completes after abort. This exposes
  // stale cache writes and unconditional in-flight-map deletion by old tasks.
  deferAbort: boolean;
  respond(response: Response): void;
  reject(reason: unknown): void;
};

function harness(sourceCount = 1) {
  const requests: RequestRecord[] = [];
  const writes: Array<{ articles: UnifiedNewsArticle[]; options: { topic: string; limit: number } }> = [];
  const lookups: string[] = [];
  const operations: Promise<unknown>[] = [];
  const controllers: AbortController[] = [];
  const cleanups: Array<() => void> = [];
  const unexpected: string[] = [];
  let disposed = false;
  let route: ((request: RequestRecord) => void) | undefined;
  const fixture = {
    async lookup(host: string) {
      lookups.push(host);
      assert.equal(host, 'fixture.news-cancellation.test', 'DNS must only see synthetic fixture URLs');
      return [{ address: '93.184.216.34', family: 4 }];
    },
  };
  const module = { exports: {} };
  // The service's ESM default import expects the constructor. Node's require
  // of this ESM-only dependency returns a namespace instead; normalize just
  // that interop boundary while retaining the actual installed constructor.
  evaluateService((id: string) => id === 'yahoo-finance2' ? YahooFinance : require(id), module, module.exports, fixture);
  const service = module.exports as Service;
  // This is an existing exported configuration array in this private module
  // instance, not a production test seam or a mutation of an imported singleton.
  service.UNIFIED_NEWS_SOURCES.splice(0, service.UNIFIED_NEWS_SOURCES.length, ...Array.from({ length: sourceCount }, (_, index) => source(index)));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (disposed) return Promise.reject(new Error('Fixture disposed'));
    if (!url.startsWith(`${ROOT}/`)) {
      unexpected.push(url);
      return Promise.reject(new Error(`No public network is permitted: ${url}`));
    }
    const pending = deferred<Response>();
    const record: RequestRecord = {
      url,
      signal: init?.signal ?? (input instanceof Request ? input.signal : undefined),
      aborts: 0,
      replied: false,
      deferAbort: false,
      respond(response) { record.replied = true; pending.resolve(response); },
      reject: pending.reject,
    };
    const abort = () => {
      record.aborts++;
      if (!record.deferAbort) pending.reject(record.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    record.signal?.addEventListener('abort', abort, { once: true });
    cleanups.push(() => record.signal?.removeEventListener('abort', abort));
    requests.push(record);
    if (record.signal?.aborted) abort();
    route?.(record);
    return pending.promise;
  }) as typeof fetch;

  function track<T>(promise: Promise<T>) {
    // Attach immediately: cancellation may reject before a later assertion awaits it.
    operations.push(promise.catch(() => undefined));
    return promise;
  }
  return {
    service, requests, writes, lookups,
    route(handler: (request: RequestRecord) => void) { route = handler; },
    controller() { const controller = new AbortController(); controllers.push(controller); return controller; },
    feed(signal?: AbortSignal, limit = 20) { return track(service.getUnifiedNewsFeed('WORLD', limit, { signal })); },
    page(signal?: AbortSignal, pageSize = 12) { return track(service.getUnifiedNewsFeedPage('WORLD', 0, pageSize, {}, false, signal)); },
    rss(signal?: AbortSignal) { return track(service.fetchUnifiedRssFeed(source(), signal)); },
    stalledBody(prefix: string, contentType = 'application/rss+xml') {
      const reading = deferred<void>();
      let streamController!: ReadableStreamDefaultController<Uint8Array>;
      let cancelled = 0;
      const response = new Response(new ReadableStream<Uint8Array>({
        start(controller) { streamController = controller; controller.enqueue(new TextEncoder().encode(prefix)); },
        pull() { reading.resolve(); },
        cancel() { cancelled++; },
      }, { highWaterMark: 0 }), { headers: { 'content-type': contentType } });
      cleanups.push(() => { try { streamController.error(new Error('Fixture disposed')); } catch { /* already released */ } });
      return { response, reading: reading.promise, cancelled: () => cancelled };
    },
    async close() {
      disposed = true;
      controllers.forEach((controller) => controller.abort());
      requests.forEach((request) => request.reject(new Error('Fixture disposed')));
      cleanups.forEach((cleanup) => cleanup());
      try {
        await within(Promise.allSettled(operations), 'fixture cleanup', 2_000);
        assert.deepEqual(unexpected, [], 'no unexpected transport may be silently swallowed by the service');
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  };
}
type Harness = ReturnType<typeof harness>;

async function isolated(name: string, run: (fixture: Harness) => Promise<void>, sourceCount = 1) {
  await test(name, { concurrency: false }, async () => {
    const fixture = harness(sourceCount);
    try { await run(fixture); } finally { await fixture.close(); }
  });
}

await isolated('pre-aborted feed and RSS callers do not start DNS, transport, or canonical writes', async (h) => {
  const controller = h.controller();
  controller.abort();
  await rejectsAbort(h.feed(controller.signal), 'pre-aborted feed');
  await rejectsAbort(h.rss(controller.signal), 'pre-aborted RSS');
  assert.equal(h.lookups.length, 0);
  assert.equal(h.requests.length, 0);
  assert.equal(h.writes.length, 0);
});

await isolated('an exhausted outage page retries sources after connectivity returns', async (h) => {
  let offline=true;
  h.route(request=>{if(request.url.includes('/rss/'))request.respond(offline?new Response('Unavailable',{status:503}):rssResponse('reconnected',true,12));});
  const unavailable=await within(h.page(),'unavailable page',3000);
  assert.equal(unavailable.articles.length,0);assert.ok(unavailable.diagnostics.errors.length);
  offline=false;
  const recovered=await within(h.page(),'reconnected page');
  assert.equal(recovered.articles.length,12,'a normal retry must not reuse the exhausted outage session');
  assert.equal(h.writes.length,0);
});

await isolated('same-turn feed cancellation stops queued producers before fetch', async (h) => {
  const controller = h.controller();
  const feed = h.feed(controller.signal);
  controller.abort();
  await rejectsAbort(feed, 'same-turn feed');
  await turn();
  assert.equal(h.requests.length, 0, 'async URL validation must recheck cancellation before network work');
  assert.equal(h.writes.length, 0);
}, 32);

await isolated('final paged-feed caller cancellation retires its read session', async (h) => {
  const controller = h.controller();
  const pending = h.page(controller.signal);
  await until(() => h.requests.length > 0, 'paged feed RSS fetch');
  const request = h.requests[0];
  controller.abort();
  await rejectsAbort(pending, 'canceled paged feed');
  await until(() => request.signal?.aborted === true, 'paged feed upstream cancellation');
  assert.equal(h.writes.length, 0, 'paged read cancellation must not admit canonical news');
}, 1);

await isolated('one canceled paged-feed caller preserves a surviving page consumer', async (h) => {
  const first = h.controller();
  const second = h.controller();
  const abandoned = h.page(first.signal);
  const active = h.page(second.signal);
  await until(() => h.requests.length > 0, 'shared paged feed RSS fetch');
  const request = h.requests[0];
  first.abort();
  await rejectsAbort(abandoned, 'abandoned paged feed');
  assert.equal(request.signal?.aborted, false, 'a surviving page consumer must keep the session alive');
  request.respond(rssResponse('paged-survivor'));
  const result = await within(active, 'surviving paged feed');
  assert.equal(result.articles[0]?.title, 'paged-survivor report 0');
  assert.equal(result.articles[0]?.canonicalArticleId, undefined);
  assert.equal(h.writes.length, 0);
});

for (const survivorHasSignal of [true, false]) {
  await isolated(`RSS subscribers share one producer; cancel one preserves ${survivorHasSignal ? 'signaled' : 'signal-less'} survivor`, async (h) => {
    const first = h.controller();
    const second = h.controller();
    const abandoned = h.rss(first.signal);
    const active = h.rss(survivorHasSignal ? second.signal : undefined);
    await until(() => h.requests.length > 0, 'shared RSS fetch');
    await turn();
    assert.equal(h.requests.length, 1);
    const request = h.requests[0];
    assert.ok(request.signal, 'shared transport needs its own cancellation signal');
    assert.notEqual(request.signal, first.signal);
    first.abort();
    await rejectsAbort(abandoned, 'one RSS subscriber leaves');
    assert.equal(request.signal.aborted, false);
    assert.equal(request.aborts, 0);
    request.respond(rssResponse());
    const articles = await within(active, 'surviving RSS subscriber');
    assert.equal(articles[0]?.title, 'fresh report 0');
    assert.deepEqual(await h.rss(), articles, 'a successful shared result remains cacheable');
    assert.equal(h.requests.length, 1);
    assert.equal(h.writes.length, 0, 'direct RSS reads do not perform feed canonical fan-in');
    const cancelledCacheHit = h.controller();
    cancelledCacheHit.abort();
    await rejectsAbort(h.rss(cancelledCacheHit.signal), 'pre-aborted RSS cache hit');
    assert.equal(h.requests.length, 1);
  });
}

await isolated('feed consumers share RSS and the surviving consumer remains read-only', async (h) => {
  const first = h.controller();
  const second = h.controller();
  const abandoned = h.feed(first.signal, 1);
  const active = h.feed(second.signal, 2);
  await until(() => h.requests.length > 0, 'feed RSS fetch');
  await turn();
  assert.equal(h.requests.length, 1);
  first.abort();
  await rejectsAbort(abandoned, 'abandoned feed');
  assert.equal(h.requests[0].signal?.aborted, false);
  assert.equal(h.writes.length, 0);
  h.requests[0].respond(rssResponse());
  const result = await within(active, 'surviving feed');
  assert.equal(result.articles[0]?.title, 'fresh report 0');
  assert.equal(result.articles[0]?.canonicalArticleId, undefined, 'ordinary reads must not admit articles');
  assert.equal(h.writes.length, 0, 'the canceled consumer must not reach canonical admission');
  assert.equal(h.requests.length, 1, 'embedded images must not require another transport');
});

await isolated('canceling all feed consumers aborts active RSS, stops the queue, and never persists partial results', async (h) => {
  const first = h.controller();
  const second = h.controller();
  const a = h.feed(first.signal);
  const b = h.feed(second.signal);
  await until(() => h.requests.length > 0, 'RSS worker window');
  await turn();
  const firstWindow = h.requests.length;
  assert.ok(firstWindow > 1 && firstWindow < 32, 'fixture must leave both active and queued source work');
  h.requests[0].respond(rssResponse('completed-before-cancel'));
  await until(() => h.requests.length > firstWindow, 'a completed source releases one worker');
  await turn();
  const started = h.requests.length;
  const activeRequests = h.requests.filter((request) => !request.replied);
  assert.ok(started < 32, 'some producers must still be queued at cancellation');
  assert.equal(new Set(h.requests.map((request) => request.url)).size, started, 'two feed consumers must coalesce each RSS source');
  first.abort();
  await rejectsAbort(a, 'first feed leaves shared source window');
  assert.ok(activeRequests.every((request) => request.signal && !request.signal.aborted));
  second.abort();
  await rejectsAbort(b, 'final feed leaves shared source window');
  await turn();
  assert.ok(activeRequests.every((request) => request.signal?.aborted), 'the final subscriber must abort every outstanding network request');
  assert.equal(h.requests.length, started, 'cancellation must not advance source workers into the queue');
  assert.equal(h.writes.length, 0, 'already-parsed articles must not be persisted by an aborted feed');
}, 32);

await isolated('immediate RSS rejoin starts fresh; late old completion cannot cache or delete its replacement', async (h) => {
  const controller = h.controller();
  const old = h.rss(controller.signal);
  await until(() => h.requests.length === 1, 'old RSS transport');
  const oldRequest = h.requests[0];
  oldRequest.deferAbort = true;
  controller.abort();
  // No await between cancellation and rejoin: the old task has not finalized.
  const replacement = h.rss();
  await rejectsAbort(old, 'old RSS subscriber');
  await until(() => h.requests.length === 2, 'replacement RSS transport');
  assert.equal(oldRequest.signal?.aborted, true);
  oldRequest.respond(rssResponse('obsolete'));
  await turn();
  const third = h.rss();
  await turn();
  assert.equal(h.requests.length, 2, 'old cleanup must not evict the still-running replacement');
  assert.equal(h.requests[1].signal?.aborted, false);
  h.requests[1].respond(rssResponse('replacement'));
  for (const promise of [replacement, third]) {
    assert.equal((await within(promise, 'fresh RSS join'))[0]?.title, 'replacement report 0');
  }
  assert.equal((await h.rss())[0]?.title, 'replacement report 0', 'late abandoned work must not poison the RSS cache');
  assert.equal(h.requests.length, 2);
});

await isolated('after RSS headers, only the final feed subscriber cancels a stalled body', async (h) => {
  const first = h.controller();
  const second = h.controller();
  const a = h.feed(first.signal);
  const b = h.feed(second.signal);
  await until(() => h.requests.length === 1, 'RSS headers');
  const body = h.stalledBody('<rss><channel>');
  h.requests[0].respond(body.response);
  await within(body.reading, 'RSS body is actively stalled');
  first.abort();
  await rejectsAbort(a, 'first stalled-body subscriber');
  assert.equal(body.cancelled(), 0, 'one remaining subscriber still owns the reader');
  assert.equal(h.requests[0].signal?.aborted, false);
  second.abort();
  await rejectsAbort(b, 'final stalled-body subscriber');
  await until(() => body.cancelled() === 1, 'upstream RSS body cancellation');
  // After headers, the reader owns cancellation directly; the header-phase
  // signal listener is detached. Actual body cancellation is asserted above.
  assert.equal(body.response.body?.locked, false);
  assert.equal(h.writes.length, 0);
});

await isolated('hero-image transport is shared, and one canceled feed cannot remove the surviving owner', async (h) => {
  h.route((request) => { if (request.url.includes('/rss/')) request.respond(rssResponse('hero', false)); });
  const first = h.controller();
  const second = h.controller();
  const a = h.feed(first.signal, 1);
  const b = h.feed(second.signal, 2);
  await until(() => h.requests.some((request) => request.url.includes('/articles/')), 'hero-image extraction');
  await turn();
  const heroes = h.requests.filter((request) => request.url.includes('/articles/'));
  assert.equal(heroes.length, 1);
  assert.equal(h.requests.filter((request) => request.url.includes('/rss/')).length, 1);
  first.abort();
  await rejectsAbort(a, 'first hero subscriber');
  assert.equal(heroes[0].signal?.aborted, false);
  heroes[0].respond(heroResponse());
  const result = await within(b, 'surviving hero subscriber');
  assert.equal(result.articles[0]?.image, HERO, 'exercise real HTML parsing, not merely fallback success');
  assert.equal(h.writes.length, 0, 'image-only read upgrades must remain outside canonical admission');
});

await isolated('final hero subscribers abort a stalled HTML body; immediate retry fetches a fresh image', async (h) => {
  h.route((request) => { if (request.url.includes('/rss/')) request.respond(rssResponse('retry-hero', false)); });
  const first = h.controller();
  const second = h.controller();
  const a = h.feed(first.signal);
  const b = h.feed(second.signal);
  await until(() => h.requests.some((request) => request.url.includes('/articles/')), 'first hero request');
  await turn();
  const hero = h.requests.find((request) => request.url.includes('/articles/'))!;
  const body = h.stalledBody('<html><head>', 'text/html');
  hero.respond(body.response);
  await within(body.reading, 'hero HTML body is stalled');
  first.abort();
  await rejectsAbort(a, 'first stalled hero subscriber');
  assert.equal(body.cancelled(), 0);
  assert.equal(hero.signal?.aborted, false);
  second.abort();
  const retry = h.feed();
  await rejectsAbort(b, 'final stalled hero subscriber');
  await until(() => body.cancelled() === 1, 'hero body cancellation');
  // The body reader, rather than the completed header request, releases HTML.
  assert.equal(body.response.body?.locked, false);
  await until(() => h.requests.filter((request) => request.url.includes('/articles/')).length === 2, 'fresh hero retry');
  assert.equal(h.writes.length, 0, 'canceled image enrichment must not trigger canonical admission');
  const freshHero = h.requests.filter((request) => request.url.includes('/articles/'))[1];
  assert.equal(freshHero.signal?.aborted, false);
  freshHero.respond(heroResponse());
  const result = await within(retry, 'retried hero feed');
  assert.equal(result.articles[0]?.image, HERO);
  assert.equal(h.writes.length, 0);
  assert.equal(h.requests.filter((request) => request.url.includes('/rss/')).length, 1, 'a canceled image task must not invalidate the completed RSS cache');
});

await isolated('canceling the last feed owner stops queued hero-image producers and canonical writes', async (h) => {
  h.route((request) => { if (request.url.includes('/rss/')) request.respond(rssResponse('queued-hero', false, 24)); });
  const controller = h.controller();
  const pending = h.feed(controller.signal, 24);
  await until(() => h.requests.some((request) => request.url.includes('/articles/')), 'hero worker window');
  await turn();
  const activeHeroes = h.requests.filter((request) => request.url.includes('/articles/'));
  assert.ok(activeHeroes.length > 1 && activeHeroes.length < 24, 'fixture must leave hero extraction queued');
  const started = h.requests.length;
  controller.abort();
  await rejectsAbort(pending, 'last hero owner');
  await turn();
  assert.ok(activeHeroes.every((request) => request.signal?.aborted));
  assert.equal(h.requests.length, started, 'hero workers must not fetch the next queued article after abort');
  assert.equal(h.writes.length, 0);
});

await isolated('a feed kept for "only if changed" reads does not keep the publisher body alive', async (h) => {
  // 16 feeds of 1.2 MB each, with the validator that makes the service keep their reports for the next read.
  const body = (label: string) => rss(label, true, 6).replaceAll('</item>', `<category>International relations desk</category><media:content url="${HERO}?size=large-enough-to-be-cut" type="image/jpeg"/></item>`).replace('version="2.0"', 'version="2.0" xmlns:media="http://search.yahoo.com/mrss/"').replace('</channel>', `<!--${'unused publisher markup '.repeat(50_000)}--></channel>`);
  // A streamed reply, as from the network: a Response made from a string keeps that string itself.
  const stream = () => { let sent = false; return new ReadableStream<Uint8Array>({ pull(controller) { if (sent) return controller.close(); sent = true; controller.enqueue(new TextEncoder().encode(body('kept'))); } }, { highWaterMark: 0 }); };
  h.route((request) => request.respond(new Response(stream(), { headers: { 'content-type': 'application/rss+xml', etag: '"one"' } })));
  collectGarbage();
  // Node keeps a large text outside the JavaScript heap, so both are counted.
  const inUse = () => { const usage = process.memoryUsage(); return usage.heapUsed + usage.external; }, before = inUse();
  for (let index = 0; index < 16; index++) assert.equal((await within(h.service.fetchUnifiedRssFeed(source(index)), `feed ${index}`)).length, 6);
  await turn(); collectGarbage();
  const heldMB = (inUse() - before) / 2 ** 20;
  assert.ok(heldMB < 8, `16 kept feeds hold ${heldMB.toFixed(1)} MB; their raw bodies are 19 MB or more`);
});
