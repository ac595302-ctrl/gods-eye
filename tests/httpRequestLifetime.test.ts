import {readBootstrapComposition} from './bootstrapComposition';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter, once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createHttpRequestLifetime, withHttpRequestLifetime } from '../src/server/httpRequestLifetime';
import { BoundedOpenSecretsCache } from '../src/features/stock-desk/server/alternative-data/openSecretsService';

const cache = new BoundedOpenSecretsCache();
const requests: Array<{ req: http.IncomingMessage; res: http.ServerResponse; signal: AbortSignal; dispose: () => void; cleaned: boolean }> = [];
const producers = new Map<string, { signal: AbortSignal; resolve: (value: string) => void }>();
const waitUntil = async (condition: () => boolean) => {
  const deadline = Date.now() + 3_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'HTTP lifecycle condition timed out');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};
const server = http.createServer(async (req, res) => {
  const lifetime = createHttpRequestLifetime(req, res);
  const record = { req, res, signal: lifetime.signal, dispose: lifetime.dispose, cleaned: false };
  requests.push(record);
  req.resume();
  try {
    const result = await cache.get(req.url!, signal => new Promise<string>((resolve, reject) => {
      producers.set(req.url!, { signal, resolve });
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }), lifetime.signal);
    res.end(result.value);
  } catch (error) {
    assert.equal((error as Error).name, 'AbortError');
  } finally {
    lifetime.dispose();
    record.cleaned = true;
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const open = (path: string) => {
  const request = http.get({ host: '127.0.0.1', port: address.port, path, agent: false });
  request.on('error', () => undefined); // Deliberate socket destruction below.
  return request;
};
try {
  const first = open('/shared');
  await waitUntil(() => requests.length === 1 && producers.has('/shared') && requests[0].req.complete);
  const second = open('/shared');
  await waitUntil(() => requests.length === 2 && requests[1].req.complete);
  first.destroy();
  await waitUntil(() => requests[0].cleaned);
  assert.equal(requests[0].req.aborted, false, 'a completed GET does not emit request abortion on response disconnect');
  assert.equal(requests[0].signal.aborted, true, 'response disconnect releases the HTTP consumer');
  assert.equal(producers.get('/shared')!.signal.aborted, false, 'the second consumer still owns the shared producer');
  const responsePromise = once(second, 'response');
  producers.get('/shared')!.resolve('shared result');
  const [response] = await responsePromise as [http.IncomingMessage];
  let text = '';
  response.setEncoding('utf8');
  response.on('data', chunk => { text += chunk; });
  await once(response, 'end');
  assert.equal(text, 'shared result');
  assert.equal(requests[1].signal.aborted, false, 'normal completion is not a disconnect');

  const last = open('/last');
  await waitUntil(() => producers.has('/last') && requests[2].req.complete);
  last.destroy();
  await waitUntil(() => requests[2].cleaned && cache.stats().inFlight === 0);
  assert.equal(producers.get('/last')!.signal.aborted, true, 'the final HTTP consumer cancels its producer');
  for (const { req, res, dispose } of requests) {
    assert.equal(req.listenerCount('aborted'), 0);
    assert.equal(res.listenerCount('close'), 0);
    assert.equal(res.listeners('finish').includes(dispose), false, 'release our listener while preserving Node HTTP internals');
  }
  // Keep both production endpoints connected to the behavior tested above.
  const source = readFileSync(new URL('../src/features/stock-desk/server/openSecretsRoutes.ts', import.meta.url), 'utf8');
  for (const route of ['feed', 'entity']) {
    const handler = source.split(`app.get("/api/opensecrets/${route}"`)[1].split('\n  app.get(')[0];
    assert.match(handler, /createHttpRequestLifetime\(req, res\)/);
    assert.match(handler, /lifetime\.signal/);
    assert.match(handler, /finally\s*\{\s*lifetime\.dispose\(\)/);
  }
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
console.log('HTTP disconnect, shared OpenSecrets ownership and cleanup passed.');

for (const outcome of ['resolve', 'reject', 'disconnect', 'already-aborted'] as const) {
  const req = Object.assign(new EventEmitter(), { aborted: outcome === 'already-aborted' }) as http.IncomingMessage;
  const res = Object.assign(new EventEmitter(), { destroyed: false, writableFinished: false }) as http.ServerResponse;
  const sentinel = () => {};
  res.on('finish', sentinel);
  let entered = false;
  const result = withHttpRequestLifetime(req, res, async signal => {
    entered = true;
    assert.equal(signal.aborted, false);
    if (outcome === 'reject') throw new Error('parse failed');
    if (outcome === 'disconnect') {
      res.emit('close');
      signal.throwIfAborted();
    }
    return 'parsed';
  });
  if (outcome === 'resolve') assert.equal(await result, 'parsed');
  else await assert.rejects(result, outcome === 'reject' ? /parse failed/ : { name: 'AbortError' });
  assert.equal(entered, outcome !== 'already-aborted');
  assert.equal(req.listenerCount('aborted'), 0);
  assert.equal(res.listenerCount('close'), 0);
  assert.deepEqual(res.listeners('finish'), [sentinel]);
}
const rootCallsites = readBootstrapComposition();
const featureCallsites = readFileSync(new URL('../src/features/article-reader/server/legacyRoutes.ts', import.meta.url), 'utf8');
const scrapeCallsites = readFileSync(new URL('../src/features/external-apps/server/scrapeRoute.ts', import.meta.url), 'utf8');
assert.match(rootCallsites, /registerReaderRoutes\(app,/);
assert.match(rootCallsites, /registerScrapeRoute\(app,/);
const readerCallsites = rootCallsites + '\n' + featureCallsites + '\n' + scrapeCallsites;
assert.equal((readerCallsites.match(/withHttpRequestLifetime\(req, res, signal => readerParseService\.parse\(/g) || []).length, 3);
assert.doesNotMatch(readerCallsites, /readerParseService\.parse\([^\n]*createHttpRequestLifetime/);
console.log('Scoped reader lifetime releases success, failure and disconnect listeners.');
