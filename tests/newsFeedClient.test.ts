import assert from 'node:assert/strict';
import {
  clearNewsFeedClientForTests,
  expireNewsFeedClientCacheForTests,
  fetchNewsFeed,
  getNewsFeedClientStatsForTests,
  MAX_RESPONSE_CACHE_BYTES,
  MAX_RESPONSE_CACHE_ENTRIES,
} from '../src/utils/newsFeedClient';

const originalFetch = globalThis.fetch;
const jsonResponse = (body: unknown, etag = '"feed-v1"') => new Response(JSON.stringify(body), { status: 200, headers: { etag, 'content-type': 'application/json' } });

try {
  clearNewsFeedClientForTests();
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  globalThis.fetch = (() => { throw new Error('An already-canceled caller must not start network work'); }) as typeof fetch;
  await assert.rejects(fetchNewsFeed('/api/news/feed?topic=CANCELLED', { signal: alreadyAborted.signal }), { name: 'AbortError' });
  assert.equal(getNewsFeedClientStatsForTests().inFlight, 0);
  let resolveShared!: (response: Response) => void;
  let calls = 0;
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    calls += 1;
    assert.ok(init?.signal, 'the shared request must have its own cancellation controller');
    return new Promise<Response>((resolve) => { resolveShared = resolve; });
  }) as typeof fetch;
  const controller = new AbortController();
  const cancelled = fetchNewsFeed('/api/news/feed?topic=WORLD', { signal: controller.signal });
  const active = fetchNewsFeed('/api/news/feed?topic=WORLD');
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  resolveShared(jsonResponse({ articles: [{ id: 'world' }] }));
  assert.deepEqual(await active, { articles: [{ id: 'world' }] });
  assert.equal(calls, 1, 'same URLs must coalesce even when one consumer cancels');

  globalThis.fetch = (() => Promise.resolve(jsonResponse({articles:[],diagnostics:{errors:['publisher:network unavailable']}},'"outage"'))) as typeof fetch;
  await assert.rejects(fetchNewsFeed('/api/news/feed?topic=WORLD'),/temporarily unavailable/);
  assert.equal(getNewsFeedClientStatsForTests().cacheEntries,1,'an unavailable empty response cannot evict the last good representation');

  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    calls += 1;
    assert.equal(new Headers(init?.headers).get('if-none-match'), '"feed-v1"');
    return Promise.resolve(new Response(null, { status: 304 }));
  }) as typeof fetch;
  assert.deepEqual(await fetchNewsFeed('/api/news/feed?topic=WORLD'), { articles: [{ id: 'world' }] });

  clearNewsFeedClientForTests();
  const imageUrl = '/api/news/feed?topic=IMAGE-UPGRADE';
  globalThis.fetch = (() => Promise.resolve(jsonResponse({
    articles: [{ id: 'story', image: '' }], pagination: { imagesEnriched: false },
  }, '"before-image"'))) as typeof fetch;
  await fetchNewsFeed(imageUrl);
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    assert.equal(init?.cache, 'no-cache', 'image revalidation must reach the server');
    assert.equal(new Headers(init?.headers).get('if-none-match'), '"before-image"');
    return Promise.resolve(jsonResponse({
      articles: [{ id: 'story', image: 'https://publisher.example/story.jpg' }],
      pagination: { imagesEnriched: true },
    }, '"after-image"'));
  }) as typeof fetch;
  const upgradedImage = await fetchNewsFeed(imageUrl, { cache: 'no-cache' });
  assert.equal(upgradedImage.articles?.[0]?.image, 'https://publisher.example/story.jpg');
  assert.deepEqual(upgradedImage.pagination, { imagesEnriched: true });

  clearNewsFeedClientForTests();
  const requests: Array<string | null> = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    requests.push(new Headers(init?.headers).get('if-none-match'));
    if (requests.length === 1) return Promise.resolve(new Response(null, { status: 304 }));
    return Promise.resolve(jsonResponse({ articles: [{ id: 'recovered' }] }, '"feed-v2"'));
  }) as typeof fetch;
  assert.deepEqual(await fetchNewsFeed('/api/news/feed?topic=RECOVERY'), { articles: [{ id: 'recovered' }] });
  assert.deepEqual(requests, [null, null], 'a 304 without a body must recover with an unconditional request');

  clearNewsFeedClientForTests();
  let abandonedSignal: AbortSignal | null | undefined;
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    abandonedSignal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      abandonedSignal?.addEventListener('abort', () => reject(abandonedSignal?.reason), { once: true });
    });
  }) as typeof fetch;
  const abandonedController = new AbortController();
  const abandoned = fetchNewsFeed('/api/news/feed?topic=ABANDONED', { signal: abandonedController.signal });
  abandonedController.abort();
  await assert.rejects(abandoned, { name: 'AbortError' });
  assert.equal(abandonedSignal?.aborted, true, 'the shared request must abort after its final consumer leaves');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(getNewsFeedClientStatsForTests().inFlight, 0);

  clearNewsFeedClientForTests();
  globalThis.fetch = ((url: string) => Promise.resolve(jsonResponse({ articles: [{ id: url, body: 'x'.repeat(85_000) }] }, `\"${url}\"`))) as typeof fetch;
  for (let index = 0; index < MAX_RESPONSE_CACHE_ENTRIES + 8; index += 1) {
    await fetchNewsFeed(`/api/news/feed?topic=BOUND-${index}`);
  }
  assert.ok(getNewsFeedClientStatsForTests().cacheEntries <= MAX_RESPONSE_CACHE_ENTRIES);
  assert.ok(getNewsFeedClientStatsForTests().cacheBytes <= MAX_RESPONSE_CACHE_BYTES);

  const expiringUrl = '/api/news/feed?topic=EXPIRING';
  await fetchNewsFeed(expiringUrl);
  expireNewsFeedClientCacheForTests(expiringUrl);
  let conditionalHeader: string | null = 'not-called';
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    conditionalHeader = new Headers(init?.headers).get('if-none-match');
    return Promise.resolve(jsonResponse({ articles: [{ id: 'fresh-after-expiry' }] }, '"fresh"'));
  }) as typeof fetch;
  await fetchNewsFeed(expiringUrl);
  assert.equal(conditionalHeader, null, 'expired entries must not send an orphaned validator');

  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({ articles: [] }), { status: 200 }))) as typeof fetch;
  await fetchNewsFeed(expiringUrl);
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    assert.equal(new Headers(init?.headers).get('if-none-match'), null, 'a response without an ETag invalidates the prior cached validator');
    return Promise.resolve(jsonResponse({ articles: [] }));
  }) as typeof fetch;
  await fetchNewsFeed(expiringUrl);
} finally {
  globalThis.fetch = originalFetch;
  clearNewsFeedClientForTests();
}

console.log('News feed response-cache contracts passed.');
const originalNow=Date.now;let now=1000,resolveLate!:(value:Response)=>void,wakeCalls=0;
try{
 clearNewsFeedClientForTests();Date.now=()=>now;
 globalThis.fetch=(()=>{wakeCalls++;return wakeCalls===1?new Promise<Response>(resolve=>resolveLate=resolve):Promise.resolve(jsonResponse({articles:[{id:'fresh-after-wake'}]}));}) as typeof fetch;
 const expired=fetchNewsFeed('/api/news/feed?topic=WAKE');const rejected=assert.rejects(expired,{name:'TimeoutError'});
 now=32000;const fresh=await fetchNewsFeed('/api/news/feed?topic=WAKE');await rejected;assert.equal(wakeCalls,2,'overdue request is retired before joining even when its timer has not fired');assert.equal(fresh.articles?.[0]?.id,'fresh-after-wake');
 resolveLate(jsonResponse({articles:[{id:'stale-before-sleep'}]}));await new Promise(resolve=>setTimeout(resolve,0));assert.equal(getNewsFeedClientStatsForTests().inFlight,0);
}finally{Date.now=originalNow;globalThis.fetch=originalFetch;clearNewsFeedClientForTests();}
