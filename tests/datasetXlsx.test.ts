import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Excel files written by hand (F-407 A5): cell values and dates against Excel's own published numbering, sheet names
// Excel accepts, and a live dataset's version streamed into a compressed workbook, read back by the zip reader (each
// part's checksum) and by the app's own workbook reader. SYNTHETIC ports; isolated stores; no network.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-xlsx-'));
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = 'isolated-dataset-xlsx-key';

const { xlsxCell, xlsxColumnName, xlsxDateSerial, xlsxSheetName, xlsxText, xlsxWorkbook } = await import('../src/platform/export/ooxml/xlsx');
const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { writeDatasetXlsx, datasetXlsxName, revisionColumns } = await import('../src/platform/datasets/server/datasetXlsx');
const { readDatasetFile } = await import('../src/platform/datasets/server/datasetReader');
const { listZipEntries, findZipEntry, readZipEntry } = await import('../src/features/world-map/server/datasets/zipEntries');

// ---- Columns, dates and cells.
assert.deepEqual([0, 25, 26, 51, 701, 702, 16383].map(xlsxColumnName), ['A', 'Z', 'AA', 'AZ', 'ZZ', 'AAA', 'XFD']);
// Excel numbers 1 January 2024 as 45292 and 1 March 1900 as 61; earlier days are kept as text (Excel's 1900 leap day).
assert.equal(xlsxDateSerial('2024-01-01', 'date'), 45292);
assert.equal(xlsxDateSerial('1900-03-01', 'date'), 61);
assert.equal(xlsxDateSerial('1900-02-28', 'date'), null);
assert.equal(xlsxDateSerial('2026-02-30', 'date'), null, 'no such day');
assert.equal(xlsxDateSerial('2024-01-01T12:00:00Z', 'datetime'), 45292.5);
assert.equal(xlsxDateSerial('2024-01-01T14:00:00+02:00', 'datetime'), 45292.5, 'times are written in UTC');
assert.equal(xlsxDateSerial('Tuesday', 'date'), null);
assert.equal(xlsxCell('A2', 41, 'number'), '<c r="A2"><v>41</v></c>');
assert.equal(xlsxCell('A2', '41.5', 'number'), '<c r="A2"><v>41.5</v></c>', 'a number written as text in a number column');
assert.match(xlsxCell('A2', 'about 40', 'number'), /t="inlineStr".*about 40/, 'never turned into zero or dropped');
assert.equal(xlsxCell('A2', Number.NaN, 'number'), '');
assert.equal(xlsxCell('A2', null, 'text'), '');
assert.equal(xlsxCell('B3', true, 'boolean'), '<c r="B3" t="b"><v>1</v></c>');
assert.equal(xlsxCell('C4', '2024-01-01', 'date'), '<c r="C4" s="2"><v>45292</v></c>');
assert.match(xlsxCell('C4', '1899-05-01', 'date'), /t="inlineStr".*1899-05-01/);
assert.equal(xlsxText('a < b & "c"\u0001￿'), 'a &lt; b &amp; &quot;c&quot;');
assert.equal(xlsxText('🚢 ship \ud83d'), '🚢 ship ', 'a half surrogate pair is left out, a whole one kept');
assert.equal(xlsxSheetName('Calls: by port [2026]?'), 'Calls by port 2026');
assert.equal(xlsxSheetName('A very long sheet name that goes on and on').length, 31);
assert.equal(xlsxSheetName('Rows', new Set(['rows'])), 'Rows 2');

// ---- A small workbook built in memory opens in the app's own reader with its values and types.
const small = Buffer.from(xlsxWorkbook([{ name: 'Ports', columns: [{ name: 'Port', kind: 'text' }, { name: 'Calls', kind: 'number' }, { name: 'Open', kind: 'boolean' }, { name: 'Day', kind: 'date' }],
  rows: [['NLRTM', 41, true, '2024-01-01'], ['SGSIN & co', 88, false, '2024-01-02']] }], { title: 'Synthetic ports' }));
const readSmall = await readDatasetFile(small, 'small.xlsx');
assert.deepEqual(readSmall.table.headers, ['Port', 'Calls', 'Open', 'Day']);
assert.deepEqual(readSmall.table.rows, [['NLRTM', 41, true, { serial: 45292, date1904: false }], ['SGSIN & co', 88, false, { serial: 45293, date1904: false }]]);

// ---- A live dataset's version, streamed.
const store = liveDatasets(), ingest = new LiveDatasetIngest(store);
const waitFor = async (check: () => boolean, what: string) => { for (let wait = 0; wait < 500 && !check(); wait++) await new Promise(resolve => setTimeout(resolve, 20)); assert.ok(check(), what); };
const header = 'Port code,Date,Calls,Operator,Volume (t)\n';
const day = (n: number) => new Date(Date.UTC(2026, 10, 1 + (n % 28))).toISOString().slice(0, 10);
const ports = ['NLRTM', 'SGSIN', 'DEHAM', 'USLAX', 'CNSHA'];
// 5,040 rows: more than two slices, so the stream crosses slice and compression boundaries.
const rowsText = (calls: (n: number) => number | string) => header + Array.from({ length: 5_040 }, (_, n) => `${ports[n % 5]}-${Math.floor(n / 140)},${day(Math.floor(n / 5))},${calls(n)},"Synthetic Terminals ""${n % 3}""",${(n * 7) % 1000}`).join('\n') + '\n';
const staged = await ingest.stage(Buffer.from(rowsText(n => 40 + (n % 9))), 'ports.csv', 'text/csv');
const preview = await ingest.preview({ original: staged.sha256 });
const columns = preview.columns.map(column => ({ ...column, confirmed: true, ...(column.name === 'Date' ? { role: 'time' as const } : {}), ...(column.name === 'Volume (t)' ? { role: 'measure' as const, unit: 't' } : {}) }));
const { dataset } = ingest.create({ name: 'Port calls: weekly (synthetic)', original: staged.sha256, read: preview.read, transaction: 'snapshot', columns,
  key: [columns.find(c => c.name === 'Port code')!.id, columns.find(c => c.name === 'Date')!.id], source: { kind: 'upload' }, checks: [] } as never);
await waitFor(() => store.get(dataset.id).acceptedRevision === 1, 'version 1 accepted');
assert.equal(store.get(dataset.id).columns.find(column => column.name === 'Date')!.type, 'date');

const chunks: Buffer[] = [];
let writes = 0;
const result = await writeDatasetXlsx(store, dataset.id, 1, { write: async chunk => { writes++; chunks.push(Buffer.from(chunk)); } }, { now: new Date('2026-12-07T10:00:00Z') });
const file = Buffer.concat(chunks);
assert.equal(result.rows, 5_040); assert.equal(result.bytes, file.length);
assert.ok(writes > 10, 'written in pieces, not as one buffer');
const entries = listZipEntries(file);
assert.equal(entries[0].name, '[Content_Types].xml', 'the content types come first');
assert.deepEqual(entries.map(entry => entry.name).sort(), ['[Content_Types].xml', '_rels/.rels', 'docProps/app.xml', 'docProps/core.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
for (const entry of entries) { assert.equal(entry.method, 8, `${entry.name} is compressed`); readZipEntry(file, entry); } // checks each checksum and size
const sheet = readZipEntry(file, findZipEntry(entries, 'xl/worksheets/sheet1.xml')!).toString('utf8');
assert.ok(file.length < sheet.length / 4, 'compressed to under a quarter');
assert.match(sheet, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
assert.match(sheet, /<autoFilter ref="A1:E5041"\/>/);
const workbook = readZipEntry(file, findZipEntry(entries, 'xl/workbook.xml')!).toString('utf8');
assert.match(workbook, /<sheet name="Rows" sheetId="1" r:id="rId1"\/><sheet name="About" sheetId="2" r:id="rId2"\/>/);
assert.match(workbook, /_xlnm\._FilterDatabase" localSheetId="0" hidden="1">'Rows'!\$A\$1:\$E\$5041</);
assert.match(readZipEntry(file, findZipEntry(entries, 'docProps/core.xml')!).toString('utf8'), /<dc:title>Port calls: weekly \(synthetic\), version 1<\/dc:title>/);

// The app's own reader gets the same rows back: numbers as numbers, dates as dates, quotes inside text kept.
const back = await readDatasetFile(file, 'export.xlsx');
assert.equal(back.sheet, 'Rows'); assert.deepEqual(back.sheets, ['Rows', 'About']);
assert.deepEqual(back.table.headers, ['Port code', 'Date', 'Calls', 'Operator', 'Volume (t)']);
assert.equal(back.table.rows.length, 5_040);
const original = new Map(store.rowSlice(dataset.id, 1, 0, 6_000).rows.map(row => [row.key, row]));
const dayColumn = columns.find(c => c.name === 'Date')!.id, calls = columns.find(c => c.name === 'Calls')!.id, operator = columns.find(c => c.name === 'Operator')!.id;
let compared = 0;
for (const row of back.table.rows) {
  const serial = (row[1] as { serial: number }).serial;
  const date = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  const match = [...original.values()].find(item => item.values[columns[0].id] === row[0] && item.values[dayColumn] === date);
  assert.ok(match, `${row[0]} on ${date} is a row of the version`);
  assert.equal(row[2], match!.values[calls]); assert.equal(row[3], match!.values[operator]);
  if (++compared >= 300) break;
}
assert.match(String(back.table.rows[0][3]), /^Synthetic Terminals "\d"$/);
const about = await readDatasetFile(file, 'export.xlsx', { sheet: 'About', headerRow: 1 });
const aboutText = JSON.stringify(about.table);
for (const words of ['Port calls: weekly (synthetic)', 'Uploaded files', 'ports.csv', '5040', 'Port code, Date', 'No checks were set', 'Times are written in UTC', 'Volume (t)', 'Date']) assert.ok(aboutText.includes(words), `About names ${words}`);

// A later version that drops a column: version 1 keeps its columns, version 2 has only its own.
const staged2 = await ingest.stage(Buffer.from(rowsText(n => 41 + (n % 9)).replace(/,Synthetic Terminals ""\d""",/g, ',').replace('Calls,Operator,', 'Calls,')), 'ports.csv', 'text/csv');
await ingest.revise(dataset.id, staged2.sha256, { actor: 'operator', observedAt: new Date().toISOString(), background: false });
const latest = store.get(dataset.id);
if (latest.acceptedRevision === 2) {
  assert.deepEqual(revisionColumns(latest, store.revision(dataset.id, 2)!).map(column => column.name), ['Port code', 'Date', 'Calls', 'Volume (t)']);
} else {
  // Removing a column waits for review: deciding it is the operator's; the held version has no rows to export.
  await assert.rejects(writeDatasetXlsx(store, dataset.id, 2, { write: async () => undefined }), /no accepted rows/);
}
assert.deepEqual(revisionColumns(latest, store.revision(dataset.id, 1)!).map(column => column.name), ['Port code', 'Date', 'Calls', 'Operator', 'Volume (t)']);
await assert.rejects(writeDatasetXlsx(store, dataset.id, 9, { write: async () => undefined }), /no accepted rows/);

// A closed download stops the writer between slices.
const controller = new AbortController();
let stoppedAfter = 0;
await assert.rejects(writeDatasetXlsx(store, dataset.id, 1, { write: async () => { if (++stoppedAfter === 3) controller.abort(); } }, { signal: controller.signal }), /closed/);
assert.equal(datasetXlsxName({ name: 'Port calls: weekly / Rotterdam?' }, 3), 'Port calls weekly Rotterdam - version 3.xlsx');

console.log('Excel export: cells, dates and sheet names match Excel; a dataset version streams into a compressed workbook that reads back with its rows, types and About sheet.');
