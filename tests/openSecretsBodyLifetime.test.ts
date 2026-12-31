import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mock } from 'node:test';
import { readBoundedNewsJson } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';
import { createOpenSecretsService } from '../src/features/stock-desk/server/alternative-data/openSecretsService';

const encode = (value: string) => new TextEncoder().encode(value);
const payload = '{"text":"café 🌍"}';
const bytes = encode(payload);
assert.deepEqual(await readBoundedNewsJson(new Response(bytes), bytes.length), JSON.parse(payload));
for (const response of [new Response(bytes), new Response(bytes, { headers: { 'content-length': '1' } })]) {
  await assert.rejects(readBoundedNewsJson(response, bytes.length - 1), /too large/);
  assert.equal(response.body?.locked, false);
}
// A complete JSON prefix followed by an excessive tail must not be accepted.
await assert.rejects(readBoundedNewsJson(new Response('{}      '), 2), /too large/);
await assert.rejects(readBoundedNewsJson(new Response('broken'), 100), SyntaxError);
let cancelled = 0;
const oversized = new Response(new ReadableStream({ cancel() { cancelled++; } }), { headers: { 'content-length': '100' } });
await assert.rejects(readBoundedNewsJson(oversized, 20), /too large/);
assert.equal(cancelled, 1);

// The official service passes its shared owner into the body reader after the
// header request finishes; its last consumer can release a stalled packet.
{
  let bodyCancelled = 0;
  let reads = 0;
  let bodySignal!: AbortSignal;
  const response = new Response(new ReadableStream({
    start(controller) { controller.enqueue(encode('{"response":')); },
    cancel() { bodyCancelled++; },
  }));
  const service = createOpenSecretsService({
    getApiKey: () => 'fixture-key',
    fetchExternal: async () => ({ response, finalUrl: 'https://example.test/' }),
    readJson: (value, maxBytes, signal) => { reads++; bodySignal = signal!; return readBoundedNewsJson(value, maxBytes, signal); },
    buildNewsPacket: async () => ({ articles: [] }),
  });
  const owner = new AbortController();
  const work = service.entity({ query: 'fixture', symbol: '', companyName: '', crpId: 'D0001', limit: 1 }, owner.signal);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  owner.abort();
  await assert.rejects(work, { name: 'AbortError' });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(bodyCancelled, 1);
  assert.equal(bodySignal.aborted, true);
  assert.equal(getEventListeners(bodySignal, 'abort').length, 0);
  assert.equal(response.body?.locked, false);
  assert.equal(service.cache.stats().entries, 0);
}

// Body timeout is a fixed whole-body deadline and releases a stalled stream.
mock.timers.enable({ apis: ['setTimeout'] });
try {
  let canceled = 0;
  const response = new Response(new ReadableStream({ cancel() { canceled++; } }));
  const owner = new AbortController();
  const work = readBoundedNewsJson(response, 100, owner.signal);
  const rejected = assert.rejects(work, /body timed out/);
  mock.timers.tick(9_000);
  await rejected;
  assert.equal(canceled, 1);
  assert.equal(getEventListeners(owner.signal, 'abort').length, 0);
} finally { mock.timers.reset(); }
console.log('OpenSecrets complete JSON, body cancellation and deadlines passed.');
