import assert from 'node:assert/strict';
import { DividendReader, dividendSymbols, statedDividend } from '../src/features/stock-desk/server/dividends';
import { dividendIncome, holdingBeta, marketMove, valueHistory, withPosition, type HeldValue } from '../src/features/stock-desk/shared/portfolioWhatIf';

// What-if arithmetic of the Portfolio (20 Dec 2026). The expected figures are built so that they can be checked by hand.
const DAY = 86400, start = Date.UTC(2026, 5, 1) / 1000;
/** Closes from daily returns in percent. */
const closes = (first: number, returns: number[]) => returns.reduce((rows, move) => [...rows, { time: rows.at(-1)!.time + DAY, close: rows.at(-1)!.close * (1 + move / 100) }], [{ time: start, close: first }]);
const market = Array.from({ length: 100 }, (_x, index) => [1, -0.5, 0.25, -0.75][index % 4]);
const series = { MKT: closes(500, market), TWICE: closes(50, market.map((move) => move * 2)), AGAINST: closes(80, market.map((move) => -move / 2)), FLAT: closes(10, market.map(() => 0)), YOUNG: closes(10, market.slice(0, 59)) };

// Beta: a stock that moves exactly twice the market has 2; one that moves half against it has −0.5; a still one has 0.
assert.equal(holdingBeta(series.TWICE, series.MKT)!.value.toFixed(9), '2.000000000');
assert.equal(holdingBeta(series.AGAINST, series.MKT)!.value.toFixed(9), '-0.500000000');
assert.equal(holdingBeta(series.FLAT, series.MKT)!.value, 0);
assert.deepEqual([holdingBeta(series.TWICE, series.MKT)!.days, holdingBeta(series.TWICE, series.MKT)!.from], [100, '2026-06-01']);
assert.equal(holdingBeta(series.YOUNG, series.MKT), null, '59 shared returns are too few'); assert.equal(holdingBeta(series.TWICE, series.FLAT), null, 'a market that never moved measures nothing'); assert.equal(holdingBeta(undefined, series.MKT), null);

// A market fall of 10%: 1,000 at beta 2 loses 200 and 1,000 at −0.5 gains 50. Together −150 of 2,000 is −7.5%.
const held: HeldValue[] = [{ symbol: 'TWICE', quantity: 20, value: 1000 }, { symbol: 'AGAINST', quantity: 10, value: 1000 }, { symbol: 'YOUNG', quantity: 5, value: 500 }];
const betas = Object.fromEntries(held.map((item) => [item.symbol, holdingBeta(series[item.symbol as keyof typeof series], series.MKT)]));
const fall = marketMove(held, betas, -10)!;
assert.deepEqual([fall.change.toFixed(6), fall.percent.toFixed(6), fall.measured, fall.left], ['-150.000000', '-7.500000', 2000, ['YOUNG']], 'a holding that cannot be measured is named and left out of the percent');
assert.deepEqual(fall.rows.map((row) => [row.symbol, row.change.toFixed(6)]), [['TWICE', '-200.000000'], ['AGAINST', '50.000000']]);
assert.equal(marketMove([{ symbol: 'A', quantity: 1, value: 100 }], { A: { value: 6, days: 100, from: '', to: '' } }, -25)!.change, -100, 'a holding cannot lose more than its value');
assert.equal(marketMove([held[2]], betas, -10), null);

// Adding a position: a new one stands beside the others, a held one grows.
assert.deepEqual(withPosition(held.slice(0, 1), { symbol: 'NEW', quantity: 4, price: 25 }), [held[0], { symbol: 'NEW', quantity: 4, value: 100 }]);
assert.deepEqual(withPosition(held.slice(0, 1), { symbol: 'TWICE', quantity: 10, price: 50 }), [{ symbol: 'TWICE', quantity: 30, value: 1500 }]);

// The value line: today's quantities at each shared day's close.
const line = valueHistory([{ symbol: 'FLAT', quantity: 3 }, { symbol: 'TWICE', quantity: 2 }, { symbol: 'YOUNG', quantity: 1 }], series);
assert.deepEqual([line.points.length, line.points[0], line.left], [101, { date: '2026-06-01', value: 130 }, ['YOUNG']]);
assert.equal(valueHistory([{ symbol: 'FLAT', quantity: 1 }, { symbol: 'TWICE', quantity: 1 }], { ...series, FLAT: series.FLAT.filter((_row, index) => index !== 50) }).points.length, 100, 'a day that one holding lacks is left out for all');

// Dividends in the provider's own units; a missing field is not a zero.
assert.deepEqual(statedDividend({ dividendRate: 1.04, dividendYield: 0.31, currency: 'usd' }), { perShare: 1.04, basis: 'forward', currency: 'USD' });
assert.deepEqual(statedDividend({ trailingAnnualDividendRate: 2, trailingAnnualDividendYield: 0.04 }), { perShare: 2, basis: 'last-year' });
assert.deepEqual(statedDividend({ trailingAnnualDividendRate: 0, trailingAnnualDividendYield: 0.0125 }), { yieldPercent: 1.25, basis: 'last-year' }, 'a ratio becomes a percent because the contract says ratio, not because it is small');
assert.deepEqual(statedDividend({ dividendYield: 0.04 }), { yieldPercent: 0.04, basis: 'forward' }, 'a small percent stays a small percent');
assert.deepEqual(statedDividend({ trailingAnnualDividendRate: 0, trailingAnnualDividendYield: 0 }), { perShare: 0, basis: 'last-year' }); assert.equal(statedDividend({ currency: 'USD' }), null); assert.equal(statedDividend(null), null);
// 20 shares at 1.04 is 20.80; 1,000 at 4% is 40. One pays none, one states nothing, one is in another currency.
const income = dividendIncome([...held.slice(0, 2), { symbol: 'NONE', quantity: 1, value: 10 }, { symbol: 'QUIET', quantity: 1, value: 10 }, { symbol: 'ABROAD', quantity: 1, value: 10 }], { TWICE: { perShare: 1.04, basis: 'forward' }, AGAINST: { yieldPercent: 4, basis: 'last-year', currency: 'USD' }, NONE: { perShare: 0, basis: 'last-year' }, QUIET: null, ABROAD: { perShare: 3, basis: 'forward', currency: 'EUR' } });
assert.deepEqual([income.year.toFixed(2), income.rows.map((row) => row.symbol), income.none, income.left], ['60.80', ['AGAINST', 'TWICE'], ['NONE'], ['QUIET', 'ABROAD']]);

// The reader asks once for each symbol in twelve hours, 50 at a time.
const asked: string[][] = []; let clock = 0;
const reader = new DividendReader(async (symbols) => { asked.push(symbols); return symbols.filter((symbol) => symbol !== 'GONE').map((symbol) => ({ symbol, dividendRate: 1 })); }, () => clock);
const many = Array.from({ length: 60 }, (_x, index) => `S${index}`), signal = new AbortController().signal;
assert.equal(Object.keys((await reader.read([...many, 'GONE'], signal)).dividends).length, 61); assert.deepEqual(asked.map((list) => list.length), [50, 11]);
assert.equal((await reader.read(['S1', 'GONE'], signal)).dividends.GONE, null); assert.equal(asked.length, 2); clock = 13 * 3600_000; await reader.read(['S1'], signal); assert.deepEqual(asked[2], ['S1']);
assert.deepEqual(dividendSymbols('aapl, MSFT,aapl,<x>,'), ['AAPL', 'MSFT']);
console.log('Portfolio what-if: value line, betas, market move, added position and stated dividends.');
