import assert from 'node:assert/strict';
import { parseEasternTimestamp, projectCoinbase, projectLastSale } from '../src/features/stock-desk/server/quotes/realtimeSources';
import { getAlcoQuote, getAlcoQuotes, hasRealtimeSource, setQuoteFetchForTests } from '../src/features/stock-desk/server/quotes/service';

// Eastern timestamps: 7:59 PM EST on 23 Nov 2026 is 00:59 UTC on 24 Nov; 4:00 PM EDT on 15 Jul 2026 is 20:00 UTC.
assert.equal(parseEasternTimestamp('Nov 23, 2026 7:59 PM ET'), Date.parse('2026-11-24T00:59:00Z'));
assert.equal(parseEasternTimestamp('Closed at Jul 15, 2026 4:00 PM ET'), Date.parse('2026-07-15T20:00:00Z'));
assert.equal(parseEasternTimestamp('Nov 20, 2026'), undefined);

// Recorded after-hours response (NVDA, 23 Nov 2026): the regular session and the after-hours trade stay apart.
const afterHours = { data: { symbol: 'NVDA', companyName: 'NVIDIA Corporation Common Stock', exchange: 'NASDAQ-GS', marketStatus: 'After-Hours',
  primaryData: { lastSalePrice: '$166.78', netChange: '+1.73', percentageChange: '+1.05%', lastTradeTimestamp: 'Nov 23, 2026 7:59 PM ET', isRealTime: true, bidPrice: '$166.76', askPrice: '$166.80', volume: '782,591,943.478753' },
  secondaryData: { lastSalePrice: '$165.05', netChange: '+39.52', percentageChange: '+31.48%', lastTradeTimestamp: 'Closed at Nov 23, 2026 4:00 PM ET', isRealTime: false } } };
const summary = { data: { summaryData: { TodayHighLow: { value: '$171.5/$156.93' }, ShareVolume: { value: '633,418,432' }, PreviousClose: { value: '$145.98' } } } };
const nvda = projectLastSale(afterHours, summary, 'NVDA');
assert.equal(nvda.c, 165.05); assert.equal(nvda.d, 39.52); assert.equal(nvda.dp, 31.48);
assert.equal(nvda.pc, 125.53, 'previous close is the close minus its change, not the summary field');
assert.equal(nvda.h, 171.5); assert.equal(nvda.l, 156.93); assert.equal(nvda.v, 633418432);
assert.equal(nvda.o, undefined, 'the source publishes no opening price, so none is invented');
assert.equal(nvda.session, 'post');
assert.deepEqual(nvda.extended, { session: 'post', price: 166.78, change: 1.73, changePct: 1.05, at: Date.parse('2026-11-24T00:59:00Z') });
assert.equal(nvda.marketTimestamp, Date.parse('2026-11-23T21:00:00Z'));
assert.equal(nvda.bid, 166.76); assert.equal(nvda.ask, 166.8);

// Regular session: one block, real-time, no extended trade.
const regular = projectLastSale({ data: { symbol: 'IBM', companyName: 'IBM', marketStatus: 'Market Open', primaryData: { lastSalePrice: '$233.15', netChange: '-0.85', percentageChange: '-0.36%', lastTradeTimestamp: 'Nov 24, 2026 10:31 AM ET', isRealTime: true } } }, null, 'IBM');
assert.equal(regular.c, 233.15); assert.equal(regular.pc, 234); assert.equal(regular.session, 'regular'); assert.equal(regular.extended, undefined);
// The exchange reported "Open" on 24 Nov 2026 (it had said "Market Open"); both are the regular session, and a status it
// has not used before claims no session at all rather than "closed".
const openWording = (marketStatus: string) => projectLastSale({ data: { symbol: 'SPY', marketStatus, primaryData: { lastSalePrice: '$714.93', netChange: '-7.36', percentageChange: '-1.02%', lastTradeTimestamp: 'Nov 24, 2026 10:59 AM ET', isRealTime: true }, secondaryData: null } }, null, 'SPY');
assert.equal(openWording('Open').session, 'regular');
assert.equal(openWording(' OPEN ').session, 'regular');
assert.equal(openWording('Halted').session, undefined);
assert.throws(() => projectLastSale({ data: { marketStatus: 'Market Open', primaryData: { lastSalePrice: '$10', isRealTime: false } } }, null, 'X'), /not mark X as real-time/);

// Crypto: 24-hour change from the exchange's own open.
const btc = projectCoinbase({ price: '61378.64', bid: '61378.64', ask: '61378.65', time: '2026-11-24T01:07:46.407Z' }, { open: '60768.1', high: '64533.96', low: '60286.92', volume: '16417.46' }, 'BTC-USD');
assert.equal(btc.c, 61378.64); assert.equal(btc.pc, 60768.1); assert.equal(btc.d, 610.54); assert.equal(btc.dp, 1.0047); assert.equal(btc.session, 'continuous');

// The service: ETF retry, crypto routing, refusal of symbols with no free real-time source, no delayed fallback.
assert.equal(hasRealtimeSource('^VIX'), false); assert.equal(hasRealtimeSource('ES=F'), false); assert.equal(hasRealtimeSource('BRK.B'), true);
const calls: string[] = [];
setQuoteFetchForTests(async (url) => {
  calls.push(url);
  if (url.includes('/SPY/info?assetclass=stocks')) return { data: null, status: { rCode: 400 } };
  if (url.includes('/SPY/info?assetclass=etf')) return { data: { symbol: 'SPY', companyName: 'SPDR', marketStatus: 'Market Open', primaryData: { lastSalePrice: '$724.10', netChange: '+1.80', percentageChange: '+0.25%', lastTradeTimestamp: 'Nov 24, 2026 10:00 AM ET', isRealTime: true } } };
  if (url.includes('/summary')) return { data: null };
  if (url.endsWith('/BTC-USD/ticker')) return { price: '100', time: '2026-11-24T15:00:00Z' };
  if (url.endsWith('/BTC-USD/stats')) return { open: '80' };
  throw Object.assign(Error('offline'), { statusCode: 502 });
}, undefined, () => Date.parse('2026-11-24T15:00:10Z'));
const spy = await getAlcoQuote('spy');
assert.equal(spy.c, 724.1); assert.equal(spy.sourceQuality, 'live'); assert.equal(spy.marketState, 'REGULAR'); assert.equal(spy.provider, 'nasdaq-last-sale');
await getAlcoQuote('SPY');
assert.equal(calls.filter((url) => url.includes('/SPY/info')).length, 2, 'the asset class is learned once and the quote is cached');
const batch = await getAlcoQuotes(['BTC-USD', '^VIX', 'AAPL']);
assert.deepEqual(Object.keys(batch), ['BTC-USD'], 'no free real-time source and failed sources are absent, never delayed');
assert.equal(batch['BTC-USD'].dp, 25);
await assert.rejects(getAlcoQuote('ES=F'), /no free real-time source/);
// Overnight (after 8 PM ET) the exchange names a session of its own and its summary counts that session's few shares.
{
  const overnight = { data: { symbol: 'AAPL', companyName: 'Apple Inc.', marketStatus: 'Overnight', primaryData: { lastSalePrice: '$342.90', netChange: '+0.89', percentageChange: '+0.26%', lastTradeTimestamp: 'Dec 21, 2026 9:55 PM ET', isRealTime: true },
    secondaryData: { lastSalePrice: '$342.01', netChange: '+4.25', percentageChange: '+1.26%', lastTradeTimestamp: 'Closed at Dec 21, 2026 4:00 PM ET', isRealTime: false } } };
  const night = { data: { summaryData: { TodayHighLow: { value: '$342.59/$336.11' }, ShareVolume: { value: '14,129' } } } };
  const exchange = async (url: string) => url.includes('/summary') ? night : overnight;
  setQuoteFetchForTests(exchange, async () => ({ regularMarketPrice: 342.01, regularMarketPreviousClose: 337.76, regularMarketVolume: 38_697_300, regularMarketTime: '2026-12-21T21:00:00Z' }), () => Date.parse('2026-12-22T02:56:00Z'));
  const closed = await getAlcoQuote('AAPL');
  assert.equal(closed.v, 38_697_300); assert.equal(closed.c, 342.01); assert.equal(closed.sourceQuality, 'final'); assert.equal(closed.marketState, 'CLOSED');
  setQuoteFetchForTests(exchange, async () => { throw Error('offline'); }, () => Date.parse('2026-12-22T02:56:00Z'));
  const alone = await getAlcoQuote('AAPL');
  assert.equal(alone.c, 342.01); assert.equal(alone.v, undefined, 'the overnight count is not the volume of the day');
}
setQuoteFetchForTests(null);
console.log('Real-time quotes: exchange last sale and crypto ticker parsed with sessions kept apart; no delayed fallback.');

// Intraday bars from minute last sales: 5-minute OHLC, no invented volume, window respected.
import { barsFromMinutePoints } from '../src/features/stock-desk/server/quotes/realtimeSources';
const base = Date.parse('2026-11-23T14:30:00Z');
const minutes = [101, 103, 99, 100, 102, 104, 105].map((y, index) => ({ x: base + index * 60_000, y }));
const bars = barsFromMinutePoints([...minutes, { x: base + 3 * 60_000, y: Number.NaN }], 5, base / 1000, base / 1000 + 3600);
assert.deepEqual(bars.t, [base / 1000, base / 1000 + 300]);
assert.deepEqual([bars.o[0], bars.h[0], bars.l[0], bars.c[0]], [101, 103, 99, 102]);
assert.deepEqual([bars.o[1], bars.h[1], bars.l[1], bars.c[1]], [104, 105, 104, 105]);
assert.equal(bars.volumeAvailable, false); assert.deepEqual(bars.v, [0, 0]);
assert.equal(barsFromMinutePoints(minutes, 5, base / 1000 + 7200, base / 1000 + 9000).s, 'no_data');
console.log('Intraday bars: minute last sales grouped into 5-minute OHLC without invented volume.');

// The exchange stamps chart minutes as New York wall-clock time written as UTC: "4:00 AM ET" on 23 Nov is 09:00 UTC.
import { easternWallClockToUtc } from '../src/features/stock-desk/server/quotes/realtimeSources';
assert.equal(easternWallClockToUtc(Date.parse('2026-11-23T04:00:00Z')), Date.parse('2026-11-23T09:00:00Z'));
assert.equal(easternWallClockToUtc(Date.parse('2026-07-15T09:30:00Z')), Date.parse('2026-07-15T13:30:00Z'));
console.log('Chart minute stamps convert from New York wall-clock time in winter and summer.');

// A closed market: the exchange reverts to an older close (flagged not real-time), so the session's final values are used.
import { projectSessionClose } from '../src/features/stock-desk/server/quotes/realtimeSources';
const final = projectSessionClose({ regularMarketPrice: 722.29, regularMarketPreviousClose: 689.81, regularMarketDayHigh: 727.97, regularMarketDayLow: 713.54, regularMarketOpen: 724.33, regularMarketVolume: 87055065,
  regularMarketTime: new Date('2026-11-23T21:00:00Z'), postMarketPrice: 724.18, postMarketTime: new Date('2026-11-24T00:59:55Z'), longName: 'SPDR' }, 'SPY');
assert.equal(final.quality, 'final'); assert.equal(final.session, 'closed');
assert.equal(final.c, 722.29); assert.equal(final.pc, 689.81); assert.equal(final.d, 32.48); assert.equal(final.dp, 4.7085);
assert.equal(final.o, 724.33, 'the closing session publishes its open');
assert.deepEqual(final.extended, { session: 'post', price: 724.18, change: 1.89, changePct: 0.2617, at: Date.parse('2026-11-24T00:59:55Z') });
const closedCalls: string[] = [];
setQuoteFetchForTests(async (url) => {
  if (url.includes('/SPY/info')) return { data: { symbol: 'SPY', marketStatus: 'Closed', primaryData: { lastSalePrice: '$690.43', netChange: '-25.44', percentageChange: '-3.55%', lastTradeTimestamp: 'Nov 20, 2026', isRealTime: false } } };
  return { data: null };
}, async (symbol) => { closedCalls.push(symbol); return { regularMarketPrice: 722.29, regularMarketPreviousClose: 689.81, regularMarketTime: '2026-11-23T21:00:00Z' }; }, () => Date.parse('2026-11-24T01:15:10Z'));
const closedQuote = await getAlcoQuote('SPY');
assert.equal(closedQuote.sourceQuality, 'final', 'a closed market shows final values, not the reverted 20 Nov close');
assert.equal(closedQuote.c, 722.29); assert.equal(closedQuote.marketState, 'CLOSED'); assert.deepEqual(closedCalls, ['SPY']);
setQuoteFetchForTests(null);
console.log('Closed market: final session values and the last after-hours trade replace the exchange’s reverted close.');
