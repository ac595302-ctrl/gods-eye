import assert from 'node:assert/strict';
import { barPosition, describeDrawing, drawingDistance, fibonacciPrices, MAX_DRAWINGS, MAX_NOTE, timeAtPosition, trendPriceAt, validChartDrawings, type ChartDrawing } from '../src/features/stock-desk/shared/chartDrawings';
import { planIndicators } from '../src/features/stock-desk/ui/lib/chartIndicatorLayer';
import { DEFAULT_SETUP, indicatorCount, readChartSetup, warmUpDays } from '../src/features/stock-desk/ui/lib/chartSetup';
import { rebasedSeries } from '../src/features/stock-desk/shared/chartIndicators';

const near = (actual: number | null, expected: number, name: string) => assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${name}: ${actual} is not ${expected}`);
const base = { symbol: 'SPY', createdAt: '2026-12-18T21:00:00.000Z' };
const point = (time: number, price: number) => ({ time, price });

// 1. Only exact drawings are accepted: the right number of points, a real symbol, real numbers and bounded text.
const trend: ChartDrawing = { ...base, id: 'a', kind: 'trend', points: [point(1000, 10), point(2000, 20)] };
assert.deepEqual(validChartDrawings([trend]), [trend]);
for (const [name, broken] of Object.entries({
  'one point': { ...trend, points: [point(1000, 10)] }, 'no symbol': { ...trend, symbol: 'spy lower' }, 'unknown kind': { ...trend, kind: 'circle' }, 'missing price': { ...trend, points: [point(1000, 10), { time: 2000 }] },
  'price not a number': { ...trend, points: [point(1000, 10), point(2000, Number.NaN)] }, 'time with a fraction': { ...trend, points: [point(1000.5, 10), point(2000, 20)] }, 'no date': { ...trend, createdAt: 'yesterday' },
  'empty note': { ...trend, kind: 'note', points: [point(1000, 10)], text: '  ' }, 'long text': { ...trend, text: 'x'.repeat(MAX_NOTE + 1) },
})) assert.equal(validChartDrawings([broken]), null, name);
assert.equal(validChartDrawings([trend, trend]), null, 'two drawings cannot share an identity');
assert.equal(validChartDrawings(Array.from({ length: MAX_DRAWINGS + 1 }, (_, index) => ({ ...trend, id: `d${index}` }))), null, 'the list is bounded');

// 2. Fibonacci of a move from 100 to 200: the retracements come back from 200. (Known values.)
assert.deepEqual(fibonacciPrices(point(1, 100), point(2, 200)).map((item) => Number(item.price.toFixed(4))), [200, 176.4, 161.8, 150, 138.2, 121.4, 100]);
assert.deepEqual(fibonacciPrices(point(1, 200), point(2, 100)).map((item) => Number(item.price.toFixed(4))), [100, 123.6, 138.2, 150, 161.8, 178.6, 200], 'a fall retraces upwards');

// 3. A trend line has a price between and after its points; a vertical one has none.
near(trendPriceAt(trend.points[0], trend.points[1], 1500), 15, 'half way');
near(trendPriceAt(trend.points[0], trend.points[1], 3000), 30, 'past its end');
assert.equal(trendPriceAt(point(5, 1), point(5, 2), 5), null);

// 4. Positions on a bar axis with a weekend gap: between two bars, past both ends, and back again.
const times = [0, 10, 20, 50, 60];
for (const [at, position] of [[0, 0], [15, 1.5], [35, 2.5], [60, 4], [75, 5], [-15, -1]] as const) near(barPosition(times, at), position, `position of ${at}`);
for (const [position, at] of [[1.5, 15], [2.5, 35], [5, 75], [-1, -15]] as const) assert.equal(timeAtPosition(times, position), at);
assert.equal(barPosition([], 5), null); assert.equal(timeAtPosition([], 0), null);

// 5. The pointer reaches a line, the edges of a box and the levels of a retracement; the inside stays free for panning.
const spots = [{ x: 0, y: 0 }, { x: 100, y: 100 }];
near(drawingDistance('trend', spots, { x: 50, y: 50 }, 0), 0, 'on the line'); near(drawingDistance('trend', spots, { x: 130, y: 140 }, 0), 50, 'past the end');
near(drawingDistance('box', spots, { x: 50, y: 50 }, 0), 50, 'the middle of a box'); near(drawingDistance('box', spots, { x: 100, y: 40 }, 0), 0, 'its edge');
near(drawingDistance('fib', spots, { x: 50, y: 50 }, 0), 0, 'the half level'); near(drawingDistance('level', [{ x: 0, y: 30 }], { x: 900, y: 33 }, 0), 3, 'a level runs across the chart');

// 6. In words, with the dates of the exchange.
assert.equal(describeDrawing({ ...base, id: 'l', kind: 'level', points: [point(1_770_042_600, 750)], text: 'June high' }), 'Level at 750.00: June high');

// 7. An average starts at the left edge with earlier bars, says what is missing without them, and uses no bar twice.
const bar = (time: number, close: number, volume: number | null = 10) => ({ time, open: close, high: close + 1, low: close - 1, close, volume });
const DAY = 86_400, rows = [bar(5 * DAY, 5), bar(6 * DAY, 6), bar(7 * DAY, 7)], before = [bar(3 * DAY, 3), bar(4 * DAY, 4), bar(5 * DAY, 99)];
const only = { ...DEFAULT_SETUP, simple: [3], rsi: false };
assert.deepEqual(planIndicators(rows, before, only, true, (colour) => colour)[0].lines[0].values, [4, 5, 6], 'the bar that both lists hold counts once, from the chart');
assert.deepEqual(planIndicators(rows, [], only, true, (colour) => colour)[0].lines[0].values, [null, null, 6], 'without history the line starts later');
const long = planIndicators(rows, before, { ...only, simple: [20] }, true, (colour) => colour)[0];
assert.deepEqual([long.lines[0].values, long.note, long.name], [[null, null, null], 'needs 20 days', '20-day average']);
assert.deepEqual(planIndicators(rows, before, only, false, (colour) => colour)[0].lines[0].values, [null, null, 6], 'daily history never enters a five-minute chart');
const vwap = { ...only, simple: [], vwap: true };
assert.equal(planIndicators(rows, [], vwap, true, (colour) => colour)[0].note, 'shows on 1D');
assert.equal(planIndicators(rows.map((item) => ({ ...item, volume: null })), [], vwap, false, (colour) => colour)[0].note, 'this source has no volume', 'a source without volume gives no weighted price');

// 8. The kept setup is read back exactly, and a damaged one becomes the standard setup.
const stored = (value: unknown) => ({ getItem: () => JSON.stringify(value) });
assert.deepEqual(readChartSetup({ getItem: () => null }), DEFAULT_SETUP); assert.deepEqual(readChartSetup({ getItem: () => '{broken' }), DEFAULT_SETUP);
assert.deepEqual(readChartSetup(stored({ simple: [200, 1, '20', 34], charts: 3, range: '9Y', rsi: false })), { ...DEFAULT_SETUP, simple: [34, 200], rsi: false });
assert.equal(indicatorCount(DEFAULT_SETUP), 3); assert.equal(warmUpDays({ ...DEFAULT_SETUP, simple: [], rsi: false }), 0, 'no indicator asks for no extra read'); assert.ok(warmUpDays({ ...DEFAULT_SETUP, simple: [200] }) >= 290, '200 sessions are about 290 days');

// 9. A comparison starts every line at 0% on the first day that all of them have; a day one of them misses is left out.
const at = (day: number, close: number) => ({ time: Date.UTC(2026, 0, day, 15) / 1000, close });
const own = [at(5, 50), at(6, 100), at(7, 110), at(8, 120)], first = [at(6, 10), at(7, 9), at(8, 15)], second = [at(5, 1), at(6, 4), at(8, 6)];
const lines = rebasedSeries(own, [first, second])!;
assert.equal(lines.start, '2026-01-06');
assert.deepEqual(lines.own.map((row) => Number(row.value.toFixed(6))), [0, 20]); assert.deepEqual(lines.others.map((line) => line.map((row) => Number(row.value.toFixed(6)))), [[0, 50], [0, 50]]);
assert.deepEqual(rebasedSeries(own, [first])!.others[0].map((row) => Number(row.value.toFixed(6))), [0, -10, 50]);
assert.equal(rebasedSeries(own, [[at(8, 1)]]), null, 'one shared day is not a comparison');
console.log('Chart drawings, setup, plans and comparisons keep their own rules');
