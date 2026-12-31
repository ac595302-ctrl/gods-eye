import assert from 'node:assert/strict';
import {
  headerUnit, holdReasons, inferColumnType, keyText, matchHeaders, parseDate, parseNumber, planRows, rowText, runChecks,
  serialToIso, slashDayOrder, suggestColumns, suggestKeys, typeTable, type RawTable,
} from '../src/platform/datasets/shared/datasetTable';
import type { DatasetColumn } from '../src/platform/datasets/shared/datasetContract';

// Live dataset table logic (F-407 Phase A, 7 Dec 2026). SYNTHETIC port table; expected values worked out by hand.

// Numbers: the number shown, never a guessed scale or currency code.
assert.equal(parseNumber('1,234.5'), 1234.5);
assert.equal(parseNumber('(12)'), -12);
assert.equal(parseNumber('12%'), 12);
assert.equal(parseNumber('$ 40'), 40);
assert.equal(parseNumber({ percent: 0.125 }), 12.5, 'a percent-formatted workbook number is shown as its percent');
assert.equal(parseNumber('1.2.3'), undefined);
assert.equal(parseNumber('12,34'), undefined, 'a decimal comma is not read as a thousands separator');
assert.equal(parseNumber('n/a'), undefined);

// Dates: Excel serials, ISO text, and day order only when a part above 12 decides it.
assert.equal(serialToIso(45000), '2023-03-15');
assert.equal(serialToIso(61), '1900-03-01');
assert.equal(serialToIso(60), undefined, 'the 1900 system\'s fictitious 29 February is not a day');
assert.equal(serialToIso(0, true), '1904-01-01');
assert.equal(slashDayOrder(['13/01/2026', '02/03/2026']), 'dmy');
assert.equal(slashDayOrder(['01/13/2026']), 'mdy');
assert.equal(slashDayOrder(['01/02/2026', '03/04/2026']), 'ambiguous');
assert.equal(parseDate('02/03/2026', 'dmy'), '2026-03-02');
assert.equal(parseDate('02/03/2026', 'ambiguous'), undefined, 'an ambiguous day order is never guessed');
assert.equal(parseDate('2026-02-30'), undefined);
assert.equal(parseDate('2026-12-07T09:30:00Z'), '2026-12-07T09:30:00Z');
assert.equal(parseDate('2026-12-07 09:30'), undefined, 'a time with no zone is not an instant');
assert.equal(inferColumnType(['01/02/2026', '03/04/2026']), 'text', 'an ambiguous date column stays text');
assert.equal(inferColumnType(['2026-12-01', '2026-12-02']), 'date');
assert.equal(inferColumnType(['1', '2.5', '3,000']), 'number');

assert.equal(headerUnit('Volume (t)'), 't');
assert.equal(headerUnit('Fill [%]'), '%');
assert.equal(headerUnit('Calls'), undefined);

const ports: RawTable = {
  headers: ['Port code', 'Date', 'Calls', 'Operator', 'Latitude', 'Longitude', 'Volume (t)'],
  rows: [
    ['NLRTM', '2026-12-01', '41', 'Synthetic Terminals', '51.95', '4.14', '1,200'],
    ['NLRTM', '2026-12-02', '39', 'Synthetic Terminals', '51.95', '4.14', '1,150'],
    ['SGSIN', '2026-12-01', '88', 'Example Port Group', '1.26', '103.84', '3,400'],
    ['SGSIN', '2026-12-02', '90', 'Example Port Group', '1.26', '103.84', '3,500'],
    ['', '', '', '', '', '', ''],
  ],
};
const columns = suggestColumns(ports);
const role = (header: string) => columns.find(column => column.sourceHeader === header);
assert.deepEqual(role('Port code')?.place, { match: 'un-locode' });
assert.equal(role('Date')?.role, 'time');
assert.equal(role('Date')?.type, 'date');
assert.equal(role('Calls')?.role, 'measure');
assert.deepEqual(role('Operator')?.entity, { kind: 'organization', scheme: 'name' });
assert.equal(role('Latitude')?.role, 'latitude');
assert.equal(role('Longitude')?.role, 'longitude');
assert.equal(role('Volume (t)')?.unit, 't', 'a unit in the header is suggested');
assert.ok(columns.every(column => !column.confirmed), 'every meaning starts as a suggestion');
// A "Port" column: codes typed in capitals are location codes; names stay names (a suggestion, confirmed by the person).
const portColumn = (values: string[]) => suggestColumns({ headers: ['Port'], rows: values.map(value => [value]) })[0].place;
assert.deepEqual(portColumn(['NLRTM', 'SGSIN', 'USLAX']), { match: 'un-locode' });
assert.deepEqual(portColumn(['Rotterdam', 'Singapore', 'Los Angeles']), { match: 'name' });
assert.deepEqual(portColumn(['nlrtm', 'sgsin', 'uslax']), { match: 'name' }, 'lower-case words are not read as codes');

const keys = suggestKeys(columns, ports);
assert.deepEqual(keys[0].columns, ['c1', 'c2'], 'port code repeats, so port code + date is the key');
assert.equal(keys[0].repeated, 0);

const key = ['c1', 'c2'];
const first = typeTable(ports, columns, key);
assert.equal(first.rows.length, 4, 'an empty row is not a record');
assert.equal(first.rows[0].values.c3, 41);
assert.equal(first.rows[0].values.c7, 1200);
assert.equal(keyText(first.rows[0].values, key), 'NLRTM\u001f2026-12-01');

const current = new Map(first.rows.map(row => [row.key as string, rowText(row.values, columns)]));
const next: RawTable = {
  headers: ports.headers,
  rows: [
    ['NLRTM', '2026-12-01', '41', 'Synthetic Terminals', '51.95', '4.14', '1,200'],
    ['NLRTM', '2026-12-02', '12', 'Synthetic Terminals', '51.95', '4.14', '380'],
    ['SGSIN', '2026-12-02', '90', 'Example Port Group', '1.26', '103.84', '3,500'],
    ['NLRTM', '2026-12-03', '40', 'Synthetic Terminals', '51.95', '4.14', '1,190'],
  ],
};
const matched = matchHeaders(columns, next.headers);
assert.equal(matched.changes.length, 0);
const typedNext = typeTable(next, matched.byPosition, key);
const snapshot = planRows(current, typedNext, columns, 'snapshot');
// Hand count: 12-01 Rotterdam and 12-02 Singapore unchanged, 12-02 Rotterdam changed, 12-03 Rotterdam added, 12-01 Singapore gone.
assert.deepEqual(snapshot.diff, { added: 1, removed: 1, changed: 1, unchanged: 2, ignored: 0 });
assert.deepEqual(snapshot.close.sort(), ['NLRTM\u001f2026-12-02', 'SGSIN\u001f2026-12-01']);
const update = planRows(current, typedNext, columns, 'update');
assert.deepEqual(update.diff, { added: 1, removed: 0, changed: 1, unchanged: 3, ignored: 0 }, 'update never removes; the absent row stays unchanged');
const append = planRows(current, typedNext, columns, 'append');
assert.deepEqual(append.diff, { added: 1, removed: 0, changed: 0, unchanged: 3, ignored: 1 }, 'append never rewrites an existing row');
assert.equal(append.close.length, 0);

// A repeated key is excluded and counted, never paired by guess.
const repeated = typeTable({ headers: ports.headers, rows: [ports.rows[0], ports.rows[0], ports.rows[2]] }, columns, key);
assert.equal(repeated.repeatedKeys, 2);
assert.equal(repeated.rows.filter(row => row.key !== null).length, 1);

// Schema: a renamed header is a removal and an addition until the operator maps it; the key column missing is held.
const renamedHeaders = ['Port code', 'Day', 'Calls', 'Operator', 'Latitude', 'Longitude', 'Volume (t)'];
const renamed = matchHeaders(columns, renamedHeaders);
assert.deepEqual(renamed.changes.map(change => change.kind).sort(), ['added', 'removed']);
const reasons = holdReasons({ changes: renamed.changes, key, columns, checks: [], typed: typedNext, misfits: {} });
assert.ok(reasons.some(reason => reason.includes('key column “Date” is missing')), reasons.join(' | '));
const mapped = matchHeaders(columns, renamedHeaders, { c2: 'Day' });
assert.deepEqual(mapped.changes.map(change => change.kind), ['renamed']);
assert.equal(mapped.byPosition[1]?.id, 'c2', 'the mapped header continues the same column ID');

// Checks: a failing hold check holds; a warn check only warns.
const checkColumns: DatasetColumn[] = columns;
const results = runChecks([
  { id: 'k1', kind: 'range', column: 'c3', min: 20, severity: 'hold' },
  { id: 'k2', kind: 'compare', left: 'c3', op: '<=', right: 'c7', severity: 'warn' },
  { id: 'k3', kind: 'row-drop', maxDropPercent: 10, severity: 'warn' },
], typedNext, checkColumns, new Set(columns.map(column => column.id)), 4, Date.parse('2026-12-07T00:00:00Z'));
assert.equal(results[0].result, 'fail');
assert.equal(results[0].failingRows, 1, 'one port fell below 20 calls');
assert.equal(results[1].result, 'pass');
assert.equal(results[2].result, 'pass');
const held = holdReasons({ changes: [], key, columns, checks: results, typed: typedNext, misfits: {} });
assert.equal(held.length, 1);
assert.match(held[0], /^Check failed: Calls at least 20 \(1 of 4 rows fail\)\.$/);

console.log('live dataset table: numbers, dates, meanings, keys, snapshot/update/append plans, schema holds, checks');
