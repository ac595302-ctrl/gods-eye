import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readLimitedNewsText } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';

// Synthetic streams deliberately do not react to the fetch signal themselves:
// these assertions prove that the body reader owns cancellation after headers.
function stalledBody(stuckCancellation = false) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let reading!: () => void;
  const readStarted = new Promise<void>((resolve) => { reading = resolve; });
  let cancellations = 0;
  let pulls = 0;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(value) { controller = value; },
    pull() { pulls++; reading(); },
    cancel() {
      cancellations++;
      if (stuckCancellation) return new Promise<void>(() => undefined);
    },
  }, { highWaterMark: 0 }));
  return {
    response, readStarted,
    enqueue(value: string) { controller.enqueue(new TextEncoder().encode(value)); },
    cancellations: () => cancellations,
    pulls: () => pulls,
    dispose() { try { controller.error(new Error('Fixture disposed')); } catch { /* already released */ } },
  };
}

async function promptly<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Cancellation did not settle within 1000ms (body deadline is 6000ms)')), 1_000);
    })]);
  } finally { clearTimeout(timer); }
}

await test('pre-aborted signals reject before reading and release even an unread body', async () => {
  const controller = new AbortController();
  controller.abort();
  const body = stalledBody();
  try {
    await assert.rejects(promptly(readLimitedNewsText(body.response, 100, 6_000, controller.signal)), { name: 'AbortError' });
    assert.equal(body.pulls(), 0, 'pre-aborted reads must not pull from their producer');
    assert.equal(body.cancellations(), 1);
    assert.equal(body.response.body?.locked, false);
    await assert.rejects(readLimitedNewsText(new Response(null), 100, 6_000, controller.signal), { name: 'AbortError' });
  } finally { body.dispose(); }
});

for (const partial of [false, true]) {
  await test(`abort after headers interrupts a stalled ${partial ? 'partially read' : 'empty'} body without waiting for deadline`, async () => {
    const controller = new AbortController();
    const body = stalledBody();
    if (partial) body.enqueue('partial 🌍');
    const pending = readLimitedNewsText(body.response, 100, 6_000, controller.signal);
    void pending.catch(() => undefined);
    try {
      await promptly(body.readStarted);
      controller.abort();
      await assert.rejects(promptly(pending), { name: 'AbortError' });
      assert.equal(body.cancellations(), 1, 'rejecting the caller alone must not leave its upstream body running');
      assert.equal(body.response.body?.locked, false);
      controller.abort();
      assert.equal(body.cancellations(), 1, 'cleanup is idempotent');
    } finally {
      body.dispose();
      await pending.catch(() => undefined);
    }
  });
}

await test('native HTTP body cancellation closes the upstream response after headers', async () => {
  let responseClosed!: () => void;
  const closed = new Promise<void>(resolve => { responseClosed = resolve; });
  const server = createServer((_req, res) => {
    res.once('close', responseClosed);
    res.writeHead(200, { 'content-type': 'application/rss+xml' });
    res.write('<rss><channel>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    // No fetch signal: proves reader.cancel itself releases the real socket.
    const response = await fetch(`http://127.0.0.1:${address.port}/stall`);
    const owner = new AbortController();
    const reading = readLimitedNewsText(response, 100, 6_000, owner.signal);
    owner.abort();
    await assert.rejects(promptly(reading), { name: 'AbortError' });
    await promptly(closed);
    assert.equal(response.body?.locked, false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

await test('an unresolved upstream cancel promise cannot hold the aborted reader or its lock', async () => {
  const controller = new AbortController();
  const body = stalledBody(true);
  const pending = readLimitedNewsText(body.response, 100, 6_000, controller.signal);
  void pending.catch(() => undefined);
  try {
    await promptly(body.readStarted);
    controller.abort();
    await assert.rejects(promptly(pending), { name: 'AbortError' });
    assert.equal(body.cancellations(), 1);
    assert.equal(body.response.body?.locked, false);
  } finally { body.dispose(); }
});

await test('a live signal preserves UTF-8 prefixes and a later abort does not recancel a completed read', async () => {
  for (const cap of [100, 4]) {
    const controller = new AbortController();
    const bytes = new TextEncoder().encode('a🌍z');
    let cancellations = 0;
    let offset = 0;
    const response = new Response(new ReadableStream<Uint8Array>({
      pull(stream) {
        if (offset < bytes.length) stream.enqueue(bytes.subarray(offset, ++offset));
        else stream.close();
      },
      cancel() { cancellations++; },
    }));
    assert.equal(await readLimitedNewsText(response, cap, 6_000, controller.signal), new TextDecoder().decode(bytes.subarray(0, cap)));
    assert.equal(response.body?.locked, false);
    assert.equal(cancellations, cap < bytes.length ? 1 : 0);
    controller.abort();
    await Promise.resolve();
    assert.equal(cancellations, cap < bytes.length ? 1 : 0, 'completed reads must detach their abort listener');
  }
});
