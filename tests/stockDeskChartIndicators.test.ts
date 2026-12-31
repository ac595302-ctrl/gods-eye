import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bollingerBands, completedSessions, exponentialAverage, lastKnown, macd, relativeStrength, sessionClose, sessionDay, simpleAverage, technicalEvents, technicalLookbackDays, volumeWeightedPrice, type IndicatorBar } from '../src/features/stock-desk/shared/chartIndicators';

// Expected values were calculated separately (a short Python script using the published definitions), not with this code.
// The first series and its RSI are the worked example that most textbooks on Wilder's index use.
const WILDER = [44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931, 46.0328, 45.6140, 46.2820, 46.2820, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439, 46.2122, 46.2521, 45.7137, 46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672, 43.4205, 42.6628, 43.1314];
const WILDER_RSI = [70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99, 41.46, 41.87, 45.46, 37.30, 33.08, 37.77];
const PRICES = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05, 23.75, 23.83, 23.95, 23.63];
const round = (value: number | null, digits: number) => value === null ? null : Number(value.toFixed(digits));

test('averages match the published worked example and start only with a full window', () => {
  const simple = simpleAverage(PRICES, 10), exponential = exponentialAverage(PRICES, 10);
  assert.deepEqual(simple.slice(0, 9), Array(9).fill(null));
  assert.deepEqual(exponential.slice(0, 9), Array(9).fill(null));
  assert.deepEqual(simple.slice(9).map((value) => round(value, 4)), [22.221, 22.209, 22.229, 22.259, 22.303, 22.421, 22.613, 22.765, 22.905, 23.076, 23.21]);
  assert.deepEqual(exponential.slice(9).map((value) => round(value, 4)), [22.221, 22.2081, 22.2412, 22.2664, 22.3289, 22.5164, 22.7952, 22.9688, 23.1254, 23.2753, 23.3398]);
});

test('the relative strength index uses Wilder smoothing, with the limits named for one-way and still prices', () => {
  const values = relativeStrength(WILDER, 14);
  assert.deepEqual(values.slice(0, 14), Array(14).fill(null));
  assert.deepEqual(values.slice(14).map((value) => round(value, 2)), WILDER_RSI);
  assert.equal(lastKnown(relativeStrength([1, 2, 3, 4, 5], 3)), 100);
  assert.equal(lastKnown(relativeStrength([5, 4, 3, 2, 1], 3)), 0);
  assert.equal(lastKnown(relativeStrength([5, 5, 5, 5, 5], 3)), 50);
});

test('Bollinger bands use the population deviation of the same window, and MACD its own average', () => {
  const bands = bollingerBands(PRICES, 20, 2);
  assert.deepEqual([bands.middle, bands.upper, bands.lower].map((line) => round(line[19], 5)), [22.7155, 24.12605, 21.30495]);
  assert.equal(bands.upper[18], null);
  const result = macd(PRICES, 3, 6, 3);
  assert.equal(round(result.line[5], 5), -0.01625);
  assert.equal(result.line[4], null);
  assert.equal(result.signal[6], null);
  assert.equal(round(result.line[19], 5), 0.14385);
  assert.equal(round(result.signal[19], 5), 0.21558);
  assert.equal(round(result.histogram[19], 5), round(0.14385 - 0.21558, 5));
});

test('no look-ahead: a later bar never changes an earlier value', () => {
  const short = WILDER.slice(0, 25);
  const pairs: Array<[Array<number | null>, Array<number | null>]> = [
    [simpleAverage(short, 5), simpleAverage(WILDER, 5)], [exponentialAverage(short, 5), exponentialAverage(WILDER, 5)], [relativeStrength(short, 14), relativeStrength(WILDER, 14)],
    [bollingerBands(short, 5).upper, bollingerBands(WILDER, 5).upper], [macd(short, 3, 6, 3).signal, macd(WILDER, 3, 6, 3).signal],
  ];
  for (const [early, late] of pairs) early.forEach((value, index) => { const other = late[index]; if (value === null || other === null) assert.equal(value, other); else assert.ok(Math.abs(value - other) < 1e-9); });
});

test('a missing close stays a gap and no window reaches across it', () => {
  const values = [1, 2, 3, null, 5, 6, 7];
  assert.deepEqual(simpleAverage(values, 3), [null, null, 2, null, null, null, 6]);
  assert.deepEqual(exponentialAverage(values, 3), [null, null, 2, null, null, null, 6]);
  assert.deepEqual(relativeStrength([1, 2, 3, null, 5, 6, 7], 2), [null, null, 100, null, null, null, 100]);
});

test('volume-weighted price restarts each New York session and never assumes a volume', () => {
  const bar = (iso: string, price: number, volume: number | null): IndicatorBar => ({ time: Date.parse(iso) / 1000, high: price, low: price, close: price, volume });
  const result = volumeWeightedPrice([bar('2026-12-17T14:30:00Z', 10, 100), bar('2026-12-17T14:35:00Z', 20, 300), bar('2026-12-17T14:40:00Z', 99, null), bar('2026-12-18T14:30:00Z', 30, 50)]);
  assert.deepEqual(result, [10, 17.5, 17.5, 30]);
  assert.deepEqual(volumeWeightedPrice([bar('2026-12-17T14:30:00Z', 10, 0)]), [null]);
  const typical = volumeWeightedPrice([{ time: Date.parse('2026-12-17T14:30:00Z') / 1000, high: 12, low: 9, close: 9, volume: 5 }]);
  assert.deepEqual(typical, [10]);
});

const daily = (closes: number[], start = '2025-01-02'): IndicatorBar[] => closes.map((close, index) => ({ time: Date.parse(`${start}T14:30:00Z`) / 1000 + index * 86_400, high: close, low: close, close }));

test('an average cross is the bar where the order changes, once, and not while it holds', () => {
  const bars = daily([10, 9, 8, 7, 8, 10, 12, 13, 9, 5]);
  const up = technicalEvents({ signal: 'cross', fast: 2, slow: 3, comparator: 'above' }, bars), down = technicalEvents({ signal: 'cross', fast: 2, slow: 3, comparator: 'below' }, bars);
  // Two-bar and three-bar averages by hand: bar 5 is 9 against 8.33 (bar 4 was 7.5 against 7.67); bar 8 is 11 against 11.33.
  assert.deepEqual(up.events.map((event) => [event.index, round(event.value, 2), round(event.reference, 2)]), [[5, 9, 8.33]]);
  assert.deepEqual(down.events.map((event) => event.index), [8]);
  assert.deepEqual([down.latest!.value, round(down.latest!.reference, 2)], [7, 9]);
});

test('a relative strength level fires where it is reached, not on each bar past it', () => {
  const bars = daily([10, 11, 10, 11, 12, 13, 14, 10, 9]);
  const result = technicalEvents({ signal: 'rsi', period: 2, comparator: 'above', value: 80 }, bars);
  // By hand: after 10, 11, 10 the value is 50; then 75 at bar 3, 87.5 at bar 4 (fires), 93.75 and 96.9 (still past it).
  assert.deepEqual(result.events.map((event) => [event.index, round(event.value, 2)]), [[4, 87.5]]);
  assert.equal(technicalEvents({ signal: 'rsi', period: 14, comparator: 'above', value: 70 }, daily([1, 2, 3])).latest, null);
});

test('a 52-week high needs a year of earlier bars and looks back 365 days only', () => {
  const flat = Array.from({ length: 366 }, (_, index) => index === 0 ? 200 : 100);
  const bars = daily([...flat, 150, 160, 120, 161]);
  const result = technicalEvents({ signal: 'extreme', comparator: 'above' }, bars);
  // Day 0 traded at 200; from day 366 on it is more than 365 days back, so 150 is the new high, 160 continues that run
  // and 161 starts a new one after a quiet bar.
  assert.deepEqual(result.events.map((event) => [event.index, event.value, event.reference]), [[366, 150, 100], [369, 161, 160]]);
  assert.deepEqual(technicalEvents({ signal: 'extreme', comparator: 'above' }, daily([...Array(200).fill(100), 150])).latest, null, 'less than a year of bars is not called a 52-week high');
});

test('only finished sessions are tested: New York closes at 16:00 in summer and winter, a coin at the end of the UTC day', () => {
  const winter = Date.parse('2026-12-18T14:30:00Z') / 1000, summer = Date.parse('2026-07-15T13:30:00Z') / 1000;
  assert.equal(new Date(sessionClose(winter, 'SPY') * 1000).toISOString(), '2026-12-18T21:00:00.000Z');
  assert.equal(new Date(sessionClose(summer, 'SPY') * 1000).toISOString(), '2026-07-15T20:00:00.000Z');
  assert.equal(new Date(sessionClose(Date.parse('2026-12-18T00:00:00Z') / 1000, 'BTC-USD') * 1000).toISOString(), '2026-12-19T00:00:00.000Z');
  const bars = daily([1, 2], '2026-12-17');
  assert.equal(completedSessions(bars, 'SPY', Date.parse('2026-12-18T20:59:00Z')).length, 1);
  assert.equal(completedSessions(bars, 'SPY', Date.parse('2026-12-18T21:00:00Z')).length, 2);
  assert.equal(sessionDay(winter), '2026-12-18');
  assert.ok(technicalLookbackDays({ signal: 'cross', fast: 50, slow: 200, comparator: 'above' }) >= 300);
});
