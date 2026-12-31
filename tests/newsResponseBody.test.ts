import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { discardNewsResponse, readLimitedNewsText } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';

function fixture(bytes: Uint8Array, chunkSize: number, close = true) {
  let cancelled = 0;
  let offset = 0;
  const response = new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset < bytes.length) {
        const end = Math.min(bytes.length, offset + chunkSize);
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
      } else if (close) controller.close();
    },
    cancel() { cancelled++; },
  }));
  return { response, cancelled: () => cancelled };
}

// Exact prefix equivalence, including UTF-8 split across chunks or cut mid-code
// point, BOM, malformed bytes and an empty stream. No parser behavior changes.
const bytes = new Uint8Array([...new TextEncoder().encode('\ufeffHello 🌍 café 中文'), 255, 192, 175]);
for (const chunkSize of [1, 2, 3, 7, bytes.length + 1]) {
  for (let cap = 0; cap <= bytes.length + 1; cap++) {
    const { response } = fixture(bytes, chunkSize);
    assert.equal(await readLimitedNewsText(response, cap), new TextDecoder().decode(bytes.subarray(0, cap)));
    assert.equal(response.body?.locked, false);
  }
}
assert.equal(await readLimitedNewsText(new Response(null), 20), '');
assert.equal(await readLimitedNewsText(new Response(''), 20), '');

for (const chunkSize of [3, 20]) {
  const input = fixture(new TextEncoder().encode('abcdefghi'), chunkSize, false);
  assert.equal(await readLimitedNewsText(input.response, 3), 'abc');
  assert.equal(input.cancelled(), 1, 'both exact-cap and oversized chunks cancel upstream');
  assert.equal(input.response.body?.locked, false);
}
const normal = fixture(new TextEncoder().encode('abc'), 2);
assert.equal(await readLimitedNewsText(normal.response, 10), 'abc');
assert.equal(normal.cancelled(), 0, 'fully consumed streams finish normally');

const stalled = fixture(new TextEncoder().encode('partial'), 7, false);
await assert.rejects(readLimitedNewsText(stalled.response, 100, 10), /body timed out/);
assert.equal(stalled.cancelled(), 1);
assert.equal(stalled.response.body?.locked, false);

// Do not await a producer's unresolved cancellation promise on cap/deadline.
const stuckCancel = new Response(new ReadableStream({
  start(controller) { controller.enqueue(new Uint8Array([65])); },
  cancel() { return new Promise<void>(() => undefined); },
}));
assert.equal(await readLimitedNewsText(stuckCancel, 1), 'A');
assert.equal(stuckCancel.body?.locked, false);

const broken = new Response(new ReadableStream({
  pull(controller) { controller.error(new Error('source failed')); },
}));
await assert.rejects(readLimitedNewsText(broken, 10), /source failed/);
assert.equal(broken.body?.locked, false);
for (const invalid of [-1, NaN, Infinity, 1.5]) {
  const input = fixture(bytes, 2);
  await assert.rejects(readLimitedNewsText(input.response, invalid), RangeError);
  assert.equal(input.cancelled(), 1);
}
const unused = fixture(bytes, 2);
discardNewsResponse(unused.response);
await Promise.resolve();
assert.equal(unused.cancelled(), 1);

// A real HTTP response sends headers and a partial body but never ends. Native
// fetch must release it on the body deadline, without external network or DB.
const server = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'application/rss+xml' });
  response.write('<rss>');
});
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const response = await fetch(`http://127.0.0.1:${address.port}/stall`);
  await assert.rejects(readLimitedNewsText(response, 1_500_000, 20), /body timed out/);
  assert.equal(response.body?.locked, false);
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

const source = readFileSync(new URL('../src/features/global-feed/server/ingestion/unifiedNewsService.ts', import.meta.url), 'utf8');
assert.match(source, /readLimitedNewsText as readLimitedText/);
assert.doesNotMatch(source, /chunks\.flatMap\(\(chunk\) => \[\.\.\.chunk\]\)/);
console.log('News response UTF-8 prefix, cancellation, body deadline and native HTTP contracts passed.');
// Ready chunks can monopolize microtasks and starve setTimeout. A monotonic
// whole-body check must still reject and release the reader.
let hotCancelled=false;
const hot=new Response(new ReadableStream({pull(controller){const end=performance.now()+2;while(performance.now()<end){};controller.enqueue(new TextEncoder().encode('ready'));},cancel(){hotCancelled=true;}}));
await assert.rejects(readLimitedNewsText(hot,100000,1),/timed out/);
assert.equal(hotCancelled,true);assert.equal(hot.body?.locked,false);
