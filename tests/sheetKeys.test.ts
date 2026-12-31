import assert from 'node:assert/strict';

// The keys of a Sheet (F-407 C1c) as both office suites document them, and the commands the grid adds: the function
// list while a formula is written, F4 on a reference, AutoSum, autofit, a drag after Ctrl/Cmd-click, and writing moving
// between the cell and the formula bar. Expected results worked out by hand from the suites' documented behaviour.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { cycleAbsolute } = await import('../src/platform/sheets/shared/formula/references');
const { functionCompletion, acceptCompletion, sheetKey } = await import('../src/platform/sheets/ui/sheetKeys');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const pause = () => new Promise(resolve => setTimeout(resolve, 5));
/** A slow computer needs longer than 5 ms for a calculation: wait for the result itself, at most 3 seconds. */
const settle = async (done: () => boolean = () => true) => { await pause(); for (let i = 0; i < 600 && !done(); i++) await pause(); };

// ---------- the function list ----------
const names = ['AVERAGE', 'AVERAGEIF', 'SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT', 'SUBSTITUTE'];
same(functionCompletion('=SU', 3, names)?.items, ['SUM', 'SUMIF', 'SUMIFS', 'SUBSTITUTE', 'SUMPRODUCT'], 'names that start with what is typed, common ones first');
same(functionCompletion('=AV', 3, ['AVEDEV', 'AVERAGEA', 'AVERAGE'])?.items, ['AVERAGE', 'AVEDEV', 'AVERAGEA'], 'AVERAGE before the rarer AVEDEV');
same(functionCompletion('=sumif', 6, names)?.items, ['SUMIF', 'SUMIFS'], 'an exact name comes first');
same(functionCompletion('=1+av', 5, names)?.items, ['AVERAGE', 'AVERAGEIF'], 'after an operator, in any case');
same(functionCompletion('=SUM(B2,su', 10, names)?.prefix, 'SU', 'inside a call, after a comma');
same(functionCompletion('=A1', 3, names), null, 'a cell reference is not a function name');
same(functionCompletion('="su', 4, names), null, 'not inside quoted text');
same(functionCompletion('SU', 2, names), null, 'only in a formula');
same(functionCompletion('=SUM(', 5, names), null, 'not once the bracket is open');
same(functionCompletion('=QQ', 3, names), null, 'no list when nothing matches');
const listed = functionCompletion('=1+su', 5, names)!;
same(acceptCompletion('=1+su', listed, 'SUMIF'), { text: '=1+SUMIF(', caret: 9 }, 'a chosen function gets its bracket, the caret after it');

// ---------- F4 ----------
same(['A1', '$A$1', 'A$1', '$A1'].map(cycleAbsolute), ['$A$1', 'A$1', '$A1', 'A1'], 'F4 cycles A1 → $A$1 → A$1 → $A1 → A1');
same(cycleAbsolute('B2:C3'), '$B$2:$C$3', 'an area changes both corners');

// ---------- keys ----------
const doc = emptySheetDocument('keys', 'Keys test');
const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
const c = new SheetController(session);
const cells = doc.sheets[0].cells;
let pick = 0, dismissed = 0, pasted = 0, sheetSteps: number[] = [];
const menus: string[] = [];
const context = (completion: ReturnType<typeof functionCompletion> = null) => ({
  page: 20, mac: true, completion, pick, setPick: (index: number) => { pick = index; }, dismissCompletion: () => { dismissed++; },
  pasteValues: () => { pasted++; }, nextSheet: (step: 1 | -1) => { sheetSteps.push(step); }, openMenu: (kind: string) => { menus.push(kind); },
});
const key = (k: string, mods: Partial<{ shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; code: string }> = {}, completion: ReturnType<typeof functionCompletion> = null) =>
  sheetKey(c, { key: k, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods }, context(completion));
const at = () => [c.selection.active.row, c.selection.active.column];

same([key('ArrowDown'), key('ArrowRight'), at()], [true, true, [1, 1]], 'arrows move');
key('ArrowDown', { shiftKey: true });
same([at(), c.range], [[1, 1], { top: 1, left: 1, bottom: 2, right: 1 }], 'Shift+arrow extends; the active cell stays');
same([key('Tab'), at()], [true, [2, 1]], 'Tab moves inside a selection (down the column first, as Enter does, then wraps)');
c.select({ row: 0, column: 0 });
same([key('Enter'), at()], [true, [1, 0]], 'Enter moves down');
same([key('Enter', { shiftKey: true }), at()], [true, [0, 0]], 'Shift+Enter moves up');
same(key('F2'), true, 'F2 opens the cell');
same([c.edit?.mode, c.edit?.text], ['edit', ''], 'F2 writes in Edit mode');
same(key('F2'), true, 'F2 again switches mode'); same(c.edit?.mode, 'enter', 'Enter mode now');
c.setEditText('=');
same([key('ArrowDown'), c.edit?.text], [true, '=A2'], 'an arrow after = points at a cell');
same([key('ArrowRight', { shiftKey: true }), c.edit?.text], [true, '=A2:B2'], 'Shift+arrow extends the pointed reference');
same([key('F4'), c.edit?.text], [true, '=$A$2:$B$2'], 'F4 makes the reference absolute');
c.setEditText('=$A$2:$B$2+1');
key('F2');
same([c.edit?.mode, key('ArrowLeft'), c.edit !== null], ['edit', false, true], 'in Edit mode an arrow after a number moves the caret (the browser moves it)');
c.cancelEdit();
c.select({ row: 0, column: 0 });
c.beginEdit({ text: 'a' });
same([key('Enter', { altKey: true }), c.edit?.text], [true, 'a\n'], 'Alt/Option+Enter starts a new line in the cell');
same([key('Escape'), c.edit, cells.A1], [true, null, undefined], 'Escape leaves the cell as it was');
c.beginEdit({ text: 'x' });
same([key('ArrowRight'), cells.A1?.v, at()], [true, 'x', [0, 1]], 'in Enter mode an arrow writes and moves');
c.select({ row: 0, column: 0 });
c.beginEdit({ text: '=1+su' });
const list = functionCompletion(c.edit!.text, c.edit!.caret, names);
pick = 0;
same([key('ArrowDown', {}, list), pick], [true, 1], 'Down moves in the function list');
same([key('Tab', {}, list), c.edit?.text], [true, '=1+SUMIF('], 'Tab takes the chosen function');
same([key('Escape', {}, list), dismissed, c.edit !== null], [true, 1, true], 'Escape closes the list first, the cell stays open');
c.setEditText('=1+2');
same([key('Enter', { metaKey: true }), cells.A1?.f], [true, '1+2'], 'Cmd+Enter writes every selected cell (here one)');
c.select({ row: 0, column: 0 });
same([key('Backspace'), cells.A1], [true, undefined], 'Delete/Backspace clears the contents');
same([key('z', { metaKey: true }), cells.A1?.f], [true, '1+2'], 'Cmd+Z undoes');
same([key('z', { metaKey: true, shiftKey: true }), cells.A1], [true, undefined], 'Shift+Cmd+Z redoes');
same([key('b', { metaKey: true }), doc.styles[cells.A1?.s ?? 0]?.font?.bold], [true, true], 'Cmd+B bolds');
same([key('$', { ctrlKey: true, shiftKey: true, code: 'Digit4' }), doc.styles[cells.A1?.s ?? 0]?.numFmt], [true, '$#,##0.00'], 'Ctrl+Shift+4 sets currency');
same([key(' ', { ctrlKey: true }), c.isWholeColumns()], [true, true], 'Ctrl+Space selects the column');
c.select({ row: 3, column: 2 });
same([key(' ', { shiftKey: true }), c.isWholeRows()], [true, true], 'Shift+Space selects the row');
same([key('v', { metaKey: true, shiftKey: true }), pasted], [true, 1], 'Shift+Cmd+V pastes values only');
same([key('PageDown', { ctrlKey: true }), sheetSteps], [true, [1]], 'Ctrl+Page Down shows the next sheet');
c.select({ row: 5, column: 5 });
same([key('Home', { metaKey: true }), at()], [true, [0, 0]], 'Cmd+Home goes to A1');
same([key('PageDown'), at()], [true, [20, 0]], 'Page Down moves one screen');
same(key('c', { metaKey: true }), false, 'Cmd+C is left to the copy event');
same(key('x'), false, 'a letter is left to the text field (it starts writing)');

// ---------- AutoSum ----------
c.select({ row: 10, column: 3 });
for (const [row, value] of [[10, 5], [11, 7], [12, 9]] as const) { c.select({ row, column: 3 }); c.beginEdit({ text: String(value) }); c.commitEdit(null); }
await settle();
c.select({ row: 13, column: 3 });
same([key('=', { altKey: true, code: 'Equal' }), c.edit?.text, c.canPoint()], [true, '=SUM(D11:D13)', true], 'AutoSum on one cell sums the numbers above, ready to change');
c.commitEdit(null);
await settle(() => session.value(doc.sheets[0].id, 13, 3) !== undefined);
same(session.value(doc.sheets[0].id, 13, 3), 21, 'the sum computes');
c.select({ row: 20, column: 0 });
for (const [row, column, value] of [[20, 0, 1], [20, 1, 2], [21, 0, 3], [21, 1, 4]] as const) { c.select({ row, column }); c.beginEdit({ text: String(value) }); c.commitEdit(null); }
c.selectArea({ top: 20, left: 0, bottom: 21, right: 1 });
c.autoSum();
await settle(() => session.value(doc.sheets[0].id, 22, 1) != null);
same([doc.sheets[0].cells.A23?.f, doc.sheets[0].cells.B23?.f, session.value(doc.sheets[0].id, 22, 1)], ['SUM(A21:A22)', 'SUM(B21:B22)', 6], 'AutoSum on a block puts a total under each column');
c.selectArea({ top: 20, left: 0, bottom: 22, right: 1 });
c.clear('contents');
for (const [row, column, value] of [[20, 0, 1], [21, 0, 3]] as const) { c.select({ row, column }); c.beginEdit({ text: String(value) }); c.commitEdit(null); }
c.selectArea({ top: 20, left: 0, bottom: 22, right: 0 });
c.autoSum();
same(doc.sheets[0].cells.A23?.f, 'SUM(A21:A22)', 'an empty last row of the block takes the total');

// ---------- autofit, drags after Ctrl/Cmd-click, the formula bar ----------
c.fitColumns(new Map([[0, 120], [1, 40]]));
same([doc.sheets[0].columns?.['0']?.size, doc.sheets[0].columns?.['1']?.size, session.undoLabel], [16.43, 5, 'Column width'], 'autofit sets each column to its own width in one step');
c.selectColumns(2, 2);
c.selectColumns(5, 5, { add: true });
c.selectColumns(5, 7, { last: true });
same(c.selection.ranges.map(area => [area.left, area.right]), [[2, 2], [5, 7]], 'a drag after Cmd-click changes only the new area');
c.select({ row: 0, column: 0 });
c.beginEdit({ text: 'from cell' });
c.editFrom('bar');
same([c.edit?.source, c.edit?.mode, c.edit?.text], ['bar', 'edit', 'from cell'], 'writing moves to the formula bar with its text');

assert.deepEqual(failures, [], `${failures.length} sheet key checks failed:\n${failures.join('\n')}`);
console.log('sheet keys: function list, F4, the key map, AutoSum, autofit, drag after Cmd-click and the formula bar pass');
process.exit(0);
