import assert from 'node:assert/strict';

// Inserting and deleting rows, columns and cells (F-407 C1c-2). Expected formulas and values are worked out by hand
// from both suites' documented behaviour: references follow the cells they name (absolute ones too), an area grows when
// lines are inserted inside it and loses only its deleted lines, a reference to deleted cells is #REF!, whole-row
// references ignore column shifts, and a shift of cells inside a band leaves references that cross the band alone.
const { shiftCells, shiftReferenceText, shiftFormula, shiftProblem } = await import('../src/platform/sheets/shared/sheetStructure');
const { applyPatch } = await import('../src/platform/sheets/shared/sheetOps');
const { emptySheetDocument, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
type Doc = ReturnType<typeof emptySheetDocument>;

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const snapshot = (doc: Doc) => JSON.parse(JSON.stringify(doc));
const formulas = (doc: Doc, sheet: number) => Object.fromEntries(Object.entries(doc.sheets[sheet].cells).map(([address, cell]) => [address, cell.f !== undefined ? '=' + cell.f : cell.v ?? (cell.s ? `style ${cell.s}` : null)]));
const value = (doc: Doc, sheet: string, address: string) => {
  const match = /^([A-Z]+)(\d+)$/.exec(address)!;
  const column = [...match[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  const result = sheetDocumentWorkbook(doc).get(sheet, Number(match[2]) - 1, column).value;
  return typeof result === 'object' && result !== null && 'code' in result ? (result as { code: string }).code : result;
};

/** Data: A1:A3 = 10, 20, 30; A4 = SUM(A1:A3); B1 = A2*2; B2 = $A$3; D5 = SUM(2:3). Other: A1 = Data!A3+1,
 * A2 = SUM(Data!A2:A4). A workbook name Total = Data!$A$4; A6:B7 merged; two rows frozen; row 2 is 30 points high. */
function sample(): Doc {
  const doc = emptySheetDocument('structure', 'Structure');
  doc.sheets[0] = { id: 's1', name: 'Data', cells: {
    A1: { v: 10 }, A2: { v: 20 }, A3: { v: 30 }, A4: { f: 'SUM(A1:A3)' }, B1: { f: 'A2*2' }, B2: { f: '$A$3' }, D5: { f: 'SUM(2:3)' },
  }, merges: ['A6:B7'], freeze: { rows: 2, columns: 0 }, rows: { '1': { size: 30 } } };
  doc.sheets.push({ id: 's2', name: 'Other', cells: { A1: { f: 'Data!A3+1' }, A2: { f: 'SUM(Data!A2:A4)' } } });
  doc.names = [{ name: 'Total', formula: 'Data!$A$4' }];
  return doc;
}

// ---------- one reference ----------
{
  const insertRows = (at: number, count: number) => ({ axis: 'rows' as const, at, count });
  same(shiftReferenceText('A1:C9', insertRows(4, 3)), 'A1:C12', 'an area grows when rows are inserted inside it');
  same(shiftReferenceText('B$5', { axis: 'rows', at: 4, count: -1 }), null, 'a reference to a deleted row is gone');
  same(shiftReferenceText('$C:$E', { axis: 'columns', at: 3, count: -1 }), '$C:$D', 'whole columns lose a deleted column');
  same(shiftReferenceText('3:7', { axis: 'rows', at: 0, count: -2 }), '1:5', 'whole rows move up');
  same(shiftReferenceText('3:7', { axis: 'columns', at: 0, count: 4 }), '3:7', 'whole rows ignore inserted columns');
  same(shiftReferenceText('A1:A1048576', insertRows(9, 1)), 'A1:A1048576', 'an area to the last row keeps its end');
  same(shiftReferenceText('A1:B5', { ...insertRows(2, 1), band: { from: 0, to: 0 } }), 'A1:B5', 'an area that crosses the band is left as written');
  same(shiftReferenceText('A1:A5', { ...insertRows(2, 1), band: { from: 0, to: 0 } }), 'A1:A6', 'an area inside the band grows');
  same(shiftReferenceText('C3:A1', insertRows(1, 1)), 'A1:C4', 'corners written backwards still move');
  same(shiftFormula('A2#+1', 'S', 'S', insertRows(0, 1)), 'A3#+1', 'a spill reference moves');
  same(shiftFormula('Other!A5+A5', 'S', 'S', insertRows(0, 1)), 'Other!A5+A6', 'only references to the shifted sheet move');
  same(shiftFormula("'My data'!B2*2", 'Other', 'My data', insertRows(0, 1)), "'My data'!B3*2", 'a quoted sheet name keeps its quotes');
  same(shiftFormula("SUM('My data'!B2:B4)", 'Other', 'my DATA', { axis: 'rows', at: 0, count: -5 }), 'SUM(#REF!)', 'a wholly deleted area is #REF!, sheet named without case');
  same(shiftFormula('"A1"&A1', 'S', 'S', insertRows(0, 1)), '"A1"&A2', 'text that looks like a reference stays');
}

// ---------- insert two rows above row 2 ----------
{
  const doc = sample();
  const before = snapshot(doc);
  const patch = shiftCells(doc, { sheet: 's1', axis: 'rows', at: 1, count: 2 })!;
  same(patch.label, 'Insert rows', 'label');
  same(formulas(doc, 0), { A1: 10, A4: 20, A5: 30, A6: '=SUM(A1:A5)', B1: '=A4*2', B4: '=$A$5', D7: '=SUM(4:5)' }, 'cells move down; references follow');
  same(formulas(doc, 1), { A1: '=Data!A5+1', A2: '=SUM(Data!A4:A6)' }, 'other sheets follow');
  same(doc.names, [{ name: 'Total', formula: 'Data!$A$6' }], 'names follow');
  same([doc.sheets[0].merges, doc.sheets[0].freeze, doc.sheets[0].rows], [['A8:B9'], { rows: 4, columns: 0 }, { '3': { size: 30 } }], 'merges, frozen rows and row heights move');
  same([value(doc, 'Data', 'A6'), value(doc, 'Data', 'B1'), value(doc, 'Data', 'D7'), value(doc, 'Other', 'A1'), value(doc, 'Other', 'A2')], [60, 40, 80, 31, 110], 'the workbook computes the same values');
  applyPatch(doc, patch, true);
  same(snapshot(doc), before, 'undo restores everything');
  applyPatch(doc, patch);
  same(formulas(doc, 0).A6, '=SUM(A1:A5)', 'redo');
}

// ---------- delete rows 2 and 3 ----------
{
  const doc = sample();
  const before = snapshot(doc);
  const patch = shiftCells(doc, { sheet: 's1', axis: 'rows', at: 1, count: -2 })!;
  same(patch.label, 'Delete rows', 'label');
  same(formulas(doc, 0), { A1: 10, A2: '=SUM(A1:A1)', B1: '=#REF!*2', D3: '=SUM(#REF!)' }, 'deleted cells go; references to them are #REF!; areas shrink');
  same(formulas(doc, 1), { A1: '=#REF!+1', A2: '=SUM(Data!A2:A2)' }, 'other sheets: #REF! and a shrunk area');
  same(doc.names, [{ name: 'Total', formula: 'Data!$A$2' }], 'the name follows its cell');
  same([doc.sheets[0].merges, doc.sheets[0].freeze, doc.sheets[0].rows], [['A4:B5'], { rows: 1, columns: 0 }, undefined], 'merges move up, one frozen row is left, the deleted row height goes');
  same([value(doc, 'Data', 'A2'), value(doc, 'Data', 'B1'), value(doc, 'Data', 'D3'), value(doc, 'Other', 'A1'), value(doc, 'Other', 'A2')], [10, '#REF!', '#REF!', '#REF!', 10], 'values after the delete');
  applyPatch(doc, patch, true);
  same(snapshot(doc), before, 'undo restores deleted cells and formulas');
}

// ---------- insert a column before A ----------
{
  const doc = sample();
  shiftCells(doc, { sheet: 's1', axis: 'columns', at: 0, count: 1 });
  same(formulas(doc, 0), { B1: 10, B2: 20, B3: 30, B4: '=SUM(B1:B3)', C1: '=B2*2', C2: '=$B$3', E5: '=SUM(2:3)' }, 'cells move right; whole-row references stay');
  same([formulas(doc, 1), doc.names[0].formula, doc.sheets[0].merges, doc.sheets[0].freeze], [{ A1: '=Data!B3+1', A2: '=SUM(Data!B2:B4)' }, 'Data!$B$4', ['B6:C7'], { rows: 2, columns: 0 }], 'other sheets, names and merges follow; frozen rows stay');
}

// ---------- insert cells in A2:A3, shift down ----------
{
  const doc = sample();
  same(shiftProblem(doc, { sheet: 's1', axis: 'rows', at: 1, count: 2, band: { from: 0, to: 0 } }), 'Part of the merged area A6:B7 would move. Unmerge it first, or select whole rows.', 'a shift that would split a merged area is refused');
  delete doc.sheets[0].merges;
  const before = snapshot(doc);
  const patch = shiftCells(doc, { sheet: 's1', axis: 'rows', at: 1, count: 2, band: { from: 0, to: 0 } })!;
  same(patch.label, 'Insert cells', 'label');
  same(formulas(doc, 0), { A1: 10, A4: 20, A5: 30, A6: '=SUM(A1:A5)', B1: '=A4*2', B2: '=$A$5', D5: '=SUM(2:3)' }, 'only column A moves; B and D stay; whole rows stay');
  same([formulas(doc, 1), doc.sheets[0].freeze, doc.sheets[0].rows], [{ A1: '=Data!A5+1', A2: '=SUM(Data!A4:A6)' }, { rows: 2, columns: 0 }, { '1': { size: 30 } }], 'frozen rows and row heights stay for a cell shift');
  applyPatch(doc, patch, true);
  same(snapshot(doc), before, 'undo of a cell shift');
}

// ---------- delete cells B1:B2, shift left ----------
{
  const doc = sample();
  doc.sheets[0].cells.C1 = { v: 'c1' };
  doc.sheets[0].cells.C3 = { v: 'c3' };
  doc.sheets[1].cells.B1 = { f: 'Data!C1&Data!C3' };
  shiftCells(doc, { sheet: 's1', axis: 'columns', at: 1, count: -1, band: { from: 0, to: 1 } });
  same([doc.sheets[0].cells.B1, doc.sheets[0].cells.C1, doc.sheets[0].cells.C3, doc.sheets[1].cells.B1], [{ v: 'c1' }, undefined, { v: 'c3' }, { f: 'Data!B1&Data!C3' }], 'rows 1-2 move left; row 3 stays');
}

// ---------- formats, tables, limits ----------
{
  const doc = emptySheetDocument('fmt', 'Formats');
  doc.styles.push({ font: { bold: true } });
  doc.sheets[0].cells = { A1: { v: 'Port', s: 1 }, B1: { v: 'Calls', s: 1 }, A2: { v: 'DEHAM' }, B2: { v: 12 } };
  doc.sheets[0].rows = { '0': { style: 1 } };
  shiftCells(doc, { sheet: 's1', axis: 'rows', at: 1, count: 1 });
  same([doc.sheets[0].cells.A2, doc.sheets[0].cells.B2, doc.sheets[0].cells.A3, doc.sheets[0].rows], [{ s: 1 }, { s: 1 }, { v: 'DEHAM' }, { '0': { style: 1 }, '1': { style: 1 } }], 'an inserted row takes the formatting of the row above');

  const tables = emptySheetDocument('tables', 'Tables');
  tables.sheets[0].tables = [{ name: 'Ports', ref: 'A1:C4', header: true, columns: ['Port', 'Calls', 'Share'] }];
  shiftCells(tables, { sheet: 's1', axis: 'columns', at: 1, count: 1 });
  same(tables.sheets[0].tables, [{ name: 'Ports', ref: 'A1:D4', header: true, columns: ['Port', 'Column1', 'Calls', 'Share'] }], 'a column inserted in a table is named Column1');
  shiftCells(tables, { sheet: 's1', axis: 'columns', at: 2, count: -1 });
  same(tables.sheets[0].tables, [{ name: 'Ports', ref: 'A1:C4', header: true, columns: ['Port', 'Column1', 'Share'] }], 'a deleted table column leaves its list');
  shiftCells(tables, { sheet: 's1', axis: 'rows', at: 0, count: -1 });
  same(tables.sheets[0].tables, undefined, 'deleting the header row removes the table');

  const full = emptySheetDocument('full', 'Full');
  full.sheets[0].cells = { A1048576: { v: 1 } };
  assert.throws(() => shiftCells(full, { sheet: 's1', axis: 'rows', at: 5, count: 1 }), /last rows of the sheet/);
  same(full.sheets[0].cells, { A1048576: { v: 1 } }, 'a refused insert changes nothing');
  same(shiftCells(full, { sheet: 's1', axis: 'rows', at: 5, count: 0 }), null, 'no lines, no change');
}

// ---------- a million rows: cost follows the cells held, not the sheet size ----------
{
  const doc = emptySheetDocument('big', 'Big');
  for (let row = 0; row < 20_000; row++) doc.sheets[0].cells[`A${row + 1}`] = row % 10 === 9 ? { f: `SUM(A${row - 8}:A${row})` } : { v: row };
  const started = performance.now();
  shiftCells(doc, { sheet: 's1', axis: 'rows', at: 0, count: 1 });
  const ms = performance.now() - started;
  same(doc.sheets[0].cells.A11, { f: 'SUM(A2:A10)' }, 'formulas in a long column move');
  if (ms > 1500) failures.push(`20,000 cells took ${Math.round(ms)} ms to insert a row (budget 1,500 ms)`);
}

assert.deepEqual(failures, [], `${failures.length} sheet structure checks failed:\n${failures.join('\n')}`);
console.log('sheet structure: rows, columns and cells insert and delete with references, names, merges, tables and undo');
process.exit(0);
