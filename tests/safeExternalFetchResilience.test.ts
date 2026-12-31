import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createSafeExternalFetch, createValidatedLookup, type ResolveHostname } from '../src/platform/network/server/safeExternalFetch';
import { ExternalTransportTimeoutError, type ExternalTransportDiagnostic } from '../src/platform/network/server/externalTransportDeadline';
import { ExternalTransportScheduler } from '../src/platform/network/server/externalTransportScheduler';
import { externalRetryDelay, isTransientExternalError } from '../src/platform/network/server/externalTransportRetry';
import { readLimitedNewsText } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';

const publicResolver: ResolveHostname = async () => [{ address: '93.184.216.34', family: 4 }];
const turn = () => new Promise<void>(resolve => setImmediate(resolve));
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function promptly<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('fixture did not settle promptly')), 750);
    })]);
  } finally { clearTimeout(timer); }
}
function fixture(fetchImpl: typeof fetch, resolver = publicResolver, scheduler = new ExternalTransportScheduler()) {
  return createSafeExternalFetch(resolver, { fetch: fetchImpl, scheduler, random: () => 0 });
}
function trackedResponse(status = 200, headers?: HeadersInit, stuckCancel = false) {
  let cancellations = 0;
  const response = new Response(new ReadableStream<Uint8Array>({
    cancel() { cancellations++; if (stuckCancel) return new Promise<void>(() => undefined); },
  }, { highWaterMark: 0 }), { status, headers });
  return { response, cancellations: () => cancellations };
}

await test('stalled preflight DNS obeys timeout, caller cancellation, and ignores late answers/rejections', async () => {
  for (const cancel of [false, true]) {
    for (const lateReject of [false, true]) {
      const dns = deferred<Awaited<ReturnType<ResolveHostname>>>();
      const started = deferred<void>();
      let fetchCalls = 0;
      const owner = new AbortController();
      const reason = new Error('cancel fixture');
      const transport = fixture(async () => { fetchCalls++; return new Response('unexpected'); }, async () => { started.resolve(); return dns.promise; });
      const request = transport.safeExternalFetch('https://fixture.test', {}, { timeoutMs: cancel ? 6000 : 20, signal: owner.signal });
      const rejection = assert.rejects(promptly(request), error => cancel ? error === reason : error instanceof ExternalTransportTimeoutError && error.stage === 'dns');
      await started.promise;
      if (cancel) owner.abort(reason);
      await rejection;
      if (lateReject) dns.reject(new Error('late DNS failure'));
      else dns.resolve(await publicResolver('fixture.test'));
      await turn();
      assert.equal(fetchCalls, 0);
    }
  }
});

await test('standalone URL validation is bounded and init.signal is respected before DNS', async () => {
  const transport = fixture(async () => new Response('unused'), async () => new Promise(() => undefined));
  await assert.rejects(promptly(transport.assertSafeExternalUrl('https://fixture.test', { timeoutMs: 20 })), ExternalTransportTimeoutError);
  let dnsCalls = 0;
  const cancelled = fixture(async () => new Response('unused'), async () => { dnsCalls++; return publicResolver('fixture.test'); });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(cancelled.safeExternalFetch('https://fixture.test', { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(dnsCalls, 0);
});

await test('connector lookup bounds stalled DNS, calls back once, and never accepts a late address', async () => {
  for (const cancel of [false, true]) {
    const dns = deferred<Awaited<ReturnType<ResolveHostname>>>();
    const started = deferred<void>();
    const owner = new AbortController();
    const lookup = createValidatedLookup(async () => { started.resolve(); return dns.promise; }, { timeoutMs: cancel ? 6000 : 20, signal: owner.signal });
    let callbacks = 0;
    const callback = deferred<Error>();
    lookup('fixture.test', { all: true }, (error, addresses) => {
      callbacks++;
      assert.ok(error);
      assert.equal(addresses, undefined);
      callback.resolve(error);
    });
    await started.promise;
    if (cancel) owner.abort();
    const error = await promptly(callback.promise);
    assert.equal(error.name, cancel ? 'AbortError' : 'ExternalTransportTimeoutError');
    dns.resolve(await publicResolver('fixture.test'));
    await turn();
    assert.equal(callbacks, 1);
  }
});

await test('native dispatcher connection-time DNS cancellation cannot be held by a stalled resolver', async () => {
  const connectorStarted = deferred<void>();
  const dns = deferred<Awaited<ReturnType<ResolveHostname>>>();
  let calls = 0;
  const owner = new AbortController();
  const transport = createSafeExternalFetch(async () => {
    if (++calls === 1) return publicResolver('fixture.test');
    connectorStarted.resolve();
    return dns.promise;
  }, { connectionLookupTimeoutMs: 100 });
  const request = transport.safeExternalFetch('http://fixture.test', {}, { timeoutMs: 6000, signal: owner.signal });
  const rejection = assert.rejects(promptly(request), { name: 'AbortError' });
  await promptly(connectorStarted.promise);
  owner.abort();
  await rejection;
  // A local late answer is rejected, never connected to (no listener or external request).
  dns.resolve([{ address: '127.0.0.1', family: 4 }]);
  await turn();
  assert.equal(calls, 2);
  await transport.close();
});

await test('pooled connector has an independent deadline, not the cancelled caller signal or diagnostics', async () => {
  let calls = 0;
  const dns = deferred<Awaited<ReturnType<ResolveHostname>>>();
  const lookupFailed = deferred<void>();
  const connectionEvents: ExternalTransportDiagnostic[] = [];
  const callerEvents: ExternalTransportDiagnostic[] = [];
  const transport = createSafeExternalFetch(async () => {
    calls++;
    if (calls === 2) return dns.promise;
    if (calls === 4) return [{ address: '127.0.0.1', family: 4 }];
    return publicResolver('fixture.test');
  }, {
    connectionLookupTimeoutMs: 100,
    onConnectionDiagnostic: event => {
      connectionEvents.push(event);
      if (event.outcome === 'failed') lookupFailed.resolve();
    },
  });
  try {
    await assert.rejects(promptly(transport.safeExternalFetch('http://fixture.test', {}, {
      timeoutMs: 40, onDiagnostic: event => callerEvents.push(event),
    })), error => error instanceof ExternalTransportTimeoutError && error.stage === 'headers');
    assert.equal(calls, 2);
    assert.deepEqual(connectionEvents.map(event => event.outcome), ['start'], 'caller timeout must NOT cancel pooled DNS');
    const callerEventCount = callerEvents.length;
    await promptly(lookupFailed.promise);
    assert.ok(connectionEvents[1].elapsedMs >= 90, 'pool owns a separate 100ms DNS budget');
    assert.equal(connectionEvents[1].stage, 'connect');
    assert.equal(callerEvents.length, callerEventCount, 'pooled lookup must not retain prior caller diagnostic closures');
    // A late public answer is ignored after the independent deadline: never
    // attempt a live connection. Subsequent rebinding also fails closed.
    dns.resolve(await publicResolver('fixture.test'));
    await turn();
    await assert.rejects(transport.safeExternalFetch('http://fixture.test', {}, { timeoutMs: 1000, retries: 0 }), /fetch failed|private, local, or reserved/);
    assert.equal(calls, 4, 'a prior timeout must not poison the next caller with its signal');
  } finally { await transport.close(); }
});

await test('native fixture body remains caller-owned past handoff deadline with a shared dispatcher', async () => {
  const closed = deferred<void>();
  const server = createServer((_request, response) => {
    response.once('close', () => closed.resolve());
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.write('fixture-prefix');
    // Leave body open to qualify headers-only transport ownership.
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const transport = fixture(async (_input, init) => fetch(`http://127.0.0.1:${address.port}/body`, init));
  try {
    // Explicit test-only mapping to an ephemeral fixture; production URL/DNS
    // policy is unchanged. Use the real shared dispatcher and request signal.
    const owner = new AbortController();
    const { response } = await transport.safeExternalFetch('https://fixture.test/body', {}, { timeoutMs: 100, signal: owner.signal });
    assert.equal(response.bodyUsed, false);
    assert.equal(response.body?.locked, false);
    await pause(110);
    owner.abort();
    const body = response.body!.getReader();
    const chunk = await promptly(body.read());
    assert.equal(new TextDecoder().decode(chunk.value), 'fixture-prefix');
    body.releaseLock();
    const consumer = new AbortController();
    const read = readLimitedNewsText(response, 100, 6000, consumer.signal);
    const rejection = assert.rejects(promptly(read), { name: 'AbortError' });
    consumer.abort();
    await rejection;
    await promptly(closed.promise);
    assert.equal(response.body?.locked, false);
  } finally {
    server.closeAllConnections();
    await transport.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

await test('ephemeral HTTP keep-alive reuses connections across callers and survives a cancelled request', async () => {
  let connections = 0;
  const ports: number[] = [];
  const stalled = deferred<void>();
  const stallClosed = deferred<void>();
  const server = createServer((request, response) => {
    if (request.url === '/stall') {
      response.once('close', () => stallClosed.resolve());
      stalled.resolve();
      return; // No headers: caller cancellation must release this socket.
    }
    ports.push(request.socket.remotePort!);
    response.end('keep-alive fixture');
  });
  server.on('connection', () => { connections++; });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const dispatchers = new Set<unknown>();
  const transport = fixture(async (input, init) => {
    dispatchers.add((init as RequestInit & { dispatcher: unknown }).dispatcher);
    // Only this injected fixture fetch translates the URL to a private listener.
    return fetch(`http://127.0.0.1:${address.port}${new URL(String(input)).pathname}`, init);
  });
  const read = async (signal?: AbortSignal) => {
    const { response } = await transport.safeExternalFetch('https://fixture.test/ok', {}, { signal, timeoutMs: 2000 });
    assert.equal(await response.text(), 'keep-alive fixture');
    await turn(); // Let Undici make the fully consumed socket idle.
  };
  try {
    const first = new AbortController();
    await read(first.signal);
    first.abort();
    for (let i = 0; i < 5; i++) await read();
    assert.equal(connections, 1, 'separate calls must reuse the same TCP connection');
    assert.equal(new Set(ports).size, 1);
    assert.equal(dispatchers.size, 1, 'same dispatcher is shared across caller scopes');

    const caller = new AbortController();
    const pending = transport.safeExternalFetch('https://fixture.test/stall', {}, { signal: caller.signal, timeoutMs: 6000 });
    const rejected = assert.rejects(promptly(pending), { name: 'AbortError' });
    await promptly(stalled.promise);
    caller.abort();
    await rejected;
    await promptly(stallClosed.promise);
    await read();
    await read();
    assert.equal(dispatchers.size, 1, 'cancellation must not replace/close the shared dispatcher');
    // Undici may eagerly reconnect the aborted client while dispatching a new
    // one. Qualify steady reuse, not an exact count for that recovery race.
    const recoveredConnections = connections;
    for (let i = 0; i < 5; i++) await read();
    assert.ok(recoveredConnections <= 3, 'recovery may have one replacement and one spare connection');
    assert.equal(connections, recoveredConnections, 'recovered connections must keep being reused');
  } finally {
    server.closeAllConnections();
    await transport.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

await test('redirect DNS uses the original deadline, and discarded body cancellation cannot block it', async () => {
  const redirected = trackedResponse(302, { location: 'https://other.test/path' }, true);
  const started = deferred<void>();
  const owner = fixture(async () => { await pause(40); return redirected.response; }, async host => {
    if (host === 'other.test') { started.resolve(); return new Promise(() => undefined); }
    return publicResolver(host);
  });
  const start = performance.now();
  const request = owner.safeExternalFetch('https://fixture.test', {}, { timeoutMs: 80 });
  const rejection = assert.rejects(promptly(request), ExternalTransportTimeoutError);
  await promptly(started.promise);
  await rejection;
  assert.ok(performance.now() - start < 200);
  assert.equal(redirected.cancellations(), 1);
});

await test('stalled headers and late successful responses are cancelled without waiting for producers', async () => {
  const headers = deferred<Response>();
  const started = deferred<void>();
  const response = trackedResponse();
  const owner = fixture(async () => { started.resolve(); return headers.promise; });
  const request = owner.safeExternalFetch('https://fixture.test', {}, { timeoutMs: 20 });
  const rejection = assert.rejects(promptly(request), error => error instanceof ExternalTransportTimeoutError && error.stage === 'headers');
  await started.promise;
  await rejection;
  headers.resolve(response.response);
  await turn();
  assert.equal(response.cancellations(), 1);
});

for (const status of [408, 429, 502, 503, 504]) {
  await test(`read-only ${status} response retries, discards prior body, returns final body unchanged`, async () => {
    let calls = 0;
    const failed = trackedResponse(status, { 'retry-after': '0' }, true);
    const success = new Response('final');
    const transport = fixture(async () => ++calls === 1 ? failed.response : success);
    const result = await transport.safeExternalFetch('https://fixture.test', {}, { timeoutMs: 1000 });
    assert.equal(calls, 2);
    assert.equal(failed.cancellations(), 1);
    assert.equal(result.response, success);
    assert.equal(success.bodyUsed, false);
    assert.equal(success.body?.locked, false);
    assert.equal(await success.text(), 'final');
  });
}

await test('HTTP-date/delta Retry-After honored, oversized backoff returns original untouched status', async () => {
  const now = Date.UTC(2026, 9, 1);
  assert.equal(externalRetryDelay('2', 1, () => 0, now), 2000);
  assert.equal(externalRetryDelay(new Date(now + 4000).toUTCString(), 1, () => 0, now), 4000);
  assert.equal(externalRetryDelay('not-a-date', 1, () => 0, now), 50);
  let calls = 0;
  const response = trackedResponse(429, { 'retry-after': '2' });
  const result = await fixture(async () => { calls++; return response.response; }).safeExternalFetch('https://fixture.test', {}, { timeoutMs: 100 });
  assert.equal(calls, 1);
  assert.equal(result.response, response.response);
  assert.equal(response.cancellations(), 0);
  assert.equal(response.response.bodyUsed, false);
  await response.response.body?.cancel();

  const times: number[] = [];
  const delayed = fixture(async () => {
    times.push(performance.now());
    return new Response('fixture', { status: times.length === 1 ? 503 : 200, headers: { 'retry-after': '1' } });
  });
  const { response: final } = await delayed.safeExternalFetch('https://fixture.test', {}, { timeoutMs: 3000 });
  assert.ok(times[1] - times[0] >= 990, 'must not truncate server-directed backoff');
  await final.body?.cancel();
});

await test('retry cap, disabled retries, nontransient statuses, and writes are never replayed', async () => {
  for (const [init, retries, status, expected] of [
    [{}, 2, 503, 3], [{}, 0, 503, 1], [{}, 2, 400, 1], [{}, 2, 401, 1],
    [{}, 2, 403, 1], [{}, 2, 404, 1], [{}, 2, 500, 1],
    [{ method: 'POST', body: 'write' }, 2, 503, 1], [{ method: 'PUT', body: 'write' }, 2, 503, 1],
    [{ method: 'PATCH', body: 'write' }, 2, 503, 1], [{ method: 'DELETE' }, 2, 503, 1],
    [{ method: 'HEAD' }, 2, 503, 3],
  ] as Array<[RequestInit, number, number, number]>) {
    let calls = 0;
    const transport = fixture(async () => { calls++; return new Response(null, { status, headers: { 'retry-after': '0' } }); });
    await transport.safeExternalFetch('https://fixture.test', init, { retries, timeoutMs: 1000 });
    assert.equal(calls, expected, `${init.method ?? 'GET'} ${status} retries=${retries}`);
  }
  let calls = 0;
  const afterWriteRedirect = fixture(async () => new Response(null, ++calls === 1
    ? { status: 303, headers: { location: 'https://other.test' } }
    : { status: 503, headers: { 'retry-after': '0' } }));
  await afterWriteRedirect.safeExternalFetch('https://fixture.test', { method: 'POST', body: 'write' });
  assert.equal(calls, 2, 'a POST-to-GET redirect must not enable automatic retries');
});

await test('only classified transient network errors retry, TLS/SSRF/generic errors fail closed', async () => {
  for (const code of ['EAI_AGAIN', 'ECONNRESET', 'UND_ERR_CONNECT_TIMEOUT']) {
    let calls = 0;
    const transport = fixture(async () => {
      if (++calls === 1) throw new TypeError('fetch failed', { cause: Object.assign(new Error('fixture'), { code }) });
      return new Response(null);
    });
    await transport.safeExternalFetch('https://fixture.test', {}, { timeoutMs: 1000 });
    assert.equal(calls, 2);
  }
  for (const error of [new TypeError('fetch failed'), Object.assign(new Error('TLS'), { code: 'CERT_HAS_EXPIRED' }), new Error('private address')]) {
    let calls = 0;
    await assert.rejects(fixture(async () => { calls++; throw error; }).safeExternalFetch('https://fixture.test'), value => value === error);
    assert.equal(calls, 1);
    assert.equal(isTransientExternalError(error), false);
  }
});

await test('cancellation in backoff and queues releases all admission state; retries share deadline', async () => {
  const scheduler = new ExternalTransportScheduler({ concurrency: 1, perHost: 1, maxQueued: 10, foregroundBurst: 3 });
  let calls = 0;
  const retryStarted = deferred<void>();
  const transport = fixture(async () => { calls++; return new Response(null, { status: 503, headers: { 'retry-after': '1' } }); }, publicResolver, scheduler);
  const owner = new AbortController();
  const request = transport.safeExternalFetch('https://fixture.test', {}, { signal: owner.signal, timeoutMs: 6000, onDiagnostic: event => {
    if (event.stage === 'retry') retryStarted.resolve();
  } });
  const rejection = assert.rejects(promptly(request), { name: 'AbortError' });
  await retryStarted.promise;
  assert.equal(scheduler.snapshot().active, 0, 'backoff cannot hold a slot');
  owner.abort();
  await rejection;
  assert.equal(calls, 1);

  const release = await scheduler.acquire('blocker');
  const queued = transport.safeExternalFetch('https://fixture.test', {}, { timeoutMs: 20 });
  await assert.rejects(promptly(queued), error => error instanceof ExternalTransportTimeoutError && error.stage === 'queue');
  release();
  assert.equal(scheduler.snapshot().queued, 0);
  assert.equal(scheduler.snapshot().active, 0);

  const afterRetry = fixture(async () => {
    if (++calls === 2) throw Object.assign(new Error('reset'), { code: 'ECONNRESET' });
    return new Promise<Response>(() => undefined);
  });
  await assert.rejects(promptly(afterRetry.safeExternalFetch('https://fixture.test', {}, { timeoutMs: 80 })), ExternalTransportTimeoutError);
  assert.equal(calls, 3);
});

await test('redirect protections, sensitive header stripping and final URL survive retries', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const transport = fixture(async (input, init) => {
    seen.push({ url: String(input), init: init! });
    if (seen.length === 1) return new Response(null, { status: 302, headers: { location: 'https://other.test/path' } });
    return new Response(null, { status: seen.length === 2 ? 503 : 200, headers: { 'retry-after': '0' } });
  });
  const result = await transport.safeExternalFetch('https://fixture.test', { headers: {
    authorization: 'fake-token', cookie: 'fixture=value', 'proxy-authorization': 'fixture', 'x-api-key': 'fixture', 'x-goog-api-key': 'fixture', accept: 'text/plain',
  } });
  assert.equal(result.finalUrl, 'https://other.test/path');
  for (const request of seen.slice(1)) {
    const headers = new Headers(request.init.headers);
    for (const key of ['authorization', 'cookie', 'proxy-authorization', 'x-api-key', 'x-goog-api-key']) assert.equal(headers.has(key), false);
    assert.equal(headers.get('accept'), 'text/plain');
  }
  for (const location of ['http://other.test', 'https://127.0.0.1', 'https://user:pass@other.test', 'file:///fixture']) {
    let calls = 0;
    await assert.rejects(fixture(async () => { calls++; return new Response(null, { status: 302, headers: { location } }); }).safeExternalFetch('https://fixture.test'));
    assert.equal(calls, 1);
  }
  let calls = 0;
  const limit = fixture(async () => { calls++; return new Response(null, { status: 302, headers: { location: '/again' } }); });
  await assert.rejects(limit.safeExternalFetch('https://fixture.test', {}, { maxRedirects: 2 }), /Too many redirects/);
  assert.equal(calls, 3);
});

await test('body ownership and redacted diagnostics preserved after header handoff', async () => {
  let bodyController!: ReadableStreamDefaultController<Uint8Array>;
  let cancellations = 0;
  const response = new Response(new ReadableStream<Uint8Array>({ start(controller) { bodyController = controller; }, cancel() { cancellations++; } }));
  const caller = new AbortController();
  const diagnostics: ExternalTransportDiagnostic[] = [];
  const transport = fixture(async () => response);
  const result = await transport.safeExternalFetch('https://fixture.test/private?q=fake-secret', { headers: { authorization: 'fake-token' } }, {
    timeoutMs: 20, signal: caller.signal, onDiagnostic: event => { diagnostics.push(event); throw new Error('fixture diagnostic failure'); },
  });
  assert.equal(result.response, response);
  assert.equal(response.bodyUsed, false);
  assert.equal(response.body?.locked, false);
  await pause(30);
  caller.abort();
  bodyController.enqueue(new TextEncoder().encode('caller-owned body'));
  bodyController.close();
  assert.equal(await response.text(), 'caller-owned body');
  assert.equal(cancellations, 0);
  assert.ok(diagnostics.length >= 6);
  assert.ok(!JSON.stringify(diagnostics).match(/fixture\.test|private|fake-secret|fake-token/));
  for (const event of diagnostics) assert.ok(Object.keys(event).every(key => ['stage', 'attempt', 'elapsedMs', 'outcome', 'status'].includes(key)));
});
