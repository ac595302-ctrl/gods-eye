import assert from 'node:assert/strict';

// Sheet editing operations (F-407 C1c): geometry, typing, styling, merging, copy and paste with moving formulas, cut
// with references that follow, sheets renamed and removed, undo and redo, what a cell shows, readable colours, and the
// engine's list of changed cells. Expected values are worked out by hand from both suites' documented behaviour.
const { LineSizes, SheetGeometry, columnPixels, rowPixels } = await import('../src/platform/sheets/shared/sheetGeometry');
const ops = await import('../src/platform/sheets/shared/sheetOps');
const { editText, shownCell, readableText, contrast, parseColor } = await import('../src/platform/sheets/shared/sheetDisplay');
const { renameSheetReferences, dropSheetReferences, relocateReferences } = await import('../src/platform/sheets/shared/formula/references');
const { emptySheetDocument, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
const { Workbook } = await import('../src/platform/sheets/shared/workbook');
type Doc = ReturnType<typeof emptySheetDocument>;

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
/** The document as plain data: compared deeply, so the order cells were put back in does not matter. */
const snapshot = (doc: Doc) => JSON.parse(JSON.stringify(doc));

// ---------- geometry ----------
{
  same([columnPixels(8.43), rowPixels(15), columnPixels(0)], [64, 20, 0], 'default column 64 px, row 20 px');
  const lines = new LineSizes(100, 20, new Map([[2, 0], [3, 0], [5, 50]]));
  same([lines.start(0), lines.start(2), lines.start(4), lines.start(5), lines.start(6), lines.start(10)], [0, 40, 40, 60, 110, 190], 'starts with hidden and wide lines');
  same([lines.indexAt(0), lines.indexAt(39), lines.indexAt(40), lines.indexAt(59), lines.indexAt(60), lines.indexAt(109), lines.indexAt(110), lines.indexAt(1e9)], [0, 1, 4, 4, 5, 5, 6, 99], 'the line at a position never is a hidden one');
  same([lines.step(1, 1), lines.step(4, -1), lines.firstShown(2), lines.size(5), lines.size(7)], [4, 1, 4, 50, 20], 'moving skips hidden lines');
  const big = new LineSizes(1_048_576, 20, new Map([[1_000_000, 100]]));
  same([big.start(1_048_576), big.indexAt(20 * 1_000_000 + 99), big.indexAt(20 * 1_000_000 + 100)], [20 * 1_048_576 + 80, 1_000_000, 1_000_001], 'a million rows by binary search');
  const geometry = new SheetGeometry({ id: 's', name: 'S', cells: {}, merges: ['B2:C3', 'E5:E6'], columns: { '1': { size: 20 } }, rows: { '0': { hidden: true } } });
  same([geometry.columns.size(1), geometry.rows.size(0), geometry.mergeAt(2, 2), geometry.mergeAt(0, 0)], [145, 0, { top: 1, left: 1, bottom: 2, right: 2 }, null], 'sizes, hidden rows and merges');
  // C3:D3 takes B2:C3, which then touches D1:E2.
  same(new SheetGeometry({ id: 's', name: 'S', cells: {}, merges: ['B2:C3', 'D1:E2'] }).expand({ top: 2, left: 2, bottom: 2, right: 3 }), { top: 0, left: 1, bottom: 2, right: 4 }, 'a selection takes whole merged cells, again and again');
}

// ---------- typing ----------
{
  const doc = emptySheetDocument('d1', 'Book');
  const s = doc.sheets[0];
  ops.enterText(doc, 's1', [{ row: 0, column: 0, raw: '12%' }, { row: 0, column: 1, raw: '=A1*2' }, { row: 0, column: 2, raw: "'0123" }, { row: 0, column: 3, raw: '2026-03-15' }, { row: 0, column: 4, raw: '00123' }]);
  same([s.cells.A1.v, doc.styles[s.cells.A1.s!].numFmt, s.cells.B1, s.cells.C1, s.cells.D1.v, doc.styles[s.cells.D1.s!].numFmt, s.cells.E1], [0.12, '0%', { f: 'A1*2' }, { v: '0123' }, 46096, 'yyyy-mm-dd', { v: '00123' }], 'typed values, formats and formulas');
  const money = doc.styles.push({ numFmt: '"$"#,##0.00', font: { bold: true } }) - 1;
  s.cells.F1 = { v: 1, s: money, legacy: true, f: 'OLD()', kept: 4 } as never;
  ops.enterText(doc, 's1', [{ row: 0, column: 5, raw: '25%' }]);
  same(s.cells.F1, { v: 0.25, s: money }, 'typing keeps the cell’s own format and style; legacy and the kept value go');
  ops.setSheetFields(doc, 's1', { columns: { '7': { style: money } } }, 'x');
  ops.enterText(doc, 's1', [{ row: 4, column: 7, raw: '9' }]);
  same(s.cells.H5, { v: 9, s: money }, 'a cell typed into a styled column takes the column’s style');
  const before = snapshot(doc);
  const patch = ops.enterText(doc, 's1', [{ row: 0, column: 0, raw: '' }, { row: 9, column: 9, raw: 'x' }])!;
  same([s.cells.A1, s.cells.J10], [{ s: 1 }, { v: 'x' }], 'empty text clears the value and keeps the format');
  ops.applyPatch(doc, patch, true);
  same(snapshot(doc), before, 'undo restores the document exactly');
  ops.applyPatch(doc, patch);
  same(s.cells.J10, { v: 'x' }, 'redo writes again');
  same(ops.enterText(doc, 's1', [{ row: 9, column: 9, raw: 'x' }]), null, 'typing the same thing again changes nothing');
}

// ---------- styling ----------
{
  const doc = emptySheetDocument('d2', 'Book');
  const s = doc.sheets[0];
  s.cells.A1 = { v: 1 }; s.cells.B2 = { v: 2, s: doc.styles.push({ font: { italic: true } }) - 1 };
  const before = snapshot(doc);
  const patch = ops.styleAreas(doc, 's1', [{ top: 0, left: 0, bottom: 1, right: 1 }], style => ({ ...style, font: { ...style.font, bold: true } }), 'Bold')!;
  same([doc.styles[s.cells.A1.s!], doc.styles[s.cells.B2.s!], doc.styles[s.cells.A2.s!], s.cells.A2.v], [{ font: { bold: true } }, { font: { italic: true, bold: true } }, { font: { bold: true } }, undefined], 'bold on an area keeps each cell’s other styles');
  ops.applyPatch(doc, patch, true);
  same(snapshot(doc).sheets, before.sheets, 'undo of a style leaves the cells as they were');
  const whole = ops.styleAreas(doc, 's1', [{ top: 0, left: 2, bottom: 1_048_575, right: 3 }], style => ({ ...style, fill: { color: '#ffee00' } }), 'Fill')!;
  same([doc.styles[s.columns!['2'].style!], doc.styles[s.columns!['3'].style!], Object.keys(s.cells).length], [{ fill: { color: '#ffee00' } }, { fill: { color: '#ffee00' } }, 2], 'whole columns are styled as columns, not a million cells');
  ops.applyPatch(doc, whole, true);
  same(s.columns, undefined, 'undo removes the column style');
}

// ---------- merging, freezing, sizes ----------
{
  const doc = emptySheetDocument('d3', 'Book');
  const s = doc.sheets[0];
  s.cells.A1 = { v: 'keep' }; s.cells.B1 = { v: 'lost', s: doc.styles.push({ font: { bold: true } }) - 1 };
  same(ops.mergeLoses(s, { top: 0, left: 0, bottom: 0, right: 1 }), 1, 'a merge warns that one value goes');
  const before = snapshot(doc);
  const patch = ops.mergeArea(doc, 's1', { top: 0, left: 0, bottom: 0, right: 1 })!;
  same([s.merges, s.cells.A1, s.cells.B1], [['A1:B1'], { v: 'keep' }, { s: 1 }], 'merge keeps the top-left value and the other cell’s style');
  ops.mergeArea(doc, 's1', { top: 0, left: 1, bottom: 1, right: 2 });
  same(s.merges, ['B1:C2'], 'a merge across another replaces it');
  ops.unmergeAreas(doc, 's1', [{ top: 1, left: 2, bottom: 1, right: 2 }]);
  same(s.merges, undefined, 'unmerge by any cell inside');
  ops.applyPatch(doc, patch, true);
  same(s.cells.B1, { v: 'lost', s: 1 }, 'undo of a merge brings the value back');
  void before;
  ops.setFreeze(doc, 's1', 1, 2);
  same(s.freeze, { rows: 1, columns: 2 }, 'freeze');
  same(ops.setFreeze(doc, 's1', 1, 2), null, 'the same freeze again changes nothing');
  ops.setLineSizes(doc, 's1', 'columns', [0, 1], 20);
  ops.setLinesHidden(doc, 's1', 'columns', [1], true);
  same(s.columns, { '0': { size: 20 }, '1': { size: 20, hidden: true } }, 'sizes and hiding');
  const sized = ops.setLineSizes(doc, 's1', 'columns', [1], 12)!;
  same(s.columns!['1'], { size: 12 }, 'giving a hidden column a width shows it');
  ops.applyPatch(doc, sized, true);
  same(s.columns!['1'], { size: 20, hidden: true }, 'undo hides it again');
}

// ---------- copy and paste ----------
{
  const doc = emptySheetDocument('d4', 'Book');
  const s = doc.sheets[0];
  const bold = doc.styles.push({ font: { bold: true } }) - 1;
  s.cells.A1 = { v: 2 }; s.cells.A2 = { v: 3 }; s.cells.B1 = { f: 'A1*$A$1', s: bold }; s.cells.B2 = { f: 'SUM(A$1:A2)' };
  const values = new Map([['B1', 4], ['B2', 5]]);
  const clip = ops.copyArea(doc, 's1', { top: 0, left: 1, bottom: 1, right: 1 }, (row, column) => values.get(`${'AB'[column]}${row + 1}`));
  const pasted = ops.pasteClip(doc, 's1', { top: 4, left: 2, bottom: 4, right: 2 }, clip);
  same([s.cells.C5, s.cells.C6, pasted.area], [{ f: 'B5*$A$1', s: bold }, { f: 'SUM(B$1:B6)' }, { top: 4, left: 2, bottom: 5, right: 2 }], 'formulas move by the distance pasted; $ parts stay; the style travels');
  ops.pasteClip(doc, 's1', { top: 9, left: 0, bottom: 12, right: 1 }, clip);
  same([s.cells.A10?.f, s.cells.A12?.f, s.cells.B13?.f], ['#REF!*$A$1', '#REF!*$A$1', 'SUM(A$1:A13)'], 'a target twice the block is filled with copies; references off the sheet become #REF!');
  const values2 = ops.pasteClip(doc, 's1', { top: 20, left: 0, bottom: 20, right: 0 }, clip, 'values');
  same([s.cells.A21, s.cells.A22, values2.patch?.label], [{ v: 4 }, { v: 5 }, 'Paste values'], 'paste values writes the results');
  const external = ops.pasteClip(doc, 's1', { top: 30, left: 0, bottom: 30, right: 0 }, { rows: [[{ cell: { v: 'x' } }, { cell: { f: 'A1+1' } }]] });
  same([s.cells.A31, s.cells.B31, external.area.right], [{ v: 'x' }, { f: 'A1+1' }, 1], 'a block from outside is pasted as given');
}

// ---------- cut and paste ----------
{
  const doc = emptySheetDocument('d5', 'Book');
  const s = doc.sheets[0];
  doc.sheets.push({ id: 's2', name: 'Other sheet', cells: { A1: { f: 'Sheet1!A1+Sheet1!A1:A2+Sheet1!A1:B9' } } });
  s.cells.A1 = { v: 1 }; s.cells.A2 = { f: 'A1*2' }; s.cells.C1 = { f: 'SUM(A1:A2)+$A$1' };
  const before = snapshot(doc);
  const clip = { ...ops.copyArea(doc, 's1', { top: 0, left: 0, bottom: 1, right: 0 }, () => undefined), cut: true };
  const { patch } = ops.pasteClip(doc, 's1', { top: 4, left: 3, bottom: 4, right: 3 }, clip);
  same([s.cells.A1, s.cells.A2, s.cells.D5, s.cells.D6, s.cells.C1, doc.sheets[1].cells.A1.f],
    [undefined, undefined, { v: 1 }, { f: 'D5*2' }, { f: 'SUM(D5:D6)+$D$5' }, "Sheet1!D5+Sheet1!D5:D6+Sheet1!A1:B9"],
    'a cut moves the cells; references wholly inside follow them, on every sheet; a larger area stays');
  ops.applyPatch(doc, patch!, true);
  same(snapshot(doc), before, 'undo of a cut restores every cell and formula');
  const toOther = { ...ops.copyArea(doc, 's1', { top: 0, left: 0, bottom: 0, right: 0 }, () => undefined), cut: true };
  ops.pasteClip(doc, 's2', { top: 2, left: 2, bottom: 2, right: 2 }, toOther);
  same([s.cells.A2.f, s.cells.C1.f], ["'Other sheet'!C3*2", "SUM(A1:A2)+'Other sheet'!$C$3"], 'a cut to another sheet names the sheet in references that follow ($A$1 follows too; A1:A2 is only partly cut)');
}

// ---------- sheets ----------
{
  const doc = emptySheetDocument('d6', 'Book');
  doc.sheets[0].cells.A1 = { v: 5 };
  const added = ops.addSheet(doc, 's2');
  same([doc.sheets.map(sheet => sheet.name), doc.active], [['Sheet1', 'Sheet2'], 1], 'a new sheet is named and shown');
  doc.sheets[1].cells.A1 = { f: 'Sheet1!A1*2' }; doc.sheets[1].cells.A2 = { f: "SUM('Sheet1'!A1:A3)", link: '#Sheet1!B2' };
  doc.names.push({ name: 'Rate', formula: 'Sheet1!$A$1' }, { name: 'Local', formula: 'Sheet1!$B$1', sheet: 'Sheet1' });
  const before = snapshot(doc);
  const renamed = ops.renameSheet(doc, 's1', 'Data 2026')!;
  same([doc.sheets[0].name, doc.sheets[1].cells.A1.f, doc.sheets[1].cells.A2, doc.names], ['Data 2026', "'Data 2026'!A1*2", { f: "SUM('Data 2026'!A1:A3)", link: "#'Data 2026'!B2" },
    [{ name: 'Rate', formula: "'Data 2026'!$A$1" }, { name: 'Local', formula: "'Data 2026'!$B$1", sheet: 'Data 2026' }]], 'a rename reaches formulas, links and names');
  const wb = sheetDocumentWorkbook(doc);
  same(wb.get('Sheet2', 0, 0).value, 10, 'the renamed workbook computes');
  ops.applyPatch(doc, renamed, true);
  same(snapshot(doc), before, 'undo of a rename restores names and formulas');
  for (const name of ['', 'a/b', 'x'.repeat(32), 'sheet2', "'quoted'"]) if (!ops.sheetNameProblem(doc, name, 's1')) failures.push(`the sheet name ${JSON.stringify(name)} should be refused`);
  const removed = ops.removeSheet(doc, 's1');
  same([doc.sheets.map(sheet => sheet.name), doc.sheets[0].cells.A1.f, doc.names, doc.active], [['Sheet2'], '#REF!*2', [{ name: 'Rate', formula: '#REF!' }], 0], 'removing a sheet leaves #REF! where it was used');
  let refused = false; try { ops.removeSheet(doc, 's2'); } catch { refused = true; }
  same(refused, true, 'the last sheet cannot be removed');
  ops.applyPatch(doc, removed, true);
  same(snapshot(doc), before, 'undo of a removal restores the sheet and its uses');
  ops.applyPatch(doc, added, true);
  same([doc.sheets.length, doc.active], [1, 0], 'undo of an added sheet');
}

// ---------- formula rewrites ----------
same([
  renameSheetReferences("Sheet1!A1+sheet1!B2+'Sheet1'!C3+Other!A1+\"Sheet1!A1\"", 'Sheet1', 'My data'),
  dropSheetReferences('SUM(Old!A1:B2)+Old!C1#+A1', 'old'),
  relocateReferences('A1+A1:A2+A1:A3+A:A+$A$2', 'S', { sheet: 'S', top: 0, left: 0, bottom: 1, right: 0 }, 2, 1),
  renameSheetReferences('SUM(', 'A', 'B'),
], ["'My data'!A1+'My data'!B2+'My data'!C3+Other!A1+\"Sheet1!A1\"", 'SUM(#REF!)+#REF!+A1', 'B3+B3:B4+A1:A3+A:A+$B$4', 'SUM('], 'rename, removal and move rewrites keep the rest of the text');

// ---------- what a cell shows ----------
{
  same([shownCell(1234.5678, undefined, 8).text, shownCell(1234.5678, { numFmt: '#,##0.00' }, 8), shownCell(true, undefined, 8).align, shownCell('x', { align: { horizontal: 'right' } }, 8).align, shownCell(-1, { numFmt: '0;[Red]-0' }, 8).color],
    ['1234.568', { text: '1,234.57', color: undefined, align: 'right', numeric: true }, 'center', 'right', '#ff0000'], 'shown text, alignment and format colour');
  same([editText({ f: 'A1+1' }, undefined), editText({ v: 46096.5 }, { numFmt: 'yyyy-mm-dd' }), editText({ v: 0.604166666666667 }, { numFmt: 'h:mm' }), editText({ v: 0.125 }, { numFmt: '0.0%' }), editText({ v: '00123' }, undefined), editText({ v: '=x' }, undefined), editText({ v: 'TRUE' }, undefined), editText({ v: 'plain' }, undefined), editText({ v: 0.1 + 0.2 }, undefined), editText({ v: { e: '#N/A' } }, undefined)],
    ['=A1+1', '2026-03-15 12:00:00', '14:30:00', '12.5%', '00123', "'=x", "'TRUE", 'plain', '0.3', '#N/A'], 'the formula bar shows text that types back to the same cell');
  const theme = { surface: '#071321', text: '#dbe6f0', darkText: '#111827' };
  same([readableText(undefined, undefined, theme), readableText(undefined, '#ddebf7', theme), readableText('#1f4e79', '#ddebf7', theme)], ['#dbe6f0', '#111827', '#1f4e79'], 'automatic text follows the fill; a readable colour is kept');
  const moved = readableText('#000000', undefined, theme);
  if (contrast(parseColor(moved)!, parseColor('#071321')!) < 3) failures.push(`black text on the dark grid should be lightened, got ${moved}`);
  const dark = readableText('#1f4e79', undefined, theme);
  const [r, g, b] = parseColor(dark)!;
  if (!(b > r && contrast(parseColor(dark)!, parseColor('#071321')!) >= 3)) failures.push(`a dark blue should stay blue and become readable, got ${dark}`);
}

// ---------- the engine's list of changed cells ----------
{
  const wb = new Workbook({ trackChanges: true });
  wb.addSheet('S');
  wb.setCell('S', 0, 0, { value: 2 });
  wb.setCell('S', 0, 1, { formula: 'A1*2' });
  wb.setCell('S', 2, 0, { formula: 'SEQUENCE(A1)' });
  wb.recalculate();
  wb.takeChanges();
  wb.setCell('S', 0, 0, { value: 3 });
  wb.recalculate();
  const changed = wb.takeChanges();
  const covers = (row: number, column: number) => changed.some(area => area.sheet === 'S' && row >= area.top && row <= area.bottom && column >= area.left && column <= area.right);
  same([covers(0, 0), covers(0, 1), covers(2, 0), covers(4, 0), covers(5, 5)], [true, true, true, true, false], 'an edit lists itself, its readers and the spill it grew');
  same(wb.takeChanges(), [], 'the list starts again after it is taken');
  const quiet = new Workbook();
  quiet.addSheet('S'); quiet.setCell('S', 0, 0, { value: 1 }); quiet.recalculate();
  same(quiet.takeChanges(), [], 'a workbook that does not track changes gathers none');
}

assert.deepEqual(failures, [], `${failures.length} sheet operation checks failed:\n${failures.join('\n')}`);
console.log('sheet ops: geometry, typing, styling, merging, paste, cut, sheets, display, colours and changes pass');
