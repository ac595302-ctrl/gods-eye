import assert from 'node:assert/strict';
import {
  clearReaderPrefetchStateForTests,
  expireReaderBundleCacheForTests,
  getReaderBundle,
  getReaderPrefetchStatsForTests,
  MAX_READER_BUNDLE_CACHE_BYTES,
  MAX_READER_BUNDLE_CACHE_ENTRIES,
  MAX_READER_BUNDLE_RESPONSE_BYTES,
  MAX_READER_PREFETCH_IN_FLIGHT,
  prefetchReaderBundle,
  READER_PREFETCH_DWELL_MS,
  READER_BUNDLE_TIMEOUT_MS,
  cancelReaderPrefetch,
} from '../src/utils/readerPrefetch';

const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;
const originalWindow = (globalThis as typeof globalThis & { window?: unknown }).window;

const article = {
  url: 'https://example.test/story/one#comments',
  title: 'Example story',
  source: 'Example News',
  contentSnippet: 'A source-grounded preview.',
};

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function installWindowShim() {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      setTimeout,
      clearTimeout,
    },
  });
}

function restoreGlobals() {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalSetTimeout;
  if (originalWindow === undefined) {
    delete (globalThis as typeof globalThis & { window?: unknown }).window;
  } else {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
  }
  clearReaderPrefetchStateForTests();
}

installWindowShim();
clearReaderPrefetchStateForTests();

try {
  let fetchCalls = 0;
  let resolveFetch: ((response: Response) => void) | undefined;
  let promotedPrefetchSignal: AbortSignal | undefined;
  globalThis.fetch = ((_input, init) => {
    fetchCalls += 1;
    promotedPrefetchSignal = init?.signal || undefined;
    return new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
  }) as typeof fetch;

  prefetchReaderBundle(article);
  assert.equal(fetchCalls, 0, 'prefetch must wait for a short dwell before using the network');
  assert.equal(getReaderPrefetchStatsForTests().scheduledPrefetches, 1);

  await wait(READER_PREFETCH_DWELL_MS + 40);
  assert.equal(fetchCalls, 1, 'dwelled article should have one prefetch request');
  assert.equal(getReaderPrefetchStatsForTests().prefetchInFlight, 1);

  const sharedBundlePromise = getReaderBundle(article);
  assert.equal(fetchCalls, 1, 'opening an article should attach to the prefetched request');
  assert.equal(getReaderPrefetchStatsForTests().prefetchInFlight, 0, 'attached request becomes user-owned');
  cancelReaderPrefetch(article);
  assert.equal(promotedPrefetchSignal?.aborted, false, 'pointer or focus exit after opening must not cancel the promoted modal request');

  resolveFetch?.(new Response(JSON.stringify({
    parsed: { title: 'Example story', content: 'Full text' },
    frame: null,
  }), { status: 200, headers: { 'content-type': 'application/json' } }));

  const sharedBundle = await sharedBundlePromise;
  assert.equal((sharedBundle?.parsed as { title?: string })?.title, 'Example story');
  const cachedBundle = await getReaderBundle(article);
  assert.equal(cachedBundle, sharedBundle, 'successful bundle should be reused from the bounded client cache');
  assert.equal(fetchCalls, 1);
  assert.equal(getReaderPrefetchStatsForTests().cacheEntries, 1);
  expireReaderBundleCacheForTests(article);

  const secondArticle = { ...article, url: 'https://example.test/story/two' };
  prefetchReaderBundle(secondArticle);
  cancelReaderPrefetch(secondArticle);
  await wait(READER_PREFETCH_DWELL_MS + 40);
  assert.equal(fetchCalls, 1, 'leaving before dwell must cancel a scheduled prefetch');
  assert.equal(getReaderPrefetchStatsForTests().scheduledPrefetches, 0);

  clearReaderPrefetchStateForTests();
  fetchCalls = 0;
  const pendingPrefetches: Array<(response: Response) => void> = [];
  globalThis.fetch = (() => {
    fetchCalls += 1;
    return new Promise<Response>((resolve) => pendingPrefetches.push(resolve));
  }) as typeof fetch;
  for (let index = 0; index < MAX_READER_PREFETCH_IN_FLIGHT + 2; index += 1) {
    prefetchReaderBundle({ ...article, url: `https://example.test/bounded/${index}` });
  }
  await wait(READER_PREFETCH_DWELL_MS + 40);
  const boundedStats = getReaderPrefetchStatsForTests();
  assert.ok(boundedStats.prefetchInFlight <= MAX_READER_PREFETCH_IN_FLIGHT, 'prefetch concurrency must stay bounded');
  assert.equal(fetchCalls, MAX_READER_PREFETCH_IN_FLIGHT, 'excess speculative work must not start while all slots are occupied');
  for (const resolve of pendingPrefetches) resolve(new Response(JSON.stringify({ parsed: { content: 'cached' } }), { status: 200 }));
  await wait(20);
  assert.ok(getReaderPrefetchStatsForTests().cacheBytes <= MAX_READER_BUNDLE_CACHE_BYTES);

  clearReaderPrefetchStateForTests();
  fetchCalls = 0;
  let sharedSignal: AbortSignal | undefined;
  let resolveSharedFetch: ((response: Response) => void) | undefined;
  globalThis.fetch = ((_input, init) => {
    fetchCalls += 1;
    sharedSignal = init?.signal || undefined;
    return new Promise<Response>((resolve) => { resolveSharedFetch = resolve; });
  }) as typeof fetch;
  const firstConsumerController = new AbortController();
  const secondConsumerController = new AbortController();
  const firstConsumer = getReaderBundle(article, firstConsumerController.signal);
  const secondConsumer = getReaderBundle(article, secondConsumerController.signal);
  assert.equal(fetchCalls, 1, 'two active consumers must share one request');
  firstConsumerController.abort();
  await assert.rejects(firstConsumer, (error: unknown) => error instanceof Error && error.name === 'AbortError');
  assert.equal(sharedSignal?.aborted, false, 'one consumer leaving must not abort another consumer');
  resolveSharedFetch?.(new Response(JSON.stringify({ parsed: { content: 'shared consumer result' } }), { status: 200 }));
  assert.equal(((await secondConsumer)?.parsed as { content?: string })?.content, 'shared consumer result');

  clearReaderPrefetchStateForTests();
  let finalSignal: AbortSignal | undefined;
  globalThis.fetch = ((_input, init) => {
    finalSignal = init?.signal || undefined;
    return new Promise<Response>((_resolve, reject) => {
      finalSignal?.addEventListener('abort', () => reject(finalSignal?.reason), { once: true });
    });
  }) as typeof fetch;
  const onlyConsumerController = new AbortController();
  const onlyConsumer = getReaderBundle({ ...article, url: 'https://example.test/final-consumer' }, onlyConsumerController.signal);
  onlyConsumerController.abort();
  await assert.rejects(onlyConsumer, (error: unknown) => error instanceof Error && error.name === 'AbortError');
  assert.equal(finalSignal?.aborted, true, 'the last active consumer leaving must abort the request');
  await wait(0);
  assert.equal(getReaderPrefetchStatsForTests().inFlightBundles, 0, 'aborted requests must leave the registry');

  clearReaderPrefetchStateForTests();
  fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('{not-json', { status: 200 });
  }) as typeof fetch;
  assert.equal(await getReaderBundle({ ...article, url: 'https://example.test/malformed' }), null);
  assert.equal(await getReaderBundle({ ...article, url: 'https://example.test/malformed' }), null);
  assert.equal(fetchCalls, 2, 'malformed responses must not be cached and must remain retryable');

  clearReaderPrefetchStateForTests();
  globalThis.fetch = (async () => new Response('x'.repeat(MAX_READER_BUNDLE_RESPONSE_BYTES + 1), {
    status: 200,
    headers: { 'content-length': String(MAX_READER_BUNDLE_RESPONSE_BYTES + 1) },
  })) as typeof fetch;
  assert.equal(await getReaderBundle({ ...article, url: 'https://example.test/oversized' }), null);
  assert.equal(getReaderPrefetchStatsForTests().cacheEntries, 0, 'oversized responses must not enter the cache');

  clearReaderPrefetchStateForTests();
  fetchCalls = 0;
  globalThis.fetch = (async (input) => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ parsed: { content: String(input) }, sequence: fetchCalls }), { status: 200 });
  }) as typeof fetch;
  for (let index = 0; index < MAX_READER_BUNDLE_CACHE_ENTRIES + 4; index += 1) {
    await getReaderBundle({ ...article, url: `https://example.test/cache/${index}` });
  }
  assert.equal(getReaderPrefetchStatsForTests().cacheEntries, MAX_READER_BUNDLE_CACHE_ENTRIES, 'client cache entry count must be hard bounded');

  const expiringArticle = { ...article, url: 'https://example.test/ttl' };
  await getReaderBundle(expiringArticle);
  const callsBeforeExpiry = fetchCalls;
  expireReaderBundleCacheForTests(expiringArticle);
  await getReaderBundle(expiringArticle);
  assert.equal(fetchCalls, callsBeforeExpiry + 1, 'expired Reader bundles must be fetched again');

  clearReaderPrefetchStateForTests();
  globalThis.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => (
    originalSetTimeout(handler as (...args: unknown[]) => void, timeout === READER_BUNDLE_TIMEOUT_MS ? 1 : timeout, ...args)
  )) as typeof setTimeout;
  globalThis.fetch = ((_input, init) => {
    const signal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  }) as typeof fetch;
  assert.equal(await getReaderBundle({ ...article, url: 'https://example.test/timeout' }), null);
  assert.equal(getReaderPrefetchStatsForTests().inFlightBundles, 0, 'timeout must release the in-flight registry');
} finally {
  restoreGlobals();
}

console.log('readerPrefetch.test.ts passed');
