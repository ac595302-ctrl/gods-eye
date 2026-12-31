import assert from 'node:assert/strict';

// Zoom in the Sheet (F-407 C1c-3e). Zoom is how a person looks at a sheet on this device: it is not a step to undo and
// sends nothing to Memory; it is kept per workbook and sheet (the most recent workbooks only), and the sheet keeps the
// zoom shown so a file written from it has that zoom (tests/sheetFiles.test.ts reads and writes it). The zoomed grid is drawn in whole pixels. Expected values are
// worked out by hand from the suites' documented behaviour (10 % to 400 %, the status bar's steps of ten).
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { clampZoom, stepZoom, keepZoom, keptZooms } = await import('../src/platform/sheets/client/sheetView');
const { SheetGeometry, scaledPixels } = await import('../src/platform/sheets/shared/sheetGeometry');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { addSheet } = await import('../src/platform/sheets/shared/sheetOps');
const { headerHeight, headerWidth, SheetViewport } = await import('../src/platform/sheets/ui/sheetPaint');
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
const memoryStorage = () => {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); }, items };
};

// ---------- the range and the steps ----------
same([clampZoom(5), clampZoom(10), clampZoom(99.6), clampZoom(400), clampZoom(1000), clampZoom(Number.NaN)], [10, 10, 100, 400, 400, 100], 'zoom stays from 10 % to 400 %, whole percents');
same([stepZoom(100, 1), stepZoom(100, -1), stepZoom(125, 1), stepZoom(125, -1), stepZoom(10, -1), stepZoom(400, 1), stepZoom(393, 1)], [110, 90, 130, 120, 10, 400, 400],
  'the status bar steps to the next multiple of ten');

// ---------- kept on this device, per workbook and sheet, the oldest workbooks going first ----------
{
  const storage = memoryStorage();
  keepZoom('book-a', 's1', 150, storage, 1);
  keepZoom('book-a', 's2', 75, storage, 2);
  same(keptZooms('book-a', storage), { s1: 150, s2: 75 }, 'each sheet keeps its own zoom');
  same(keptZooms('book-b', storage), {}, 'another workbook has none');
  for (let index = 0; index < 205; index += 1) keepZoom(`other-${index}`, 's1', 90, storage, 10 + index);
  same(keptZooms('book-a', storage), {}, 'past 200 workbooks the least recently zoomed one goes');
  same(keptZooms('other-204', storage), { s1: 90 }, 'the most recent stays');
  same(Object.keys(JSON.parse(storage.items.get('ge.sheet-view.v1')!).books).length, 200, 'no more than 200 workbooks are kept');
  storage.setItem('ge.sheet-view.v1', '{not json');
  same(keptZooms('book-a', storage), {}, 'a damaged entry is read as none');
  keepZoom('book-a', 's1', 9000, storage, 999);
  same(keptZooms('book-a', storage), { s1: 400 }, 'a kept zoom is in range and replaces the damaged entry');
  const full = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  keepZoom('book-c', 's1', 120, full);
  same(keptZooms('book-c', null), {}, 'with no storage, nothing is kept and nothing fails');
}

// ---------- the zoomed geometry: whole pixels, at least one for a line that shows ----------
{
  same([scaledPixels(20, 1.1), scaledPixels(64, 1.5), scaledPixels(20, 0.1), scaledPixels(0, 2), scaledPixels(3, 0.1)], [22, 96, 2, 0, 1], 'sizes round to whole pixels');
  const doc = emptySheetDocument('geo', 'Geometry');
  const sheet = doc.sheets[0];
  sheet.columns = { 1: { size: 20 }, 2: { hidden: true } };
  sheet.rows = { 3: { size: 30 }, 4: { hidden: true } };
  const plain = new SheetGeometry(sheet);
  const zoomed = new SheetGeometry(sheet, { scale: 1.5 });
  same([plain.columns.base, plain.rows.base], [64, 20], 'at 100 % a column is 64 pixels and a row 20');
  same([zoomed.columns.base, zoomed.rows.base, zoomed.scale], [96, 30, 1.5], 'at 150 % the default sizes grow by half');
  same([zoomed.columns.size(1), zoomed.columns.size(2), zoomed.rows.size(3), zoomed.rows.size(4)],
    [Math.round(plain.columns.size(1) * 1.5), 0, Math.round(plain.rows.size(3) * 1.5), 0], 'set sizes grow too; hidden lines stay hidden');
  same(zoomed.columns.start(10), 96 * 8 + Math.round(plain.columns.size(1) * 1.5), 'positions add up whole pixels (no drift): eight default columns, one set, one hidden');
  same(new SheetGeometry(sheet, { scale: 0 }).rows.base, 20, 'a zoom that is not a number draws at 100 %');
  same([headerHeight(), headerHeight(1.5), headerHeight(0.5), headerHeight(4)], [24, 36, 14, 48], 'the column letters grow with the zoom, within 60 % to 200 %');
  same([headerWidth(99), headerWidth(99, 1.5), headerWidth(99999, 2)], [40, 60, 2 * headerWidth(99999)], 'the row numbers grow with the zoom');
  const view = new SheetViewport(zoomed, { rows: 0, columns: 0 }, { x: 0, y: 0 }, 800, 600, headerWidth(99, 1.5), headerHeight(1.5));
  same(view.hit(60 + 96 + 1, 36 + 30 + 1), { row: 1, column: 1 }, 'a point on the zoomed grid hits the cell drawn there');
}

// ---------- the controller: a view setting, not an edit ----------
{
  const storage = memoryStorage();
  const doc = emptySheetDocument('zoom-book', 'Zoom');
  addSheet(doc, 'Second');
  doc.active = 0;
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const c = new SheetController(session, storage);
  const first = doc.sheets[0].id, second = doc.sheets[1].id;
  const version = session.version;
  same(c.zoom, 100, 'a new sheet shows at 100 %');
  c.setZoom(150);
  same([c.zoom, doc.sheets[0].zoom, session.canUndo, session.version], [150, 150, false, version], 'zoom changes the view only: nothing to undo, no new revision');
  c.stepZoom(1);
  same(c.zoom, 160, 'one step in from 150 % is 160 %');
  c.setZoom(100);
  same(['zoom' in doc.sheets[0], c.zoom], [false, 100], 'at 100 % the sheet holds no zoom (a file written then has none)');
  c.setZoom(75);
  c.showSheet(second);
  same(c.zoom, 100, 'each sheet has its own zoom');
  c.setZoom(200);
  same(keptZooms('zoom-book', storage), {}, 'a zoom is kept after a short rest, not at each step of a pinch');
  c.keepZooms();
  same(keptZooms('zoom-book', storage), { [first]: 75, [second]: 200 }, 'closing keeps the zooms at once');

  // Opened again on this device: each sheet at the zoom it was left at.
  const again = emptySheetDocument('zoom-book', 'Zoom');
  addSheet(again, 'Second');
  again.active = 0;
  again.sheets[0].id = first; again.sheets[1].id = second;
  again.sheets[1].zoom = 85;
  const reopened = new SheetController(new SheetSession(again, { engine: new SheetEngine(fakeWorker), drafts: null }), storage);
  same(reopened.zoom, 75, 'the first sheet opens at 75 %');
  reopened.showSheet(second);
  same(reopened.zoom, 200, 'the zoom kept on this device wins over the file\'s');
  const notKept = emptySheetDocument('file-book', 'File');
  notKept.sheets[0].zoom = 85;
  same(new SheetController(new SheetSession(notKept, { engine: new SheetEngine(fakeWorker), drafts: null }), storage).zoom, 85, 'a workbook never zoomed here shows its file\'s zoom');
  same(new SheetController(new SheetSession(emptySheetDocument('x', 'X'), { engine: new SheetEngine(fakeWorker), drafts: null }), null).zoom, 100, 'with no storage a sheet shows at 100 %');

  // Zoom to selection fits the selection as far as its data goes.
  c.showSheet(first);
  doc.sheets[0].cells.B6 = { v: 4 };
  c.selectArea({ top: 0, left: 0, bottom: 3, right: 2 });
  same(c.zoomArea, { top: 0, left: 0, bottom: 3, right: 2 }, 'a selected block is fitted as it is');
  c.selectColumns(0, 1);
  same([c.zoomArea.top, c.zoomArea.bottom, c.zoomArea.left, c.zoomArea.right], [0, 5, 0, 1], 'whole columns are fitted as far as their data goes, not to the last row');
}

// ---------- no key of its own ----------
// ⌘⌥= and ⌘⌥− (Ctrl+Alt elsewhere) are Insert and Delete, as in Google Sheets; ⌘+ and ⌘− zoom the window. A zoom key
// must never take them.
{
  const doc = emptySheetDocument('keys', 'Keys');
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const c = new SheetController(session, null);
  const menus: string[] = [];
  const press = (mac: boolean, event: { key: string; code: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }) => sheetKey(c, { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...event }, {
    page: 20, mac, completion: null, pick: 0, setPick: () => undefined, dismissCompletion: () => undefined, pasteValues: () => undefined, nextSheet: () => undefined,
    openMenu: kind => menus.push(kind),
  });
  press(true, { key: '≠', code: 'Equal', metaKey: true, altKey: true });
  press(true, { key: '–', code: 'Minus', metaKey: true, altKey: true });
  press(false, { key: '=', code: 'Equal', ctrlKey: true, altKey: true });
  same(menus, ['insert', 'delete', 'insert'], 'the insert and delete keys still insert and delete');
  same([press(true, { key: '=', code: 'Equal', metaKey: true }), c.zoom], [false, 100], 'Cmd+= is left to the window and does not zoom the sheet');
}

if (failures.length) {
  console.error(`${failures.length} sheet zoom check(s) failed:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('sheet zoom checks passed');
