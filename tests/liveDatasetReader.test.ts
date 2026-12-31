import assert from 'node:assert/strict';
import { readDatasetFile, detectFormat } from '../src/platform/datasets/server/datasetReader';
import { storedZip } from '../src/shared/storedZip';
import { suggestColumns, typeTable } from '../src/platform/datasets/shared/datasetTable';

// Live dataset reader (F-407 Phase A). SYNTHETIC files built here; expected values written by hand.

// CSV: quotes, doubled quotes, a line break inside a field, CRLF, a BOM, an empty line.
const csv = Buffer.from('﻿Port,Note,Calls\r\nNLRTM,"Berth 5, ""north""",41\r\nSGSIN,"two\nlines",88\r\n\r\n', 'utf8');
const read = await readDatasetFile(csv, 'ports.csv');
assert.equal(read.format, 'csv');
assert.deepEqual(read.table.headers, ['Port', 'Note', 'Calls']);
assert.deepEqual(read.table.rows, [['NLRTM', 'Berth 5, "north"', '41'], ['SGSIN', 'two\nlines', '88']]);

// Semicolons are detected; a header on row 2 skips a title row.
const semicolon = await readDatasetFile(Buffer.from('Weekly port report\nPort;Calls\nNLRTM;41\n'), 'report.csv', { headerRow: 2 });
assert.deepEqual(semicolon.table.headers, ['Port', 'Calls']);
assert.deepEqual(semicolon.table.rows, [['NLRTM', '41']]);
assert.ok(semicolon.notes.some(note => note.includes('semicolons')));

// Windows-1252 text is read and labelled, never dropped.
const latin = await readDatasetFile(Buffer.from([0x50, 0x6f, 0x72, 0x74, 0x0a, 0x53, 0xe3, 0x6f, 0x0a]), 'ports.csv');
assert.equal(latin.table.rows[0][0], 'São');
assert.ok(latin.notes.some(note => note.includes('Windows-1252')));

// Limits refuse with the reason; nothing is cut silently.
await assert.rejects(readDatasetFile(Buffer.from('a\n1\n2\n3\n'), 'x.csv', {}, { rows: 2, columns: 10, cells: 100, cellChars: 100 }), /more than 2 rows/);
await assert.rejects(readDatasetFile(Buffer.from('a,b,c\n'), 'x.csv', {}, { rows: 9, columns: 2, cells: 100, cellChars: 100 }), /3 columns/);
const long = await readDatasetFile(Buffer.from('a\nabcdef\n'), 'x.csv', {}, { rows: 9, columns: 9, cells: 100, cellChars: 4 });
assert.equal(long.table.rows[0][0], 'abcd');
assert.ok(long.notes.some(note => note.includes('shortened')), 'a shortened cell is reported');

// JSON: objects (keys in first-seen order), a "rows" holder, arrays of arrays.
const objects = await readDatasetFile(Buffer.from(JSON.stringify([{ port: 'NLRTM', calls: 41 }, { port: 'SGSIN', calls: 88, berth: { id: 3 } }])), 'p.json');
assert.deepEqual(objects.table.headers, ['port', 'calls', 'berth']);
assert.deepEqual(objects.table.rows[1], ['SGSIN', 88, '{"id":3}']);
assert.ok(objects.notes.some(note => note.includes('nested')));
const holder = await readDatasetFile(Buffer.from(JSON.stringify({ rows: [['port', 'calls'], ['NLRTM', 41]] })), 'p.json');
assert.deepEqual(holder.table.rows, [['NLRTM', 41]]);
assert.equal(detectFormat(Buffer.from('[{"a":1}]'), 'feed'), 'json');

// XLSX written by hand (ECMA-376 parts): shared strings with a phonetic run, an inline string, a date (built-in 14),
// a percent (built-in 10), a custom date format, an error, a formula with and without a saved value, a sparse row.
const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Calls</t></is></c><c r="D1" t="s"><v>2</v></c><c r="E1" t="s"><v>3</v></c></row>
<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" s="1"><v>46357</v></c><c r="C2"><v>41</v></c><c r="D2" s="2"><v>0.125</v></c><c r="E2" s="3"><v>46358</v></c></row>
<row r="3"><c r="A3" t="s"><v>5</v></c><c r="B3" s="1"><v>46357</v></c><c r="C3"><f>C2*2</f><v>82</v></c><c r="D3" t="e"><v>#DIV/0!</v></c><c r="E3"><f>NOW()</f></c></row>
<row r="5"><c r="A5" t="str"><f>"NL"&amp;"RTM"</f><v>NLRTM</v></c><c r="C5" t="b"><v>1</v></c></row>
</sheetData></worksheet>`;
const sheet2 = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Other</t></is></c></row><row r="2"><c r="A2"><v>7</v></c></row></sheetData></worksheet>`;
const shared = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="6" uniqueCount="6">
<si><t>Port code</t></si><si><t>Date</t></si><si><t>Fill</t></si><si><t>Next call</t></si><si><r><t>NL</t></r><r><t xml:space="preserve">RTM</t></r><rPh sb="0" eb="1"><t>ignored</t></rPh></si><si><t>SG&amp;SIN_x0009_</t></si></sst>`;
const styles = `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd&quot;/&quot;mm&quot;/&quot;yyyy"/></numFmts>
<cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/><xf numFmtId="164"/></cellXfs></styleSheet>`;
const workbook = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets><sheet name="Calls" sheetId="1" r:id="rId1"/><sheet name="Other &amp; more" sheetId="2" r:id="rId2"/></sheets></workbook>`;
const rels = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>`;
const xlsx = Buffer.from(storedZip([
  ['[Content_Types].xml', '<Types/>'], ['xl/workbook.xml', workbook], ['xl/_rels/workbook.xml.rels', rels],
  ['xl/worksheets/sheet1.xml', sheet1], ['xl/worksheets/sheet2.xml', sheet2], ['xl/sharedStrings.xml', shared], ['xl/styles.xml', styles],
]));
const book = await readDatasetFile(xlsx, 'ports.xlsx');
assert.equal(book.format, 'xlsx');
assert.deepEqual(book.sheets, ['Calls', 'Other & more']);
assert.deepEqual(book.table.headers, ['Port code', 'Date', 'Calls', 'Fill', 'Next call']);
assert.equal(book.table.rows.length, 3, 'the missing row 4 is not a record');
assert.equal(book.table.rows[0][0], 'NLRTM', 'rich-text runs join; the phonetic run is not text');
assert.deepEqual(book.table.rows[0][1], { serial: 46357, date1904: false });
assert.deepEqual(book.table.rows[0][3], { percent: 0.125 });
assert.deepEqual(book.table.rows[0][4], { serial: 46358, date1904: false }, 'a custom dd/mm/yyyy format is a date');
assert.equal(book.table.rows[1][0], 'SG&SIN\t', 'entities and _x0009_ are decoded');
assert.equal(book.table.rows[1][2], 82, 'a formula reads its saved value');
assert.equal(book.table.rows[1][3], null);
assert.equal(book.table.rows[1][4], null);
assert.deepEqual(book.table.rows[2], ['NLRTM', null, true, null, null], 'a sparse row is padded by cell reference');
assert.ok(book.notes.some(note => note.includes('formula error')));
assert.ok(book.notes.some(note => note.includes('no saved value')));

// Typing the workbook: 46357 is 2026-12-01; 12.5 % stays the percent shown.
const columns = suggestColumns(book.table);
const typed = typeTable(book.table, columns, ['c1', 'c2']);
assert.equal(typed.rows[0].values.c2, '2026-12-01');
assert.equal(typed.rows[0].values.c4, 12.5);

const other = await readDatasetFile(xlsx, 'ports.xlsx', { sheet: 'Other & more' });
assert.deepEqual(other.table.rows, [[7]]);
await assert.rejects(readDatasetFile(xlsx, 'ports.xlsx', { sheet: 'Missing' }), /no sheet named “Missing”/);
await assert.rejects(readDatasetFile(Buffer.from(storedZip([['a.txt', 'x']])), 'a.zip'), /not an Excel workbook/);

console.log('live dataset reader: CSV quoting and encodings, JSON forms, XLSX strings/dates/percents/formulas/sheets, limits');
