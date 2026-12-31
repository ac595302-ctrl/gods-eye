import assert from 'node:assert/strict';
import { closeNumbers, readWatchCsv, sortWatch, startLayout, validWatchLayouts, watchCsv, watchRow } from '../src/features/stock-desk/shared/watchlistTable';

// Columns, order and CSV of a watchlist (20 Dec 2026). Expected numbers worked out by hand.
const day = 86400, start = Date.UTC(2025, 11, 29) / 1000;
// 260 closes of 100, then 110: the last close is 10% above every earlier one.
const flat = [...Array.from({ length: 260 }, (_x, index) => ({ time: start + index * day, close: 100 })), { time: start + 260 * day, close: 110 }];
const numbers = closeNumbers(flat);
for (const id of ['days5', 'days21', 'days63', 'days126', 'days252', 'ytd', 'aboveLow'] as const) assert.equal(numbers[id]!.toFixed(6), '10.000000', id);
assert.equal(numbers.belowHigh, 0, 'the last close is the highest');
assert.deepEqual(Object.keys(closeNumbers(flat.slice(-7))), ['days5'], 'seven closes give one week and nothing longer; no close of the year before');
assert.deepEqual(closeNumbers([]), {});
// 200 is the high, 50 the low, 100 the last: 50% below the high, 100% above the low.
const wide = [...Array.from({ length: 250 }, (_x, index) => ({ time: start + index * day, close: 80 })), { time: start + 250 * day, close: 200 }, { time: start + 251 * day, close: 50 }, { time: start + 252 * day, close: 100 }];
assert.deepEqual([closeNumbers(wide).belowHigh, closeNumbers(wide).aboveLow], [50, 100]);

const rows = [watchRow('BBB', { name: 'Beta', c: 10, dp: -1, v: 5 }), watchRow('CCC', undefined), watchRow('AAA', { name: 'Alpha', c: 20, dp: 2, v: NaN })];
const order = (...args: Parameters<typeof sortWatch> extends [any, ...infer Rest] ? Rest : never) => sortWatch(rows, ...args).map((row) => row.symbol).join(' ');
assert.equal(order('added', 'asc'), 'BBB CCC AAA'); assert.equal(order('symbol', 'asc'), 'AAA BBB CCC'); assert.equal(order('today', 'desc'), 'AAA BBB CCC'); assert.equal(order('today', 'asc'), 'BBB AAA CCC', 'a row without the number stands last in both directions');
assert.equal(order('name', 'desc'), 'BBB AAA CCC'); assert.equal(order('volume', 'desc'), 'BBB CCC AAA');

assert.deepEqual(validWatchLayouts([startLayout(''), { list: 'Tech', columns: ['days5', 'volume'], sortBy: 'days5', sortDir: 'desc' }])?.length, 2);
for (const bad of [[{ ...startLayout(''), columns: ['nope'] }], [startLayout('a'), startLayout('a')], [{ ...startLayout(''), sortBy: 'x' }], {}, [null]]) assert.equal(validWatchLayouts(bad), null);

assert.equal(watchCsv('General', rows.slice(0, 2), { quoteFor: symbol => ({ source: symbol + ' Exchange', quality: 'stale', knownTime: '2026-12-20T08:00:00.000Z' }), closes: 'Daily closes', exportedAt: '2026-12-20T10:00:00.000Z' }).split('\r\n').slice(1, 3).join('\n'),
  'General,BBB,Beta,10,-1,5,,,,,,,,,,,,,BBB Exchange,,Personal use only; not for redistribution,2026-12-20T08:00:00.000Z,stale,,2026-12-20T10:00:00.000Z\nGeneral,CCC,,,,,,,,,,,,,,,,,,,Personal use only; not for redistribution,,unavailable,,2026-12-20T10:00:00.000Z');
// The file that the desk writes is read back.
assert.deepEqual(readWatchCsv(watchCsv('General', rows, { quoteFor: () => null, closes: '', exportedAt: '' })), { symbols: ['BBB', 'CCC', 'AAA'], unread: [] });
assert.deepEqual(readWatchCsv('Account,1234\nName,Ticker,Shares\n"Alphabet, Class A",googl,5\nBerkshire,BRK.B,1\nCash,**,100\nAgain,GOOGL,1'), { symbols: ['GOOGL', 'BRK.B'], unread: ['**'] });
assert.deepEqual(readWatchCsv('aapl\nmsft, nvda\n12'), { symbols: ['AAPL', 'MSFT', 'NVDA'], unread: ['12'] });
assert.ok('error' in readWatchCsv('Symbol,Name\n,x') && 'error' in readWatchCsv(''));
console.log('Watchlist: changes from closes, order with missing values last, layouts and CSV both ways.');
