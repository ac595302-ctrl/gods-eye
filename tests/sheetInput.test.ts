import assert from 'node:assert/strict';

// Typed input and CSV files of our own Sheet engine (F-407 C1b). Expected values follow the suites' documented reading
// of typed text (grouping, currency, percent, accounting negatives, dates, times, fractions); date serials were
// computed independently (days since 30 Dec 1899). Two deliberate differences keep data whole: leading zeros and
// numbers over 15 digits stay text.
const { readTyped } = await import('../src/platform/sheets/shared/input');
const { readCsv, writeCsv, csvRecords, detectDelimiter, decodeCsvBytes } = await import('../src/platform/sheets/shared/files/csv');
const { emptySheetDocument, sheetDocumentWorkbook, styleIndex } = await import('../src/platform/sheets/shared/sheetDocument');
const { openSheetFile, saveCsvFile } = await import('../src/platform/sheets/server/sheetFiles');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const close = (a: unknown, b: number) => typeof a === 'number' && Math.abs(a - b) < 1e-9;

const MARCH_15_2026 = 46096, HALF_PAST_TWO_PM = 0.6041666666666666;
for (const [text, value, format] of [
  ['1,234.5', 1234.5, '#,##0.0'], ['$1,234.50', 1234.5, '"$"#,##0.00'], ['($12)', -12, '"$"#,##0_);("$"#,##0)'], ['(12)', -12, '0_);(0)'],
  ['12.5%', 0.125, '0.0%'], ['50%', 0.5, '0%'], ['1.5E+3', 1500, '0.00E+00'], ['-3', -3, undefined], ['0.5', 0.5, undefined], ['  42  ', 42, undefined],
  ['123456789012345', 123456789012345, undefined], ['€5', 5, '€#,##0'], ['5 €', 5, '#,##0 €'], ['-$5', -5, '"$"#,##0'],
  ['2026-03-15', MARCH_15_2026, 'yyyy-mm-dd'], ['3/15/2026', MARCH_15_2026, 'm/d/yyyy'], ['15-Mar-2026', MARCH_15_2026, 'd-mmm-yyyy'],
  ['15-Mar-26', MARCH_15_2026, 'd-mmm-yy'], ['Mar 15, 2026', MARCH_15_2026, 'mmm d, yyyy'], ['March 15, 2026', MARCH_15_2026, 'mmmm d, yyyy'],
  ['14:30', HALF_PAST_TWO_PM, 'h:mm'], ['2:30 PM', HALF_PAST_TWO_PM, 'h:mm AM/PM'], ['14:30:15', HALF_PAST_TWO_PM + 15 / 86400, 'h:mm:ss'],
  ['2026-03-15 14:30', MARCH_15_2026 + HALF_PAST_TWO_PM, 'yyyy-mm-dd hh:mm'], ['1 1/2', 1.5, '# ?/?'], ['3/15', MARCH_15_2026, 'd-mmm'],
] as Array<[string, number, string | undefined]>) {
  const typed = readTyped(text, { year: 2026 });
  if (!close(typed.value, value) || typed.format !== format) failures.push(`“${text}” reads as ${JSON.stringify(typed)}, expected ${value} with ${format}`);
}
same(readTyped('15/3/2026', { dayFirst: true }), { value: MARCH_15_2026, format: 'd/m/yyyy' }, 'day-first dates');
for (const [text, kept] of [['007', 'leading-zeros'], ['1234567890123456', 'long-number'], ['=SUM(A1)', 'formula-text']] as const) same(readTyped(text), { value: text, keptAsText: kept }, `“${text}” stays text`);
for (const text of ['13/15/2026', '2026-02-30', '25:00', '1,23', 'abc', '1.2.3', '12 apples']) same(readTyped(text), { value: text }, `“${text}” is text`);
same([readTyped('TRUE').value, readTyped('false').value, (readTyped('#N/A').value as { code: string }).code, readTyped("'00123").value, readTyped('').value], [true, false, '#N/A', '00123', null], 'booleans, errors, apostrophe text and empty');
same(readTyped('=SUM(A1:A3)', { formulas: true }), { value: null, formula: 'SUM(A1:A3)' }, 'the grid reads formulas');

// ---------- CSV records ----------
{
  const records: string[][] = [];
  csvRecords('a,"b,c","line\r\nbreak","say ""hi"""\r\n1,,3\n"",x', ',', fields => records.push(fields));
  same(records, [['a', 'b,c', 'line\r\nbreak', 'say "hi"'], ['1', '', '3'], ['', 'x']], 'quoted fields, empty fields and line ends');
  same([detectDelimiter('a;b;c\n1,5;2;3\n4;5;6\n'), detectDelimiter('a\tb\n1\t2\n'), detectDelimiter('a,b\n1,2\n')], [';', '\t', ','], 'delimiter detection');
  same([decodeCsvBytes(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])).text, decodeCsvBytes(new Uint8Array([0x63, 0x61, 0x66, 0xe9])).text, decodeCsvBytes(new Uint8Array([0x63, 0x61, 0x66, 0xe9])).encoding], ['a', 'café', 'Windows-1252'], 'encodings');
}

// ---------- reading a CSV file ----------
{
  const text = 'Region,Amount,Share,Date,Code,Note\r\nNorth,"1,250.50",12.5%,15/03/2026,00123,=HYPERLINK("x")\r\nSouth,99.5,7%,16/03/2026,00456,plain\r\n';
  const doc = readCsv(new TextEncoder().encode(text), { id: 'csv-1', name: 'sales export.csv' });
  const cells = doc.sheets[0].cells;
  same([doc.sheets[0].name, doc.title, cells.A1.v, cells.B2.v, doc.styles[cells.B2.s ?? 0].numFmt, cells.C2.v, doc.styles[cells.C2.s ?? 0].numFmt], ['sales export', 'sales export', 'Region', 1250.5, '#,##0.00', 0.125, '0.0%'], 'values and formats');
  same([cells.D2.v, doc.styles[cells.D2.s ?? 0].numFmt, cells.E2.v, cells.F2.v], [MARCH_15_2026, 'd/m/yyyy', '00123', '=HYPERLINK("x")'], 'day-first dates found, identifiers and formula text kept as text');
  const notes = Object.fromEntries((doc.fidelity ?? []).map(note => [note.part, note.count]));
  same([notes['Leading zeros'], notes['Formula text'], notes['Number and date formats']], [2, 1, 5], 'CSV fidelity notes');
}

// ---------- writing CSV and reading it back ----------
{
  const doc = emptySheetDocument('csv-2', 'Out');
  const money = styleIndex(doc.styles, { numFmt: '#,##0.00' }), date = styleIndex(doc.styles, { numFmt: 'yyyy-mm-dd' });
  const cells = doc.sheets[0].cells;
  cells.A1 = { v: 'Item' }; cells.B1 = { v: 'Total' }; cells.C1 = { v: 'Day' };
  cells.A2 = { v: 'a, with comma' }; cells.B2 = { v: 1234.5, s: money }; cells.C2 = { v: MARCH_15_2026, s: date };
  cells.A3 = { v: '=HYPERLINK("http://bad")' }; cells.B3 = { f: 'B2*2', s: money }; cells.C3 = { v: true };
  cells.A4 = { v: 'Line\nbreak' }; cells.B4 = { f: '0.1+0.2' }; cells.D4 = { v: '  padded ' };
  doc.sheets.push({ id: 's2', name: 'Other', cells: { A1: { v: 1 } } });
  const { text, fidelity } = writeCsv(doc);
  same(text, '﻿Item,Total,Day\r\n"a, with comma","1,234.50",2026-03-15\r\n\'=HYPERLINK(""http://bad"")","2,469.00",TRUE\r\n"Line\nbreak",0.3,,"  padded "\r\n'.replace('\'=HYPERLINK(""http://bad"")"', '"\'=HYPERLINK(""http://bad"")"'), 'CSV text as shown, quoted where needed');
  const parts = Object.fromEntries(fidelity.map(note => [note.part, note.count]));
  same([parts['Other sheets'], parts.Formulas, parts['Protected text']], [1, 2, 1], 'CSV save notes');
  const back = readCsv(new TextEncoder().encode(text), { id: 'csv-3', name: 'Out.csv' });
  const wb = sheetDocumentWorkbook(back);
  same([wb.get('Out', 1, 0).value, wb.get('Out', 1, 1).value, wb.get('Out', 1, 2).value, wb.get('Out', 2, 0).value, wb.get('Out', 2, 1).value, wb.get('Out', 3, 0).value, wb.get('Out', 3, 3).value], ['a, with comma', 1234.5, MARCH_15_2026, '=HYPERLINK("http://bad")', 2469, 'Line\nbreak', '  padded '], 'CSV round trip');
  const saved = saveCsvFile(doc);
  same(openSheetFile(saved.bytes, 'Out.csv', 'csv-4').sheets[0].cells.B2.v, 1234.5, 'the server opens a saved CSV file');
}

assert.deepEqual(failures, [], `${failures.length} typed input and CSV checks failed:\n${failures.join('\n')}`);
console.log('sheet input and CSV: typed values, reading and writing pass');
