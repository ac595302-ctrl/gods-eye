import assert from 'node:assert/strict';

// The controls for rows, columns, cells and filling (F-407 C1c-2): the controller commands the menus, the context menu
// and the keys call, the keys themselves, and the fill handle's drag target. Expected states are worked out by hand.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { MAX_ROWS } = await import('../src/platform/sheets/shared/formula/values');
const { sheetKey } = await import('../src/platform/sheets/ui/sheetKeys');
const { fillTarget } = await import('../src/platform/sheets/ui/SheetGrid');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

function make(cells: Record<string, { v?: number | string; f?: string }>) {
  const doc = emptySheetDocument('controls', 'Controls');
  doc.sheets[0].cells = structuredClone(cells);
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const controller = new SheetController(session);
  return { doc, session, controller, sheet: () => doc.sheets[0] };
}
const values = (cells: Record<string, { v?: unknown; f?: string }>) => Object.fromEntries(Object.entries(cells).map(([address, cell]) => [address, cell.f !== undefined ? `=${cell.f}` : cell.v]));

// ---------- inserting and deleting from the selection ----------
{
  const { controller: c, sheet, session } = make({ A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, B1: { f: 'SUM(A1:A3)' } });
  c.selectArea({ top: 1, left: 0, bottom: 2, right: 1 });
  c.insertLines('rows', 'before');
  same(values(sheet().cells), { A1: 1, A4: 2, A5: 3, B1: '=SUM(A1:A5)' }, 'two selected rows insert two rows above them');
  same(session.undoLabel, 'Insert rows', 'named for undo');
  c.undo();
  same(values(sheet().cells), { A1: 1, A2: 2, A3: 3, B1: '=SUM(A1:A3)' }, 'undo puts the rows back');
  c.select({ row: 0, column: 0 });
  c.insertLines('rows', 'after');
  same(values(sheet().cells), { A1: 1, A3: 2, A4: 3, B1: '=SUM(A1:A4)' }, 'one row below the active cell');
  c.selectColumns(0, 0);
  c.insertLines('rows', 'before');
  same(Object.keys(sheet().cells).sort(), ['A2', 'A4', 'A5', 'B2'], 'with a whole column selected, rows mean the active cell\'s row');
  c.select({ row: 0, column: 0 });
  c.selectArea({ top: 3, left: 3, bottom: 3, right: 3 }, { add: true });
  c.deleteLines('rows');
  same([c.message, Object.keys(sheet().cells).length], ['Deleting works on one selected area. Select one area, then try again.', 4], 'several areas are refused with a reason');
}
{
  const { controller: c, sheet } = make({ A1: { v: 'a' }, B1: { v: 'b' }, A2: { v: 'c' }, C1: { f: 'B1' } });
  c.select({ row: 0, column: 0 });
  c.deleteCells('left');
  same(values(sheet().cells), { A1: 'b', B1: '=A1', A2: 'c' }, 'Delete cells shifting left moves the rest of the row only');
  c.select({ row: 0, column: 0 });
  c.insertCells('down');
  same(values(sheet().cells), { A2: 'b', B1: '=A2', A3: 'c' }, 'Insert cells shifting down moves the column below, and the reference follows');
  c.selectRows(1, 1);
  c.insertCells('right');
  same(values(sheet().cells), { A3: 'b', B1: '=A3', A4: 'c' }, 'with a whole row selected, inserting cells inserts the row');
}
{
  const { controller: c } = make({ A1048576: { v: 'last' }, A1: { v: 1 } });
  c.select({ row: 0, column: 0 });
  c.insertLines('rows', 'before');
  same(c.message, 'There is data in the last rows of the sheet; inserting would push it off. Clear or move it first.', 'an insert that pushes data off the sheet is refused with the reason');
  c.select({ row: MAX_ROWS - 1, column: 0 });
  c.insertLines('rows', 'after');
  same(c.message, 'There is no room below the last row.', 'no row below the last');
}

// ---------- hiding and showing ----------
{
  const { controller: c, sheet } = make({});
  c.selectRows(2, 3);
  c.hideLines('rows');
  same(sheet().rows, { '2': { hidden: true }, '3': { hidden: true } }, 'the selected rows hide');
  c.select({ row: 4, column: 0 });
  same(c.hiddenNear('rows'), [2, 3], 'hidden rows next to the selection count as near it');
  c.showLines('rows');
  same(sheet().rows, undefined, 'and show again');
  c.showLines('rows');
  same(c.message, 'No hidden rows in or next to the selection.', 'nothing to show is said');
  c.selectColumns(1, 1);
  c.hideLines('columns');
  c.selectAll();
  same(c.hiddenNear('columns'), [1], 'everything selected finds every hidden column');
  c.selectAll();
  c.hideLines('rows');
  same(sheet().rows, { '0': { hidden: true } }, 'with everything selected, Hide rows hides the active cell\'s row, not the sheet');
}

// ---------- filling ----------
{
  const { controller: c, sheet, session } = make({ A1: { v: 1 }, A2: { v: 2 }, B1: { f: 'A1*10' } });
  c.selectArea({ top: 0, left: 0, bottom: 1, right: 0 });
  c.fillTo({ top: 0, left: 0, bottom: 4, right: 0 }, false);
  same([sheet().cells.A5, c.range], [{ v: 5 }, { top: 0, left: 0, bottom: 4, right: 0 }], 'the fill handle continues the series and selects what it filled');
  same(session.undoLabel, 'Fill down', 'named for undo');
  c.selectArea({ top: 0, left: 1, bottom: 2, right: 1 });
  c.fill('down');
  same([sheet().cells.B2, sheet().cells.B3], [{ f: 'A2*10' }, { f: 'A3*10' }], 'fill down copies the formula, moving it');
  // The engine answers through several timer hops: wait for the result (bounded) rather than a fixed guess.
  for (let i = 0; i < 200 && session.value(sheet().id, 2, 1) === undefined; i++) await settle();
  same(session.value(sheet().id, 2, 1), 30, 'the filled formula computes');
  c.select({ row: 0, column: 0 });
  c.fill('down');
  same(c.message, 'There is no row above to copy.', 'fill down on the top row says why nothing happens');
  c.selectArea({ top: 0, left: 3, bottom: 3, right: 3 });
  c.fillSeries();
  same(c.message, 'Select the first values of a series and the empty cells after them, then choose Series.', 'Series without a start says what to select');
  c.selectArea({ top: 0, left: 0, bottom: 7, right: 0 });
  c.fillSeries();
  same([sheet().cells.A6, sheet().cells.A8], [{ v: 6 }, { v: 8 }], 'Series continues the filled start of the selection into its empty end');
}
{
  const { controller: c, doc } = make({ A1: { v: 1 } });
  doc.sheets[0].merges = ['A3:B3'];
  c.select({ row: 0, column: 0 });
  c.fillTo({ top: 0, left: 0, bottom: 4, right: 0 }, false);
  same([c.message, c.range], ['Part of the merged area A3:B3 would be filled. Unmerge it first, or include all of it.', { top: 0, left: 0, bottom: 0, right: 0 }], 'a refused fill keeps the selection and says why');
}

// ---------- the fill handle's target ----------
{
  const source = { top: 2, left: 2, bottom: 3, right: 3 };
  same(fillTarget(source, { row: 9, column: 4 }), { top: 2, left: 2, bottom: 9, right: 3 }, 'further down than across: fills down');
  same(fillTarget(source, { row: 4, column: 12 }), { top: 2, left: 2, bottom: 3, right: 12 }, 'further across: fills right');
  same(fillTarget(source, { row: 0, column: 2 }), { top: 0, left: 2, bottom: 3, right: 3 }, 'above: fills up');
  same(fillTarget(source, { row: 3, column: 0 }), { top: 2, left: 0, bottom: 3, right: 3 }, 'left: fills left');
  same(fillTarget(source, { row: 3, column: 3 }), source, 'inside the source: nothing');
}

// ---------- keys ----------
{
  const { controller: c, sheet } = make({ A1: { v: 'x' } });
  const menus: string[] = [];
  const press = (mac: boolean, key: string, mods: Partial<{ shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; code: string }> = {}) =>
    sheetKey(c, { key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods }, {
      page: 20, mac, completion: null, pick: 0, setPick: () => undefined, dismissCompletion: () => undefined, pasteValues: () => undefined, nextSheet: () => undefined,
      openMenu: kind => { menus.push(kind); },
    });
  c.selectArea({ top: 0, left: 0, bottom: 2, right: 0 });
  same([press(true, 'd', { metaKey: true }), sheet().cells.A3], [true, { v: 'x' }], 'Cmd+D fills down');
  c.selectArea({ top: 0, left: 0, bottom: 0, right: 2 });
  same([press(false, 'r', { ctrlKey: true }), sheet().cells.C1], [true, { v: 'x' }], 'Ctrl+R fills right');
  c.select({ row: 4, column: 4 });
  c.beginEdit({ text: 'typing' });
  same([press(true, 'r', { metaKey: true }), c.edit?.text], [true, 'typing'], 'Cmd+R while writing is taken and does nothing (no window reload)');
  c.cancelEdit();
  c.select({ row: 1, column: 1 });
  same([press(true, '≠', { metaKey: true, altKey: true, code: 'Equal' }), menus], [true, ['insert']], 'Cmd+Option+= on cells asks which way to insert');
  same([press(false, '-', { ctrlKey: true, altKey: true, code: 'Minus' }), menus], [true, ['insert', 'delete']], 'Ctrl+Alt+- on cells asks which way to delete');
  same(press(false, '\\', { ctrlKey: true, altKey: true, code: 'Minus' }), false, 'AltGr typing a backslash is left to the field');
  c.selectRows(0, 0);
  press(true, '≠', { metaKey: true, altKey: true, code: 'Equal' });
  same(Object.keys(sheet().cells).sort(), ['A2', 'A3', 'A4', 'B2', 'C2'], 'with a whole row selected, the key inserts a row at once');
  c.selectColumns(0, 0);
  press(true, '–', { metaKey: true, altKey: true, code: 'Minus' });
  same(Object.keys(sheet().cells).sort(), ['A2', 'B2'], 'with a whole column selected, the key deletes it at once');
  same([press(false, 'F10', { shiftKey: true }), press(false, 'ContextMenu'), menus.slice(2)], [true, true, ['cells', 'cells']], 'Shift+F10 and the menu key open the cell menu');
}

// ---------- the editor around the grid: refusals, the banner's Undo, renaming, step names and the AI panel ----------
{
  const { readFileSync } = await import('node:fs');
  const read = (path: string) => readFileSync(new URL(`../src/platform/${path}`, import.meta.url), 'utf8');
  const editor = read('sheets/ui/SheetEditor.tsx');
  const { stepWords } = await import('../src/platform/studio/ui/StudioMenus');
  same([stepWords('Type in A4'), stepWords('Show sheet')], ['type in A4', 'show sheet'], 'a cell keeps its capital after Undo');
  same([/controller\.notice\('To add a chart/.test(editor), /controller\.notice\(`A sheet holds at most/.test(editor)], [true, true], 'a refusal has no Undo link');
  same(editor.includes('session.lastChange === restoreBanner.change && <button'), true, 'Undo on the banner goes after another edit');
  same(editor.match(/onFocus=\{event => event\.currentTarget\.select\(\)\} aria-label="Sheet (title|name)"/g)?.length, 2, 'renaming starts with the old name selected');
  same([editor.includes('className="ge-ai-sheet-dock"'), editor.includes('bottom: gridBelow'), editor.includes('formatOpen === null && !aiOpen'), editor.match(/setAiOpen\(false\); setAiPreview\(null\);\n    set(Find|Format)Open/g)?.length],
    [true, true, true, 2], 'AI Assist is measured from the grid’s lower edge and takes the same place as Find and the format rules');
  same(read('studio-ai/ui/studioAiDrawer.css').includes('.ge-ai-sheet-dock > .ge-sheet-find.ge-sheet-cf.is-docked.ge-ai-panel { width: 100%; max-width: none;'), true, 'the panel fills its dock');
}

assert.deepEqual(failures, [], `${failures.length} sheet structure control checks failed:\n${failures.join('\n')}`);
console.log('sheet structure controls: insert, delete, hide, show, fill, series, the fill handle target and their keys');
process.exit(0);
