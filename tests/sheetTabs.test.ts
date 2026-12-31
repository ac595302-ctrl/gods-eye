import assert from 'node:assert/strict';

// Sheet tabs (F-407 C1c-3f): move, duplicate, colour, hide and show, as both suites offer them on a tab's menu. Each is
// one step to undo. Expected results follow the suites' documented behaviour, worked out by hand: a copy is named as
// Excel names it ("Sales (2)"), sits after its sheet and is shown; references a sheet makes to itself by name follow
// the copy (Excel), references to other sheets stay; sheet-scoped names are copied with it; a copied table gets a name
// of its own. The last shown sheet cannot be hidden.
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { addSheet, applyPatch, duplicateSheet, moveSheet, renameSheet, setSheetHidden, setTabColor } = await import('../src/platform/sheets/shared/sheetOps');
const revertPatch = (doc: Parameters<typeof applyPatch>[0], patch: Parameters<typeof applyPatch>[1]) => applyPatch(doc, patch, true);

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const names = (doc: ReturnType<typeof emptySheetDocument>) => doc.sheets.map(sheet => sheet.name);

const book = () => {
  const doc = emptySheetDocument('tabs', 'Tabs');
  renameSheet(doc, doc.sheets[0].id, 'Sales');
  addSheet(doc, 'costs'); renameSheet(doc, 'costs', 'Costs');
  addSheet(doc, 'notes'); renameSheet(doc, 'notes', 'Notes');
  doc.active = 0;
  const sales = doc.sheets[0];
  sales.cells.A1 = { v: 10 };
  sales.cells.A2 = { f: 'Sales!A1*2', v: 20 };
  sales.cells.A3 = { f: 'Costs!B2+A1', v: 10 };
  sales.cells.A4 = { v: 'x', s: 0, link: '#Sales!A1' };
  sales.columns = { 0: { size: 20 } };
  sales.freeze = { rows: 1, columns: 0 };
  sales.tabColor = '#3d85c6';
  sales.tables = [{ name: 'Orders', ref: 'A1:A4', header: true, columns: ['Amount'] }];
  doc.names.push({ name: 'Rate', formula: 'Sales!$A$1', sheet: 'Sales' }, { name: 'Total', formula: 'Costs!$B$2' });
  return doc;
};

// ---------- move ----------
{
  const doc = book();
  const patch = moveSheet(doc, doc.sheets[0].id, 2)!;
  same([names(doc), doc.active], [['Costs', 'Notes', 'Sales'], 2], 'Sales moves to the end and stays the sheet shown');
  same(patch.label, 'Move sheet', 'one step named for what it does');
  same(doc.sheets[2].cells.A3.f, 'Costs!B2+A1', 'formulas name sheets, so moving changes none');
  revertPatch(doc, patch);
  same([names(doc), doc.active], [['Sales', 'Costs', 'Notes'], 0], 'undo puts it back');
  doc.active = 1;
  moveSheet(doc, 'notes', 0);
  same([names(doc), doc.sheets[doc.active!].name], [['Notes', 'Sales', 'Costs'], 'Costs'], 'moving another sheet keeps the shown one shown');
  same(moveSheet(doc, 'notes', 0), null, 'a move to where it is changes nothing');
}

// ---------- duplicate ----------
{
  const doc = book();
  const patch = duplicateSheet(doc, doc.sheets[0].id, 'copy1');
  const copy = doc.sheets[1];
  same([names(doc), doc.active, copy.id, patch.label], [['Sales', 'Sales (2)', 'Costs', 'Notes'], 1, 'copy1', 'Duplicate sheet'], 'the copy follows its sheet, is named as Excel names it and is shown');
  same([copy.cells.A1, copy.cells.A2.f, copy.cells.A3.f, copy.cells.A4.link], [{ v: 10 }, "'Sales (2)'!A1*2", 'Costs!B2+A1', "#'Sales (2)'!A1"], 'its references to itself follow the copy; others stay');
  same([copy.columns, copy.freeze, copy.tabColor], [{ 0: { size: 20 } }, { rows: 1, columns: 0 }, '#3d85c6'], 'sizes, frozen panes and colour come with it');
  same(copy.tables?.map(table => table.name), ['Orders2'], 'a copied table gets a name of its own');
  same(doc.names.filter(item => item.name === 'Rate').map(item => [item.formula, item.sheet]), [['Sales!$A$1', 'Sales'], ["'Sales (2)'!$A$1", 'Sales (2)']], 'a sheet\'s own names are copied with it');
  copy.cells.A1 = { v: 99 };
  same(doc.sheets[0].cells.A1, { v: 10 }, 'the copy is its own: changing it leaves the sheet');
  duplicateSheet(doc, doc.sheets[0].id, 'copy2');
  same(doc.sheets[1].name, 'Sales (3)', 'a second copy takes the next number');
  revertPatch(doc, patch);
  same(doc.sheets.some(sheet => sheet.id === 'copy1'), false, 'undo removes the copy');
  const long = emptySheetDocument('long', 'Long');
  renameSheet(long, long.sheets[0].id, 'A very long sheet name of 31 ch');
  duplicateSheet(long, long.sheets[0].id, 'long-copy');
  same([long.sheets[1].name, long.sheets[1].name.length <= 31], ['A very long sheet name of 3 (2)', true], 'a copy\'s name stays within 31 characters');
}

// ---------- colour ----------
{
  const doc = book();
  const patch = setTabColor(doc, 'costs', '#6aa84f')!;
  same([doc.sheets[1].tabColor, patch.label], ['#6aa84f', 'Tab colour'], 'a tab takes a colour');
  setTabColor(doc, 'costs', undefined);
  same('tabColor' in doc.sheets[1], false, 'no colour removes it');
  same(setTabColor(doc, 'costs', undefined), null, 'no change, no step');
}

// ---------- hide and show ----------
{
  const doc = book();
  const patch = setSheetHidden(doc, doc.sheets[0].id, true)!;
  same([doc.sheets[0].state, doc.sheets[doc.active!].name, patch.label], ['hidden', 'Costs', 'Hide sheet'], 'hiding the shown sheet shows the next one');
  setSheetHidden(doc, 'notes', true);
  let refused = '';
  try { setSheetHidden(doc, 'costs', true); } catch (error) { refused = (error as Error).message; }
  same(refused, 'A workbook keeps at least one shown sheet.', 'the last shown sheet cannot be hidden');
  setSheetHidden(doc, doc.sheets[0].id, false);
  same([doc.sheets[0].state, doc.sheets[doc.active!].name], [undefined, 'Sales'], 'showing a sheet shows it');
  revertPatch(doc, patch);
  same(doc.sheets[0].state, undefined, 'undo of the first hide leaves it shown');
  doc.sheets[2].state = 'veryHidden';
  let veryHidden = '';
  try { setSheetHidden(doc, 'notes', false); } catch (error) { veryHidden = (error as Error).message; }
  same(veryHidden, 'This sheet was hidden by the workbook\'s own code and stays hidden.', 'a sheet the file hid by code stays hidden, as in Excel');
}

// applyPatch is the same path the session uses for redo.
{
  const doc = book();
  const patch = duplicateSheet(doc, doc.sheets[0].id, 'copy1');
  revertPatch(doc, patch);
  applyPatch(doc, patch);
  same(names(doc), ['Sales', 'Sales (2)', 'Costs', 'Notes'], 'redo makes the copy again');
}

// ---------- the controller: the tab menu's actions ----------
{
  type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
  const scope = globalThis as unknown as Scope;
  scope.onmessage = null; scope.postMessage = () => undefined;
  (globalThis as unknown as { self: Scope }).self = scope;
  await import('../src/platform/sheets/client/sheetEngine.worker');
  const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
  const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
  const { SheetController } = await import('../src/platform/sheets/client/sheetController');
  const fakeWorker = () => {
    const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
    scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
    return worker as unknown as Worker;
  };
  const doc = book();
  doc.sheets[1].state = 'hidden';
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const c = new SheetController(session, null);
  same([c.canMoveSheet(doc.sheets[0].id, -1), c.canMoveSheet(doc.sheets[0].id, 1), c.hiddenSheets.map(sheet => sheet.name)], [false, true, ['Costs']],
    'the first tab cannot move left; a hidden sheet is listed to show again');
  c.moveSheetBy(doc.sheets[0].id, 1);
  same(names(doc), ['Costs', 'Notes', 'Sales'], 'Move right passes the next shown tab (Notes); the hidden sheet keeps its place');
  same(c.sheet.name, 'Sales', 'the moved sheet stays shown');
  session.undo();
  same(names(doc), ['Sales', 'Costs', 'Notes'], 'one undo puts it back');
  c.beginEdit({ text: '41' });
  const copyId = c.duplicateSheet(doc.sheets[0].id, 'copy-c');
  // A1 is the names row of the table Orders: what is typed there is the column's name, kept as text.
  same([copyId, c.sheet.name, doc.sheets[0].cells.A1, doc.sheets[1].cells.A1], ['copy-c', 'Sales (2)', { v: '41' }, { v: '41' }],
    'a cell being typed in is entered first, so the copy has it; the copy is shown');
  same([doc.sheets[0].tables?.[0].columns, doc.sheets[1].tables?.[0].columns], [['41'], ['41']], 'the typed name is the column’s name in the copy too');
  same(c.setSheetHidden('copy-c', true), true, 'the copy can be hidden');
  c.setSheetHidden(doc.sheets[0].id, true);
  same([c.setSheetHidden('notes', true), c.message], [false, 'A workbook keeps at least one shown sheet.'], 'hiding the last shown sheet is refused and said');
  c.setSheetHidden('costs', false);
  same(c.sheet.name, 'Costs', 'showing a hidden sheet shows it');
  c.setTabColor('costs', '#E69138');
  same(doc.sheets.find(sheet => sheet.id === 'costs')!.tabColor, '#e69138', 'a tab colour is kept in lower case');
  session.dispose();
}

if (failures.length) {
  console.error(`${failures.length} sheet tab check(s) failed:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('sheet tabs: move, duplicate, colour, hide and show pass');
