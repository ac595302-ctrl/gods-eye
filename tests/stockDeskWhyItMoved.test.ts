import assert from 'node:assert/strict';
import { measuredFacts, reportedDays } from '../src/features/stock-desk/ui/lib/whyItMoved';

// "Why it moved" (20 Dec 2026): reports by day beside that day's own move, and facts from the closes. SYNTHETIC values;
// the expected figures are worked out in the comments.
const close = (day: string, value: number) => ({ time: Date.parse(`${day}T14:30:00Z`) / 1000, close: value });
const closes = [close('2026-12-14', 100), close('2026-12-15', 96), close('2026-12-16', 96.48), close('2026-12-17', 96.48), close('2026-12-18', 99.3744)];
// Moves: 15th −4.0%, 16th +0.5%, 17th 0%, 18th +3.0%.
const news = (date: string, label: string, publisher: string, objectId: string) => ({ date, kind: 'news' as const, label, detail: `${publisher ? publisher + ' · ' : ''}named in text`, objectId, url: `https://wire.test/${objectId}` });
const markers = [
  news('2026-12-16', 'A quiet session', 'Wire', 'a1'), news('2026-12-17', 'A supplier speaks', 'Wire', 'a2'),
  news('2026-12-15', 'Shares fall after a forecast', 'Wire', 'a3'), news('2026-12-15', 'Forecast cut', 'Courier', 'a4'), news('2026-12-15', 'Forecast cut again', 'Courier', 'a5'), news('2026-12-15', 'An unsigned note', '', 'a6'),
  { date: '2026-12-15', kind: 'earnings' as const, label: 'Results for the third quarter', detail: 'Accepted 4:05 PM', objectId: 'e1' },
  news('2026-12-19', 'Weekend look-ahead', 'Courier', 'a7'), { ...news('not a date', 'Broken', 'Wire', 'a8') },
];
const days = reportedDays(markers, closes, 3);
assert.deepEqual(days.map((day) => day.date), ['2026-12-19', '2026-12-16', '2026-12-15'], 'the newest day, then the days with the largest moves, newest first');
assert.equal(days[0].move, null, 'no session on a Saturday: no move is shown');
const fall = days[2];
assert.equal(fall.move?.toFixed(2), '-4.00'); assert.equal(fall.title, 'Results for the third quarter', 'a filing leads the day');
assert.deepEqual(fall.publishers, ['Wire', 'Courier'], 'each publisher once; an article with no publisher names none');
assert.equal(fall.items.length, 5);
assert.deepEqual(reportedDays([], closes), []);
assert.equal(reportedDays([news('2026-12-14', 'First day', 'Wire', 'b1')], closes)[0].move, null, 'the first close has nothing before it');
const identity = { objectId: 'edition-object', canonicalArticleId: 'article', canonicalRevisionId: 'edition', sourceId: 'source' };
assert.deepEqual(reportedDays([{ ...news('2026-12-14', 'Current edition', 'Wire', identity.objectId), memory: identity }], closes)[0].items[0].memory, identity);

// Facts. 60 closes of 100, then 98: the 50-day average is (49 × 100 + 98) / 50 = 99.96, so 98 is 1.96% below it.
const daily = (values: number[]) => values.map((value, index) => ({ time: Date.parse('2026-01-01T14:30:00Z') / 1000 + index * 86_400, close: value }));
const flat = daily([...Array(60).fill(100), 98]);
assert.deepEqual(measuredFacts('NWND', flat).map((fact) => fact.text), ['NWND is 2.0% below its 50-day average.', "The last session's fall of 2.0% is the largest move in the 60 sessions kept here."]);
assert.deepEqual(measuredFacts('NWND', daily([100, 101, 102])).map((fact) => fact.id), [], 'too little history: nothing is said');
assert.deepEqual(measuredFacts('NWND', []), []);
// A 5% rise 25 sessions earlier is the last move at least as large as today's 2% rise.
const steps = [...Array(40).fill(100), ...Array(24).fill(105), 105 * 1.02];
assert.equal(measuredFacts('NWND', daily(steps)).find((fact) => fact.id === 'move')?.text, "The last session's rise of 2.0% is the largest move in 24 sessions.");
// A year of closes: highest 120, last 108 → 10% below.
const year = daily([...Array(200).fill(100), 120, ...Array(165).fill(108)]);
assert.equal(measuredFacts('NWND', year).find((fact) => fact.id === 'high')?.text, 'NWND is 10.0% below its highest close of the year.');
assert.equal(measuredFacts('NWND', flat).some((fact) => fact.id === 'high'), false, 'less than a year of closes: no yearly high');
console.log('Why it moved: reports by day beside the measured move, publishers counted once, facts only with enough closes.');
