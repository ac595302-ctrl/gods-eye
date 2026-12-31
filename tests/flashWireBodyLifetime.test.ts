import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { fetchFlashWireUpdates } from '../src/features/external-apps/runtime/flashWireService';
import { useFlashWireStore } from '../src/store/useFlashWireStore';

const nativeFetch = globalThis.fetch;
const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldWarn = console.warn;
const warnings: unknown[][] = [];
const timers = new Map<number, { callback: () => void; delay: number }>();
let nextTimer = 0;
Object.defineProperty(globalThis, 'window', { configurable: true, value: {
  setTimeout: (callback: () => void, delay: number) => { timers.set(++nextTimer, { callback, delay }); return nextTimer; },
  clearTimeout: (id: number) => timers.delete(id),
} });
console.warn = (...args) => { warnings.push(args); };
const responses: ServerResponse[] = [];
const closed = new Set<ServerResponse>();
let headersDelivered = 0;
const server = createServer((_req, res) => {
  responses.push(res);
  res.once('close', () => closed.add(res));
  res.writeHead(200, { 'content-type': 'application/json' });
  res.write('{"articles":');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
globalThis.fetch = (async (url, init) => {
  assert.equal(url, '/api/opensecrets/feed?limit=14', 'fixture must not invoke other providers');
  const response = await nativeFetch(`http://127.0.0.1:${address.port}/packet`, init);
  headersDelivered++;
  return response;
}) as typeof fetch;
const until = async (ready: () => boolean) => {
  const deadline = Date.now() + 2_000;
  while (!ready()) {
    assert.ok(Date.now() < deadline, 'Flash Wire lifecycle did not settle');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};
useFlashWireStore.setState({ events: [], openSecretsStatus: { state: 'idle', checkedAt: null }, connectedSources: {
  news: false, twitter: false, threads: false, reddit: false, email: false,
  telegram: false, discord: false, financial: false, opensecrets: true, local: false, github: false,
} });
try {
  const a = new AbortController();
  const b = new AbortController();
  const first = fetchFlashWireUpdates({ signal: a.signal });
  const second = fetchFlashWireUpdates({ signal: b.signal });
  await until(() => headersDelivered === 1);
  assert.equal(timers.size, 1, 'deadline must remain active after response headers');
  a.abort();
  await first;
  assert.equal(closed.has(responses[0]), false, 'the second reader still owns this response body');
  responses[0].end('[],"cache":"fresh","status":{"configured":true}}');
  await second;
  assert.equal(useFlashWireStore.getState().openSecretsStatus.state, 'fresh');
  assert.equal(timers.size, 0);

  const last = new AbortController();
  const abandoned = fetchFlashWireUpdates({ signal: last.signal });
  await until(() => headersDelivered === 2);
  last.abort();
  await abandoned;
  await until(() => closed.has(responses[1]) && !useFlashWireStore.getState().isFetching);
  assert.equal(useFlashWireStore.getState().openSecretsStatus.state, 'fresh', 'cancellation restores the prior status');
  assert.equal(timers.size, 0);

  const timedOut = fetchFlashWireUpdates();
  await until(() => headersDelivered === 3);
  const deadline = [...timers.values()][0];
  assert.equal(deadline.delay, 8_000, 'preserve the existing request deadline');
  deadline.callback();
  await timedOut;
  await until(() => closed.has(responses[2]));
  assert.equal(useFlashWireStore.getState().openSecretsStatus.state, 'unavailable');
  assert.match(useFlashWireStore.getState().openSecretsStatus.message || '', /8000ms/);
  assert.equal(timers.size, 0);

  const recovered = fetchFlashWireUpdates();
  await until(() => headersDelivered === 4);
  responses[3].end('[],"cache":"cached","status":{"configured":true}}');
  await recovered;
  assert.equal(useFlashWireStore.getState().openSecretsStatus.state, 'cached');
  assert.equal(useFlashWireStore.getState().isFetching, false);
  assert.equal(timers.size, 0);
  assert.equal(warnings.length, 1, 'expected last-owner cancellation stays quiet; only the timeout warns');
  assert.match(String(warnings[0]?.[1] || warnings[0]?.[0] || ''), /8000ms/, 'the retained warning describes the request timeout');
} finally {
  globalThis.fetch = nativeFetch;
  console.warn = oldWarn;
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
console.log('Flash Wire native HTTP body cancellation, shared consumers, timeout and retry passed.');
