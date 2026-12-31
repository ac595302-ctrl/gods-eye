import assert from 'node:assert/strict';
import { callDays, callMonths, datesFrom, figureParts } from '../src/features/stock-desk/ui/lib/callRooms';

// The marked figures of a transcript (drawing of 20 Dec 2026): amounts and percentages, with the text unchanged.
const line = 'Revenue was $4.12 billion, up 8%, and we bought 3 companies for $1,250 each; margin rose 2.5 percent.';
assert.equal(figureParts(line).map((part) => part.text).join(''), line);
assert.deepEqual(figureParts(line).filter((part) => part.figure).map((part) => part.text), ['$4.12 billion', '8%', '$1,250', '2.5 percent']);
assert.deepEqual(figureParts('Thank you.'), [{ text: 'Thank you.', figure: false }]);

// The week starts today; weekend days show only when a call is on them; an opened older call keeps its day.
const call = (symbol: string, isoDate: string) => ({ symbol, name: symbol, date: isoDate, isoDate });
assert.deepEqual(callDays([call('A', '2026-12-22'), call('B', '2026-12-22'), call('C', '2026-12-26')], '2026-12-20'),
  [{ day: '2026-12-21', count: 0 }, { day: '2026-12-22', count: 2 }, { day: '2026-12-23', count: 0 }, { day: '2026-12-24', count: 0 }, { day: '2026-12-25', count: 0 }, { day: '2026-12-26', count: 1 }]);
assert.deepEqual(callDays([], '2026-12-23', '2026-12-01').map((entry) => entry.day), ['2026-12-01', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-28', '2026-12-29']);
const inYear = (month: number) => new Date(2026, month, 20);
assert.deepEqual(callMonths(callDays([call('A', '2026-12-31'), call('B', '2027-01-04')], '2026-12-29'), inYear(11)).map((month) => [month.name, month.days.map((entry) => entry.day.slice(8))]),
  [['December', ['29', '30', '31']], ['January 2027', ['01', '04']]], 'each day stands under its month, and another year is said');
assert.equal(callMonths([], inYear(11)).length, 0);
// The label names the source that the rows have (20 Dec 2026: it said Nasdaq for dates from Yahoo Finance).
assert.equal(datesFrom([{ ...call('A', '2026-12-22'), source: 'Yahoo Finance' }, { ...call('B', '2026-12-22'), source: 'Yahoo Finance' }]), 'Results dates from Yahoo Finance');
assert.equal(datesFrom([{ ...call('A', '2026-12-22'), source: 'Yahoo Finance' }, { ...call('B', '2026-12-22'), source: 'Nasdaq earnings calendar' }]), 'Results dates from Nasdaq and Yahoo Finance');
assert.equal(datesFrom([call('A', '2026-12-22')]), '', 'no source is made up');
console.log('Calls: figures are marked without a change to the words, and the week shows every day with its count.');
