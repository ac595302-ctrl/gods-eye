import assert from 'node:assert/strict';
import { priceHistory, priceHistoryText, weekdaysBetween } from '../src/shared/priceHistory';

assert.equal(weekdaysBetween('2026-12-01', '2026-12-08'), 5, 'Tuesday to Tuesday is five trading days');
// 400 weekdays that rise 1 percent on even days and fall 1 percent on odd days: after two days the price is 0.9999 of itself.
const times: number[] = [], closes: number[] = [];
let at = Date.parse('2025-05-20T14:30:00Z'), price = 100;
for (let n = 0; n < 400; n++) { while ([0, 6].includes(new Date(at).getUTCDay())) at += 86_400_000; times.push(at / 1000); closes.push(price); price *= n % 2 ? 0.99 : 1.01; at += 86_400_000; }
const last = new Date(times[399] * 1000).toISOString().slice(0, 10), next = (days: number) => { let d = Date.parse(last + 'T12:00:00Z'), left = days; while (left) { d += 86_400_000; if (![0, 6].includes(new Date(d).getUTCDay())) left--; } return new Date(d).toISOString().slice(0, 10); };
const base = { symbol: 'TEST', level: closes[399], horizon: next(1), times, closes, source: 'Synthetic daily closes', retrievedAt: '2026-12-01T00:00:00.000Z' };
const oneDay = priceHistory(base)!;
assert.equal(oneDay.tradingDays, 1);
assert.equal(oneDay.spans, 399);
assert.equal(oneDay.above, 200, 'half of the one-day spans end higher');
assert.equal(priceHistory({ ...base, horizon: next(2) })!.above, 0, 'every two-day span ends a little lower');
assert.equal(priceHistory({ ...base, horizon: next(2), level: closes[399] * 0.99 })!.share, 1, 'a level one percent lower was always passed');
assert.ok(Math.abs(oneDay.yearlyVolatility - 0.1588) < 0.002, String(oneDay.yearlyVolatility));
assert.equal(priceHistory({ ...base, times: times.slice(0, 90), closes: closes.slice(0, 90) }), null, 'too short a history gives no count');
assert.equal(priceHistory({ ...base, horizon: last }), null);
assert.equal(priceHistory({ ...base, closes: closes.map((value, n) => n % 7 ? value : NaN) })!.days, closes.filter((_, n) => n % 7).length, 'a day without a close is left out, not filled in');
assert.match(priceHistoryText(oneDay), /200 \(50%\) ended with a larger move/);
console.log('Price history: counted spans, needed move, volatility, short history and gaps.');
