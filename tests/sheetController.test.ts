import assert from 'node:assert/strict';

// What a person does in a Sheet (F-407 C1c), without the screen: moving and selecting (with hidden lines, merged cells
// and data edges), Enter and Tab inside a selection, typing values and formulas (with a problem shown and missing
// brackets added), pointing at cells while writing a formula, Ctrl/Cmd+Enter, copy and paste (ours and other apps'),
// formats, merging, the name box, the status line, undo and redo. Expected results follow both suites' documented
// behaviour, worked out by hand.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
// The worker's global scope is this process's own (other libraries read self.Int8Array and the like).
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController, parseTsv, adjustDecimals, checkFormula, htmlTableCells } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { columnWidthPixels } = await import('../src/platform/sheets/shared/sheetText');
const { addSheet, applyPatch } = await import('../src/platform/sheets/shared/sheetOps');
const { JSDOM } = await import('jsdom');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
let onTheWay = 0;
const later = (deliver: () => void) => { onTheWay++; setTimeout(() => { try { deliver(); } finally { onTheWay--; } }, 0); };
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { later(() => scope.onmessage!({ data: structuredClone(data) })); }, terminate() {} };
  scope.postMessage = reply => later(() => worker.onmessage!({ data: structuredClone(reply) }));
  return worker as unknown as Worker;
};
// Until no message is on the way for three looks in a row: a fixed 5 ms was too short on a busy computer (22 Dec 2026).
const settle = async () => { for (let quiet = 0; quiet < 3; quiet = onTheWay ? 0 : quiet + 1) await new Promise(resolve => setTimeout(resolve, 5)); };

const doc = emptySheetDocument('ctl', 'Controller test');
const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
const c = new SheetController(session);
const id = doc.sheets[0].id;
const cell = (address: string) => doc.sheets[0].cells[address];
const at = () => ({ ...c.selection.active });
const type = (raw: string, direction: 'down' | 'right' | null = 'down') => { c.beginEdit({ text: raw }); return c.commitEdit(direction); };

// ---------- typing and moving ----------
type('Port'); type('DEHAM'); type('NLRTM');
c.select({ row: 0, column: 1 }); type('Calls'); type('12'); type('30'); type('=SUM(B2:B3)');
await settle();
same([cell('A2')?.v, cell('B2')?.v, cell('B4')?.f, session.value(id, 3, 1)], ['DEHAM', 12, 'SUM(B2:B3)', 42], 'typed values and a formula');
same(at(), { row: 4, column: 1 }, 'Enter moves down');
c.select({ row: 0, column: 3 }); type('12%', 'right');
same([cell('D1')?.v, doc.styles[cell('D1')?.s ?? 0]?.numFmt, at()], [0.12, '0%', { row: 0, column: 4 }], 'a percent keeps its format; Tab moves right');

// A formula that does not read stays open; missing brackets are added.
c.select({ row: 5, column: 0 });
c.beginEdit({ text: '=SUM(B2:B3' }); same(c.commitEdit('down'), true, 'missing bracket added');
same(cell('A6')?.f, 'SUM(B2:B3)', 'the bracket was added');
c.select({ row: 6, column: 0 });
c.beginEdit({ text: '=1+*2' });
same([c.commitEdit('down'), Boolean(c.edit?.problem?.startsWith('There is a problem with this formula')), cell('A7')], [false, true, undefined], 'a broken formula stays open with its problem');
c.cancelEdit();

// Tab, Tab, Enter returns to the column where the Tabs started.
c.select({ row: 10, column: 2 });
type('a', 'right'); type('b', 'right'); type('c', 'down');
same(at(), { row: 11, column: 2 }, 'Enter after Tabs returns to the first column');

// ---------- data edges, hidden lines, merged cells ----------
c.select({ row: 0, column: 0 });
c.move('down', { jump: true });
same(at(), { row: 2, column: 0 }, 'Cmd+Down stops at the last filled cell');
c.move('down', { jump: true });
same(at(), { row: 5, column: 0 }, 'Cmd+Down again jumps the gap to the next filled cell');
c.select({ row: 0, column: 0 });
c.move('right', { jump: true, extend: true });
same(c.range, { top: 0, left: 0, bottom: 0, right: 1 }, 'Shift+Cmd+Right selects to the data edge');
c.select({ row: 20, column: 0 });
c.move('right', { jump: true });
same(at(), { row: 20, column: 16_383 }, 'Cmd+Right on an empty row goes to the last column');
c.select({ row: 0, column: 0 });
c.resizeRows([1], 0);
same(doc.sheets[0].rows?.['1']?.size, 0, 'a row set to 0 is hidden');
c.move('down');
same(at(), { row: 2, column: 0 }, 'arrows skip a hidden row');
session.undo();
c.selectArea({ top: 20, left: 1, bottom: 21, right: 2 });
same(c.toggleMerge(), null, 'an empty area merges without asking');
c.select({ row: 20, column: 0 });
c.move('right'); same(at(), { row: 20, column: 1 }, 'into a merged cell');
same(c.range, { top: 20, left: 1, bottom: 21, right: 2 }, 'a merged cell is selected whole');
c.move('right'); same(at(), { row: 20, column: 3 }, 'out of a merged cell from its far side');
c.select({ row: 21, column: 2 });
same(at(), { row: 20, column: 1 }, 'a click inside a merged cell selects its top-left');

// ---------- Enter inside a selection ----------
c.selectArea({ top: 30, left: 0, bottom: 31, right: 1 });
c.advance('down'); same(at(), { row: 31, column: 0 }, 'Enter moves down inside the selection');
c.advance('down'); same(at(), { row: 30, column: 1 }, 'then to the next column');
c.advance('right'); same(at(), { row: 31, column: 0 }, 'Tab wraps to the next row');
same(c.range, { top: 30, left: 0, bottom: 31, right: 1 }, 'the selection stays');

// ---------- Ctrl/Cmd+Enter writes every selected cell ----------
c.selectArea({ top: 40, left: 0, bottom: 41, right: 1 });
c.beginEdit({ text: '7' }); c.commitEdit(null, { all: true });
same(['A41', 'B41', 'A42', 'B42'].map(address => cell(address)?.v), [7, 7, 7, 7], 'Cmd+Enter fills the selection');

// ---------- pointing while writing a formula ----------
c.select({ row: 50, column: 2 });
c.beginEdit({ text: '=' });
same(c.pointMove('up', false), true, 'an arrow after = points');
same(c.edit?.text, '=C50', 'the reference to the cell above');
c.pointMove('left', true);
same(c.edit?.text, '=B50:C50', 'Shift+arrow makes it an area');
c.setEditText('=B50:C50+', 9);
c.pointMove('down', false);
same(c.edit?.text, '=B50:C50+C52', 'after an operator, a new reference starts from the cell being edited');
c.setEditText('=B50:C50+C52*', 13);
const other = addSheet(doc, 's2'); applyPatch(doc, other); session.apply(other);
c.showSheet('s2');
same(c.edit !== null, true, 'a formula stays open while another sheet is shown');
c.select({ row: 0, column: 0 });
same(c.edit?.text, '=B50:C50+C52*Sheet2!A1', 'a click on another sheet points with its name');
c.commitEdit('down');
same([c.sheetId, cell('C51')?.f], [id, 'B50:C50+C52*Sheet2!A1'], 'the formula goes to its own cell and sheet');
c.select({ row: 60, column: 0 });
c.beginEdit({ text: '=SUM(A1', mode: 'enter' });
same(c.pointMove('down', false), false, 'in the middle of a reference an arrow does not point');
c.cancelEdit();
c.select({ row: 60, column: 0 });
c.beginEdit({ mode: 'edit' });
c.setEditText('=', 1);
same(c.pointMove('down', false), false, 'in edit mode (F2) arrows move the caret');
c.toggleEditMode();
same(c.pointMove('down', false), true, 'F2 again: arrows point');
c.cancelEdit();

// ---------- copy and paste ----------
c.selectArea({ top: 1, left: 1, bottom: 3, right: 1 });
const copied = c.copy()!;
same(copied.text, '12\r\n30\r\n42\r\n', 'copy gives the values shown, tab-separated');
same(copied.html.includes('<td>42</td>'), true, 'and an HTML table');
c.select({ row: 1, column: 5 });
c.paste({ text: copied.text });
await settle();
same([cell('F4')?.f, session.value(id, 3, 5)], ['SUM(F2:F3)', 42], 'our own paste keeps the formula, moved');
c.select({ row: 70, column: 0 });
c.paste({ text: 'Name\tShare\r\nalpha\t5%\r\n"two\nlines"\t1,234.5\r\n' });
same([cell('A71')?.v, cell('B72')?.v, cell('A73')?.v, cell('B73')?.v, doc.styles[cell('B73')?.s ?? 0]?.numFmt], ['Name', 0.05, 'two\nlines', 1234.5, '#,##0.0'], 'other apps\' text is read as typed');
same(c.range, { top: 70, left: 0, bottom: 72, right: 1 }, 'the pasted block is selected');
c.selectArea({ top: 1, left: 1, bottom: 2, right: 1 });
const cut = c.copy(true)!;
c.select({ row: 1, column: 7 });
c.paste({ text: cut.text });
await settle();
same([cell('B2'), cell('H2')?.v, cell('B4')?.f], [undefined, 12, 'SUM(H2:H3)'], 'a cut moves the cells and formulas follow');
c.undo();
same([cell('B2')?.v, cell('H2'), cell('B4')?.f], [12, undefined, 'SUM(B2:B3)'], 'undo puts the cut back');
c.redo(); c.undo();
c.selectArea({ top: 0, left: 0, bottom: 0, right: 0 }); c.selectArea({ top: 5, left: 5, bottom: 5, right: 5 }, { add: true });
same(c.copy(), null, 'several separate areas cannot be copied');
same(c.message?.startsWith('That command cannot be used on several separate areas'), true, 'and the reason is given');
c.clearMessage();

// ---------- formats ----------
c.select({ row: 1, column: 1 });
c.toggleFont('bold');
same(doc.styles[cell('B2')?.s ?? 0]?.font?.bold, true, 'bold on');
c.toggleFont('bold');
same(doc.styles[cell('B2')?.s ?? 0]?.font?.bold, undefined, 'bold off');
c.changeDecimals(1);
same(doc.styles[cell('B2')?.s ?? 0]?.numFmt, '0.0', 'more decimals on General 12 gives 0.0');
c.changeDecimals(-1); c.changeDecimals(-1);
same(doc.styles[cell('B2')?.s ?? 0]?.numFmt, '0', 'fewer decimals stops at none');
same([adjustDecimals('#,##0.00', 1), adjustDecimals('#,##0.00', -1), adjustDecimals('0%', 1), adjustDecimals('"$"#,##0_);("$"#,##0)', 1), adjustDecimals('yyyy-mm-dd', 1)],
  ['#,##0.000', '#,##0.0', '0.0%', '"$"#,##0.0_);("$"#,##0.0)', 'yyyy-mm-dd'], 'decimal places in formats');
c.selectArea({ top: 1, left: 0, bottom: 2, right: 0 });
same(c.toggleMerge(), { needsConfirm: 1 }, 'merging over content asks first');
same(doc.sheets[0].merges?.includes('A2:A3'), false, 'and has not merged');
c.toggleMerge(true);
same([doc.sheets[0].merges?.includes('A2:A3'), cell('A2')?.v, cell('A3')?.v], [true, 'DEHAM', undefined], 'merging keeps the top-left content');
c.undo();
same([doc.sheets[0].merges?.includes('A2:A3'), cell('A3')?.v], [false, 'NLRTM'], 'undo unmerges and restores');
c.freeze('here');
same(doc.sheets[0].freeze, { rows: 1, columns: 0 }, 'freeze above the active cell');
c.freeze('none');
same(doc.sheets[0].freeze, undefined, 'unfreeze');
// Gridlines belong to the sheet (both suites keep them in the file): hiding them is an edit that undo takes back.
same(c.gridlines, true, 'a new sheet shows its gridlines');
c.setGridlines(false);
same([c.gridlines, doc.sheets[0].gridlines, session.undoLabel], [false, false, 'Hide gridlines'], 'View > Gridlines hides them for this sheet');
c.undo();
same([c.gridlines, 'gridlines' in doc.sheets[0]], [true, false], 'undo shows them again; a sheet with gridlines holds no setting');

// ---------- the name box and the status line ----------
same([c.goTo('D4'), c.nameBoxText], [null, 'D4'], 'go to a cell');
same([c.goTo('b2:c3'), c.nameBoxText], [null, 'B2:C3'], 'go to an area');
// The grid shows the area's first cell (the active one), not its far corner; the next selection is shown as usual.
same([c.showsActiveCell, c.selection.active, c.selection.focus], [true, { row: 1, column: 1 }, { row: 2, column: 2 }], 'an area from the name box shows its active cell');
c.move('down', { extend: true });
same(c.showsActiveCell, false, 'extending it shows the moving corner again');
same([c.goTo('Sheet2!A1'), c.sheetId], [null, 's2'], 'go to another sheet');
c.showSheet(id);
same(c.goTo('Nowhere!A1'), 'There is no sheet called “Nowhere”.', 'an unknown sheet');
same(c.goTo('total'), '“total” is not a cell, an area, a table or a defined name.', 'an unknown name');
c.selectColumns(1, 1);
same(c.nameBoxText, 'B:B', 'a whole column');
const stats = c.stats();
// Column B holds Calls, 12, 30, =SUM (42), 7, 7 (Cmd+Enter), Share, 5% and 1,234.5 (the paste): 9 filled, 7 numbers.
same([stats?.count, stats?.numbers, stats?.sum], [9, 7, 1332.55], 'status line over a whole column: count, numbers, sum');
c.selectRows(1, 2);
same(c.nameBoxText, '2:3', 'whole rows');

// ---------- pieces ----------
same(parseTsv('a\t"b\t1"\r\n"say ""hi"""\t\r\n'), [['a', 'b\t1'], ['say "hi"', '']], 'tab-separated text with quotes');
same([checkFormula('SUM(1,2'), checkFormula('IF(A1>0,"(",1')], ['SUM(1,2)', 'IF(A1>0,"(",1)'], 'brackets added outside text');
const parse = (html: string) => new JSDOM(html).window.document;
same(htmlTableCells('<table><tr><td colspan="2">wide</td><td>x</td></tr><tr><td>1</td><td>2</td><td>3</td></tr></table>', parse), [['wide', '', 'x'], ['1', '2', '3']], 'an HTML table with a merged cell');
same(htmlTableCells('<p>no table</p>', parse), null, 'no table');

// Split text to columns (F-407 C1d-3): new number and date columns that keep the default width are widened to read in
// the same step to undo (text and a width set by hand are left); the message says what was done and goes on undo.
{
  const splitDoc = emptySheetDocument('split', 'Split widths');
  // 7 pixels a character, so the widths below are worked out by hand: 10 characters + 3 + 3 padding + 4 = 80.
  const splitSession = new SheetSession(splitDoc, { engine: new SheetEngine(fakeWorker), drafts: null, measure: (_font, text) => text.length * 7 });
  const s = new SheetController(splitSession);
  s.beginEdit({ text: 'Ruiz Delgado Fernández,34,2026-01-05,2026-03-09' }); s.commitEdit('down');
  s.beginEdit({ text: 'Ito,,2026-02-01,2026-04-30' }); s.commitEdit('down');
  s.resizeColumns([2], 50);
  const sheet = () => splitDoc.sheets[0];
  same(s.splitText({ top: 0, left: 0, bottom: 1, right: 0 }, { separator: 'comma', repeatedAsOne: false, quotes: true, asText: false }), true, 'the split is done');
  same(s.message, '2 cells split into 4 columns, A to D.', 'the message says what was split');
  same(splitSession.undoLabel, 'Split text to columns', 'one step to undo');
  same([sheet().columns?.['0']?.size, sheet().columns?.['1']?.size, Math.round(columnWidthPixels(sheet(), 2)), Math.round(columnWidthPixels(sheet(), 3))], [undefined, undefined, 50, 80],
    'long text and a short number leave their columns; a width set by hand stays; the date column is widened to 80 pixels');
  s.undo();
  same([s.message, sheet().columns?.['3']?.size, sheet().cells.A1?.v], [null, undefined, 'Ruiz Delgado Fernández,34,2026-01-05,2026-03-09'], 'undo: the message goes, the width and the text come back');
  s.redo();
  same([s.message, Math.round(columnWidthPixels(sheet(), 3)), sheet().cells.D2?.v], [null, 80, 46142], 'redo: the split and its width together');
  splitSession.dispose();
}

session.dispose();
assert.deepEqual(failures, [], `${failures.length} sheet controller checks failed:\n${failures.join('\n')}`);
console.log('sheet controller: typing, moving, edges, merges, Enter/Tab, pointing, paste, cut, formats, name box and status pass');
