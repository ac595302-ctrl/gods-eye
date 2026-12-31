import assert from 'node:assert/strict';
import { WatchedEarningsReader, earningsRow, watchedSymbols, WATCHED_EARNINGS_LIMIT } from '../src/features/stock-desk/server/watchedEarnings';

const now = new Date('2026-12-07T15:00:00Z');
assert.deepEqual(watchedSymbols(' xom, CVX ,xom,,bad symbol!,^GSPC,BRK.B'), ['XOM', 'CVX', '^GSPC', 'BRK.B']);
assert.deepEqual(watchedSymbols(undefined), []);
assert.equal(watchedSymbols(Array.from({ length: 40 }, (_, index) => 'S' + index).join(',')).length, WATCHED_EARNINGS_LIMIT);

// One set date, an EPS forecast in either provider shape, the company's name.
assert.deepEqual(earningsRow('XOM', { price: { shortName: 'Exxon Mobil Corporation' }, calendarEvents: { earnings: { earningsDate: [new Date('2027-01-30T12:00:00Z')], earningsAverage: 1.62 } } }, now),
  { symbol: 'XOM', name: 'Exxon Mobil Corporation', isoDate: '2027-01-30', estimated: false, epsForecast: 1.62, source: 'Yahoo Finance company calendar', retrievedAt: now.toISOString() });
// A range is an estimate and keeps both ends; a stated estimate flag is an estimate too.
const range = earningsRow('CVX', { price: { longName: 'Chevron' }, calendarEvents: { earnings: { earningsDate: ['2027-02-05T00:00:00Z', '2027-01-29T00:00:00Z'], earningsAverage: { raw: 2.1, fmt: '2.10' } } } }, now)!;
assert.equal(range.isoDate, '2027-01-29'); assert.equal(range.endIsoDate, '2027-02-05'); assert.equal(range.estimated, true); assert.equal(range.epsForecast, 2.1); assert.equal(range.name, 'Chevron');
assert.equal(earningsRow('AAA', { calendarEvents: { earnings: { earningsDate: ['2027-03-01'], isEarningsDateEstimate: true } } }, now)!.estimated, true);
assert.equal(earningsRow('AAA', { calendarEvents: { earnings: { earningsDate: ['2027-03-01'] } } }, now)!.name, 'AAA', 'no name: the symbol, not an invented one');
assert.equal(earningsRow('AAA', { calendarEvents: { earnings: { earningsDate: ['2027-03-01'] } } }, now)!.epsForecast, undefined, 'no forecast stays missing');
// A past date, no date and junk are "no date", never today's date.
assert.equal(earningsRow('OLD', { calendarEvents: { earnings: { earningsDate: ['2026-10-30'] } } }, now), null);
assert.equal(earningsRow('NONE', { calendarEvents: {} }, now), null);
assert.equal(earningsRow('JUNK', { calendarEvents: { earnings: { earningsDate: ['not a date', null] } } }, now), null);
assert.equal(earningsRow('TODAY', { calendarEvents: { earnings: { earningsDate: ['2026-12-07T21:00:00Z'] } } }, now)!.isoDate, '2026-12-07');

// Reader: sorted by date, gaps reported, two reads at a time, six-hour reuse, Refresh reads again, all-fail refuses.
const summaries: Record<string, unknown> = {
  XOM: { calendarEvents: { earnings: { earningsDate: ['2027-01-30'] } } },
  CVX: { calendarEvents: { earnings: { earningsDate: ['2027-01-29'] } } },
  OLD: { calendarEvents: { earnings: { earningsDate: ['2026-01-01'] } } },
};
let reads = 0, running = 0, most = 0, clock = now.getTime();
const reader = new WatchedEarningsReader(async symbol => {
  reads++; running++; most = Math.max(most, running);
  await new Promise(resolve => setTimeout(resolve, 5));
  running--;
  if (symbol === 'DOWN') throw Error('HTTP 500');
  return summaries[symbol] ?? {};
}, { now: () => new Date(clock) });
const signal = new AbortController().signal;
const first = await reader.read(['XOM', 'CVX', 'OLD', 'DOWN', 'NEW'], signal);
assert.deepEqual(first.rows.map(row => row.symbol), ['CVX', 'XOM']);
assert.deepEqual(first.noDate, ['OLD', 'NEW']); assert.deepEqual(first.unavailable, ['DOWN']);
assert.equal(reads, 5); assert.equal(most, 2, 'two provider reads at a time');
await reader.read(['XOM', 'CVX', 'OLD', 'NEW'], signal);
assert.equal(reads, 5, 'kept dates are reused within six hours');
await reader.read(['XOM'], signal, true);
assert.equal(reads, 6, 'Refresh reads again');
clock += 6 * 3600_000 + 1;
await reader.read(['CVX'], signal);
assert.equal(reads, 7, 'a date older than six hours is read again');
await reader.read(['DOWN'], signal).then(() => assert.fail('all reads failed'), error => assert.match(error.message, /unavailable/));
const stopped = new AbortController(); stopped.abort();
await assert.rejects(reader.read(['ZZZ'], stopped.signal));
console.log('Watched earnings: each company\'s own provider date, estimates marked, gaps named, bounded and reused reads.');

const forecastAsOf=new Date('2026-12-20T18:00:00Z');
const forecast={calendarEvents:{earnings:{earningsDate:['2027-01-13'],earningsAverage:.12791,currency:'EUR'}},price:{symbol:'ABC',currency:'USD'}};
assert.equal(earningsRow('ABC',forecast,forecastAsOf)?.epsCurrency,'EUR');
assert.equal(earningsRow('XYZ',forecast,forecastAsOf),null);
