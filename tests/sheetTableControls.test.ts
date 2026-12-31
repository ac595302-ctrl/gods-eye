import assert from 'node:assert/strict';

// Tables in the editor (F-407 C1d-1): the controller commands Insert > Table, the Table menu, the name box and the keys
// call, and what typing, pasting and filling do next to a table (it grows, a header renames its column, a formula in
// an empty column fills it). Expected states follow the published help on tables, worked out by hand.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument, parseArea } = await import('../src/platform/sheets/shared/sheetDocument');
const { sheetKey } = await import('../src/platform/sheets/ui/sheetKeys');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

const doc = emptySheetDocument('tables', 'Tables');
doc.sheets[0].cells = {
  A1: { v: 'Region' }, B1: { v: 'Units' }, C1: { v: 'Price' },
  A2: { v: 'East' }, B2: { v: 10 }, C2: { v: 2 },
  A3: { v: 'West' }, B3: { v: 20 }, C3: { v: 3 },
  A4: { v: 'North' }, B4: { v: 30 }, C4: { v: 4 },
};
const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
const c = new SheetController(session);
const sheetId = doc.sheets[0].id;
const table = () => doc.sheets[0].tables?.[0];
const cell = (address: string) => { const item = doc.sheets[0].cells[address]; return item?.f !== undefined ? `=${item.f}` : item?.v; };
const value = (address: string) => { const at = parseArea(address)!; return session.value(sheetId, at.top, at.left); };
const go = (address: string) => { const at = parseArea(address)!; c.select({ row: at.top, column: at.left }); };
const type = (address: string, raw: string) => { go(address); c.beginEdit({ text: raw }); return c.commitEdit('down'); };
await settle();

// ---------- Insert > Table ----------
go('B3');
const target = c.tableTarget();
same(target, { area: { top: 0, left: 0, bottom: 3, right: 2 }, header: true, name: 'Table1' }, 'Insert > Table offers the block of data around the cell, with its names row');
same(c.makeTable(target!.area, true, 'Sales'), true, 'the table is made');
same([table()?.name, table()?.ref, table()?.columns], ['Sales', 'A1:C4', ['Region', 'Units', 'Price']], 'the table keeps its name, area and column names');
same(c.range, { top: 0, left: 0, bottom: 3, right: 2 }, 'the new table is selected');
same(session.undoLabel, 'Make table', 'making the table is one step to undo');
go('B3');
same(c.tableTarget(), null, 'a cell in a table cannot make another');
same(c.message?.includes('Sales'), true, 'and the table it is in is named');
c.clearMessage();
same(c.tableHere?.table.name, 'Sales', 'the active cell knows its table');

// ---------- typing next to the table ----------
type('A5', 'South');
same(table()?.ref, 'A1:C5', 'a row typed under the table joins it');
same(session.undoLabel, 'Type in A5', 'the growth is part of the typing step');
c.undo();
same([table()?.ref, cell('A5')], ['A1:C4', undefined], 'one undo takes back the text and the growth');
c.redo();
type('D1', 'Total');
same([table()?.ref, table()?.columns.at(-1)], ['A1:D5', 'Total'], 'a column typed right of the table joins it, named by its header');

// A formula typed in an empty column fills the column, as its own step.
type('D2', '=[@Units]*[@Price]');
same(['D2', 'D3', 'D4', 'D5'].map(cell), ['=[@Units]*[@Price]', '=[@Units]*[@Price]', '=[@Units]*[@Price]', '=[@Units]*[@Price]'], 'a formula in an empty table column fills it');
same(typeof c.message, 'string', 'the fill is said, with how to keep one cell');
await settle();
same(['D2', 'D3', 'D4'].map(value), [20, 60, 120], 'the filled formulas compute row by row');
c.undo();
same(['D2', 'D3'].map(cell), ['=[@Units]*[@Price]', undefined], 'one undo keeps the formula in its own cell');
c.redo();
c.clearMessage();

// A header renames its column, and formulas follow.
type('B1', 'Qty');
same([table()?.columns[1], cell('D2')], ['Qty', '=[@Qty]*[@Price]'], 'a typed header renames the column and its formulas');
type('C1', 'Qty');
same(table()?.columns[2], 'Qty2', 'a repeated header name is numbered on');
same(cell('C1'), 'Qty2', 'and the header cell shows the name the table uses');
// A formula cannot go into the header row.
go('A1');
c.beginEdit({ text: '=1+1' });
same([c.commitEdit('down'), Boolean(c.edit?.problem)], [false, true], 'a formula in the header row is refused and the cell stays open');
c.cancelEdit();

// A new row takes the column formulas.
type('A6', 'Central');
same([table()?.ref, cell('D6')], ['A1:D6', '=[@Qty]*[@Qty2]'], 'a new row takes the formula its column shares');

// ---------- paste and fill next to the table ----------
go('A7');
c.paste({ text: 'Coast\t5\t6' });
same([table()?.ref, cell('D7')], ['A1:D7', '=[@Qty]*[@Qty2]'], 'rows pasted under the table join it');
c.selectArea({ top: 6, left: 0, bottom: 7, right: 2 });
c.fill('down');
same(table()?.ref, 'A1:D8', 'rows filled under the table join it');

// ---------- the Table menu ----------
await settle();
c.setTotalsRow(true);
same([table()?.ref, table()?.totals, cell('A9'), cell('D9')], ['A1:D9', true, 'Total', '=SUBTOTAL(109,[Total])'], 'the totals row is added under the data');
await settle();
// Rows: East 10×2, West 20×3, North 30×4, South and Central empty (0), Coast 5×6 twice.
same(value('D9'), 20 + 60 + 120 + 0 + 0 + 30 + 30, 'the totals row sums the column');
type('A10', 'Later');
same(table()?.ref, 'A1:D9', 'a table with a totals row does not grow by typing under it');
go('B2');
c.setTotalsRow(false);
same([table()?.ref, table()?.totals, cell('A9'), cell('D9')], ['A1:D8', undefined, undefined, undefined], 'hiding the totals row clears it');

same(c.renameTable('Sales', 'Orders'), null, 'the table is renamed');
same(table()?.name, 'Orders', 'with its new name');
same(c.renameTable('Orders', 'A1')?.includes('cell'), true, 'a name that looks like a cell is refused');
type('F1', '=SUM(Orders[Qty])');
await settle();
same(value('F1'), 10 + 20 + 30 + 5 + 5, 'a formula names the table and a column');

// The name box goes to a table's data rows.
same(c.goTo('Orders'), null, 'the name box knows tables');
same(c.range, { top: 1, left: 0, bottom: 7, right: 3 }, 'and selects the data rows');

// Convert to range: the cells stay, formulas name cells.
go('B2');
c.convertTableToRange();
same([doc.sheets[0].tables, cell('F1')?.toString().includes('['), cell('D2')?.toString().includes('[')], [undefined, false, false], 'convert to range removes the table and rewrites its references');
c.undo();
same([table()?.name, cell('F1')], ['Orders', '=SUM(Orders[Qty])'], 'undo brings the table back with its formulas');

// ---------- keys ----------
const context = { page: 20, mac: true, completion: null, pick: 0, setPick() {}, dismissCompletion() {}, pasteValues() {}, nextSheet() {}, openMenu() {} };
let asked = 0;
const key = (event: Partial<{ key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => sheetKey(c, { key: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...event }, { ...context, makeTable: () => { asked++; } });
same([key({ key: 't', code: 'KeyT', metaKey: true }), asked], [true, 1], 'Cmd+T makes a table (Excel)');
same([key({ key: '†', code: 'KeyT', metaKey: true, altKey: true }), asked], [true, 2], 'Cmd+Option+T makes a table (Google Sheets)');
same([key({ key: 't', code: 'KeyT', ctrlKey: true }), asked], [false, 2], 'Ctrl+T on a Mac is not the table key');

session.dispose();
if (failures.length) { console.error(failures.join('\n')); console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('sheet table controls: make, grow by typing, pasting and filling, headers, column formulas, totals, rename, name box, convert and keys pass');
process.exit(0);
