import assert from 'node:assert/strict';
import { axisPlace, axisRange, columnText, placeLabels, readColumns, screenCsv, START_COLUMNS } from '../src/features/stock-desk/shared/screenTable';

// The columns, the CSV file and the picture of a screen (20 Dec 2026). Expected text and places written by hand.
assert.deepEqual(readColumns(undefined), START_COLUMNS); assert.deepEqual(readColumns(['happiness']), START_COLUMNS);
assert.deepEqual(readColumns(['marketCap', 'pe', 'pe', 'nope', 'sector']), ['marketCap', 'pe', 'sector'], 'order kept, unknown and repeated ones left out');
assert.deepEqual([columnText('pe', 14.66), columnText('dividendYield', 3.61), columnText('change', 1.953), columnText('change', -0.4), columnText('marketCap', 2.14e12), columnText('volume', 1_250_000), columnText('relativeVolume', 1.48), columnText('price', 0.1234), columnText('price', 1200.5), columnText('vs50', 2), columnText('score', 61.7), columnText('pe', undefined)],
  ['14.7', '3.6%', '+1.95%', '−0.40%', '$2.14T', '1.25M', '1.5×', '$0.1234', '$1,200.50', '+2.0%', '62', '—']);

const csv = screenCsv([{ symbol: 'AAA', name: 'Alpha, "A" Company', numbers: { price: 50.25, pe: 10 }, sector: 'Energy' }, { symbol: 'BBB', name: '=SUM(A1)', numbers: { price: 3 } }], ['price', 'pe', 'dividendYield', 'sector'], { source: 'Public source', readAt: '2026-12-20T10:00:00.000Z', rules: 'P/E below 15, Energy' });
assert.equal(csv, 'symbol,name,price_usd,p_e,dividend_percent,sector,rules,source,licence,read_at\r\n'
  + 'AAA,"Alpha, ""A"" Company",50.25,10,,Energy,"P/E below 15, Energy",Public source,Personal use only; not for redistribution,2026-12-20T10:00:00.000Z\r\n'
  + "BBB,'=SUM(A1),3,,,,\"P/E below 15, Energy\",Public source,Personal use only; not for redistribution,2026-12-20T10:00:00.000Z\r\n", 'a missing value is an empty cell and a name never runs as a formula');

assert.ok(screenCsv([{symbol:'RAW', name:'Unrounded', numbers:{price:1.0012345678901233}}], ['price'],
  {source:'Fixture',readAt:'2026-12-20T10:00:00.000Z',rules:'All'}).includes(',1.0012345678901233,'));
// Every match is on the picture; one company at 400 does not press the others into a corner.
const many = Array.from({ length: 30 }, (_item, index) => 10 + index * 0.5), range = axisRange('pe', [...many, 400], [12, 14], { max: 15 });
// 400 is left outside. The limit is 15, so the picture ends at 15 + 60% of 15 = 24; 8% of the span (14) is added at each end.
assert.deepEqual([range.min.toFixed(2), range.max.toFixed(2)], ['8.88', '25.12']); assert.deepEqual(range.ticks, [10, 15, 20, 25]);
assert.ok(axisRange('pe', [10, 11, 12], [300]).max > 300, 'one of a few matches is inside');
// With a limit of 15 and the lowest match at 4, the picture goes on to 15 + 11 = 26, and 8% of 22 more; a start that close to zero is zero.
const limited = axisRange('pe', [4, 8, 12, 30, 45, 60, 90], [4, 8, 12], { max: 15 }); assert.deepEqual([limited.min.toFixed(2), limited.max.toFixed(2)], ['0.00', '27.76']);
// Ten matches near 3% and one at 17%: the one is not allowed to flatten the ten.
assert.ok(axisRange('dividendYield', [0, 1], [2, 2.2, 2.4, 2.6, 2.8, 3, 3.2, 3.4, 3.6, 5.2, 17], { min: 2 }).max < 7);
const money = axisRange('marketCap', [1e9, 1e12], [1e10]); assert.equal(money.log, true); assert.deepEqual(money.ticks, [1e9, 1e10, 1e11, 1e12]);
assert.equal(axisPlace(5, { min: 0, max: 20, log: false, ticks: [] }), 0.25); assert.equal(axisPlace(1e10, { min: 1e9, max: 1e11, log: true, ticks: [] }), 0.5);
assert.deepEqual(axisRange('pe', [], []).ticks, []);

// Names never lie on a circle or on each other.
const labels = placeLabels([{ x: 50, y: 50, r: 10, width: 30 }, { x: 80, y: 50, r: 10, width: 30 }, { x: 50, y: 50, r: 10, width: 30 }], { width: 200, height: 100 });
assert.deepEqual(labels[0], { x: 4, y: 43, w: 30, h: 14 }, 'the right side holds a circle, so the name goes left'); assert.deepEqual(labels[1], { x: 96, y: 43, w: 30, h: 14 });
assert.equal(placeLabels([{ x: 10, y: 10, r: 10, width: 300 }], { width: 100, height: 100 })[0], null, 'no free place, no name');
console.log('Screen table: columns, CSV with source and licence, axis ranges and name places.');
