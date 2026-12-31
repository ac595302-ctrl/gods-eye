import assert from 'node:assert/strict';

// Paste special (F-407 C1c-3d): what a paste writes, the sums it makes with the cells there, skipping the copy's empty
// cells, turning rows into columns (with formulas that point into the turned block), column widths, links, text from
// another app, the dialog's summary and the keys. Expected values are worked out by hand from both suites' published
// help (paste options; paste special) and written out below each case.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const ops = await import('../src/platform/sheets/shared/sheetOps');
const { transposeFormula } = await import('../src/platform/sheets/shared/formula/references');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { sheetKey } = await import('../src/platform/sheets/ui/sheetKeys');
const { pasteSummary } = await import('../src/platform/sheets/ui/SheetPasteSpecial');
type Doc = ReturnType<typeof emptySheetDocument>;

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const area = (top: number, left: number, bottom = top, right = left) => ({ top, left, bottom, right });
/** A1 10, A2 20, A3 =A1+A2 (30); B1 "text", B2 empty, B3 5 shown as 0.00 with a bottom border. Column A is 20 wide. */
function book(): { doc: Doc; valueAt: (row: number, column: number) => number | string | undefined; numbers: number } {
  const doc = emptySheetDocument('paste', 'Paste');
  const numbers = doc.styles.push({ numFmt: '0.00', border: { bottom: { style: 'thin' } } }) - 1;
  doc.sheets[0].cells = { A1: { v: 10 }, A2: { v: 20 }, A3: { f: 'A1+A2' }, B1: { v: 'text' }, B3: { v: 5, s: numbers } };
  doc.sheets[0].columns = { '0': { size: 20 } };
  const values: Record<string, number | string> = { A1: 10, A2: 20, A3: 30, B1: 'text', B3: 5 };
  return { doc, numbers, valueAt: (row, column) => values[`${'AB'[column] ?? '?'}${row + 1}`] };
}
const cells = (doc: Doc) => doc.sheets[0].cells;
const styleOf = (doc: Doc, address: string) => doc.styles[cells(doc)[address]?.s ?? 0];

// ---------- turning references ----------
{
  // A3's formula pasted transposed at E1: A1 is two rows up, so it becomes two columns left (C1); A2 one column left (D1).
  same(transposeFormula('A1+A2', { row: 2, column: 0 }, { row: 0, column: 4 }), 'C1+D1', 'relative references turn with the block');
  same(transposeFormula('SUM(A1:A2)', { row: 2, column: 0 }, { row: 0, column: 4 }), 'SUM(C1:D1)', 'an area turns corner by corner');
  same(transposeFormula('$A$1+A2', { row: 2, column: 0 }, { row: 0, column: 4 }), '$A$1+D1', 'an absolute reference stays');
  // A$1 has an absolute row: it moves as a plain paste would, by (−2 rows, +4 columns): the column A goes to E.
  same(transposeFormula('A$1*2', { row: 2, column: 0 }, { row: 0, column: 4 }), 'E$1*2', 'a reference with an absolute part moves as pasted');
  same(transposeFormula('Data!A1', { row: 2, column: 0 }, { row: 0, column: 4 }), 'Data!C1', 'a reference to another sheet keeps its sheet');
  // A1 is five rows above A6; turned, five columns left of A1: off the sheet.
  same(transposeFormula('A1+1', { row: 5, column: 0 }, { row: 0, column: 0 }), '#REF!+1', 'a reference turned off the sheet becomes #REF!');
}

// ---------- transposed, values, formats ----------
{
  const { doc, valueAt, numbers } = book();
  const clip = ops.copyArea(doc, 's1', area(0, 0, 2, 1), valueAt);
  same(clip.columns, [20, 8.43], 'a copy keeps its columns\' widths');
  const turned = ops.pasteClip(doc, 's1', area(0, 3), clip, { what: 'all', transpose: true });
  // Three rows by two columns turn into two rows by three columns at D1:F2.
  same([turned.area, turned.patch?.label], [area(0, 3, 1, 5), 'Paste transposed'], 'the turned block and its name for undo');
  same([cells(doc).D1, cells(doc).E1, cells(doc).F1, cells(doc).D2, cells(doc).E2, cells(doc).F2], [{ v: 10 }, { v: 20 }, { f: 'D1+E1' }, { v: 'text' }, undefined, { v: 5, s: numbers }],
    'A1:A3 becomes D1:F1 (the sum now reads the turned cells) and B1:B3 becomes D2:F2 with its look');

  const values = ops.pasteClip(doc, 's1', area(0, 7), clip, 'values');
  same([cells(doc).H3, cells(doc).I3, values.patch?.label], [{ v: 30 }, { v: 5 }, 'Paste values'], 'values: the formula\'s result, without the look');

  cells(doc).S3 = { v: 42 };
  ops.pasteClip(doc, 's1', area(0, 18), clip, 'formats');
  same([cells(doc).T3, cells(doc).S3], [{ s: numbers }, { v: 42 }], 'formats only: the look, and what the cells hold stays');
}

// ---------- sums with the cells there ----------
{
  const { doc, valueAt } = book();
  cells(doc).J1 = { v: 1 }; cells(doc).J2 = { v: 'x' }; cells(doc).J3 = { f: 'J1*2' };
  const clip = ops.copyArea(doc, 's1', area(0, 0, 2, 0), valueAt);
  const added = ops.pasteClip(doc, 's1', area(0, 9), clip, { what: 'values', operation: 'add' });
  // 1 + 10 = 11; "x" is text and stays; a formula there joins the copied value: (J1*2)+30.
  same([cells(doc).J1, cells(doc).J2, cells(doc).J3, added.leftText, added.patch?.label], [{ v: 11 }, { v: 'x' }, { f: '(J1*2)+30' }, 1, 'Paste and add'], 'add values');
}
{
  const { doc, valueAt } = book();
  cells(doc).J3 = { f: 'J1*2' };
  const clip = ops.copyArea(doc, 's1', area(0, 0, 2, 0), valueAt);
  ops.pasteClip(doc, 's1', area(0, 9), clip, { what: 'all', operation: 'add' });
  // A3's formula moved from A3 to J3 is J1+J2; joined with the formula there.
  same([cells(doc).J1, cells(doc).J2, cells(doc).J3], [{ v: 10 }, { v: 20 }, { f: '(J1*2)+(J1+J2)' }], 'add with formulas: empty cells count as zero, formulas join');
}
{
  const doc = emptySheetDocument('sums', 'Sums');
  const s = doc.sheets[0];
  s.cells = { P1: { v: 5 }, P2: { v: 7 }, P3: { v: 0.3 }, P4: { f: 'K1' }, P6: { v: true } };
  const one = (value: number | undefined) => ({ rows: [[value === undefined ? {} : { cell: { v: value } }]] });
  ops.pasteClip(doc, 's1', area(0, 15), one(0), { what: 'all', operation: 'divide' });
  ops.pasteClip(doc, 's1', area(1, 15), one(undefined), { what: 'all', operation: 'multiply' });
  ops.pasteClip(doc, 's1', area(2, 15), one(0.1), { what: 'all', operation: 'subtract' });
  ops.pasteClip(doc, 's1', area(3, 15), one(-2), { what: 'all', operation: 'multiply' });
  ops.pasteClip(doc, 's1', area(4, 15), one(5), { what: 'all', operation: 'add' });
  const left = ops.pasteClip(doc, 's1', area(5, 15), one(1), { what: 'all', operation: 'add' });
  same([s.cells.P1, s.cells.P2, s.cells.P3, s.cells.P4, s.cells.P5, s.cells.P6, left.leftText],
    [{ v: { e: '#DIV/0!' } }, { v: 0 }, { v: 0.2 }, { f: '(K1)*(-2)' }, { v: 5 }, { v: true }, 1],
    '5 ÷ 0 is #DIV/0!; 7 × an empty cell is 0; 0.3 − 0.1 is 0.2 at 15 digits; a negative number is bracketed; empty + 5 is 5; TRUE stays');
}

// ---------- skipping empty cells; all except borders; number formats; column widths ----------
{
  const { doc, valueAt, numbers } = book();
  const clip = ops.copyArea(doc, 's1', area(0, 1, 2, 1), valueAt);
  cells(doc).L2 = { v: 99 }; cells(doc).R2 = { v: 99 };
  ops.pasteClip(doc, 's1', area(0, 11), clip, { what: 'all', skipBlanks: true });
  ops.pasteClip(doc, 's1', area(0, 17), clip, 'all');
  same([cells(doc).L1, cells(doc).L2, cells(doc).L3, cells(doc).R2], [{ v: 'text' }, { v: 99 }, { v: 5, s: numbers }, undefined], 'skip blanks keeps L2; without it the empty cell clears R2');

  const framed = doc.styles.push({ border: { left: { style: 'thick' } }, fill: { color: '#ff0000' } }) - 1;
  cells(doc).M3 = { v: 1, s: framed };
  ops.pasteClip(doc, 's1', area(0, 12), clip, 'allButBorders');
  same([cells(doc).M3?.v, styleOf(doc, 'M3')], [5, { numFmt: '0.00', border: { left: { style: 'thick' } } }], 'all except borders: the copy\'s look without its borders; the target keeps its own');

  const green = doc.styles.push({ fill: { color: '#00ff00' } }) - 1;
  cells(doc).T3 = { v: 1, s: green };
  ops.pasteClip(doc, 's1', area(0, 19), clip, 'valuesAndNumbers');
  same([cells(doc).T3?.v, styleOf(doc, 'T3')], [5, { fill: { color: '#00ff00' }, numFmt: '0.00' }], 'values and number formats keep the target\'s fill');

  const row3 = ops.copyArea(doc, 's1', area(2, 0, 2, 1), valueAt);
  ops.pasteClip(doc, 's1', area(2, 20), row3, 'formulasAndNumbers');
  same([cells(doc).U3, cells(doc).V3?.v, styleOf(doc, 'V3')], [{ f: 'U1+U2' }, 5, { numFmt: '0.00' }], 'formulas and number formats: the formula moves, the format comes, borders do not');
}
{
  const { doc, valueAt } = book();
  const clip = ops.copyArea(doc, 's1', area(0, 0, 0, 1), valueAt);
  doc.sheets[0].columns = { ...doc.sheets[0].columns, '4': { size: 30 } };
  const widths = ops.pasteClip(doc, 's1', area(0, 3, 0, 6), clip, 'columnWidths');
  // Four target columns are twice the two copied: D and F take A's 20, E and G the default.
  same([doc.sheets[0].columns?.['3'], doc.sheets[0].columns?.['4'], doc.sheets[0].columns?.['5'], doc.sheets[0].columns?.['6'], widths.patch?.label, cells(doc).D1],
    [{ size: 20 }, undefined, { size: 20 }, undefined, 'Paste column widths', undefined], 'column widths only: widths repeat across, cells untouched');
}

// ---------- links ----------
{
  const { doc, valueAt } = book();
  doc.sheets.push({ id: 's2', name: 'Port calls', cells: {} });
  const one = ops.pasteLinks(doc, 's1', area(0, 13), ops.copyArea(doc, 's1', area(0, 0), valueAt));
  const block = ops.pasteLinks(doc, 's2', area(4, 1), ops.copyArea(doc, 's1', area(0, 0, 1, 1), valueAt));
  same([cells(doc).N1, doc.sheets[1].cells.B5, doc.sheets[1].cells.C5, doc.sheets[1].cells.B6, doc.sheets[1].cells.C6],
    [{ f: '$A$1' }, { f: 'Sheet1!A1' }, { f: 'Sheet1!B1' }, { f: 'Sheet1!A2' }, { f: 'Sheet1!B2' }],
    'one cell links with $A$1; a block links cell by cell and names its sheet');
  same(['patch' in one && one.patch?.label, 'area' in block && block.area], ['Paste links', area(4, 1, 5, 2)], 'named for undo');
  const cut = ops.pasteLinks(doc, 's1', area(0, 13), { ...ops.copyArea(doc, 's1', area(0, 0), valueAt), cut: true });
  same(cut, { problem: 'A cut moves its cells: copy them to paste links to them.' }, 'a cut has no links');
}

// ---------- the controller: copies, cuts and text from another app ----------
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
function make(sheetCells: Record<string, { v?: number | string; f?: string }>) {
  const doc = emptySheetDocument('controls', 'Controls');
  doc.sheets[0].cells = structuredClone(sheetCells);
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  return { doc, session, controller: new SheetController(session) };
}
{
  const { doc, session, controller: c } = make({ A1: { v: 1 }, A2: { v: 2 }, C1: { v: 100 }, C2: { v: 200 } });
  c.selectArea(area(0, 0, 1, 0));
  const copied = c.copy()!;
  same(c.clipboardShape(copied), { kind: 'copy', rows: 2, columns: 1 }, 'a copy in a sheet is known with its size');
  c.select({ row: 0, column: 2 });
  c.paste(copied, { what: 'all', operation: 'multiply' });
  same([cells(doc).C1, cells(doc).C2, session.undoLabel], [{ v: 100 }, { v: 400 }, 'Paste and multiply'], '100 × 1 and 200 × 2');
  c.undo();
  same([cells(doc).C1, cells(doc).C2], [{ v: 100 }, { v: 200 }], 'one step to undo');

  c.selectArea(area(0, 0, 1, 0));
  const cut = c.copy(true)!;
  same(c.clipboardShape(cut)?.kind, 'cut', 'a cut is known as a cut');
  c.select({ row: 0, column: 4 });
  c.paste(cut, { what: 'values' });
  same([c.message, cells(doc).E1, cells(doc).A1], ['Paste special works on a copy: a cut moves its cells as they are. Copy the cells, then paste special.', undefined, { v: 1 }], 'paste special refuses a cut, and nothing moves');

  const text = { text: '1\t2\r\n3\t4\r\n' };
  same(c.clipboardShape(text), { kind: 'text', rows: 2, columns: 2 }, 'text from another app with its size');
  c.select({ row: 9, column: 0 });
  c.paste(text, { what: 'all', transpose: true });
  same([cells(doc).A10, cells(doc).B10, cells(doc).A11, cells(doc).B11, session.undoLabel], [{ v: 1 }, { v: 3 }, { v: 2 }, { v: 4 }, 'Paste transposed'], 'text turned: 1 3 / 2 4');
  c.paste({ text: '10\t10\r\n' }, { what: 'values', operation: 'add', transpose: true });
  same([cells(doc).A10, cells(doc).A11], [{ v: 11 }, { v: 12 }], 'text added into the cells there');
  c.paste({ text: 'x\r\n' }, { what: 'formats' });
  same(c.message, 'Formats can be pasted only from cells copied in a sheet here: this came from another app, which gives only its text.', 'formats need a copy from a sheet');
  c.select({ row: 20, column: 0 });
  c.paste({ text: '$5\t\r\n' }, { what: 'all', skipBlanks: true });
  same([cells(doc).A21?.v, doc.styles[cells(doc).A21?.s ?? 0]?.numFmt, cells(doc).B21], [5, '"$"#,##0', undefined], 'typed text keeps the format typing $5 gives; an empty piece is skipped');
  same(c.clipboardShape({ text: '' }), null, 'an empty clipboard has nothing to paste');
}

// ---------- the dialog's sentence and the keys ----------
{
  const copy = { kind: 'copy' as const, rows: 3, columns: 2 };
  same(pasteSummary(copy, area(4, 2), { what: 'all' }), 'Writes C5:D7.', 'what a paste writes');
  same(pasteSummary(copy, area(4, 2), { what: 'all', transpose: true, skipBlanks: true }), 'Writes C5:E6. Rows become columns. Empty copied cells leave the cells under them as they are.', 'transposed and skipping');
  same(pasteSummary(copy, area(4, 2, 9, 3), { what: 'values', operation: 'multiply' }), 'Multiplies C5:D10 by the copied numbers.', 'a target twice the block');
  same(pasteSummary(copy, area(0, 0), { what: 'formats', operation: 'add' }), 'Gives A1:B3 the copied look; what the cells hold stays.', 'formats take no sum');
  same(pasteSummary(copy, area(0, 0), { what: 'notes', operation: 'add' }), 'Writes the copied notes on A1:B3; what the cells hold and their look stay.', 'notes take no sum');
  same(pasteSummary(copy, area(0, 3), { what: 'columnWidths' }), 'Sets the widths of columns D to E.', 'column widths');

  const { controller } = make({ A1: { v: 1 } });
  const calls: string[] = [];
  const context = (mac: boolean) => ({
    page: 20, mac, completion: null, pick: 0, setPick: () => undefined, dismissCompletion: () => undefined, pasteValues: () => { calls.push('values'); },
    pasteFormats: () => { calls.push('formats'); }, openPasteSpecial: () => { calls.push('dialog'); }, nextSheet: () => undefined, openMenu: () => undefined,
  });
  const press = (mac: boolean, event: { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }) =>
    sheetKey(controller, { shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...event }, context(mac));
  press(true, { key: 'v', code: 'KeyV', metaKey: true, ctrlKey: true });
  press(true, { key: '√', code: 'KeyV', metaKey: true, altKey: true });
  press(true, { key: 'V', code: 'KeyV', metaKey: true, shiftKey: true });
  press(false, { key: 'v', code: 'KeyV', ctrlKey: true, altKey: true });
  // Where Ctrl+Alt+V types a character (AltGr), the character is typed instead of opening the dialog.
  press(false, { key: '@', code: 'KeyV', ctrlKey: true, altKey: true });
  same(calls, ['dialog', 'formats', 'values', 'dialog'], '⌃⌘V and Ctrl+Alt+V open the dialog; ⌥⌘V pastes formats; ⇧⌘V values');
}

if (failures.length) assert.deepEqual(failures, [], `${failures.length} paste special checks failed:\n${failures.join('\n')}`);
console.log('sheet paste special: turned references, values, formats, sums, skipped blanks, all except borders, number formats, column widths, links, cuts, text from other apps, the summary and keys pass');
process.exit(0);
