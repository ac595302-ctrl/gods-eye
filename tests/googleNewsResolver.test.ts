import assert from 'node:assert/strict';
import { createGoogleNewsResolver } from '../src/features/article-reader/server/googleNewsResolver';
import { withReaderWorkSignal } from '../src/features/article-reader/server/requestScope';
const wrapper = 'https://news.google.com/rss/articles/fixture';
const title = 'Council approves new public transit funding after extensive review';
let scenario = 'redirect', cancelled = 0, searchSignal: AbortSignal | undefined;
const upstreamRequests:string[]=[];
const cache = new Map<string, {
    expires: number;
    value: string;
    via?: string;
}>(), searchCache = new Map<string, {
    expires: number;
    value: string;
}>();
const denied = () => new Response(new ReadableStream({ cancel() { cancelled++; } }), { status: 403 });
// F-328: the paths that must finish get a deadline a loaded machine cannot reach (they failed beside other test files at
// 60 ms); only the deadline checks use the short one. Both resolvers share the same fixtures.
const fixtures: Parameters<typeof createGoogleNewsResolver>[0] = {
    userAgents: ['FixtureReader'], googleNewsResolvedUrlCache: cache, publisherArticleResolvedUrlCache: searchCache, timeoutMs: 60,
    assertSafeExternalUrl: async (url, options) => { options?.signal?.throwIfAborted(); if (scenario === 'slow-sync' && url.includes('publisher.test/news/story')) { const end=Date.now()+100; while(Date.now()<end) {} } const parsed = new URL(url); if (!['news.google.com', 'publisher.test', 'consent.google.com'].includes(parsed.hostname))
        throw Error('Fixture DNS/private refusal'); return parsed.href; },
    readLimitedText: async (response, _limit, signal) => { signal?.throwIfAborted(); return response.text(); },
    searchDuckDuckGoProvider: async (_query, _depth, _limit, signal) => { searchSignal = signal; if (scenario === 'hung')
        return new Promise(() => { }); return [{ url: 'https://publisher.test/news/story', title, description: title }] as any; }, searchBingProvider: async () => [], searchYahooProvider: async () => [],
    safeExternalFetch: async (url) => {
        upstreamRequests.push(String(url));
        assert.ok(!String(url).includes("news.google.com"),"Historical links never contact a Google wrapper or private RPC");
        if (String(url).includes('batchexecute'))
            return { response: denied(), finalUrl: String(url) };
        if (url === wrapper) {
            if (scenario === 'redirect' || scenario === 'slow-sync')
                return { response: new Response('Publisher page'), finalUrl: 'https://publisher.test/news/story' };
            if (scenario === 'private')
                return { response: new Response('Refused'), finalUrl: 'https://127.0.0.1/private' };
            if (scenario === 'denied')
                return { response: denied(), finalUrl: wrapper };
            if (scenario === 'rpc-denied')
                return { response: new Response('<div data-n-a-sg="proof" data-n-a-ts="123"></div>'), finalUrl: wrapper };
            return { response: new Response('<html>Google wrapper</html>'), finalUrl: scenario === 'consent' ? 'https://consent.google.com/' : wrapper };
        }
        return { response: new Response(`<html><body><article><h1>${scenario === 'wrong' ? 'Another council story with a different outcome' : title}</h1><p>Original publisher text.</p></article></body></html>`), finalUrl: String(url) };
    }
};
const resolver = createGoogleNewsResolver({ ...fixtures, timeoutMs: 10_000 });
const deadlineResolver = createGoogleNewsResolver({ ...fixtures, timeoutMs: 60 });
const reset = (value: string) => { scenario = value; cache.clear(); searchCache.clear(); };
assert.equal(await resolver.resolveGoogleNewsArticleUrl(wrapper),wrapper,'Unmapped historical URL stays a preview until a verified publisher match exists.');
cache.set(wrapper,{expires:Date.now()+60000,value:'https://publisher.test/news/story',via:'publisher-search'});
assert.equal(await resolver.resolveGoogleNewsArticleUrl(wrapper),'https://publisher.test/news/story','Previously verified mapping remains readable.');
reset('private');cache.set(wrapper,{expires:Date.now()+60000,value:'https://127.0.0.1/private'});
await assert.rejects(resolver.resolveGoogleNewsArticleUrl(wrapper),/private refusal/);
reset('wrong');
assert.equal((await resolver.resolveReaderFetchUrl(wrapper, { fallbackTitle: title, sourceUrl: 'https://publisher.test' })).unresolvedGoogleNews, true);
assert.equal(searchCache.size, 0, 'search snippet alone cannot create a resolved URL');
reset('matching');
assert.equal((await resolver.resolveReaderFetchUrl(wrapper, { fallbackTitle: title, sourceUrl: 'https://publisher.test' })).safeUrl, 'https://publisher.test/news/story');
assert.equal(searchCache.size, 1);
assert.ok(upstreamRequests.every(url=>!url.includes('news.google.com')));
reset('hung');
await assert.rejects(deadlineResolver.resolveReaderFetchUrl(wrapper, { fallbackTitle: title, sourceUrl: 'https://publisher.test' }), /timed out/);
assert.equal(searchSignal?.aborted, true);
assert.equal(cache.size, 0);
assert.equal(searchCache.size, 0);
reset('hung');
const controller = new AbortController();
const pending = withReaderWorkSignal(controller.signal, () => resolver.resolveReaderFetchUrl(wrapper, { fallbackTitle: title, sourceUrl: 'https://publisher.test' }));
setTimeout(() => controller.abort(Error('Reader disconnected')), 10);
await assert.rejects(pending, /Reader disconnected/);
assert.equal(cache.size, 0);
console.log('Historical Google URLs use only retained mappings or identity-verified publisher search; no Google calls, no snippet-only identity, and deadlines/disconnect remain enforced.');
