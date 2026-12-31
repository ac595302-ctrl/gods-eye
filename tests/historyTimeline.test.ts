import assert from 'node:assert/strict';
import { busiestWindow, captureKind, captureTime, historyPoints, largestChange, nearestPoint, rangeSpan, rangeTicks, sizeText } from '../src/features/tactical-tools/ui/investigate/historyTimeline';

const DAY = 86_400_000;
assert.equal(captureTime('20261211083000'), Date.UTC(2026, 11, 11, 8, 30, 0));
assert.equal(captureTime('2026121108300'), null, 'thirteen digits is not a capture time');
assert.equal(captureTime('latest'), null);
assert.equal(captureKind('200'), 'page');
assert.equal(captureKind('-'), 'page');
assert.equal(captureKind('301'), 'moved');
assert.equal(captureKind('404'), 'error');
assert.equal(captureKind('503'), 'error');

// Out of order and with a bad row: sorted by time, the bad row left out, nothing invented.
const points = historyPoints([
  { timestamp: '20200105000000', status: '200', length: 40_000 },
  { timestamp: 'nonsense', status: '200', length: 1 },
  { timestamp: '20190823120000', status: '200', length: 38_000 },
  { timestamp: '20261206000000', status: '200', length: 3_000 },
  { timestamp: '20261205000000', status: '200', length: 41_000 },
  { timestamp: '20261207000000', status: '301', length: 400 },
  { timestamp: '20261208000000', status: '200', length: 3_100 },
  { timestamp: '20261209000000', status: '404', length: 900 },
]);
assert.deepEqual(points.map(point => point.timestamp), ['20190823120000', '20200105000000', '20261205000000', '20261206000000', '20261207000000', '20261208000000', '20261209000000']);
assert.deepEqual(points.map(point => point.kind), ['page', 'page', 'page', 'page', 'moved', 'page', 'error']);

// Busiest 30 days: the five December captures.
const busy = busiestWindow(points)!;
assert.equal(busy.count, 5);
assert.equal(busy.from, Date.UTC(2026, 11, 5));
assert.equal(busy.to - busy.from, 30 * DAY);
assert.equal(busiestWindow([]), null);

// Largest change: the page shrank from 41,000 to 3,000 bytes between 5 and 6 December. Moves, errors and pages of
// under 1 KB never count; two pages next to each other in time are compared, whatever lies between them.
const change = largestChange(points)!;
assert.equal(change.from.timestamp, '20261205000000');
assert.equal(change.to.timestamp, '20261206000000');
assert.ok(Math.abs(change.ratio - 3000 / 41000) < 1e-9);
assert.equal(largestChange(historyPoints([{ timestamp: '20200101000000', status: '200', length: 10_000 }, { timestamp: '20200102000000', status: '200', length: 11_000 }])), null, 'a 10 % change is not worth naming');

// Ranges: all, the last 365 days, the busiest 30 days, each with a little room on both sides.
const all = rangeSpan(points, 'all'), year = rangeSpan(points, 'year'), busiest = rangeSpan(points, 'busiest');
assert.ok(all.from < points[0].time && all.to > points[points.length - 1].time);
assert.ok(year.from > Date.UTC(2025, 10, 20) && year.from < Date.UTC(2025, 11, 9), `last year starts a year back, less 3 % room (${new Date(year.from).toISOString()})`);
assert.ok(busiest.from < Date.UTC(2026, 11, 5) && busiest.to > Date.UTC(2026, 11, 9) && busiest.to < Date.UTC(2026, 11, 11));

// Axis marks fit the span: years, then months, then days.
assert.deepEqual(rangeTicks(Date.UTC(2019, 7, 1), Date.UTC(2026, 11, 31)).map(tick => tick.label), ['2020', '2021', '2022', '2023', '2024', '2025', '2026']);
// In a narrow window the years thin out in place of meeting each other: a label is about 25 units wide.
for (const [from, width] of [[2015, 125], [1998, 420], [2015, 828]] as const) {
  const start = Date.UTC(from - 1, 6, 1), end = Date.UTC(2026, 11, 31), at = (time: number) => (time - start) / (end - start) * width;
  const years = rangeTicks(start, end, width).filter(tick => tick.presence > 0.05);
  assert.ok(years.length >= 2, `${from} at ${width}: ${years.length} years named`);
  for (let index = 1; index < years.length; index++) assert.ok(at(years[index].time) - at(years[index - 1].time) >= 27, `${from} at ${width}: ${years[index - 1].label} and ${years[index].label} do not meet`);
}
const months = rangeTicks(Date.UTC(2025, 11, 10), Date.UTC(2026, 11, 10));
assert.equal(months[0].label, '2026');
assert.ok(months.some(tick => tick.label === 'Jun') && months.every(tick => tick.time <= Date.UTC(2026, 11, 10)));
const days = rangeTicks(Date.UTC(2026, 10, 20), Date.UTC(2026, 11, 12));
assert.ok(days.length >= 3 && days.length <= 12, `a readable number of day marks (${days.length})`);
assert.ok(days.some(tick => tick.label === '1 Dec' && tick.major));
assert.ok([...months, ...days].every(tick => tick.presence === 1), 'these spans sit outside every fade');

// A zoom never swaps one set of marks for another in one step: from seven years down to ten days in 1 % steps, every
// mark inside both windows changes its presence by a small amount, and no mark lies outside its window.
const end = Date.UTC(2026, 11, 22);
let before: Map<string, number> | null = null, beforeFrom = 0, steps = 0, fading = 0;
for (let span = 2700; span > 10; span *= 0.99, steps++) {
  const from = end - span * DAY, ticks = rangeTicks(from, end);
  assert.ok(ticks.every(tick => tick.time > from && tick.time <= end && tick.presence > 0 && tick.presence <= 1));
  const now = new Map<string, number>(ticks.map(tick => [`${tick.time}:${tick.label}`, tick.presence]));
  if (before) {
    const inside = Math.max(from, beforeFrom);
    for (const key of new Set([...now.keys(), ...before.keys()])) {
      if (Number(key.split(':')[0]) <= inside) continue;
      const change = Math.abs((now.get(key) ?? 0) - (before.get(key) ?? 0));
      assert.ok(change <= 0.12, `${key} changed by ${change.toFixed(2)} at a ${span.toFixed(0)}-day span`);
    }
  }
  fading += ticks.some(tick => tick.presence < 1) ? 1 : 0;
  before = now; beforeFrom = from;
}
assert.ok(steps > 400 && fading > 40, `the fades are reached during the zoom (${fading} of ${steps} steps)`);
// While the day marks come in, the first of a month is named both ways, and the two names share its presence.
const crossing = rangeTicks(end - 64 * DAY, end).filter(tick => tick.time === Date.UTC(2026, 11, 1));
assert.deepEqual(crossing.map(tick => tick.label).sort(), ['1 Dec', 'Dec']);
assert.ok(Math.abs(crossing.reduce((sum, tick) => sum + tick.presence, 0) - 1) < 1e-9);

assert.equal(sizeText(820), '820 B');
assert.equal(sizeText(4710), '4.6 KB');
assert.equal(sizeText(41_000), '40 KB');
assert.equal(sizeText(1_300_000), '1.2 MB');

assert.equal(nearestPoint(points, Date.UTC(2026, 11, 6, 13)), 4, 'nearer the 7 Dec capture than the 6 Dec one');
assert.equal(nearestPoint(points, 0), 0);
assert.equal(nearestPoint(points, Date.UTC(2030, 0, 1)), points.length - 1);
assert.equal(nearestPoint([], 5), -1);

console.log('historyTimeline: ok');
