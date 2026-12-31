import assert from 'node:assert/strict';

// The sort and filter controls (F-407 C1c-3): the controller commands the Data menu, the filter menu, the context menu
// and the keys call, and what editing does to rows the filter hides (left as they are, as in Excel). Expected states are
// worked out by hand.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { sheetKey } = await import('../src/platform/sheets/ui/sheetKeys');
const { conditionOf } = await import('../src/platform/sheets/ui/SheetFilterMenu');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};

// A small table: Region and Sales, one row with no region.
const TABLE = {
  A1: { v: 'Region' }, B1: { v: 'Sales' },
  A2: { v: 'East' }, B2: { v: 10 },
  A3: { v: 'West' }, B3: { v: 20 },
  A4: { v: 'East' }, B4: { v: 30 },
  A5: { v: 'North' }, B5: { v: 40 },
  B6: { v: 50 },
  A7: { v: 'West' }, B7: { v: 60 },
};
function make(cells: Record<string, { v?: number | string; f?: string }> = TABLE) {
  const doc = emptySheetDocument('sort-filter', 'Sort and filter');
  doc.sheets[0].cells = structuredClone(cells);
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const controller = new SheetController(session);
  return { doc, session, controller, sheet: () => doc.sheets[0] };
}
const values = (cells: Record<string, { v?: unknown; f?: string }>) => Object.fromEntries(Object.entries(cells).map(([address, cell]) => [address, cell.f !== undefined ? `=${cell.f}` : cell.v]));
const column = (cells: Record<string, { v?: unknown }>, letter: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => cells[`${letter}${from + i}`]?.v);
const filteredRows = (rows: Record<string, { filtered?: true }> | undefined) => Object.entries(rows ?? {}).filter(([, line]) => line.filtered).map(([key]) => Number(key)).sort((a, b) => a - b);

// ---------- making a filter, a rule, the counts, removing it ----------
{
  const { controller: c, sheet, session } = make();
  c.select({ row: 2, column: 1 });
  c.toggleFilter();
  same([sheet().filter, session.undoLabel], ['A1:B7', 'Create filter'], 'a filter on the block around the active cell');
  c.setFilterRule(0, { values: ['East'] });
  same([filteredRows(sheet().rows), c.filterCounts()], [[2, 4, 5, 6], { shown: 2, total: 6 }], 'keeping East hides the other four rows; 2 of 6 shown');
  same(session.undoLabel, 'Filter', 'named for undo');
  same(c.filterValues(0).values.map(item => item.text), ['East', 'North', 'West'], 'the Region list leaves out its own rule');
  c.setFilterRule(0, undefined);
  same([filteredRows(sheet().rows), sheet().filterRules, c.filterCounts()], [[], undefined, null], 'clearing the rule shows every row');
  c.undo();
  same(filteredRows(sheet().rows), [2, 4, 5, 6], 'undo brings the rule back');
  c.clearFilterRules();
  same([sheet().filter, filteredRows(sheet().rows)], ['A1:B7', []], 'Show all keeps the filter, shows every row');
  c.toggleFilter();
  same([sheet().filter, sheet().filterRules, session.undoLabel], [undefined, undefined, 'Remove filter'], 'the same command removes the filter');
}
{
  const { controller: c, sheet } = make({});
  c.toggleFilter();
  same([sheet().filter, c.message], [undefined, 'There is nothing here to filter. Select a cell in your data, then make the filter.'], 'an empty sheet has nothing to filter, said');
}

// ---------- filter by this cell's value; reapply takes in new rows ----------
{
  const { controller: c, sheet } = make();
  c.select({ row: 2, column: 0 });
  c.filterByActiveValue();
  same([sheet().filter, sheet().filterRules, filteredRows(sheet().rows)], ['A1:B7', { 0: { values: ['West'] } }, [1, 3, 4, 5]], 'with no filter yet, one is made and keeps the West rows');
  c.select({ row: 5, column: 0 });
  c.filterByActiveValue();
  same(sheet().filterRules, { 0: { values: [], blanks: true } }, 'an empty cell keeps the empty ones');
  c.select({ row: 0, column: 0 });
  c.filterByActiveValue();
  same(c.message, 'That cell is the filter’s header. Choose a cell below it.', 'the header has no value to filter by');
  c.select({ row: 1, column: 0 });
  c.filterByActiveValue();
  c.select({ row: 7, column: 0 });
  c.beginEdit({ text: 'East' }); c.commitEdit('right'); c.beginEdit({ text: '70' }); c.commitEdit(null);
  same([sheet().filter, filteredRows(sheet().rows)], ['A1:B7', [2, 4, 5, 6]], 'a row typed under the filter waits for Reapply');
  c.reapplyFilter();
  same([sheet().filter, filteredRows(sheet().rows)], ['A1:B8', [2, 4, 5, 6]], 'Reapply takes in the new East row and keeps it shown');
}

// ---------- editing leaves the rows the filter hides as they are ----------
{
  const { controller: c, sheet, session } = make();
  c.select({ row: 1, column: 0 });
  c.toggleFilter();
  c.setFilterRule(0, { values: ['East'] });
  const before = structuredClone(sheet().cells);
  c.selectArea({ top: 1, left: 0, bottom: 6, right: 1 });
  c.clear('contents');
  same(values(sheet().cells), { A1: 'Region', B1: 'Sales', A3: 'West', B3: 20, A5: 'North', B5: 40, B6: 50, A7: 'West', B7: 60 }, 'Clear contents clears only the two East rows shown');
  c.undo();
  same(sheet().cells, before, 'undo');
  c.toggleFont('bold');
  same([Boolean(sheet().cells.A2.s), Boolean(sheet().cells.A3.s), Boolean(sheet().cells.A4.s), Boolean(sheet().cells.A7.s)], [true, false, true, false], 'bold goes on the rows shown only');
  c.undo();
  c.select({ row: 1, column: 0 });
  c.selectArea({ top: 1, left: 0, bottom: 6, right: 0 });
  c.beginEdit({ text: 'Checked' });
  c.commitEdit(null, { all: true });
  same(column(sheet().cells, 'A', 2, 7), ['Checked', 'West', 'Checked', 'North', undefined, 'West'], 'Ctrl/Cmd+Enter writes into the rows shown only');
  c.undo();
  // Copy: the rows shown only, each formula from its own row.
  const formulas = make({ ...TABLE, C2: { f: 'B2*2' }, C3: { f: 'B3*2' }, C4: { f: 'B4*2' } });
  formulas.controller.select({ row: 1, column: 0 });
  formulas.controller.toggleFilter();
  formulas.controller.setFilterRule(0, { values: ['East'] });
  formulas.controller.selectArea({ top: 1, left: 2, bottom: 3, right: 2 });
  const copied = formulas.controller.copy();
  formulas.controller.select({ row: 9, column: 4 });
  formulas.controller.paste({ text: copied!.text });
  same(values(formulas.sheet().cells).E10 + ' ' + values(formulas.sheet().cells).E11, '=D10*2 =D11*2', 'two rows pasted (C2 and C4), each formula moved from its own row');
  formulas.controller.selectArea({ top: 1, left: 2, bottom: 3, right: 2 });
  same([formulas.controller.copy(true), formulas.controller.message], [null, 'The filter hides some of these rows, and cutting would move them too. Copy the rows shown instead, or clear the filter first.'], 'a cut across hidden rows is refused with the reason');
  // Fill down: the rows shown only.
  formulas.controller.selectArea({ top: 1, left: 3, bottom: 6, right: 3 });
  formulas.sheet().cells.D2 = { f: 'A2' };
  formulas.controller.fill('down');
  same(['D3', 'D4', 'D5', 'D7'].map(address => values(formulas.sheet().cells)[address]), [undefined, '=A4', undefined, undefined], 'Fill down fills the East row shown and skips the hidden ones');
  // Delete rows: the rows shown only, as one undo step.
  const rowsBefore = structuredClone(sheet().rows);
  c.selectArea({ top: 1, left: 0, bottom: 6, right: 1 });
  c.deleteLines('rows');
  same([column(sheet().cells, 'A', 2, 5), column(sheet().cells, 'B', 2, 5)], [['West', 'North', undefined, 'West'], [20, 40, 50, 60]], 'Delete rows deletes the two East rows and keeps the four hidden');
  same([sheet().filter, filteredRows(sheet().rows), session.undoLabel], ['A1:B5', [1, 2, 3, 4], 'Delete rows'], 'the filter shrinks and keeps hiding the same rows; one change named for undo');
  c.undo();
  same([sheet().cells, sheet().rows, sheet().filter], [before, rowsBefore, 'A1:B7'], 'one undo brings both rows back');
}

// ---------- sorting: the block, the widened table, the filter's rows ----------
{
  const { controller: c, sheet } = make();
  c.select({ row: 3, column: 1 });
  const target = c.sortTarget();
  same(target, { area: { top: 0, left: 0, bottom: 6, right: 1 }, header: true }, 'one cell sorts its block; text over numbers is a header');
  c.sortWith(target!.area, [{ column: 1, descending: true }], target!.header);
  same(column(sheet().cells, 'B', 1, 7), ['Sales', 60, 50, 40, 30, 20, 10], 'Z to A by Sales, the header stays');
  c.selectArea({ top: 1, left: 1, bottom: 6, right: 1 });
  same(c.sortTarget(), { area: { top: 0, left: 0, bottom: 6, right: 1 }, header: true, widened: true }, 'sorting only Sales would split the rows: the table is taken in, and the screen says so');
  c.selectArea({ top: 1, left: 0, bottom: 6, right: 1 });
  same(c.sortTarget(), { area: { top: 1, left: 0, bottom: 6, right: 1 }, header: false }, 'a selection of whole rows of the table is sorted as chosen');
  c.select({ row: 0, column: 0 });
  c.toggleFilter();
  c.setFilterRule(0, { values: ['East', 'West'] });
  c.select({ row: 2, column: 1 });
  same(c.sortTarget(), { area: { top: 0, left: 0, bottom: 6, right: 1 }, header: true }, 'inside the filter, its area with its header');
  c.sortWith({ top: 0, left: 0, bottom: 6, right: 1 }, [{ column: 1 }], true);
  // Before: West 60, (empty) 50, North 40, East 30, West 20, East 10 (sorted Z to A above). The filter hides rows 3 and 4.
  same([column(sheet().cells, 'A', 2, 7), column(sheet().cells, 'B', 2, 7)], [['East', undefined, 'North', 'West', 'East', 'West'], [10, 50, 40, 20, 30, 60]],
    'only the rows shown are put in order (10, 20, 30, 60 into rows 2, 5, 6, 7); the empty row and North stay');
  const empty = make({});
  same([empty.controller.sortTarget(), empty.controller.message], [null, 'There is nothing here to sort. Select a cell in your data, then sort.'], 'nothing to sort, said');
}

// ---------- keys ----------
{
  const { controller: c, sheet } = make();
  const opened: number[] = [];
  const context = { page: 20, mac: true, completion: null, pick: 0, setPick: () => undefined, dismissCompletion: () => undefined, pasteValues: () => undefined, nextSheet: () => undefined, openMenu: () => undefined, openFilter: (at: number) => { opened.push(at); } };
  const key = (event: Partial<Parameters<typeof sheetKey>[1]> & { key: string }) => sheetKey(c, { shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...event }, context);
  c.select({ row: 2, column: 0 });
  same(key({ key: 'L', metaKey: true, shiftKey: true }), true, 'Cmd+Shift+L is taken');
  same(sheet().filter, 'A1:B7', 'and makes the filter');
  same([key({ key: 'ArrowDown', altKey: true }), opened], [false, []], 'Option+Down below the header is left to the browser');
  c.select({ row: 0, column: 1 });
  same([key({ key: 'ArrowDown', altKey: true }), opened], [true, [1]], 'Option+Down on the header opens that column’s filter');
  key({ key: 'L', metaKey: true, shiftKey: true });
  same(sheet().filter, undefined, 'the key again removes it');
}

// ---------- the filter menu's tests from what is typed ----------
{
  const draft = (kind: string, text = '', text2 = '', count = '10', percent = false) => ({ kind, text, text2, count, percent }) as Parameters<typeof conditionOf>[0];
  same(conditionOf(draft('none')), null, 'no test');
  same(conditionOf(draft('contains', 'ea')), { kind: 'contains', text: 'ea' }, 'text kept as typed');
  same(conditionOf(draft('contains')), { problem: 'Type the text to look for.' }, 'missing text said');
  same(conditionOf(draft('gt', ' 25 ')), { kind: 'gt', value: '25' }, 'a value is trimmed');
  same(conditionOf(draft('between', '10', '')), { problem: 'Type both values.' }, 'between needs both');
  same(conditionOf(draft('top', '', '', '3.7')), { kind: 'top', count: 3 }, 'top counts whole values');
  same(conditionOf(draft('top', '', '', '12.5', true)), { kind: 'top', count: 12.5, percent: true }, 'top percent keeps the fraction');
  same(conditionOf(draft('bottom', '', '', '0')), { problem: 'Type how many (a number above 0).' }, 'zero is refused');
  same(conditionOf(draft('top', '', '', '150', true)), { problem: 'A percent is at most 100.' }, 'over 100 percent refused');
  same(conditionOf(draft('aboveAverage')), { kind: 'aboveAverage' }, 'average needs nothing typed');
}

// ---------- a header cell's number ends before its filter button ----------
{
  const { paintSheet, filterButtonBox, SheetViewport, headerHeight, sheetTheme } = await import('../src/platform/sheets/ui/sheetPaint');
  const { controller: c, session, doc, sheet } = make({ A1: { v: 1 }, A2: { v: 2 } });
  const drawn = () => {
    const texts: Array<{ text: string; right: number }> = [];
    const ctx = new Proxy({ fillText: (text: string, x: number) => texts.push({ text, right: x + text.length * 7 }), measureText: (text: string) => ({ width: text.length * 7 }) } as Record<string, unknown>,
      { get: (target, key: string) => key in target ? target[key] : () => undefined, set: () => true }) as unknown as CanvasRenderingContext2D;
    paintSheet({ ctx, width: 600, height: 300, doc, sheet: sheet(), geometry: session.geometry(sheet().id, 1), scroll: { x: 0, y: 0 }, headerWidth: 40,
      value: (row, column) => session.value(sheet().id, row, column), result: () => undefined, selection: c.selection, editing: null, marquee: null,
      theme: sheetTheme(false, 'blue'), gridlines: true, measure: (_font, text) => text.length * 7 });
    return texts.find(item => item.text === '1')!.right;
  };
  const plain = drawn();
  c.select({ row: 0, column: 0 }); c.toggleFilter();
  const button = filterButtonBox(new SheetViewport(session.geometry(sheet().id, 1), { rows: 0, columns: 0 }, { x: 0, y: 0 }, 600, 300, 40, headerHeight(1)), 0, 0)!;
  same([plain > button.x, drawn() <= button.x], [true, true], 'the number moves left of the button');
}

if (failures.length) { console.error(failures.join('\n')); console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('sheet sort and filter controls: filter, rules, counts, reapply, edits that skip hidden rows, sort targets, keys, typed tests');
process.exit(0);
