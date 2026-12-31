import assert from 'node:assert/strict';

// Tables and structured references in the Sheet (F-407 C1d). Expected values follow the published help on structured
// references and tables, worked out by hand on the small table below: a table's name alone (or Table[]) is its data
// rows; #All is everything; #Headers and #Totals are those rows, #REF! when the table has none; "@" is the formula's
// row, #VALUE! on the header row or outside the data rows; "'" keeps [ ] # ' @ in a column name; renaming a table or a
// column changes every formula that names it; typing just below or just right of a table makes it grow; a formula
// typed in an empty table column fills it. Files write "@" as [#This Row] with the table named (ECMA-376 Part 1, 18.17).
const { Workbook } = await import('../src/platform/sheets/shared/workbook');
const { parseFormula, FormulaSyntaxError } = await import('../src/platform/sheets/shared/formula/parse');
const { printFormula, fileFormula } = await import('../src/platform/sheets/shared/formula/print');
const { isError } = await import('../src/platform/sheets/shared/formula/values');
const { emptySheetDocument, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
const { applyPatch, enterText } = await import('../src/platform/sheets/shared/sheetOps');
const tables = await import('../src/platform/sheets/shared/sheetTables');
const { readXlsx } = await import('../src/platform/sheets/shared/files/xlsxRead');
const { writeXlsx } = await import('../src/platform/sheets/shared/files/xlsxWrite');
const { writeOds } = await import('../src/platform/sheets/shared/files/odsWrite');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const errorCode = (value: unknown) => (isError(value as never) ? (value as { code: string }).code : value);

function at(text: string) {
  const match = /^([A-Z]+)(\d+)$/.exec(text)!;
  let column = 0;
  for (const char of match[1]) column = column * 26 + char.charCodeAt(0) - 64;
  return [Number(match[2]) - 1, column - 1] as const;
}

// ---------- the engine ----------
// Sales: A1:D5, header Region | Units | Amount | Double; four data rows.
{
  const wb = new Workbook();
  wb.addSheet('Sheet1');
  wb.addSheet('Other');
  const put = (ref: string, content: string | number, sheet = 'Sheet1') => { const [r, c] = at(ref); wb.setCell(sheet, r, c, typeof content === 'string' && content.startsWith('=') ? { formula: content } : { value: content }); };
  const get = (ref: string, sheet = 'Sheet1') => { const [r, c] = at(ref); return wb.get(sheet, r, c).value; };
  [['Region', 'Units', 'Amount', 'Double'], ['East', 10, 100], ['West', 20, 250], ['East', 30, 300], ['North', 40, 50]].forEach((line, r) => line.forEach((value, c) => put(`${'ABCD'[c]}${r + 1}`, value)));
  wb.setTables('Sheet1', [{ name: 'Sales', top: 0, left: 0, bottom: 4, right: 3, header: true, totals: false, columns: ['Region', 'Units', 'Amount', 'Double'] }]);
  put('D2', '=[@Units]*2'); put('D3', '=Sales[@Amount]'); put('D4', '=[@[Units]]+[@Amount]');
  put('F1', '=SUM(Sales[Amount])'); put('F2', '=SUM(Sales)'); put('F3', '=ROWS(Sales[#All])'); put('F4', '=ROWS(Sales[#Data])');
  put('F5', '=COLUMNS(Sales[[Units]:[Amount]])'); put('F6', '=Sales[[#Headers],[Amount]]'); put('F7', '=COUNTA(Sales[[#Headers],[#Data],[Region]])');
  put('F8', '=SUM(sales[AMOUNT])'); put('F9', '=ROWS(Sales[])'); put('G2', '=Sales[@Units]'); put('G1', '=Sales[@Units]'); put('G9', '=Sales[@Units]');
  put('H1', '=Sales[#Totals]'); put('H2', '=Sales[Nope]'); put('H3', '=Nope[Amount]'); put('H4', '=[Amount]'); put('H5', '=SUMIFS(Sales[Amount],Sales[Region],"East")');
  put('A1', '=SUM(Sales[Units])', 'Other');
  wb.recalculate();
  same([get('D2'), get('D3'), get('D4')], [20, 250, 330], '"@" reads the formula\'s own row, with or without the table named');
  same([get('F1'), get('F2'), get('F3'), get('F4'), get('F5')], [700, 20 + 250 + 330 + 10 + 20 + 30 + 40 + 100 + 250 + 300 + 50, 5, 4, 2],
    'a column, the table alone (its data, the Double column included), #All, #Data and a column range');
  same([get('F6'), get('F7'), get('F8'), get('F9')], ['Amount', 5, 700, 4], '#Headers, #Headers with #Data, names in any case, Table[]');
  same(get('G2'), 10, '"@" outside the table reads the table\'s cell on the formula\'s row');
  same([errorCode(get('G1')), errorCode(get('G9'))], ['#VALUE!', '#VALUE!'], '"@" on the header row or below the table is #VALUE!');
  same([errorCode(get('H1')), errorCode(get('H2')), errorCode(get('H3')), errorCode(get('H4'))], ['#REF!', '#REF!', '#NAME?', '#REF!'],
    'no totals row, no such column, no such table, a column named outside any table');
  same(get('H5'), 400, 'structured references in SUMIFS');
  same(get('A1', 'Other'), 100, 'a formula on another sheet names the table');
  // The table grows: formulas that name it read the new row.
  put('A6', 'South'); put('B6', 5); put('C6', 1000);
  wb.setTables('Sheet1', [{ name: 'Sales', top: 0, left: 0, bottom: 5, right: 3, header: true, totals: false, columns: ['Region', 'Units', 'Amount', 'Double'] }]);
  wb.recalculate();
  same([get('F1'), get('F4'), get('A1', 'Other'), get('F2') as number > 0], [1700, 5, 105, true], 'a grown table: its formulas read the new row');
  // A renamed column: references to the old name are #REF! until the formula follows.
  wb.setTables('Sheet1', [{ name: 'Sales', top: 0, left: 0, bottom: 5, right: 3, header: true, totals: false, columns: ['Region', 'Units', 'Revenue', 'Double'] }]);
  wb.recalculate();
  same(errorCode(get('F1')), '#REF!', 'a column that is gone is #REF!');
}

// A totals row: #Totals and SUBTOTAL over the data.
{
  const wb = new Workbook();
  wb.addSheet('S');
  const put = (ref: string, content: string | number) => { const [r, c] = at(ref); wb.setCell('S', r, c, typeof content === 'string' && content.startsWith('=') ? { formula: content } : { value: content }); };
  [['Item', 'Cost'], ['a', 3], ['b', 4], ['Total', '=SUBTOTAL(109,[Cost])']].forEach((line, r) => line.forEach((value, c) => put(`${'AB'[c]}${r + 1}`, value)));
  wb.setTables('S', [{ name: 'Costs', top: 0, left: 0, bottom: 3, right: 1, header: true, totals: true, columns: ['Item', 'Cost'] }]);
  put('D1', '=Costs[[#Totals],[Cost]]'); put('D2', '=ROWS(Costs)'); put('D3', '=ROWS(Costs[[#Data],[#Totals]])');
  wb.recalculate();
  const get = (ref: string) => { const [r, c] = at(ref); return wb.get('S', r, c).value; };
  same([get('B4'), get('D1'), get('D2'), get('D3')], [7, 7, 2, 3], 'totals row: SUBTOTAL over the data, #Totals, the data without it, #Data with #Totals');
}

// ---------- reading and writing the references ----------
{
  const node = parseFormula("Sales[Q'#1 ''x'']");
  same(node.type === 'structured' && [node.table, node.first], ['Sales', "Q#1 'x'"], "\"'\" keeps # and ' in a column name");
  const bracketed = parseFormula('Sales[[Total $ Amount]]');
  same(bracketed.type === 'structured' && bracketed.first, 'Total $ Amount', 'a column name in brackets of its own');
  const spaced = parseFormula('Sales[[#Headers], [Region]:[Amount]]');
  same(spaced.type === 'structured' && [spaced.items, spaced.first, spaced.last], [['headers'], 'Region', 'Amount'], 'spaces after the comma');
  for (const bad of ['Sales[[#This Row],[#Data]]', 'Sales[[#Headers],[#Totals]]', 'Sales[#Everything]', 'Sales[Amount', '[1]Sheet1!A1']) {
    let threw = false;
    try { parseFormula(bad); } catch (problem) { threw = problem instanceof FormulaSyntaxError; }
    same(threw, true, `${bad} is not read as a formula`);
  }
  const display = (text: string, table?: string) => printFormula(parseFormula(text), { mode: 'display', table });
  same([display('[@Units]*2', 'Sales'), display('Sales[@Units]', 'Sales'), display('Sales[@Units]'), display('[@[Sales Amount]]'), display("Sales[Q'#1]")],
    ['[@Units]*2', '[@Units]', 'Sales[@Units]', '[@[Sales Amount]]', "Sales[[Q'#1]]"], 'the display form');
  same([display('Sales[[#Headers],[Amount]]'), display('Sales[#All]'), display('Sales[[Units]:[Amount]]'), display('Sales[]')],
    ['Sales[[#Headers],[Amount]]', 'Sales[#All]', 'Sales[[Units]:[Amount]]', 'Sales[]'], 'items and column ranges');
  same([fileFormula('[@Units]*2', undefined, 'Sales'), fileFormula('SUM([Amount])', undefined, 'Sales'), fileFormula('[@Units]')],
    ['Sales[[#This Row],[Units]]*2', 'SUM(Sales[Amount])', null], 'a file names the table and writes "@" as [#This Row]');
}

// ---------- making and changing tables ----------
const textOf = (doc: ReturnType<typeof emptySheetDocument>) => (row: number, column: number) => {
  const cell = doc.sheets[0].cells[`${'ABCDEFGH'[column]}${row + 1}`];
  return cell?.v === undefined || cell.v === null ? '' : String(cell.v);
};
const fill = (doc: ReturnType<typeof emptySheetDocument>, rows: Array<Array<string | number>>, top = 0) => {
  const entries: Array<{ row: number; column: number; raw: string }> = [];
  rows.forEach((line, r) => line.forEach((value, c) => entries.push({ row: top + r, column: c, raw: String(value) })));
  enterText(doc, doc.sheets[0].id, entries);
};
const cellsOf = (doc: ReturnType<typeof emptySheetDocument>, refs: string[]) => refs.map(ref => { const cell = doc.sheets[0].cells[ref]; return cell?.f !== undefined ? `=${cell.f}` : cell?.v ?? null; });

{
  const doc = emptySheetDocument('t', 'T');
  const sheet = doc.sheets[0].id;
  fill(doc, [['Region', '', 'Region'], ['East', 10, 1], ['West', 20, 2]]);
  const patch = tables.makeTable(doc, sheet, { top: 0, left: 0, bottom: 2, right: 2 }, { header: true, text: textOf(doc) });
  same(doc.sheets[0].tables, [{ name: 'Table1', ref: 'A1:C3', header: true, columns: ['Region', 'Column2', 'Region2'], style: 'TableStyleMedium2' }], 'a table: a blank header named by place, a repeated one numbered on');
  same(cellsOf(doc, ['A1', 'B1', 'C1']), ['Region', 'Column2', 'Region2'], 'the header cells hold the column names');
  same(patch.label, 'Make table', 'one step to undo');
  applyPatch(doc, patch, true);
  same([doc.sheets[0].tables, cellsOf(doc, ['B1', 'C1'])], [undefined, [null, 'Region']], 'undo takes the table and its names back');

  // Without a header row, one is added above: the data moves down, and a formula that read it follows.
  const plain = emptySheetDocument('p', 'P');
  fill(plain, [[5, 6], [7, 8]]);
  enterText(plain, plain.sheets[0].id, [{ row: 0, column: 3, raw: '=A1+B2' }]);
  tables.makeTable(plain, plain.sheets[0].id, { top: 0, left: 0, bottom: 1, right: 1 }, { header: false, text: () => '' });
  same([plain.sheets[0].tables?.[0].ref, cellsOf(plain, ['A1', 'B1', 'A2', 'B3', 'D1'])], ['A1:B3', ['Column1', 'Column2', 5, 8, '=A2+B3']], 'a header row added above the data');

  // Refusals.
  const blocked = emptySheetDocument('b', 'B');
  fill(blocked, [['x', 'y'], [1, 2]]);
  blocked.sheets[0].merges = ['A2:B2'];
  let reason = '';
  try { tables.makeTable(blocked, blocked.sheets[0].id, { top: 0, left: 0, bottom: 1, right: 1 }, { header: true, text: textOf(blocked) }); } catch (problem) { reason = (problem as Error).message; }
  same(reason, 'A table cannot hold merged cells. Unmerge them first (Format > Merge cells).', 'merged cells are refused with the reason');
  same(tables.tableNameProblem(doc, 'Orders 2026') !== null && tables.tableNameProblem(doc, 'A1') !== null && tables.tableNameProblem(doc, 'R1C1') !== null && tables.tableNameProblem(doc, 'c') !== null
    && tables.tableNameProblem(doc, '2026Orders') !== null && tables.tableNameProblem(doc, 'TRUE') !== null, true, 'names with spaces, like cells, C or R, starting with a digit, or TRUE are refused');
  same([tables.tableNameProblem(doc, 'Orders_2026'), tables.tableNameProblem(doc, '\\Orders'), tables.tableNameProblem(doc, 'tbl.Sales')], [null, null, null], 'letters, digits, underscores, periods and a starting backslash are allowed');
}

// A sales table used by the edits below.
const salesBook = () => {
  const doc = emptySheetDocument('s', 'S');
  fill(doc, [['Region', 'Units', 'Amount'], ['East', 10, 100], ['West', 20, 250], ['East', 30, 300], ['North', 40, 50]]);
  tables.makeTable(doc, doc.sheets[0].id, { top: 0, left: 0, bottom: 4, right: 2 }, { header: true, name: 'Sales', text: textOf(doc) });
  enterText(doc, doc.sheets[0].id, [{ row: 0, column: 6, raw: '=SUM(Sales[Amount])' }, { row: 1, column: 6, raw: '=Sales[@Units]' }, { row: 2, column: 6, raw: '=ROWS(Sales)' }]);
  doc.names.push({ name: 'Totals', formula: 'SUM(Sales[Amount])' });
  return doc;
};
const typeAt = (doc: ReturnType<typeof emptySheetDocument>, row: number, column: number, raw: string) => {
  const typed = enterText(doc, doc.sheets[0].id, [{ row, column, raw }]);
  return { typed, follow: tables.followTables(doc, doc.sheets[0].id, [{ row, column }], textOf(doc)) };
};

{
  const doc = salesBook();
  const patch = tables.renameTable(doc, 'Sales', 'Orders')!;
  same([cellsOf(doc, ['G1', 'G2', 'G3']), doc.names[0].formula, doc.sheets[0].tables?.[0].name], [['=SUM(Orders[Amount])', '=Orders[@Units]', '=ROWS(Orders)'], 'SUM(Orders[Amount])', 'Orders'],
    'renaming a table changes every formula and name that names it');
  applyPatch(doc, patch, true);
  same(cellsOf(doc, ['G1', 'G3']), ['=SUM(Sales[Amount])', '=ROWS(Sales)'], 'undo puts the names back');
  let reason = '';
  try { tables.renameTable(doc, 'Sales', 'Totals'); } catch (problem) { reason = (problem as Error).message; }
  same(reason, '“Totals” is already a defined name in this workbook.', 'a name in use is refused');
}

{
  // A header typed: the column is renamed and formulas follow; a repeat is numbered on; a blank one is named by place.
  const doc = salesBook();
  typeAt(doc, 0, 2, 'Revenue');
  same([doc.sheets[0].tables?.[0].columns, cellsOf(doc, ['G1'])[0], doc.names[0].formula], [['Region', 'Units', 'Revenue'], '=SUM(Sales[Revenue])', 'SUM(Sales[Revenue])'], 'a renamed column: formulas and names follow');
  typeAt(doc, 0, 2, 'Units');
  same([doc.sheets[0].tables?.[0].columns[2], cellsOf(doc, ['C1'])[0]], ['Units2', 'Units2'], 'a repeated name is numbered on, in the cell too');
  typeAt(doc, 0, 1, '');
  same([doc.sheets[0].tables?.[0].columns[1], cellsOf(doc, ['B1', 'G2'])], ['Column2', ['Column2', '=Sales[@Column2]']], 'a cleared header is named by its place');
  typeAt(doc, 0, 0, '2026');
  same(cellsOf(doc, ['A1']), ['2026'], 'a header holds its name as text');
}

{
  // Typing just below: the table grows, and the row takes the formula its column shares.
  const doc = salesBook();
  typeAt(doc, 1, 3, '=[@Units]*2');
  const { follow } = typeAt(doc, 0, 3, 'Double');
  same([doc.sheets[0].tables?.[0].ref, doc.sheets[0].tables?.[0].columns[3]], ['A1:D5', 'Double'], 'typing just right of the table adds a column with the name typed');
  same(follow.fill, null, 'a header is never filled down');
  const calc = typeAt(doc, 2, 3, '=[@Units]*3');
  same(calc.follow.fill, null, 'a column with a formula in it already is not filled');
  const below = typeAt(doc, 5, 0, 'South');
  applyPatch(doc, below.follow.patch!, true); applyPatch(doc, below.follow.patch!);
  same(doc.sheets[0].tables?.[0].ref, 'A1:D6', 'typing just below makes the table grow');
  enterText(doc, doc.sheets[0].id, [{ row: 5, column: 4, raw: 'x' }]);
  same(tables.followTables(doc, doc.sheets[0].id, [{ row: 5, column: 4 }], textOf(doc)).patch?.sheets?.[0].after.tables?.[0].columns[4], 'Column5', 'a column added by typing a value is named by place');
}

{
  // A formula typed in an empty table column fills the column; one undo keeps it in one cell.
  const doc = salesBook();
  typeAt(doc, 0, 3, 'Double');
  const { typed, follow } = typeAt(doc, 2, 3, '=[@Units]*2');
  same(cellsOf(doc, ['D2', 'D3', 'D4', 'D5']), ['=[@Units]*2', '=[@Units]*2', '=[@Units]*2', '=[@Units]*2'], 'the formula fills the column');
  same([follow.fill?.label, typeof follow.message], ['Fill the column', 'string'], 'the fill is its own step, and it is said');
  applyPatch(doc, follow.fill!, true);
  same(cellsOf(doc, ['D2', 'D3', 'D5']), [null, '=[@Units]*2', null], 'undoing the fill keeps the formula in one cell');
  applyPatch(doc, typed!, true);
  same(cellsOf(doc, ['D3']), [null], 'undoing again takes the formula out');
  // A1 formulas fill moved by row, as fill down moves them.
  const plainFill = salesBook();
  typeAt(plainFill, 0, 3, 'Twice');
  typeAt(plainFill, 1, 3, '=B2*2');
  same(cellsOf(plainFill, ['D3', 'D5']), ['=B3*2', '=B5*2'], 'a cell reference moves down the column');
  const wb = sheetDocumentWorkbook(plainFill);
  same(wb.get('Sheet1', 4, 3).value, 80, 'the filled formula computes');
}

{
  // A totals row: Total and SUBTOTAL(109) under a number column, cleared when hidden.
  const doc = salesBook();
  const shown = tables.setTotalsRow(doc, doc.sheets[0].id, 'Sales', true, () => true)!;
  same([doc.sheets[0].tables?.[0].ref, doc.sheets[0].tables?.[0].totals, cellsOf(doc, ['A6', 'C6'])], ['A1:C6', true, ['Total', '=SUBTOTAL(109,[Amount])']], 'the totals row under the data');
  same(sheetDocumentWorkbook(doc).get('Sheet1', 5, 2).value, 700, 'its SUBTOTAL computes over the data rows');
  const busy = salesBook();
  enterText(busy, busy.sheets[0].id, [{ row: 5, column: 1, raw: 'note' }]);
  tables.setTotalsRow(busy, busy.sheets[0].id, 'Sales', true, column => column !== 0);
  same(cellsOf(busy, ['B6', 'B7']), [null, 'note'], 'cells under the table move down to make room');
  tables.setTotalsRow(doc, doc.sheets[0].id, 'Sales', false, () => true);
  same([doc.sheets[0].tables?.[0].ref, doc.sheets[0].tables?.[0].totals, cellsOf(doc, ['A6', 'C6'])], ['A1:C5', undefined, [null, null]], 'hiding it clears the row');
  applyPatch(doc, shown, true);
}

{
  // Convert to range: formulas name the cells, the header stays bold.
  const doc = salesBook();
  doc.sheets.push({ id: 'o', name: 'Other', cells: { A1: { f: 'SUM(Sales[Units])' } } });
  tables.convertToRange(doc, doc.sheets[0].id, 'Sales', () => undefined);
  same([doc.sheets[0].tables, cellsOf(doc, ['G1', 'G2', 'G3']), doc.sheets[1].cells.A1.f, doc.names[0].formula],
    [undefined, ['=SUM($C$2:$C$5)', '=$B2', '=ROWS($A$2:$C$5)'], 'SUM(Sheet1!$B$2:$B$5)', 'SUM(Sheet1!$C$2:$C$5)'], 'formulas that named the table name its cells');
  same(doc.styles[doc.sheets[0].cells.A1.s!]?.font?.bold, true, 'the header stays bold');
  same(sheetDocumentWorkbook(doc).get('Sheet1', 0, 6).value, 700, 'and compute the same');
}

// ---------- files ----------
{
  const doc = salesBook();
  typeAt(doc, 0, 3, 'Double');
  typeAt(doc, 1, 3, '=[@Units]*2');
  const parts = Object.fromEntries(writeXlsx(doc, { now: new Date('2026-12-08T10:00:00Z') }).parts);
  const sheetXml = parts['xl/worksheets/sheet1.xml'];
  same([sheetXml.includes('<f>Sales[[#This Row],[Units]]*2</f>'), sheetXml.includes('<f>SUM(Sales[Amount])</f>')], [true, true], 'the file writes "@" as [#This Row] with the table named');
  same(/<tableColumn id="4" name="Double"\/>/.test(parts['xl/tables/table1.xml']), true, 'the table part lists the new column');
  const enc = new TextEncoder();
  const back = readXlsx({ names: Object.keys(parts), read: name => (parts[name] === undefined ? undefined : enc.encode(parts[name])) }, { id: 'back' });
  same([back.sheets[0].cells.D2.f, back.sheets[0].cells.G2.f, back.sheets[0].tables?.[0].columns], ['[@Units]*2', 'Sales[@Units]', ['Region', 'Units', 'Amount', 'Double']], 'read back as Excel shows it');
  same(sheetDocumentWorkbook(back).get('Sheet1', 4, 3).value, 80, 'and computes');
  const ods = writeOds(doc);
  const content = ods.parts.find(([name]) => name === 'content.xml')![1];
  same([content.includes('table:formula="of:=[.$B2]*2"'), content.includes('of:=SUM([.$C$2:.$C$5])'), ods.fidelity.some(note => note.part === 'Table references')], [true, true, true],
    'an OpenDocument file writes the cells the references name, and says so');
}

if (failures.length) {
  console.error(`${failures.length} table check(s) failed:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('sheet tables: structured references, making, renaming, growing, totals, converting and files pass');
