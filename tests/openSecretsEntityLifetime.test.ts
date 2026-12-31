import assert from 'node:assert/strict';
import { BoundedOpenSecretsCache, createOpenSecretsService, type OpenSecretsDependencies } from '../src/features/stock-desk/server/alternative-data/openSecretsService';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const input = { symbol: 'EXAMPLE', companyName: 'Example', query: 'Example', crpId: 'D00001', limit: 10 };
const apiPayload = { response: { organization: { '@attributes': { orgname: 'Example' } } } };
const newsPayload = { articles: [{ title: 'Public lobbying report', url: 'https://www.opensecrets.org/news/fixture' }], query: 'Example' };
const reportingPayload={...newsPayload,basis:'publisher_reporting'};
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

// Explicit completion gates prove overlapping work without timing thresholds:
// both producers must have started while neither response has been released.
{
  const api = deferred<{ response: Response; finalUrl: string }>();
  const news = deferred<Record<string, unknown>>();
  let apiCalls = 0;
  let newsCalls = 0;
  const service = createOpenSecretsService({
    getApiKey: () => 'fixture-key',
    fetchExternal: async () => { apiCalls++; return api.promise; },
    readJson: async () => apiPayload,
    buildNewsPacket: async () => { newsCalls++; return news.promise; },
  });
  let settled = false;
  const first = service.entity(input).then((result) => { settled = true; return result; });
  const second = service.entity(input);
  await tick();
  assert.equal(apiCalls, 1);
  assert.equal(newsCalls, 1, 'news must start without waiting for official API completion');
  assert.equal(settled, false);
  news.resolve(newsPayload);
  await tick();
  assert.equal(settled, false, 'the completed packet must still contain both source outcomes');
  api.resolve({ response: new Response('{}'), finalUrl: 'https://example.test/?apikey=fixture-key' });
  const result = await first;
  assert.deepEqual(result.value.newsPacket, reportingPayload);
  assert.equal(result.value.apiError, null);
  assert.deepEqual(result.value.apiSummary?.normalized, { orgname: 'Example' });
  assert.equal(result.value.apiSummary?.finalUrl.includes('fixture-key'), false);
  assert.deepEqual((await second).value, result.value);
  assert.equal((await service.entity(input)).cache, 'cached');
  assert.equal(apiCalls, 1);
  assert.equal(newsCalls, 1);
}

const deps: OpenSecretsDependencies = {
  getApiKey: () => 'fixture-key',
  fetchExternal: async () => ({ response: new Response('{}'), finalUrl: 'https://example.test/' }),
  readJson: async () => apiPayload,
  buildNewsPacket: async () => newsPayload,
};
{
  const service = createOpenSecretsService({ ...deps, fetchExternal: async () => { throw new Error('official unavailable'); } });
  const { value } = await service.entity(input);
  assert.equal(value.apiSummary, null);
  assert.equal(value.apiError, 'official unavailable');
  assert.deepEqual(value.newsPacket, reportingPayload, 'public news survives official failure');
}
{
  const service = createOpenSecretsService({ ...deps, buildNewsPacket: async () => { throw new Error('news unavailable'); } });
  const { value } = await service.entity(input);
  assert.ok(value.apiSummary);
  assert.equal(value.apiError, null);
  assert.deepEqual(value.newsPacket.articles, []);
  assert.deepEqual(value.newsPacket.diagnostics, { returnedCount: 0, errors: ['news unavailable'] });
}
{
  let officialCalls = 0;
  const service = createOpenSecretsService({ ...deps, fetchExternal: async (...args) => { officialCalls++; return deps.fetchExternal(...args); } });
  const { value } = await service.entity({ ...input, crpId: '' });
  assert.equal(officialCalls, 0, 'no CRP id must not invent an official API request');
  assert.equal(value.apiSummary, null);
  assert.equal(value.apiError, null);
  assert.deepEqual(value.newsPacket, reportingPayload);
}

// Once producers are active, one departing consumer cannot cancel another;
// the final departure aborts both source signals and cannot cache a late result.
{
  const news = deferred<Record<string, unknown>>();
  let apiSignal: AbortSignal | undefined;
  let newsSignal: AbortSignal | undefined;
  const cache = new BoundedOpenSecretsCache();
  const service = createOpenSecretsService({
    ...deps,
    fetchExternal: (_url, _init, options) => {
      apiSignal = options.signal;
      return new Promise((_resolve, reject) => apiSignal?.addEventListener('abort', () => reject(apiSignal?.reason), { once: true }));
    },
    buildNewsPacket: async (_query, _limit, signal) => { newsSignal = signal; return news.promise; },
  }, cache);
  const a = new AbortController();
  const b = new AbortController();
  const first = service.entity(input, a.signal);
  const second = service.entity(input, b.signal);
  await tick();
  assert.ok(apiSignal);
  assert.ok(newsSignal);
  a.abort(new Error('first left'));
  await assert.rejects(first, /first left/);
  assert.equal(apiSignal.aborted, false);
  assert.equal(newsSignal.aborted, false);
  b.abort(new Error('last left'));
  await assert.rejects(second, /last left/);
  assert.equal(apiSignal.aborted, true);
  assert.equal(newsSignal.aborted, true);
  news.resolve(newsPayload); // Deliberately non-cancellable upstream fixture.
  await tick();
  assert.deepEqual(cache.stats(), { entries: 0, bytes: 0, inFlight: 0 });
}

// A pre-aborted subscriber must not start either producer.
{
  let calls = 0;
  const service = createOpenSecretsService({ ...deps, buildNewsPacket: async () => { calls++; return newsPayload; } });
  const owner = new AbortController();
  owner.abort();
  await assert.rejects(service.entity(input, owner.signal), /abort/i);
  await tick();
  assert.equal(calls, 0);
  assert.equal(service.cache.stats().inFlight, 0);
}
console.log('OpenSecrets independent source concurrency, fallbacks and cancellation contracts passed.');

{
 const service=createOpenSecretsService({...deps,buildNewsPacket:async()=>({articles:[{title:'Unrelated leaders story',url:'https://example.org/news'},{title:'Official publisher report',url:'https://www.opensecrets.org/news/fixture'}]})});
 const result=await service.feed('leaders',4);
 assert.deepEqual((result.value as any).articles.map((item:any)=>item.title),['Official publisher report'],'query fallback cannot impersonate OpenSecrets financial data');
}
