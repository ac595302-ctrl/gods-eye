import assert from 'node:assert/strict';
import { fetchIntradayBars, fetchLastSale, resetExchangeGate, type FetchJson } from '../src/features/stock-desk/server/quotes/realtimeSources';

// Every exchange request passes one gate (found natively 24 Nov 2026: a burst of screener quotes was followed by HTTP 403
// for every request from the computer). Recorded-shape responses only; no network.
const lastSale = (symbol: string) => ({ data: { symbol, companyName: symbol, marketStatus: 'Open',
  primaryData: { lastSalePrice: '$10.00', netChange: '+0.10', percentageChange: '+1.01%', lastTradeTimestamp: 'Nov 24, 2026 10:31 AM ET', isRealTime: true } } });

// 1. A stock costs two requests (last sale and summary); an ETF tries stocks first, then two more for its own class.
resetExchangeGate({ spacingMs: 0 });
const calls: string[] = [];
const recorded: FetchJson = async (url) => {
  calls.push(url);
  if (url.includes('/GATEETF/') && url.includes('assetclass=stocks')) return { data: null, status: { rCode: 400 } };
  if (url.includes('/summary')) return { data: null };
  return lastSale(url.split('/quote/')[1].split('/')[0]);
};
await fetchLastSale(recorded, 'GATESTK');
assert.deepEqual(calls.map((url) => url.replace('https://api.nasdaq.com/api/quote/', '')), ['GATESTK/info?assetclass=stocks', 'GATESTK/summary?assetclass=stocks']);
calls.length = 0;
await fetchLastSale(recorded, 'GATEETF');
assert.deepEqual(calls.map((url) => url.replace('https://api.nasdaq.com/api/quote/', '')),
  ['GATEETF/info?assetclass=stocks', 'GATEETF/summary?assetclass=stocks', 'GATEETF/info?assetclass=etf', 'GATEETF/summary?assetclass=etf']);
calls.length = 0;
await fetchLastSale(recorded, 'GATEETF');
assert.deepEqual(calls.map((url) => url.replace('https://api.nasdaq.com/api/quote/', '')), ['GATEETF/info?assetclass=etf', 'GATEETF/summary?assetclass=etf'], 'the class is remembered');
console.log('Exchange gate: a stock costs two requests, an ETF four once and two after.');

// An empty answer for a symbol already known is asked once more, and is never reported as "not listed".
let empties = 1;
const flaky: FetchJson = async (url) => (url.includes('/info') && empties-- > 0 ? { data: null } : recorded(url, {}));
assert.equal((await fetchLastSale(flaky, 'GATESTK')).c, 10);
await assert.rejects(fetchLastSale(async () => ({ data: null }), 'GATESTK'), (error: any) => error.statusCode === 503 && error.message === 'Nasdaq did not answer for GATESTK. Retry in a moment.');
await assert.rejects(fetchLastSale(async () => ({ data: null }), 'GATENONE'), (error: any) => error.statusCode === 404 && /not a US-listed/.test(error.message));
await fetchLastSale(recorded, 'GATE');
await assert.rejects(fetchIntradayBars(async () => ({ data: null }), 'GATE', 5, 0, 1), /did not answer for GATE/);
console.log('Exchange gate: a known symbol with an empty answer is retried, then reported as no answer.');

// 2. At most three requests are in flight, however many quotes are asked for at once.
resetExchangeGate({ spacingMs: 0 });
let inFlight = 0, peak = 0;
const slow: FetchJson = async (url) => {
  inFlight++; peak = Math.max(peak, inFlight);
  await new Promise((resolve) => setTimeout(resolve, 5));
  inFlight--;
  return url.includes('/summary') ? { data: null } : lastSale(url.split('/quote/')[1].split('/')[0]);
};
await Promise.all(Array.from({ length: 10 }, (_, index) => fetchLastSale(slow, `GATEC${String.fromCharCode(65 + index)}`)));
assert.equal(peak, 3, `peak concurrency ${peak}`);
console.log('Exchange gate: ten quotes at once never put more than three requests in flight.');

// 3. Starts are spaced: six requests 40 ms apart span at least 200 ms (190 allows for timer rounding).
resetExchangeGate({ spacingMs: 40 });
const started: number[] = [];
const stamp: FetchJson = async (url) => { started.push(Date.now()); return url.includes('/summary') ? { data: null } : lastSale(url.split('/quote/')[1].split('/')[0]); };
await Promise.all([fetchLastSale(stamp, 'GATESP'), fetchLastSale(stamp, 'GATESQ'), fetchLastSale(stamp, 'GATESR')]);
assert.equal(started.length, 6);
assert.ok(started[5] - started[0] >= 190, `six starts spaced 40 ms apart took ${started[5] - started[0]} ms`);
console.log('Exchange gate: request starts are spaced.');

// 4. A refusal pauses every request; after the pause one request checks again; a success ends the backoff.
let clock = Date.parse('2026-11-24T16:53:00Z');
resetExchangeGate({ spacingMs: 0, now: () => clock });
let refuse = true, sent = 0;
let releaseProbe: (() => void) | undefined;
const edge: FetchJson = async (url) => {
  sent++;
  if (releaseProbe === undefined && !refuse && url.includes('/info')) await new Promise<void>((resolve) => { releaseProbe = resolve; });
  if (refuse) throw Object.assign(Error('api.nasdaq.com answered 403'), { statusCode: 502, httpStatus: 403 });
  return url.includes('/summary') ? { data: null } : lastSale(url.split('/quote/')[1].split('/')[0]);
};
await assert.rejects(fetchLastSale(edge, 'GATESTK'), (error: any) => error.statusCode === 503 && /refused requests from this computer \(HTTP 403\) at 11:53 AM ET\. Real-time quotes pause until 11:55 AM ET/.test(error.message));
assert.equal(sent, 2, 'the last sale and the summary were both in flight when the refusal arrived');
clock += 60_000;
// Two refusals in flight made one 2-minute pause, not a doubled one.
await assert.rejects(fetchLastSale(edge, 'GATESTK'), /at 11:53 AM ET\. Real-time quotes pause until 11:55 AM ET/);
assert.equal(sent, 2, 'nothing is sent during the pause');

// After the pause the exchange still refuses: the pause doubles to 4 minutes.
clock += 61_000;
await assert.rejects(fetchLastSale(edge, 'GATESTK'), /at 11:55 AM ET\. Real-time quotes pause until 11:59 AM ET/);
assert.equal(sent, 3, 'one request checks again, not every waiting quote');

// After the second pause the edge answers: while the probe is out, other quotes wait their turn as refused, not sent.
clock += 241_000;
refuse = false;
const probe = fetchLastSale(edge, 'GATESTK');
await new Promise((resolve) => setTimeout(resolve, 5));
await assert.rejects(fetchLastSale(edge, 'GATEOTHER'), /refused requests/);
assert.equal(sent, 4, 'only the probe is sent');
releaseProbe!();
assert.equal((await probe).c, 10);
await fetchLastSale(edge, 'GATEOTHER');
assert.equal(sent, 6, 'after a success quotes flow again: two requests for the next quote (the probe sent no summary)');
console.log('Exchange gate: a refusal pauses requests, one probe checks again, the pause doubles, a success ends it.');

// 4. A dropped connection pauses like a refusal, and no network code reaches the words on screen.
clock = Date.parse('2026-11-24T16:53:00Z');
resetExchangeGate({ spacingMs: 0, now: () => clock });
let cut = 0;
const dropping: FetchJson = async () => { cut++; throw Error('net::ERR_HTTP2_PROTOCOL_ERROR'); };
await assert.rejects(fetchLastSale(dropping, 'GATESTK'), (error: any) => error.statusCode === 503 && error.message === 'Nasdaq did not answer at 11:53 AM ET. Real-time quotes pause until 11:55 AM ET, then one request checks again.');
const tried = cut;
await assert.rejects(fetchLastSale(dropping, 'GATESTK'), /did not answer at 11:53 AM ET/);
assert.equal(cut, tried, 'nothing is sent during the pause');
resetExchangeGate({ spacingMs: 0 });
const offline: FetchJson = async () => { throw Error('net::ERR_INTERNET_DISCONNECTED'); };
for (const read of [() => fetchLastSale(offline, 'GATESTK'), () => fetchIntradayBars(offline, 'BTC-USD', 5, 0, 1)]) {
  await assert.rejects(read(), (error: any) => error.statusCode === 503 && /^(Nasdaq|Coinbase) did not answer\. Prices are read again shortly\.$/.test(error.message));
}
console.log('Exchange gate: a dropped connection pauses requests; network errors read as a plain sentence.');
resetExchangeGate();
