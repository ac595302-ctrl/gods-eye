import assert from 'node:assert/strict';

// A table's own filter and what its columns mean (F-407 C1d-2). Expected states follow the published help on tables
// (each table has filter buttons; Ctrl+Shift+L in a table shows or hides them; converting a table keeps its filter as
// the sheet's) and plan section 12 (meanings suggested from the values, kept only once confirmed), worked out by hand.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument, parseArea } = await import('../src/platform/sheets/shared/sheetDocument');
const { styleAt } = await import('../src/platform/sheets/shared/sheetOps');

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

const doc = emptySheetDocument('fields', 'Fields');
const dateStyle = styleAt(doc, { numFmt: 'yyyy-mm-dd' });
// Port calls: a port code, a date, a count and a note; a second block to the right for the sheet's own filter.
doc.sheets[0].cells = {
  A1: { v: 'Port' }, B1: { v: 'Date' }, C1: { v: 'Calls' }, D1: { v: 'Remarks' },
  A2: { v: 'NLRTM' }, B2: { v: 46000, s: dateStyle }, C2: { v: 12 }, D2: { v: 'Fog in the morning delayed two arrivals at the outer anchorage, and the pilots worked a double shift to clear them.' },
  A3: { v: 'SGSIN' }, B3: { v: 46001, s: dateStyle }, C3: { v: 30 }, D3: { v: 'A normal day with steady container traffic and no delays reported by the harbour master or the terminals.' },
  A4: { v: 'NLRTM' }, B4: { v: 46002, s: dateStyle }, C4: { v: 9 }, D4: { v: 'Strike notice for the next week was posted on the port authority site; arrivals were normal on the day itself.' },
  A5: { v: 'USLAX' }, B5: { v: 46003, s: dateStyle }, C5: { v: 21 }, D5: { v: 'Two cranes were out of service for repairs, so one berth worked at half speed through the afternoon and evening.' },
  F1: { v: 'Item' }, G1: { v: 'Qty' },
  F2: { v: 'a' }, G2: { v: 1 },
  F3: { v: 'b' }, G3: { v: 2 },
  F4: { v: 'c' }, G4: { v: 3 },
  F5: { v: 'd' }, G5: { v: 4 },
};
const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
const c = new SheetController(session);
const sheetId = doc.sheets[0].id;
const sheet = () => doc.sheets[0];
const table = () => sheet().tables?.[0];
const filtered = () => Object.entries(sheet().rows ?? {}).filter(([, line]) => line.filtered).map(([key]) => Number(key) + 1).sort((a, b) => a - b);
const go = (address: string) => { const at = parseArea(address)!; c.select({ row: at.top, column: at.left }); };
const type = (address: string, raw: string) => { go(address); c.beginEdit({ text: raw }); return c.commitEdit('down'); };
await settle();

// ---------- a table has filter buttons of its own ----------
go('A1');
same(c.makeTable(parseArea('A1:D5')!, true, 'Calls'), true, 'the table is made');
same(c.filterOf('Calls')?.area, parseArea('A1:D5'), 'its filter covers its header and data rows');
same(c.filterOf(), null, 'and it is not the sheet’s filter');
go('B3');
same(c.filterHere.table, 'Calls', 'a cell in the table acts on the table’s filter');

c.setFilterRule(0, { values: ['NLRTM'] }, 'Calls');
same(filtered(), [3, 5], 'a rule hides the rows it leaves out');
same(table()?.fields?.port?.filter, { values: ['NLRTM'] }, 'the rule is kept by column name');
same(c.filterCounts('Calls'), { shown: 2, total: 4 }, 'the table counts the rows it shows');
same(c.filterValues(0, 'Calls').values.map(item => item.text), ['NLRTM', 'SGSIN', 'USLAX'], 'its own column lists every value');
same(c.filterValues(2, 'Calls').values.map(item => item.text), ['9', '12'], 'another column lists the rows the rule keeps');

// The sheet's own filter elsewhere, at the same time.
go('F2');
c.toggleFilter();
same(c.filterArea, parseArea('F1:G5'), 'the sheet’s filter is made beside the table');
c.setFilterRule(6, { conditions: [{ kind: 'gt', value: '2' }] });
same(filtered(), [2, 3, 5], 'a row is hidden while either filter leaves it out');
c.setFilterRule(6, undefined);
same(filtered(), [3, 5], 'clearing the sheet’s rule leaves the table’s rows hidden');
c.toggleFilter();
same([c.filterArea, filtered()], [null, [3, 5]], 'removing the sheet’s filter keeps the table’s');
go('B2');

// ---------- the totals row counts what the filter shows ----------
c.setTotalsRow(true);
await settle();
same(session.value(sheetId, 5, 3), 2, 'the totals row under a text column counts only the rows shown (SUBTOTAL 103)');
c.undo();
type('I1', '=SUBTOTAL(109,Calls[Calls])');
await settle();
same(session.value(sheetId, 0, 8), 21, 'SUBTOTAL 109 over a table column sums only the rows shown (12 + 9)');
c.undo();
go('B2');
await settle();

// ---------- a renamed column takes its rule and meaning along ----------
c.setColumnMeanings('Calls', { Port: { role: 'place', place: { match: 'un-locode' } } });
type('A1', 'Port code');
same([table()?.columns[0], table()?.fields?.['port code']], ['Port code', { filter: { values: ['NLRTM'] }, meaning: { role: 'place', place: { match: 'un-locode' } } }], 'the field follows the rename');
same(table()?.fields?.port, undefined, 'and is not left under the old name');
same(filtered(), [3, 5], 'its rows stay hidden');

// ---------- buttons: Ctrl+Shift+L in a table ----------
go('C3');
c.toggleFilter();
same([table()?.buttons, filtered(), c.filterOf('Calls')], [false, [], null], 'hiding the buttons shows every row and drops the rules');
same(table()?.fields?.['port code'], { meaning: { role: 'place', place: { match: 'un-locode' } } }, 'the meaning stays');
c.toggleFilter();
same([table()?.buttons, c.filterOf('Calls')?.area], [undefined, parseArea('A1:D5')], 'showing them again');
c.undo(); c.undo();
same(filtered(), [3, 5], 'undo brings the rule back');

// ---------- filter by the active cell's value, sort ----------
go('C2');
same(c.sortTarget(), { area: parseArea('A1:D5'), header: true }, 'sorting in a table sorts its data rows under its header');

// ---------- columns inserted and deleted inside the table ----------
c.setColumnMeanings('Calls', { Date: { role: 'time' } });
c.selectColumns(1, 1);
c.insertLines('columns', 'before');
same([table()?.columns, Object.keys(table()?.fields ?? {})], [['Port code', 'Column1', 'Date', 'Calls', 'Remarks'], ['port code', 'date']], 'an inserted column is named as both suites name it and has no field; the others keep theirs');
c.selectColumns(2, 2);
c.deleteLines('columns');
same([table()?.columns, Object.keys(table()?.fields ?? {})], [['Port code', 'Column1', 'Calls', 'Remarks'], ['port code']], 'a deleted column’s field goes with it');
c.undo(); c.undo(); c.undo();
same([table()?.columns, Object.keys(table()?.fields ?? {})], [['Port code', 'Date', 'Calls', 'Remarks'], ['port code']], 'undo puts the columns and fields back');

// ---------- making a table over the sheet's filter keeps its rules ----------
const doc2 = emptySheetDocument('fields2', 'Fields 2');
doc2.sheets[0].cells = { A1: { v: 'Name' }, B1: { v: 'Score' }, A2: { v: 'x' }, B2: { v: 1 }, A3: { v: 'y' }, B3: { v: 5 }, A4: { v: 'z' }, B4: { v: 9 } };
const session2 = new SheetSession(doc2, { engine: new SheetEngine(fakeWorker), drafts: null });
const c2 = new SheetController(session2);
await new Promise(resolve => setTimeout(resolve, 10));
c2.select({ row: 1, column: 0 });
c2.toggleFilter();
c2.setFilterRule(1, { conditions: [{ kind: 'ge', value: '5' }] });
const hidden2 = () => Object.entries(doc2.sheets[0].rows ?? {}).filter(([, line]) => line.filtered).map(([key]) => Number(key) + 1);
same(hidden2(), [2], 'the sheet’s filter hides row 2');
same(c2.tableProblem(parseArea('A1:B4')!, ''), null, 'a table can be made over the filter’s cells');
c2.makeTable(parseArea('A1:B4')!, true, 'Scores');
same([doc2.sheets[0].filter, doc2.sheets[0].tables?.[0].fields, hidden2()], [undefined, { score: { filter: { conditions: [{ kind: 'ge', value: '5' }] } } }, [2]], 'the filter becomes the table’s, its rows still hidden');
c2.select({ row: 1, column: 0 });
c2.convertTableToRange();
same([doc2.sheets[0].filter, doc2.sheets[0].filterRules, hidden2()], ['A1:B4', { 1: { conditions: [{ kind: 'ge', value: '5' }] } }, [2]], 'converting the table keeps its filter as the sheet’s');
c2.undo();
same([doc2.sheets[0].filter, doc2.sheets[0].tables?.[0].name], [undefined, 'Scores'], 'undo brings the table and its filter back');
session2.dispose();

// ---------- meanings ----------
const meanings = c.tableMeanings('Calls');
same(meanings.map(item => [item.name, item.meaning.role, item.confirmed]), [['Port code', 'place', true], ['Date', 'time', false], ['Calls', 'measure', false], ['Remarks', 'note', false]],
  'a kept meaning, and suggestions from the values: a date column is time, numbers are a number, long text is a note');
same(c.confirmMeanings('Calls'), true, 'Confirm all keeps every suggestion');
same(c.tableMeanings('Calls').every(item => item.confirmed), true, 'all confirmed');
same(session.undoLabel, 'Confirm column meanings', 'as one step to undo');
same(c.setColumnMeanings('Calls', { Calls: { role: 'measure', unit: 'count', direction: 'up-good' } }), true, 'a meaning is changed');
same(table()?.fields?.calls?.meaning, { role: 'measure', unit: 'count', direction: 'up-good' }, 'with its unit and direction');
same(c.setColumnMeanings('Calls', { Remarks: { role: 'place', unit: 'x', place: { match: 'name' } } }), true, 'a meaning drops fields it does not use');
same(table()?.fields?.remarks?.meaning, { role: 'place', place: { match: 'name' } }, 'a place keeps no unit');
same(c.setColumnMeanings('Calls', { Nope: { role: 'note' } }), false, 'a column the table does not have is refused');
c.undo(); c.undo(); c.undo();
same(c.tableMeanings('Calls').filter(item => item.confirmed).map(item => item.name), ['Port code'], 'undo takes back the confirmed meanings');

// ---------- a column's menu: its rule and what it means, as one step ----------
// Rows: 2 NLRTM 12, 3 SGSIN 30, 4 NLRTM 9, 5 USLAX 21; the Port code rule keeps NLRTM (rows 2 and 4).
same(c.applyTableColumn('Calls', 2, { rule: { conditions: [{ kind: 'gt', value: '10' }] }, meaning: { role: 'measure', unit: ' calls ' } }), true, 'a column menu applies a rule and a meaning');
same([filtered(), table()?.fields?.calls], [[3, 4, 5], { filter: { conditions: [{ kind: 'gt', value: '10' }] }, meaning: { role: 'measure', unit: 'calls' } }], 'both rules apply; one field, the unit trimmed');
same(session.undoLabel, 'Filter and column meaning', 'as one step to undo');
c.undo();
same([filtered(), table()?.fields?.calls], [[3, 5], undefined], 'one undo takes back both');
same(c.applyTableColumn('Calls', 2, { meaning: { role: 'measure' } }), true, 'a meaning alone');
same([session.undoLabel, filtered()], ['Column meaning', [3, 5]], 'is its own step and leaves the rows');
c.undo();
same(c.applyTableColumn('Calls', 2, {}), false, 'a menu applied with nothing changed makes no step');
type('A3', 'NLRTM');
same(c.applyTableColumn('Calls', 0, {}), true, 'the same rule applied again');
same([session.undoLabel, filtered()], ['Reapply filter', [5]], 'reads the values now');
c.undo(); c.undo();
same([doc.sheets[0].cells.A3?.v, filtered()], ['SGSIN', [3, 5]], 'undo takes back the reapply and the typing');

// ---------- the status line and Alt+Down ----------
go('H10');
same(c.filterStatus, { table: 'Calls', shown: 2, total: 4 }, 'the status line counts the table’s filter from a cell outside it');
go('B3');
same(c.filterStatus, { table: 'Calls', shown: 2, total: 4 }, 'and from a cell in it');
{
  const { sheetKey } = await import('../src/platform/sheets/ui/sheetKeys');
  let opened: unknown = null;
  const keys = { page: 20, mac: true, completion: null, pick: 0, setPick() {}, dismissCompletion() {}, pasteValues() {}, nextSheet() {}, openMenu() {}, openFilter: (column: number, name?: string) => { opened = [column, name]; } };
  const altDown = () => sheetKey(c, { key: 'ArrowDown', code: 'ArrowDown', shiftKey: false, metaKey: false, ctrlKey: false, altKey: true }, keys);
  go('C1');
  same([altDown(), opened], [true, [2, 'Calls']], 'Alt+Down on a table’s column name opens that column’s menu');
  opened = null; go('C2');
  same([altDown(), opened], [false, null], 'and does nothing in its data rows');
}

// ---------- files: the table's filter, its buttons and its rows ----------
{
  const { readXlsx } = await import('../src/platform/sheets/shared/files/xlsxRead');
  const { writeXlsx } = await import('../src/platform/sheets/shared/files/xlsxWrite');
  const { readOds } = await import('../src/platform/sheets/shared/files/odsRead');
  const { writeOds } = await import('../src/platform/sheets/shared/files/odsWrite');
  const enc = new TextEncoder();
  const pkg = (parts: Array<[string, string]>) => { const map = Object.fromEntries(parts); return { names: Object.keys(map), read: (name: string) => (map[name] === undefined ? undefined : enc.encode(map[name])) }; };
  c.confirmMeanings('Calls');
  const written = writeXlsx(doc, { now: new Date('2026-12-08T10:00:00Z') });
  const part = Object.fromEntries(written.parts)['xl/tables/table1.xml'];
  same(part.includes('<autoFilter ref="A1:D5"><filterColumn colId="0"><filters><filter val="NLRTM"/></filters></filterColumn></autoFilter>'), true, 'the table part holds its filter rule by column within the table');
  same(written.fidelity.find(note => note.part === 'Column meanings')?.count, 4, 'the file says the four meanings stay in the app');
  const back = readXlsx(pkg(written.parts), { id: 'back' });
  const backRows = (sheetDoc: typeof back) => Object.entries(sheetDoc.sheets[0].rows ?? {}).filter(([, line]) => line.filtered).map(([key]) => Number(key) + 1);
  same([back.sheets[0].tables?.[0].fields, backRows(back)], [{ 'port code': { filter: { values: ['NLRTM'] } } }, [3, 5]], 'read back: the rule by column name, its rows filtered (not hidden by hand)');
  const ods = writeOds(doc);
  const content = ods.parts.find(([name]) => name === 'content.xml')![1];
  same(content.includes('table:name="Calls"') && content.includes('table:display-filter-buttons="true"><table:filter'), true, 'an OpenDocument file writes the table’s range with its filter');
  const odsBack = readOds(pkg(ods.parts), { id: 'ods' });
  same([odsBack.sheets[0].tables?.[0].fields, backRows(odsBack)], [{ 'port code': { filter: { values: ['NLRTM'] } } }, [3, 5]], 'and reads it back');
  // Hidden buttons stay hidden.
  go('B2');
  c.toggleFilter();
  const plain = writeXlsx(doc, { now: new Date('2026-12-08T10:00:00Z') });
  same(Object.fromEntries(plain.parts)['xl/tables/table1.xml'].includes('autoFilter'), false, 'a table without buttons has no autoFilter');
  same(readXlsx(pkg(plain.parts), { id: 'plain' }).sheets[0].tables?.[0].buttons, false, 'and reads back without them');
  const plainOds = writeOds(doc);
  same(readOds(pkg(plainOds.parts), { id: 'plain-ods' }).sheets[0].tables?.[0].buttons, false, 'in both formats');
}

session.dispose();
if (failures.length) { console.error(failures.join('\n')); console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('sheet table fields: a table’s own filter beside the sheet’s, buttons, rename, totals, make over a filter, convert, column meanings, a column menu as one step, the status line, Alt+Down and files pass');
process.exit(0);
