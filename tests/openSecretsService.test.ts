import assert from 'node:assert/strict';
import { BoundedOpenSecretsCache } from '../src/features/stock-desk/server/alternative-data/openSecretsService';

let now = 1_000;
const cache = new BoundedOpenSecretsCache({ freshTtlMs: 20, staleTtlMs: 60, maxEntries: 2, maxBytes: 90 }, () => now);
let calls = 0;
const load = async () => ({ body: `result-${++calls}` });

const [first, second] = await Promise.all([
  cache.get('same-key', load),
  cache.get('same-key', load),
]);
assert.equal(calls, 1, 'concurrent readers share one keyed request');
assert.equal(first.cache, 'fresh');
assert.equal(second.value.body, 'result-1');

const fresh = await cache.get('same-key', load);
assert.equal(fresh.cache, 'cached');
assert.equal(calls, 1);

now += 25;
const stale = await cache.get('same-key', load);
assert.equal(stale.cache, 'stale', 'stale content remains available while one refresh runs');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(calls, 2);

await cache.get('second', async () => ({ body: 'x'.repeat(30) }));
await cache.get('third', async () => ({ body: 'y'.repeat(30) }));
assert.ok(cache.stats().entries <= 2, 'cache sweeps by bounded count');
assert.ok(cache.stats().bytes <= 90, 'cache accounts in UTF-8 bytes');

let aborted = false;
const controller = new AbortController();
const pending = cache.get('abortable', (signal) => new Promise((resolve, reject) => {
  if (signal.aborted) {
    aborted = true;
    reject(signal.reason);
    return;
  }
  signal.addEventListener('abort', () => {
    aborted = true;
    reject(signal.reason);
  }, { once: true });
}), controller.signal);
controller.abort(new DOMException('test disconnect', 'AbortError'));
await assert.rejects(pending, /test disconnect|Abort/);
assert.equal(aborted, false, 'disconnect before the deferred loader starts must prevent the producer entirely');

let sharedAbortSignal: AbortSignal | undefined;
let resolveShared: ((value: { body: string }) => void) | undefined;
const firstController = new AbortController();
const secondController = new AbortController();
const firstSubscriber = cache.get('two-subscribers', (signal) => {
  sharedAbortSignal = signal;
  return new Promise((resolve) => { resolveShared = resolve; });
}, firstController.signal);
const secondSubscriber = cache.get('two-subscribers', async () => ({ body: 'duplicate' }), secondController.signal);
await Promise.resolve();
firstController.abort(new DOMException('first left', 'AbortError'));
await assert.rejects(firstSubscriber, /first left|Abort/);
assert.equal(sharedAbortSignal?.aborted, false, 'one subscriber cannot cancel another subscriber');
resolveShared?.({ body: 'shared result' });
assert.equal((await secondSubscriber).value.body, 'shared result');

console.log('OpenSecrets request/cache contracts passed.');
