import assert from 'node:assert/strict';
import { parseFredCsv } from '../src/features/stock-desk/server/alternative-data/publicContext';
import { curveRowsFromSeries, yieldCurveSnapshot } from '../src/features/stock-desk/server/alternative-data/yieldCurve';

// SYNTHETIC single-series FRED CSVs (one per maturity, as FRED serves them); expected values written out here.
const ids = ['DGS1MO', 'DGS3MO', 'DGS6MO', 'DGS1', 'DGS2', 'DGS5', 'DGS10', 'DGS30'];
const days = ['2025-11-20', '2026-10-20', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-23'];
const values: Record<string, string[]> = {
  DGS1MO: ['4.40', '4.10', '4.00', '3.98', '3.97', '.'], DGS3MO: ['4.35', '4.05', '3.98', '3.96', '', '.'], DGS6MO: ['4.20', '3.95', '3.90', '3.88', '3.87', '.'],
  DGS1: ['4.00', '3.80', '3.75', '3.74', '3.73', '.'], DGS2: ['3.80', '3.60', '3.55', '3.52', '3.51', '.'], DGS5: ['3.90', '3.70', '3.66', '3.64', '3.63', '.'],
  DGS10: ['4.20', '4.05', '4.07', '4.04', '4.03', '.'], DGS30: ['4.70', '4.60', '4.62', '4.60', '4.59', '.'],
};
const series = Object.fromEntries(ids.map((id) => [id, parseFredCsv(['observation_date,' + id, ...days.map((day, index) => `${day},${values[id][index]}`)].join('\n'), id, 420)]));
assert.deepEqual(series.DGS3MO.map((point) => point.date), ['2025-11-20', '2026-10-20', '2026-11-19', '2026-11-20'], 'empty and "." values never become zero');
const rows = curveRowsFromSeries(series);
assert.deepEqual(rows.map((entry) => entry.date), ['2025-11-20', '2026-10-20', '2026-11-19', '2026-11-20'], 'a date missing one maturity is not a complete curve');
const curve = yieldCurveSnapshot(rows);
assert.deepEqual(curve.curves.map((entry) => [entry.label, entry.date]), [['Latest', '2026-11-20'], ['One month earlier', '2026-10-20'], ['One year earlier', '2025-11-20']]);
assert.deepEqual(curve.curves[0].points.map((point) => point.tenor), ['1M', '3M', '6M', '1Y', '2Y', '5Y', '10Y', '30Y']);
assert.deepEqual(curve.spreads, [{ id: '10y2y', label: '10Y − 2Y', value: 0.52, inverted: false }, { id: '10y3m', label: '10Y − 3M', value: 0.08, inverted: false }]);
const inverted = yieldCurveSnapshot([{ date: '2023-07-03', points: rows[0].points.map((point) => ({ ...point, value: point.tenor === '10Y' ? 3.86 : point.tenor === '2Y' ? 4.94 : point.value })) }]);
assert.deepEqual(inverted.spreads[0], { id: '10y2y', label: '10Y − 2Y', value: -1.08, inverted: true });
assert.deepEqual(inverted.curves.map((entry) => entry.label), ['Latest'], 'no comparison is invented when no earlier curve exists');
assert.throws(() => curveRowsFromSeries({ ...series, DGS30: [] }), /every Treasury maturity/);
console.log('Yield curve: one FRED series per maturity, complete curves only, nearest month and year comparisons, spreads with inversion, nothing invented.');
