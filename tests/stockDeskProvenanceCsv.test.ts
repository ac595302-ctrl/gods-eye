import assert from 'node:assert/strict';
import { csvField, provenanceCsv, refusalNotice } from '../src/features/stock-desk/shared/provenanceCsv';
import { fxReferenceCsv, yieldCurveCsv } from '../src/features/stock-desk/ui/lib/macroExport';

// CSV with the five provenance fields on every row (§3.2, §4 #18). SYNTHETIC values; expected text written out here.
assert.equal(csvField('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`, 'a formula is neutralised and quotes doubled');
assert.equal(csvField(-0.25), '-0.25', 'numbers stay numbers, negative ones included');
assert.equal(csvField('-1 day'), "'-1 day", 'text that starts like a formula is neutralised');
assert.equal(csvField(undefined), '');

const personal = { label: 'Personal use only; not for redistribution', exportable: false };
const open = { label: 'Public domain', exportable: true };
const mixed = provenanceCsv(['symbol', 'price'], [
  { values: ['NWND', 151.8], source: 'Exchange last sale', licence: personal, delay: 'Real-time', eventTime: '2026-11-24T15:00:00Z', knownTime: '2026-11-24T15:00:01Z' },
  { values: ['NWND', 151.7], source: 'Exchange last sale', licence: personal, delay: 'Real-time', eventTime: '2026-11-24T15:01:00Z', knownTime: '2026-11-24T15:01:01Z' },
  { values: ['KSTL', 42], source: 'Agency release', licence: open, delay: 'Daily', eventTime: '2026-11-21', knownTime: '2026-11-24T15:00:00Z' },
]);
assert.equal(mixed.csv, 'symbol,price,source,licence,delay,event_time,known_time\r\nKSTL,42,Agency release,Public domain,Daily,2026-11-21,2026-11-24T15:00:00Z\r\n');
assert.equal(mixed.written, 1);
assert.deepEqual(mixed.refused, [{ source: 'Exchange last sale', licence: 'Personal use only; not for redistribution', rows: 2 }]);
assert.equal(refusalNotice(mixed.refused), 'Not exported: 2 rows from Exchange last sale (Personal use only; not for redistribution).');
assert.throws(() => provenanceCsv(['a', 'b'], [{ values: ['only one'], source: 's', licence: open, delay: '', eventTime: '', knownTime: '' }]), /1 values for 2 columns/);

const curve = { curves: [{ label: 'Latest', date: '2026-11-20', points: [{ tenor: '1M', years: 1 / 12, value: 4.19 }, { tenor: '10Y', years: 10, value: 4.92 }] },
  { label: 'One year earlier', date: '2025-11-20', points: [{ tenor: '10Y', years: 10, value: 4.71 }] }],
  spreads: [], source: 'Federal Reserve H.15 via FRED', sourceUrl: 'https://fred.stlouisfed.org/series/DGS10', note: '', retrievedAt: '2026-11-24T16:30:00Z' };
const curveFile = yieldCurveCsv(curve);
assert.equal(curveFile.written, 3);
assert.equal(curveFile.csv.split('\r\n')[0], 'curve,observation_date,maturity,maturity_years,yield_percent,source,licence,delay,event_time,known_time');
// The same licence and delay words as the curve's provenance chip.
assert.equal(curveFile.csv.split('\r\n')[2], 'Latest,2026-11-20,10Y,10,4.92,Federal Reserve H.15 via FRED,Public domain (US government work),"Published once a business day, for the previous day",2026-11-20,2026-11-24T16:30:00Z');
assert.equal(yieldCurveCsv({ ...curve, licence: 'personal-use' }).written, 0, 'a personal-use curve is refused, not written');

const fx = { date: '2026-11-24', previousDate: '2026-11-23', currencies: ['USD', 'EUR', 'JPY'], perUsd: { USD: 1, EUR: 0.9122, JPY: 159.07 }, previousPerUsd: { USD: 1, EUR: 0.9142, JPY: 159.07 },
  source: 'European Central Bank reference rates via Frankfurter', licence: 'ECB public reference rates', note: '', retrievedAt: '2026-11-24T16:30:00Z' };
const fxFile = fxReferenceCsv(fx);
assert.equal(fxFile.written, 4, 'two currencies on two days; the dollar against itself is not a rate');
assert.deepEqual(fxFile.csv.split('\r\n').slice(1, 5).map((line) => line.split(',').slice(0, 3).join(',')),
  ['2026-11-24,EUR,0.9122', '2026-11-24,JPY,159.07', '2026-11-23,EUR,0.9142', '2026-11-23,JPY,159.07']);
assert.ok(fxFile.csv.includes(',ECB public reference rates,'));
console.log('Provenance CSV: five fields on every row, licence-blocked rows refused with a reason, formulas neutralised; Treasury and ECB exports.');
