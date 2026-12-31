import assert from 'node:assert/strict';
import { FetchXReadTransport } from './xTransport';

let request: Request | undefined;
const retryAfterTransport = new FetchXReadTransport(async (input, init) => {
  request = new Request(input, init);
  return Response.json({ title: 'rate limited' }, {
    status: 429,
    headers: {
      'Retry-After': '30',
      'x-rate-limit-limit': '900',
      'x-rate-limit-remaining': '0',
      'x-rate-limit-reset': '1800000300',
    },
  });
});

const retryAfterResponse = await retryAfterTransport.get('/2/tweets/search/recent', new URLSearchParams({ query: 'fixture' }), 'fixture-token');
assert.equal(retryAfterResponse.status, 429);
assert.equal(retryAfterResponse.retryAfterMs, 30_000, 'Retry-After takes precedence over the provider reset header');
assert.deepEqual(retryAfterResponse.rateLimit, { limit: '900', remaining: '0', reset: '1800000300' });
assert.ok(request);
assert.equal(request.method, 'GET');
assert.equal(request.redirect, 'error');
assert.equal(request.cache, 'no-store');
assert.equal(request.headers.get('authorization'), 'Bearer fixture-token');

const resetAtSeconds = Math.ceil((Date.now() + 45_000) / 1000);
const resetTransport = new FetchXReadTransport(async () => new Response('', {
  status: 429,
  headers: { 'x-rate-limit-reset': String(resetAtSeconds) },
}));
const beforeResetRequest = Date.now();
const resetResponse = await resetTransport.get('/2/users/me', new URLSearchParams(), 'fixture-token');
assert.ok(resetResponse.retryAfterMs !== undefined && resetResponse.retryAfterMs > 35_000
  && resetResponse.retryAfterMs <= 46_000,
'X-Rate-Limit-Reset is converted into a bounded cooldown when Retry-After is absent');
assert.ok(resetResponse.retryAfterMs <= resetAtSeconds * 1000 - beforeResetRequest);

const nonJson429Transport = new FetchXReadTransport(async () => new Response('rate limited', {
  status: 429,
  headers: { 'content-type': 'text/plain' },
}));
const nonJsonResponse = await nonJson429Transport.get('/2/users/me', new URLSearchParams(), 'fixture-token');
assert.deepEqual(nonJsonResponse.payload, { detail: 'rate limited' }, 'an error body does not mask provider 429 semantics');

console.log('xTransport: GET-only transport retains provider rate-limit and retry semantics');
