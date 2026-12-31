import assert from 'node:assert/strict';
import { acquireQuoteMapRequest } from '../src/features/stock-desk/ui/lib/quoteRequestOwnership';

const originalFetch = globalThis.fetch;
const requests: Array<{
  signal: AbortSignal;
  resolve: (response: Response) => void;
}> = [];

globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
  const signal = init?.signal as AbortSignal;
  requests.push({ signal, resolve });
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
})) as typeof fetch;

const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

try {
  const firstController = new AbortController();
  const secondController = new AbortController();
  const first = acquireQuoteMapRequest('OWNX', ['OWNX'], firstController.signal);
  const second = acquireQuoteMapRequest('OWNX', ['OWNX'], secondController.signal);
  await settle();
  assert.equal(requests.length, 1, 'matching quote-map readers share one transport');

  firstController.abort(new DOMException('First view closed.', 'AbortError'));
  await assert.rejects(first, (error: any) => error?.name === 'AbortError');
  assert.equal(requests[0].signal.aborted, false, 'one departing reader preserves the shared request');

  secondController.abort(new DOMException('Final view closed.', 'AbortError'));
  await assert.rejects(second, (error: any) => error?.name === 'AbortError');
  await settle();
  assert.equal(requests[0].signal.aborted, true, 'the final reader cancels the shared transport');

  const replacementController = new AbortController();
  const replacement = acquireQuoteMapRequest('OWNX', ['OWNX'], replacementController.signal);
  await settle();
  assert.equal(requests.length, 2, 'cancel/re-entry starts fresh work instead of joining the retired request');
  requests[1].resolve(Response.json({ OWNX: {
    c: 9,
    d: 0,
    dp: 0,
    h: 9,
    l: 9,
    o: 9,
    pc: 9,
    sourceQuality: 'delayed',
  } }));
  const quotes = await replacement;
  assert.equal(quotes.OWNX.c, 9);
} finally {
  globalThis.fetch = originalFetch;
}

console.log('ALCO quote request sharing, final-owner cancellation, and re-entry contracts passed.');
