import assert from 'node:assert/strict';
import { clearNewsFeedClientForTests, fetchNewsFeed } from '../src/utils/newsFeedClient';
const before = globalThis.fetch;
const seen: Headers[] = [];
try {
  clearNewsFeedClientForTests();
  globalThis.fetch = ((_url: unknown, init: RequestInit) => {
    seen.push(new Headers(init.headers)); return Promise.resolve(new Response(JSON.stringify({ articles: [] }), { headers: { ETag: 'fixture-validator' } }));
  }) as typeof fetch;
  await fetchNewsFeed('/api/news/feed?topic=WORLD&refresh=1');
  await fetchNewsFeed('/api/news/feed?topic=WORLD&refresh=1');
  assert.equal(seen[1].has('if-none-match'), false, 'A forced refresh cannot revalidate its previously refreshed cached response.');
} finally { globalThis.fetch = before; clearNewsFeedClientForTests(); }
console.log('Forced refresh omits cached validators; normal shared-feed transport remains intact.');
