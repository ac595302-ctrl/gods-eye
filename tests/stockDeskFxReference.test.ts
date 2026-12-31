import assert from 'node:assert/strict';
import { fxCross, fxSnapshotFromSeries } from '../src/features/stock-desk/shared/fxReference';

// FX reference rates (adaptation plan §4 #15), SYNTHETIC series shaped like Frankfurter's time series response.
const near = (actual: number | undefined, expected: number, label: string) => assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `${label}: ${actual} ≠ ${expected}`);
const snapshot = fxSnapshotFromSeries({ base: 'USD', rates: {
  '2026-11-20': { EUR: 0.9, GBP: 0.75, JPY: 150 },
  '2026-11-24': { EUR: 0.92, GBP: 0.76, JPY: 159, CHF: 'n/a' },
  '2026-11-23': { EUR: 0.91, GBP: 0.8, JPY: 155 },
} }, '2026-11-24T16:30:00Z');
assert.deepEqual([snapshot.date, snapshot.previousDate, snapshot.currencies], ['2026-11-24', '2026-11-23', ['USD', 'EUR', 'GBP', 'JPY']], 'latest two published days; an unreadable rate is left out');
// EUR per GBP = 0.92 / 0.76; yesterday 0.91 / 0.8. Change = (0.92/0.76) / (0.91/0.8) − 1.
const eurPerGbp = fxCross(snapshot, 'GBP', 'EUR');
near(eurPerGbp.rate, 0.92 / 0.76, 'EUR per GBP');
near(eurPerGbp.changePct, ((0.92 / 0.76) / (0.91 / 0.8) - 1) * 100, 'EUR per GBP change');
near(fxCross(snapshot, 'USD', 'JPY').rate, 159, 'JPY per USD is the published rate');
near(fxCross(snapshot, 'JPY', 'USD').rate, 1 / 159, 'USD per JPY is its inverse');
assert.equal(fxCross(snapshot, 'USD', 'CHF').rate, undefined, 'a missing currency stays missing');
assert.throws(() => fxSnapshotFromSeries({ rates: {} }), /no published day/);
assert.throws(() => fxSnapshotFromSeries({ rates: { '2026-11-24': { EUR: 0.9 } } }), /too few currencies/);
console.log('FX reference: latest two published days, crosses and daily change worked by hand, missing rates stay missing.');
