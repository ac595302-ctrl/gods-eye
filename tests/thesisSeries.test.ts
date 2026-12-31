import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Benchmark gap 8 (7 Dec 2026): a thesis imports a data series from Stock Desk's price read or from two columns of an
// Analytics table. The series keeps its source and unit, never guesses a unit, keeps missing values missing, refuses
// unreadable rows with their row number, and a later refresh only adds newer values. Expected values are written out by
// hand from the synthetic inputs below.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-thesis-series-')); process.env.GODS_EYE_DATA_DIR = folder;
const { getIntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');
const { InvestigationRecords } = await import('../src/features/investigations/server/investigationRecords');
const { readThesisSeries, seriesDay, seriesId, seriesNumber, tablePoints } = await import('../src/features/investigations/server/thesisSeries');
const { computeCalc, thesisBrief } = await import('../src/shared/investigationThesis');

const rejects = async (work: Promise<unknown>, pattern: RegExp, status?: number) => {
  await assert.rejects(work, (error: Error & { statusCode?: number }) => { assert.match(error.message, pattern); if (status) assert.equal(error.statusCode, status); return true; });
};

// Dates: ISO days, slashes, ISO times (their UTC day) and months (their last day). Ambiguous day/month forms are not read.
assert.equal(seriesDay('2024-03-31'), '2024-03-31'); assert.equal(seriesDay('2024/03/31'), '2024-03-31');
assert.equal(seriesDay('2024-03-31T22:30:00-05:00'), '2024-04-01'); assert.equal(seriesDay('2024-02'), '2024-02-29');
for (const bad of ['03/04/2024', '2024-02-30', '31 March 2024', '2024', '']) assert.equal(seriesDay(bad), null, bad);
// Numbers: plain or with thousands commas. Empty is missing; a unit in the cell is not read.
assert.equal(seriesNumber('1,234.5'), 1234.5); assert.equal(seriesNumber('-0.25'), -0.25); assert.equal(seriesNumber('2e3'), 2000);
assert.equal(seriesNumber('  '), null);
for (const bad of ['5%', '$3', '1,23', 'n/a', 'Infinity']) assert.equal(seriesNumber(bad), undefined, bad);
assert.equal(seriesId('Brent spot ($/bbl)', new Set()), 'brent-spot-bbl'); assert.equal(seriesId('Brent spot', new Set(['brent-spot'])), 'brent-spot-2');

// Table columns: sorted by date, missing values left out and counted, rows numbered as a spreadsheet shows them.
const headers = ['Week', 'Stocks (Bcf)', 'Note'];
assert.deepEqual(tablePoints(headers, [['2024-01-12', '2,900', ''], ['2024-01-05', '3,100', ''], ['2024-01-19', '', 'late'], ['', '', '']], 'Week', 'Stocks (Bcf)'),
  { points: [['2024-01-05', 3100], ['2024-01-12', 2900]], missing: 1 });
assert.throws(() => tablePoints(headers, [['2024-01-05', '3100'], ['05/01/2024', '3000']], 'Week', 'Stocks (Bcf)'), /Row 3 has “05\/01\/2024”/);
assert.throws(() => tablePoints(headers, [['2024-01-05', '3100 Bcf']], 'Week', 'Stocks (Bcf)'), /Row 2 has “3100 Bcf”.*not a plain number/);
assert.throws(() => tablePoints(headers, [['2024-01-05', '1'], ['2024-01-05', '2']], 'Week', 'Stocks (Bcf)'), /Two rows give a value for 2024-01-05/);
assert.throws(() => tablePoints(headers, [], 'Week', 'Price'), /no column named “Price”/);

// Market: Stock Desk's daily closes, one per UTC trading day, in the provider's own unit.
const day = (iso: string) => Date.parse(iso + 'T14:30:00Z') / 1000;
const chartReads: Array<{ symbol: string; from: number; to: number; resolution: string }> = [];
let chartAnswer: Record<string, unknown> = { s: 'ok', source: 'Yahoo Finance daily price history', retrievedAt: '2026-12-01T12:00:00.000Z', currency: 'USD', instrumentType: 'EQUITY',
  t: [day('2026-11-26'), day('2026-11-27'), day('2026-11-30')], c: [101.5, 99.25, 103] };
const readers = {
  chart: async (input: { symbol: string; resolution: string; from: number; to: number }) => { chartReads.push(input); return chartAnswer as never; },
  analytics: {
    get(id: string) {
      if (id === tableId) return { id, name: 'weekly-storage.csv', sourceRevision: 'b'.repeat(64), format: 'csv' };
      if (id === pdfId) return { id, name: 'report.pdf', sourceRevision: 'c'.repeat(64), format: 'pdf' };
      throw Error('missing');
    },
    original(id: string) { return id === tableId ? { name: 'weekly-storage.csv', text: 'Week,Stocks (Bcf)\n2024-01-05,"3,100"\n2024-01-12,2900\n2024-01-19,\n' } : { name: 'report.pdf', mime: 'application/pdf', dataBase64: '' }; },
  },
};
const tableId = '11111111-1111-4111-8111-111111111111', pdfId = '22222222-2222-4222-8222-222222222222';
const now = new Date('2026-12-01T12:00:00Z');
const market = await readThesisSeries({ from: 'market', symbol: 'xom', years: 1 }, readers, now);
assert.equal(market.label, 'XOM daily close'); assert.equal(market.unit, 'USD'); assert.equal(market.availableAfterDays, 1);
assert.deepEqual(market.points, [['2026-11-26', 101.5], ['2026-11-27', 99.25], ['2026-11-30', 103]]);
assert.deepEqual(market.source.ref, { kind: 'market', symbol: 'XOM', retrievedAt: '2026-12-01T12:00:00.000Z' });
assert.equal(market.source.publisher, 'Yahoo Finance'); assert.equal(market.source.url, 'https://finance.yahoo.com/quote/XOM/history/');
assert.deepEqual(chartReads[0], { symbol: 'XOM', resolution: 'D', from: Math.floor(now.getTime() / 1000) - 366 * 86_400, to: Math.floor(now.getTime() / 1000) });
chartAnswer = { ...chartAnswer, currency: undefined, instrumentType: 'INDEX' };
assert.equal((await readThesisSeries({ from: 'market', symbol: '^GSPC' }, readers, now)).unit, 'index points');
chartAnswer = { ...chartAnswer, instrumentType: 'EQUITY' };
await rejects(readThesisSeries({ from: 'market', symbol: 'XOM' }, readers, now), /did not give the currency of XOM/, 422);
chartAnswer = { s: 'no_data', t: [], c: [] };
await rejects(readThesisSeries({ from: 'market', symbol: 'NOPE' }, readers, now), /no daily closes for NOPE/, 422);
await rejects(readThesisSeries({ from: 'market', symbol: 'XOM' }, { chart: async () => { throw Error('down'); } }, now), /price source is unavailable/, 502);

// Analytics: two columns of the retained table, the unit as stated.
const table = await readThesisSeries({ from: 'analytics', sourceId: tableId, dateColumn: 'Week', valueColumn: 'Stocks (Bcf)', unit: 'Bcf' }, readers, now);
assert.equal(table.label, 'Stocks (Bcf)'); assert.equal(table.unit, 'Bcf'); assert.equal(table.source.url, undefined);
assert.deepEqual(table.points, [['2024-01-05', 3100], ['2024-01-12', 2900]]);
assert.match(table.source.note!, /1 row has no value and is left out/);
assert.deepEqual(table.source.ref, { kind: 'analytics', sourceId: tableId, sourceRevision: 'b'.repeat(64), name: 'weekly-storage.csv', dateColumn: 'Week', valueColumn: 'Stocks (Bcf)' });
await rejects(readThesisSeries({ from: 'analytics', sourceId: pdfId, dateColumn: 'a', valueColumn: 'b', unit: 'x' }, readers, now), /not a CSV or TSV table/, 415);
await rejects(readThesisSeries({ from: 'analytics', sourceId: '33333333-3333-4333-8333-333333333333', dateColumn: 'a', valueColumn: 'b', unit: 'x' }, readers, now), /no longer retained/, 404);
await assert.rejects(readThesisSeries({ from: 'analytics', sourceId: tableId, dateColumn: 'Week', valueColumn: 'Stocks (Bcf)' }, readers, now), 'the unit is required, never guessed');

// The investigation keeps each series once; a view computes from it; a refresh adds only newer values.
const store = getIntelRuntimeStore(), db = getWorkspaceDb();
let clock = Date.parse('2026-12-01T12:00:00Z');
const records = new InvestigationRecords(store, db, () => new Date(clock).toISOString(), readers);
const made = records.create({ name: 'Synthetic refinery outage', brief: 'Synthetic series check.' });
chartAnswer = { s: 'ok', source: 'Yahoo Finance daily price history', retrievedAt: '2026-12-01T12:00:00.000Z', currency: 'USD', instrumentType: 'EQUITY',
  t: [day('2026-11-26'), day('2026-11-27'), day('2026-11-30')], c: [101.5, 99.25, 103] };
let detail = await records.addSeries(made.id, { from: 'market', symbol: 'XOM', years: 1 });
detail = await records.addSeries(made.id, { from: 'analytics', sourceId: tableId, dateColumn: 'Week', valueColumn: 'Stocks (Bcf)', unit: 'Bcf', label: 'Gas in storage' });
assert.deepEqual(detail.thesis!.measures.map(item => [item.id, item.unit, item.points.length]), [['xom-daily-close', 'USD', 3], ['gas-in-storage', 'Bcf', 2]]);
await rejects(records.addSeries(made.id, { from: 'market', symbol: 'xom' }), /already reads XOM/, 409);
await rejects(records.addSeries(made.id, { from: 'analytics', sourceId: tableId, dateColumn: 'Week', valueColumn: 'Stocks (Bcf)', unit: 'Bcf' }), /already the series “Gas in storage”/, 409);
detail = records.addView(made.id, { asOf: '2026-11-30T23:00:00Z', view: 'Synthetic view.', claims: [{ id: 'move', kind: 'calculation', text: 'Price since Nov 26.', calc: { measure: 'xom-daily-close', op: 'change', from: '2026-11-26' } }] });
// Known by Nov 30 23:00 (a close counts from the next day): Nov 26 and Nov 27 only. (99.25 - 101.5) / 101.5 = -2.2%.
assert.match(computeCalc({ measure: 'xom-daily-close', op: 'change', from: '2026-11-26' }, detail.thesis!.measures, '2026-11-30T23:00:00Z').text, /101\.5 USD on Nov 26, 2026 to 99\.25 USD on Nov 27, 2026 \(−2\.2%\)/);
assert.match(thesisBrief({ name: detail.name, brief: detail.brief, items: detail.items, thesis: detail.thesis!, viewId: detail.thesis!.views[0].id }), /Data: XOM daily close \(USD\), Yahoo Finance, https:\/\/finance\.yahoo\.com\/quote\/XOM\/history\//);

// A refresh adds the days after Nov 30. A provider revision of a kept day changes nothing already kept.
clock = Date.parse('2026-12-03T12:00:00Z');
chartAnswer = { ...chartAnswer, retrievedAt: '2026-12-03T12:00:00.000Z', t: [day('2026-11-30'), day('2026-12-01'), day('2026-12-02')], c: [999, 104.5, 105] };
detail = await records.refreshSeries(made.id, 'xom-daily-close');
const xom = detail.thesis!.measures.find(item => item.id === 'xom-daily-close')!;
assert.deepEqual(xom.points, [['2026-11-26', 101.5], ['2026-11-27', 99.25], ['2026-11-30', 103], ['2026-12-01', 104.5], ['2026-12-02', 105]]);
assert.equal(xom.source.ref?.kind === 'market' && xom.source.ref.retrievedAt, '2026-12-03T12:00:00.000Z');
assert.equal(chartReads.at(-1)!.from, Date.parse('2026-12-01T00:00:00Z') / 1000, 'the refresh reads only after the last kept day');
assert.match(computeCalc({ measure: 'xom-daily-close', op: 'change', from: '2026-11-26' }, detail.thesis!.measures, '2026-11-30T23:00:00Z').text, /101\.5 USD on Nov 26, 2026 to 99\.25 USD on Nov 27, 2026 \(−2\.2%\)/, 'the written view still computes from what it read');
await rejects(records.refreshSeries(made.id, 'gas-in-storage'), /Only a Stock Desk price series/, 400);

// While the market is open, today's price is not a close (24 Dec 2026): it is left out, and it is added a day later.
{
  clock = Date.parse('2026-12-10T17:00:00Z');
  chartAnswer = { ...chartAnswer, retrievedAt: '2026-12-10T17:00:00.000Z', t: [day('2026-12-08'), day('2026-12-09'), day('2026-12-10')], c: [10, 11, 99] };
  const open = records.create({ name: 'Synthetic open market', brief: 'Synthetic.' });
  const points = async () => (await records.refreshSeries(open.id, 'abc-daily-close')).thesis!.measures[0].points;
  let own = await records.addSeries(open.id, { from: 'market', symbol: 'ABC', years: 1 });
  assert.deepEqual(own.thesis!.measures[0].points, [['2026-12-08', 10], ['2026-12-09', 11]]);
  clock = Date.parse('2026-12-11T17:00:00Z'); chartAnswer = { ...chartAnswer, t: [day('2026-12-10'), day('2026-12-11')], c: [12, 77] };
  assert.deepEqual(await points(), [['2026-12-08', 10], ['2026-12-09', 11], ['2026-12-10', 12]], 'the close of Dec 10, not the price of its afternoon');
  // A series from before the repair ends with an afternoon price of the day it was read: that one value is corrected, once.
  const { newerMarketValues } = await import('../src/features/investigations/server/thesisSeries');
  const old = { id: 'abc', label: 'ABC', unit: 'USD', source: { title: 'T', publisher: 'P', url: 'https://example.test', ref: { kind: 'market', symbol: 'ABC', retrievedAt: '2026-12-10T17:00:00.000Z' } }, points: [['2026-12-09', 11], ['2026-12-10', 99]] } as never;
  const read = await newerMarketValues(old, readers, new Date(clock)); assert.deepEqual(read.corrected, ['2026-12-10', 12]); assert.deepEqual(read.added, []);
}
chartAnswer = { ...chartAnswer, currency: 'EUR', t: [day('2026-12-04')], c: [1] }; clock = Date.parse('2026-12-05T12:00:00Z');
await rejects(records.refreshSeries(made.id, 'xom-daily-close'), /another unit/, 409);
console.log('thesisSeries: market and table imports keep source and unit, refuse guesses, refresh appends only newer values');
