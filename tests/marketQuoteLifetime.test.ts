import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { getAlcoQuote, getAlcoQuotes, setQuoteFetchForTests } from '../src/features/stock-desk/server/quotes/service';
import { projectLastSale, projectSessionClose, parseEasternTimestamp, fetchLastSale, resetExchangeGate, fetchCoinbase } from '../src/features/stock-desk/server/quotes/realtimeSources';
import { ageRetainedQuote } from '../src/features/stock-desk/ui/lib/quoteStatus';
import { getQuotes } from '../src/features/stock-desk/ui/lib/api';
import { MarketRuleRunner, type MarketRule, type MarketRuleStore, type MarketRuleSources } from '../src/features/stock-desk/server/market/marketRules';

const now = Date.parse('2026-12-28T15:00:41Z');
const info = (price = 110) => ({ data: { symbol: 'TEST', marketStatus: 'Open',
  primaryData: { isRealTime: true, lastSalePrice: price, lastTradeTimestamp: 'Dec 28, 2026 10:00 AM ET' },
  secondaryData: { lastSalePrice: 80, netChange: 2 } } });
const sale = projectLastSale(info(), null, 'TEST');
assert.equal(sale.c, 110);
for (const metric of [sale.d, sale.dp, sale.pc]) assert.equal(metric, undefined);
assert.throws(() => projectLastSale(info(), null, 'OTHER'), /different instrument/);
assert.throws(() => projectLastSale({data: {...info().data, marketStatus: 'Pre-Market', secondaryData: null}}, null, 'TEST'), /extended/);
assert.throws(() => projectSessionClose({regularMarketPrice: Infinity, regularMarketPreviousClose: 10}, 'TEST'));
for (const stamp of ['Feb 29, 2026 11:00 AM ET','Dec 28, 2026 13:00 AM ET', 'Dec 28, 2026 9:60 AM ET', 'Mar 8, 2026 2:01 AM ET']) assert.equal(parseEasternTimestamp(stamp), undefined);
const close = {sourceQuality: 'final' as const, receivedAt: Date.parse('2026-12-29T08:59:59Z'),stale:false};
assert.equal(ageRetainedQuote(close, close.receivedAt + 999), close);
assert.equal(ageRetainedQuote(close, close.receivedAt + 1000).stale, true);

// A reader leaving cannot stop its peer. When the last owner cancels, an
// uncancellable upstream finishing late cannot populate the replacement cache.
const pending: { signal: AbortSignal; done: (value: unknown) => void }[] = [];
setQuoteFetchForTests(async (url, _headers, signal) => url.includes('summary') ? null :
  await new Promise(resolve => pending.push({signal: signal!, done:resolve})), undefined, () => now);
resetExchangeGate({ spacingMs: 0 });
const a = new AbortController(), b = new AbortController();
const one = getAlcoQuote('test', a.signal), two = getAlcoQuote('TEST', b.signal);
await turn();
assert.equal(pending.length, 1);
a.abort(); await assert.rejects(one, {name:'AbortError'});
assert(!pending[0].signal.aborted);
b.abort(); await assert.rejects(two, {name:'AbortError'});
assert(pending[0].signal.aborted);
const next = getAlcoQuote('TEST');
await turn();
assert.equal(pending.length, 2);
pending[1].done(info(120));
assert.equal((await next).c,120);
pending[0].done(info(90));
await turn();
assert.equal((await getAlcoQuote('TEST')).c,120);

await assert.rejects(getAlcoQuotes(Array(33).fill('TEST')), {statusCode:400});
await assert.rejects(getAlcoQuotes('TEST,'.repeat(32)+'TEST'), {statusCode:400});
assert.equal(pending.length, 2);
const issues: string[] = [];
assert.deepEqual(Object.keys(await getAlcoQuotes(['TEST','^VIX'], undefined, item => issues.push(item.symbol))), ['TEST']);
assert.deepEqual(issues,['^VIX']);
for (const stamp of ['Dec 28, 2026 10:01 AM ET', 'Dec 26, 2026 10:00 AM ET', 'Dec 28, 2026 9:57 AM ET', '']) {
  const record = info(); record.data.primaryData.lastTradeTimestamp = stamp;
  setQuoteFetchForTests(async () => record, undefined, () => now);
  resetExchangeGate({ spacingMs: 0 });
  await assert.rejects(getAlcoQuote('TEST'), /dated trade/);
}
setQuoteFetchForTests(null);

// The optional 24-hour packet cannot erase a dated last trade. Refusal in
// one venue pauses the pair but leaves the other venue responsive.
resetExchangeGate({ spacingMs: 0 });
let tickerCalls = 0;
const ticker = async (url:string) => {
  tickerCalls++;
  if (url.endsWith('/stats')) throw Object.assign(Error('busy'),{httpStatus:429});
  return {price: '50', time: new Date(now).toISOString()};
};
const crypto = await fetchCoinbase(ticker, 'BTC-USD');
assert.equal(crypto.c, 50);
assert.equal(crypto.dp, undefined);
await assert.rejects(fetchCoinbase(ticker,'SOL-USD'), /Coinbase refused/);
assert.equal(tickerCalls, 2);
assert.equal((await fetchLastSale(async () => info(), 'TEST')).c, 110);
resetExchangeGate({spacingMs:40});
let dispatches = 0;
await assert.rejects(fetchLastSale(async () => { dispatches++; throw Object.assign(Error('busy'),{httpStatus:429}); }, 'TEST'), /refused/);
assert.equal(dispatches, 1,'no dispatch after the initial refusal');
resetExchangeGate();

const symbols = Array.from({length:125}, (_, i) => 'T' + String.fromCharCode(65+Math.floor(i/26),65+i%26));
const original = globalThis.fetch;
const urls: string[] = [];
try {
  globalThis.fetch = async url => { urls.push(String(url)); return new Response(null, {status:503}); };
  await assert.rejects(getQuotes(symbols));
  assert.equal(urls.length, 4, 'four batches and no secondary per-symbol fanout');
  assert(urls.every(url => url.includes('/quotes?')));
} finally { globalThis.fetch = original; }

// Use the real runner with the complete set in deterministic order.
const rows = symbols.map((symbol, index) => ({
  id: String(index), version:1,kind:'quote', symbol, params:{metric:'price',comparator:'above',value:300},
  enabled:true, origin:'operator', createdAt:'', activeSince:'', updatedAt:'', state:{}
} as MarketRule));
const groups: string[][] = [];
let saves = 0;
const store = { list: () => rows, saveState: (rule:MarketRule, state:MarketRule['state']) => {
  saves++; rule.state = state; return true;
} } as unknown as MarketRuleStore;
const unused = async (): Promise<never> => {throw Error('Unexpected non-quote data request.');};
const sources: MarketRuleSources = { instrument:() => undefined, candles: unused, news: unused, screen: unused, filings: unused, quotes:async (batch:string[]) => {
  groups.push(batch);
  return Object.fromEntries(batch.map(symbol => [symbol, {c:1, marketTimestamp:now,quality:'live',source:'Test'}]));
} };
const runner = new MarketRuleRunner(store,sources,()=>{});
for (let index=0; index<3; index++) {
  await runner.tick(new Date(now+60000*index));
  assert.equal(saves,60*(index+1),'only attempted symbols checked');
}
assert.equal(groups.length,6);
assert(groups.every(group => group.length<=32));
assert.equal(new Set(groups.flat()).size,125);
assert(rows.every(row=>row.state.checkedAt && !row.state.error));
let complete!:()=>void;
let retired!: AbortSignal;
sources.quotes = (_batch, signal) => new Promise(resolve => { retired = signal!; complete = () => resolve({}); });
const tick = runner.tick(new Date(now+180000));
runner.stop();
assert(retired.aborted);
complete(); await tick;
assert.equal(saves,180);
console.log('Market owner, time, partial metrics, refusal, batch fanout and rule rotation checks passed.');

const {marketBreadth} = await import('../src/features/stock-desk/ui/lib/marketBreadth');
const breadth = marketBreadth({A:{c:1}, B:{c:2,dp:0}, C:{c:3,dp:2}, D:{c:4,dp:6,stale:true}},['A','B','C','D']);
assert.equal(breadth.active.length,2);
assert.equal(breadth.breadthPct,50);
assert.equal(breadth.averageMovePct,1);
assert.equal(breadth.weakest?.symbol,'B');
assert.equal(marketBreadth({A:{c:1}},['A']).averageMovePct,null);
