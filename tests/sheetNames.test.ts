import assert from 'node:assert/strict';

// Named ranges (F-407 C1d-3c). Expected behaviour is taken from both suites' public help on names: the naming rules
// (a letter, an underscore or a backslash first; letters, digits, periods and underscores after; no spaces; not a cell
// such as A1 or R1C1; not C or R; at most 255 characters; capitals do not matter), a name for the whole workbook or for
// one sheet (a sheet's own name wins on that sheet), renaming a name rewrites the formulas that use it, deleting a name
// leaves them showing #NAME?, and Excel's name box names the selected cells when a new name is typed in it.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument, scalarToStored, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
const names = await import('../src/platform/sheets/shared/sheetNames');
const { applyPatch } = await import('../src/platform/sheets/shared/sheetOps');
const { makeTable } = await import('../src/platform/sheets/shared/sheetTables');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
const { readXlsx } = await import('../src/platform/sheets/shared/files/xlsxRead');
const { writeXlsx } = await import('../src/platform/sheets/shared/files/xlsxWrite');
const { readOds } = await import('../src/platform/sheets/shared/files/odsRead');
const { writeOds } = await import('../src/platform/sheets/shared/files/odsWrite');
const { acceptCompletion, functionCompletion } = await import('../src/platform/sheets/ui/sheetKeys');
import type { SheetCell, SheetDocument } from '../src/platform/sheets/shared/sheetDocument';
import type { SheetPatch } from '../src/platform/sheets/shared/sheetOps';

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const throwsWith = (run: () => unknown, pattern: RegExp, message: string) => {
  try { run(); failures.push(`${message}: did not throw`); } catch (problem) { if (!pattern.test((problem as Error).message)) failures.push(`${message}: ${(problem as Error).message}`); }
};
const make = (cells: Record<string, SheetCell>, more: Record<string, Record<string, SheetCell>> = {}) => {
  const doc = emptySheetDocument('names', 'Names');
  doc.sheets[0].cells = structuredClone(cells);
  for (const [name, sheetCells] of Object.entries(more)) doc.sheets.push({ id: `s-${name}`, name, cells: structuredClone(sheetCells) });
  return doc;
};
const apply = (doc: SheetDocument, patch: SheetPatch | null) => { if (patch) applyPatch(doc, patch); return patch; };
const value = (doc: SheetDocument, sheet: string, address: string) => {
  const match = /^([A-Z]+)(\d+)$/.exec(address)!;
  const column = match[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const result = sheetDocumentWorkbook(doc).get(sheet, Number(match[2]) - 1, column).value;
  return result === null ? null : scalarToStored(result);
};

// ---------- the naming rules ----------
{
  const doc = make({});
  for (const ok of ['Sales', '_tax', '\\root', 'Tax.Rate', 'Q1_2025', 'ABCD1', 'A1B', 'x']) same(names.nameProblem(doc, ok), null, `“${ok}” is a name`);
  for (const bad of ['1Sales', 'my name', 'A1', '$B$2', 'XFD100', 'R1C1', 'R', 'c', 'TRUE', 'false', 'Tax-Rate', 'Sales!', 'x'.repeat(256)]) {
    same(names.nameProblem(doc, bad), names.NAME_RULE, `“${bad.slice(0, 20)}” breaks the naming rules`);
  }
  same(names.nameProblem(doc, 'x'.repeat(255)), null, 'a name of 255 characters is allowed');
  same(names.nameProblem(doc, '   '), 'Type a name.', 'an empty name asks for one');
}
{
  const doc = make({ A1: { v: 'Region' }, B1: { v: 'Units' }, A2: { v: 'North' }, B2: { v: 3 } });
  const text = (row: number, column: number) => String(doc.sheets[0].cells[`${'AB'[column]}${row + 1}`]?.v ?? '');
  apply(doc, makeTable(doc, doc.sheets[0].id, { top: 0, left: 0, bottom: 1, right: 1 }, { header: true, name: 'Orders', text }));
  same(names.nameProblem(doc, 'orders'), 'There is a table called “orders”. A name and a table cannot have the same name.', 'a name cannot be a table’s name (capitals do not matter)');
  apply(doc, names.addName(doc, { name: 'Rate', refersTo: '0.07' }, 'Sheet1').patch);
  same(names.nameProblem(doc, 'RATE'), 'The workbook already has a name “Rate”.', 'a workbook name is unique, whatever the capitals');
  same(names.nameProblem(doc, 'Rate', 'Sheet1'), null, 'a sheet can have its own name with the same text as a workbook name');
  apply(doc, names.addName(doc, { name: 'Rate', refersTo: '0.1', sheet: 'Sheet1' }, 'Sheet1').patch);
  same(names.nameProblem(doc, 'rate', 'Sheet1'), 'The sheet “Sheet1” already has a name “Rate”.', 'a sheet’s own name is unique on that sheet');
  same(names.nameProblem(doc, 'Rate', 'Sheet1', { name: 'Rate', sheet: 'Sheet1' }), null, 'a name being changed does not clash with itself');
}

// ---------- what a name stands for ----------
{
  const doc = make({}, { 'Q1 data': {} });
  same(names.refersToFormula(doc, 'b2:b5', 'Sheet1'), 'Sheet1!$B$2:$B$5', 'cells typed without a sheet are on the sheet in view, written fixed');
  same(names.refersToFormula(doc, "='Q1 data'!C3", 'Sheet1'), "'Q1 data'!$C$3", 'one cell on a sheet with a space in its name');
  same(names.refersToFormula(doc, 'Sheet1!A:A', 'Sheet1'), 'Sheet1!$A:$A', 'a whole column');
  same(names.refersToFormula(doc, 'Sheet1!2:4', 'Sheet1'), 'Sheet1!$2:$4', 'whole rows');
  same(names.refersToFormula(doc, '=0.07', 'Sheet1'), '0.07', 'a number');
  same(names.refersToFormula(doc, 'Sheet1!$A$1*2', 'Sheet1'), 'Sheet1!$A$1*2', 'a formula that names its sheets is kept as typed');
  throwsWith(() => names.refersToFormula(doc, 'SUM(A1:A3)', 'Sheet1'), /Write the sheet with each cell/, 'a formula with cells but no sheet is refused');
  throwsWith(() => names.refersToFormula(doc, 'Other!A1', 'Sheet1'), /There is no sheet called “Other”/, 'a sheet that is not in the workbook is refused');
  throwsWith(() => names.refersToFormula(doc, 'SUM(Sheet1!A1:A3', 'Sheet1'), /not a formula this Sheet reads/, 'a formula that does not read is refused');
  throwsWith(() => names.refersToFormula(doc, 'Total*2', 'Sheet1', 'Total'), /cannot stand for itself/, 'a name cannot stand for itself');
  throwsWith(() => names.refersToFormula(doc, '  ', 'Sheet1'), /Type what the name stands for/, 'empty is refused');
}

// ---------- adding, using, going to ----------
{
  const doc = make({ B2: { v: 10 }, B3: { v: 20 }, B4: { v: 30 }, D1: { f: 'SUM(Sales)' }, D2: { f: 'Sales_Total*Rate' } });
  const added = names.addName(doc, { name: 'Sales', refersTo: 'B2:B4' }, 'Sheet1');
  same([added.patch.label, added.item], ['Add name', { name: 'Sales', formula: 'Sheet1!$B$2:$B$4' }], 'a name is added for cells');
  apply(doc, added.patch);
  same(value(doc, 'Sheet1', 'D1'), 60, 'a formula reads the cells through the name');
  apply(doc, names.addName(doc, { name: 'Sales_Total', refersTo: 'SUM(Sales)' }, 'Sheet1').patch);
  apply(doc, names.addName(doc, { name: 'Rate', refersTo: '0.5' }, 'Sheet1').patch);
  same(value(doc, 'Sheet1', 'D2'), 30, 'names for a formula and for a number work in a formula');
  const target = names.nameTarget(doc, doc.names[0]);
  same([target?.sheet.name, target?.area], ['Sheet1', { top: 1, left: 1, bottom: 3, right: 1 }], 'the cells a name stands for');
  same(names.nameTarget(doc, doc.names[2]), null, 'a number is not cells');
  same(names.nameFor(doc, 'Sheet1', { top: 1, left: 1, bottom: 3, right: 1 })?.name, 'Sales', 'the name for exactly these cells (the name box shows it)');
  same(names.nameFor(doc, 'Sheet1', { top: 1, left: 1, bottom: 2, right: 1 }), undefined, 'part of the cells has no name');
  const counts = names.nameUseCounts(doc);
  same(doc.names.map(item => counts.get(item) ?? 0), [2, 1, 1], 'how many formulas use each name (cells and other names)');
  // Rows inserted above the cells move the name with them (both suites).
  apply(doc, shiftCells(doc, { sheet: doc.sheets[0].id, axis: 'rows', at: 0, count: 2 }));
  same(doc.names[0].formula, 'Sheet1!$B$4:$B$6', 'a name follows its cells when rows are inserted above');
}

// ---------- renaming: formulas follow ----------
{
  const doc = make({
    B2: { v: 4 },
    C1: { f: 'SUM(Sales)+sales*2' },
    C2: { f: '"Sales: "&Sales' },
    C3: { f: 'LET(Sales, 1, Sales+1)' },
    C4: { f: 'LET(Revenue, 100, Revenue+Sales)' },
  }, { Other: { A1: { f: 'Sales*10' } } });
  apply(doc, names.addName(doc, { name: 'Sales', refersTo: 'Sheet1!$B$2' }, 'Sheet1').patch);
  apply(doc, names.addName(doc, { name: 'Twice', refersTo: 'Sales*2' }, 'Sheet1').patch);
  apply(doc, names.addName(doc, { name: 'Sales', refersTo: '7', sheet: 'Other' }, 'Other').patch);
  const before = structuredClone(doc);
  const changed = names.changeName(doc, doc.names[0], { name: 'Revenue', refersTo: '=Sheet1!$B$2' }, 'Sheet1');
  same([changed.patch?.label, changed.renamed, changed.kept], ['Rename name', 3, 1], 'renaming counts the formulas rewritten and the one kept');
  apply(doc, changed.patch);
  const cells = doc.sheets[0].cells;
  same([cells.C1.f, cells.C2.f, cells.C3.f, cells.C4.f], ['SUM(Revenue)+Revenue*2', '"Sales: "&Revenue', 'LET(Sales, 1, Sales+1)', 'LET(Revenue, 100, Revenue+Sales)'],
    'every use is renamed (any capitals); text in quotes and LET names stay; a formula whose LET takes the new text keeps the old one');
  same(doc.names.find(item => item.name === 'Twice')?.formula, 'Revenue*2', 'a name that uses the name is rewritten too');
  same(doc.sheets[1].cells.A1.f, 'Sales*10', 'a sheet with its own name of that text keeps it');
  same([value(doc, 'Sheet1', 'C1'), value(doc, 'Other', 'A1')], [12, 70], 'the formulas read the same values after the rename');
  applyPatch(doc, changed.patch!, true);
  same([doc.names, doc.sheets[0].cells], [before.names, before.sheets[0].cells], 'undo brings back the name and every formula');
  same(names.changeName(doc, doc.names[0], { name: 'Sales', refersTo: 'Sheet1!$B$2' }, 'Sheet1').patch, null, 'no change, no step to undo');
  const moved = names.changeName(doc, doc.names[0], { name: 'Sales', refersTo: 'B2:B9' }, 'Sheet1');
  same([moved.patch?.label, moved.item.formula, moved.renamed], ['Change name', 'Sheet1!$B$2:$B$9', 0], 'changing the cells keeps every formula as it is');
  throwsWith(() => names.changeName(doc, doc.names[0], { name: 'Twice', refersTo: 'Sheet1!$B$2' }, 'Sheet1'), /already has a name “Twice”/, 'a rename to a name in use is refused');
}
{
  // A name that holds a LAMBDA is a function of the workbook; renaming it renames the calls (not a function's).
  const doc = make({ A1: { f: 'Double(4)+SUM(1)' } });
  apply(doc, names.addName(doc, { name: 'Double', refersTo: 'LAMBDA(x, x*2)' }, 'Sheet1').patch);
  same(value(doc, 'Sheet1', 'A1'), 9, 'a name that holds a LAMBDA is called');
  apply(doc, names.changeName(doc, doc.names[0], { name: 'Twice', refersTo: 'LAMBDA(x, x*2)' }, 'Sheet1').patch);
  same([doc.sheets[0].cells.A1.f, value(doc, 'Sheet1', 'A1')], ['Twice(4)+SUM(1)', 9], 'the call follows the new name');
}

// ---------- deleting ----------
{
  const doc = make({ B2: { v: 5 }, C1: { f: 'Price*2' } });
  apply(doc, names.addName(doc, { name: 'Price', refersTo: 'Sheet1!$B$2' }, 'Sheet1').patch);
  same(value(doc, 'Sheet1', 'C1'), 10, 'before the delete');
  const deleted = apply(doc, names.deleteNames(doc, [doc.names[0]]));
  same([deleted?.label, doc.names, doc.sheets[0].cells.C1.f, value(doc, 'Sheet1', 'C1')], ['Delete name', [], 'Price*2', { e: '#NAME?' }], 'the formula stays and shows #NAME?');
  applyPatch(doc, deleted!, true);
  same(value(doc, 'Sheet1', 'C1'), 10, 'undo brings the name back');
  same(names.deleteNames(doc, [{ name: 'Gone', formula: '1' }]), null, 'a name not in the workbook changes nothing');
}

// ---------- names the files hold ----------
{
  const doc = make({ B2: { v: 1 } }, { 'Q1 data': { A1: { v: 2 } } });
  apply(doc, names.addName(doc, { name: 'Sales', refersTo: 'Sheet1!$B$2:$B$9' }, 'Sheet1').patch);
  apply(doc, names.addName(doc, { name: 'Rate', refersTo: '0.07', sheet: 'Q1 data' }, 'Q1 data').patch);
  doc.names.push({ name: '_xlnm.Print_Area', formula: 'Sheet1!$A$1:$D$20', sheet: 'Sheet1' }, { name: 'Hidden', formula: '1', hidden: true });
  same(names.shownNames(doc).map(item => item.name), ['Sales', 'Rate'], 'print areas and hidden names are not listed');
  const enc = new TextEncoder();
  const pkgOf = (parts: Record<string, string>) => ({ names: Object.keys(parts), read: (name: string) => (parts[name] === undefined ? undefined : enc.encode(parts[name])) });
  const xlsx = readXlsx(pkgOf(Object.fromEntries(writeXlsx(doc).parts)), { id: 'x' });
  same(names.shownNames(xlsx), [{ name: 'Sales', formula: 'Sheet1!$B$2:$B$9' }, { name: 'Rate', formula: '0.07', sheet: 'Q1 data' }], 'xlsx keeps workbook and sheet names');
  const ods = readOds(pkgOf(Object.fromEntries(writeOds(doc).parts)), { id: 'o' });
  same(names.shownNames(ods).map(item => [item.name, item.formula.replace(/^=/, ''), item.sheet ?? null]).sort(),
    [['Hidden', '1', null], ['Rate', '0.07', 'Q1 data'], ['Sales', 'Sheet1!$B$2:$B$9', null]], 'ODS keeps workbook and sheet names (it has no hidden names: they come back as ordinary ones, as its save says)');
}

// ---------- names in the formula list ----------
{
  const functions = ['SUM', 'SUMIF', 'SALE'];
  const list = functionCompletion('=1+sa', 5, functions, ['Sales', 'Rate']);
  same([list?.items, list?.defined], [['Sales', 'SALE'], ['Sales']], 'the workbook’s names come first, matched whatever the capitals');
  same(acceptCompletion('=1+sa', list!, 'Sales'), { text: '=1+Sales', caret: 8 }, 'a name is written with no bracket after it');
  same(acceptCompletion('=1+sa', list!, 'SALE'), { text: '=1+SALE(', caret: 8 }, 'a function still gets its bracket');
  same(functionCompletion('=1+sales', 8, functions, ['Sales']), null, 'a name typed in full needs no list, so Enter writes the formula');
  same(functionCompletion('=SU', 3, functions, [])?.defined, undefined, 'no names, no name items');
}

// ---------- the name box and the controller ----------
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
{
  const doc = make({ A1: { v: 'Units' }, A2: { v: 3 }, A3: { v: 4 }, C1: { f: 'SUM(Units)' } }, { Other: {} });
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const c = new SheetController(session);
  await settle();
  c.selectArea({ top: 1, left: 0, bottom: 2, right: 0 });
  same(c.nameBoxEnter('Units'), null, 'a new name typed in the name box names the selected cells');
  same([doc.names, c.message], [[{ name: 'Units', formula: 'Sheet1!$A$2:$A$3' }], '“Units” now stands for A2:A3. Use it in formulas, or type it in the name box to come back here.'], 'the name and what it says');
  await settle();
  same(session.value(doc.sheets[0].id, 0, 2), 7, 'a formula that waited for the name now reads it');
  same(c.nameBoxText, 'Units', 'the name box shows the name for exactly its cells');
  c.selectArea({ top: 0, left: 3, bottom: 0, right: 3 });
  same(c.nameBoxText, 'D1', 'other cells show their address');
  same(c.nameBoxEnter('units'), null, 'typing the name goes to its cells (capitals do not matter)');
  same(c.range, { top: 1, left: 0, bottom: 2, right: 0 }, 'the name’s cells are selected');
  same(c.nameBoxEnter('my units'), '“my units” is not a cell, an area, a table or a defined name. To name the selected cells, use a name that starts with a letter or an underscore and has no spaces.', 'a name that breaks the rules is explained');
  same(c.nameBoxEnter('Other!Z9'), null, 'an address on another sheet still goes there');
  same([c.sheet.name, c.range], ['Other', { top: 8, left: 25, bottom: 8, right: 25 }], 'on the other sheet');
  same(c.nameBoxEnter('Units'), null, 'a workbook name goes to its cells from another sheet');
  same(c.sheet.name, 'Sheet1', 'back on the name’s sheet');
  same(c.changeName(doc.names[0], { name: 'Amount', refersTo: '=Sheet1!$A$2:$A$3' }), true, 'rename through the controller');
  same([doc.sheets[0].cells.C1.f, c.message], ['SUM(Amount)', 'Renamed “Units” to “Amount” in 1 formula. Undo takes it back.'], 'the formula follows and the message says so');
  same(c.deleteName(doc.names[0]), true, 'delete through the controller');
  c.undo();
  same(doc.names.map(item => item.name), ['Amount'], 'undo brings a deleted name back');
  c.undo();
  same([doc.names.map(item => item.name), doc.sheets[0].cells.C1.f], [['Units'], 'SUM(Units)'], 'and the rename');
  c.selectArea({ top: 1, left: 0, bottom: 2, right: 0 });
  c.selectArea({ top: 5, left: 5, bottom: 5, right: 5 }, { add: true });
  same(c.nameBoxEnter('Two'), 'A name stands for one area. Select one area, then type the name.', 'two areas cannot take one name');
  session.dispose();
}

assert.deepEqual(failures, [], `${failures.length} named range checks failed:\n${failures.join('\n')}`);
console.log('sheet names: all checks passed');
