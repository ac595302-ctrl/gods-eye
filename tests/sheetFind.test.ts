import assert from 'node:assert/strict';

// Find and replace (F-407 C1c-3): what a search reads (what cells show, or formulas when ticked), the order of matches,
// hidden rows and sheets, the selection, regular expressions, what a replacement changes and what it cannot, one undo
// step, and the keys. Expected values are worked out by hand from the workbook below.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController, checkFormula } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { findCells, findMatcher, nextHit, replaceCells, replaceReport } = await import('../src/platform/sheets/shared/sheetFind');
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
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

// Ports: C2 and C3 show currency; C3 and B6 are formulas; row 5 is hidden by hand. Notes: one more DEHAM. Old: hidden.
async function make() {
  const doc = emptySheetDocument('find', 'Find test');
  doc.styles = [{}, { numFmt: '$#,##0.00' }];
  const ports = doc.sheets[0];
  ports.name = 'Ports';
  ports.cells = {
    A1: { v: 'Port' }, B1: { v: 'Calls' }, C1: { v: 'Fee' },
    A2: { v: 'DEHAM' }, B2: { v: 12 }, C2: { v: 1234.5, s: 1 },
    A3: { v: 'NLRTM' }, B3: { v: 30 }, C3: { f: 'C2*2', s: 1 },
    A4: { v: 'deham port' },
    A5: { v: 'Hamburg' },
    B6: { f: 'SUM(B2:B3)' },
  };
  ports.rows = { 4: { hidden: true } };
  doc.sheets.push({ id: 'notes', name: 'Notes', cells: { A1: { v: 'DEHAM call' }, B1: { v: 'x' } } });
  doc.sheets.push({ id: 'old', name: 'Old', state: 'hidden', cells: { A1: { v: 'DEHAM' } } });
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const controller = new SheetController(session);
  // The engine computes the two formulas (C3 = 2469, B6 = 42) before the tests read what they show.
  for (let i = 0; i < 100 && (session.value(ports.id, 2, 2) !== 2469 || session.value(ports.id, 5, 1) !== 42); i++) await settle();
  return { doc, session, controller, ports };
}
const places = (result: unknown) => {
  if (!result || typeof result !== 'object' || 'problem' in result) return result;
  const found = result as { hits: Array<{ sheetId: string; row: number; column: number }>; hidden: number; more: boolean };
  return { hits: found.hits.map(hit => `${hit.sheetId === 'notes' ? 'Notes!' : hit.sheetId === 'old' ? 'Old!' : ''}${String.fromCharCode(65 + hit.column)}${hit.row + 1}`), hidden: found.hidden, more: found.more };
};

// ---------- the matcher ----------
{
  same(findMatcher({ text: '' }), { problem: 'Type what to find.' }, 'an empty search asks for text');
  same('problem' in findMatcher({ text: '(', regex: true }), true, 'a broken regular expression is a problem, not a crash');
  same(findMatcher({ text: 'x*', regex: true }), { problem: 'This expression also matches empty text. Make it match at least one character.' }, 'an expression that matches nothing at all is refused');
  const literal = findMatcher({ text: 'a.b' });
  if (!('problem' in literal)) {
    same([literal.test('A.B'), literal.test('axb')], [true, false], 'typed text is literal (the dot is a dot) and case is ignored');
    same(literal.replace('a.b and A.B', '$&!'), '$&! and $&!', 'a typed replacement is kept as typed');
  }
  const whole = findMatcher({ text: 'deham', wholeCell: true });
  if (!('problem' in whole)) same([whole.test('DEHAM'), whole.test('deham port')], [true, false], 'whole cell');
  const cased = findMatcher({ text: 'DEHAM', matchCase: true });
  if (!('problem' in cased)) same([cased.test('DEHAM'), cased.test('deham')], [true, false], 'match case');
  const dash = findMatcher({ text: 'DE\\-HAM', regex: true });
  same('problem' in dash ? dash : dash.test('de-ham'), true, 'an escaped dash, as people write it elsewhere, is read');
  const groups = findMatcher({ text: '^(\\w)(\\w+)$', regex: true });
  if (!('problem' in groups)) same(groups.replace('NLRTM', '$2$1'), 'LRTMN', 'a regular expression replacement uses its groups');
}

// ---------- finding ----------
{
  const { controller: c } = await make();
  same(places(c.find({ text: 'deham' }, 'sheet')), { hits: ['A2', 'A4'], hidden: 0, more: false }, 'case is ignored; row by row');
  same(places(c.find({ text: 'DEHAM', matchCase: true }, 'sheet')), { hits: ['A2'], hidden: 0, more: false }, 'match case');
  same(places(c.find({ text: 'deham', wholeCell: true }, 'sheet')), { hits: ['A2'], hidden: 0, more: false }, 'whole cell');
  same(places(c.find({ text: 'ham' }, 'sheet')), { hits: ['A2', 'A4'], hidden: 1, more: false }, 'Hamburg in the hidden row is counted, not visited');
  same(places(c.find({ text: 'DEHAM' }, 'workbook')), { hits: ['A2', 'A4', 'Notes!A1'], hidden: 1, more: false }, 'all sheets, in order; the hidden sheet counted');
  same(places(c.find({ text: '1,234' }, 'sheet')), { hits: ['C2'], hidden: 0, more: false }, 'what the cell shows ($1,234.50)');
  same(places(c.find({ text: '2,469' }, 'sheet')), { hits: ['C3'], hidden: 0, more: false }, 'a formula is found by its result');
  same(places(c.find({ text: '2,469', formulas: true }, 'sheet')), { hits: [], hidden: 0, more: false }, 'with formulas ticked, a formula is read by its formula');
  same(places(c.find({ text: 'SUM' }, 'sheet')), { hits: [], hidden: 0, more: false }, 'a formula is not read by its text unless asked');
  same(places(c.find({ text: 'sum', formulas: true }, 'sheet')), { hits: ['B6'], hidden: 0, more: false }, 'Search in formulas');
  same(places(c.find({ text: '^(D|N)[A-Z]+$', regex: true, matchCase: true }, 'sheet')), { hits: ['A2', 'A3'], hidden: 0, more: false }, 'regular expression');
  c.selectArea({ top: 0, left: 0, bottom: 2, right: 0 });
  same(c.selectionIsArea, true, 'three cells are an area to search');
  same(places(c.find({ text: 'deham' }, 'selection')), { hits: ['A2'], hidden: 0, more: false }, 'the selection only');
  c.select({ row: 0, column: 0 });
  same(c.selectionIsArea, false, 'one cell is not');
  const limited = findCells(c.doc, { text: 'deham' }, { sheets: [c.sheetId] }, sheetId => (row, column) => c.session.value(sheetId, row, column), () => [], 1);
  same(places(limited), { hits: ['A2'], hidden: 0, more: true }, 'a limit stops the list and says there are more');

  // Going round the matches.
  const all = c.find({ text: 'DEHAM' }, 'workbook');
  if (!('problem' in all)) {
    const order = c.doc.sheets.map(sheet => sheet.id);
    same(nextHit(all.hits, order, { sheetId: c.sheetId, row: 2, column: 0 }), 1, 'from A3 the next is A4');
    same(nextHit(all.hits, order, { sheetId: 'notes', row: 0, column: 0 }), 0, 'after the last it goes round to the first');
    same(nextHit(all.hits, order, { sheetId: c.sheetId, row: 1, column: 0 }, true), 2, 'before the first it goes round to the last');
    c.goToHit(all.hits[2]);
    same([c.sheetId, c.selection.active], ['notes', { row: 0, column: 0 }], 'a match on another sheet shows that sheet');
  }
}

// ---------- replacing ----------
{
  const { controller: c, session, doc, ports } = await make();
  const found = c.find({ text: 'DEHAM' }, 'workbook');
  if (!('problem' in found)) {
    const outcome = c.replace(found.hits, { text: 'DEHAM' }, 'HAM-X');
    same('problem' in outcome ? outcome : { changed: outcome.changed, results: outcome.results, formatted: outcome.formatted, broken: outcome.broken },
      { changed: 3, results: 0, formatted: 0, broken: 0 }, 'three cells change');
    same([ports.cells.A2.v, ports.cells.A4.v, doc.sheets[1].cells.A1.v, doc.sheets[2].cells.A1.v], ['HAM-X', 'HAM-X port', 'HAM-X call', 'DEHAM'], 'case-ignoring matches replaced; the hidden sheet left as it was');
    same(session.undoLabel, 'Replace 3 cells', 'one undo step, named');
    c.undo();
    same([ports.cells.A2.v, ports.cells.A4.v, doc.sheets[1].cells.A1.v], ['DEHAM', 'deham port', 'DEHAM call'], 'one undo puts all three back');
  }
  // A number is written again as a number, with its format.
  const fee = c.find({ text: '234' }, 'sheet');
  if (!('problem' in fee)) {
    same(places(fee), { hits: ['C2'], hidden: 0, more: false }, '234 is in $1,234.50');
    c.replace(fee.hits, { text: '234' }, '111');
    same([ports.cells.C2.v, ports.cells.C2.s], [1111.5, 1], '1234.5 becomes the number 1111.5 and keeps its currency format');
    await settle();
  }
  // Matches only the format shows, and a formula's result, cannot be replaced; the counts say so.
  const shown = c.find({ text: '1,111' }, 'sheet');
  if (!('problem' in shown)) {
    const outcome = c.replace(shown.hits, { text: '1,111' }, '9');
    same('problem' in outcome ? outcome : [outcome.changed, outcome.formatted], [0, 1], 'the thousands comma comes from the format');
  }
  const result = c.find({ text: '2,223' }, 'sheet');
  if (!('problem' in result)) {
    same(places(result), { hits: ['C3'], hidden: 0, more: false }, 'C3 shows $2,223.00 after C2 changed');
    const outcome = c.replace(result.hits, { text: '2,223' }, '9');
    same('problem' in outcome ? outcome : [outcome.changed, outcome.results], [0, 1], 'a formula result is not replaced');
  }
  // With formulas ticked, the formula changes; a change that would break it is refused.
  const formula = c.find({ text: 'C2', formulas: true }, 'sheet');
  if (!('problem' in formula)) {
    c.replace(formula.hits, { text: 'C2', formulas: true }, 'B2');
    same(ports.cells.C3.f, 'B2*2', 'the formula reads B2 now');
  }
  const breaking = replaceCells(doc, [{ sheetId: ports.id, row: 2, column: 2 }], { text: '*', formulas: true }, '*)', checkFormula);
  same('problem' in breaking ? breaking : [breaking.changed, breaking.broken, ports.cells.C3.f], [0, 1, 'B2*2'], 'a formula that would not work is left as it was');
}

// ---------- the report ----------
same(replaceReport({ changed: 2, results: 1, formatted: 0, broken: 0 }, 1),
  'Replaced 2 cells. 1 match is in a formula’s result: tick Search in formulas to change the formula instead. 1 match in hidden rows, columns or sheets was left as before.',
  'the report says what changed and why the rest did not');
same(replaceReport({ changed: 0, results: 0, formatted: 2, broken: 1 }),
  'Nothing was replaced. 2 matches come only from how a number is shown (its format), so there was nothing written to replace. 1 formula would not work after the change and was left as before.',
  'nothing replaced, with the reasons');

// ---------- keys ----------
{
  const { controller: c } = await make();
  const calls: string[] = [];
  const context = (mac: boolean) => ({
    page: 20, mac, completion: null, pick: 0, setPick: () => undefined, dismissCompletion: () => undefined, pasteValues: () => undefined, nextSheet: () => undefined, openMenu: () => undefined,
    openFind: (replace: boolean) => { calls.push(replace ? 'replace' : 'find'); },
    findAgain: (backwards: boolean) => { calls.push(backwards ? 'previous' : 'next'); return true; },
  });
  const press = (mac: boolean, event: Record<string, unknown>) => sheetKey(c, { key: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...event } as never, context(mac));
  press(true, { key: 'f', metaKey: true });
  press(true, { key: 'H', metaKey: true, shiftKey: true });
  press(true, { key: 'h', ctrlKey: true });
  press(true, { key: 'g', metaKey: true });
  press(true, { key: 'G', metaKey: true, shiftKey: true });
  press(false, { key: 'f', ctrlKey: true });
  press(false, { key: 'h', ctrlKey: true });
  press(false, { key: 'F3' });
  press(false, { key: 'F3', shiftKey: true });
  same(calls, ['find', 'replace', 'replace', 'next', 'previous', 'find', 'replace', 'next', 'previous'], 'Cmd/Ctrl+F, Shift+Cmd+H and Ctrl+H, Cmd+G and F3 with and without Shift');
  same(press(true, { key: 'h', metaKey: true }), false, 'Cmd+H is left to the system (it hides the app on a Mac)');
}

if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('sheet find: matcher, what a search reads, order, hidden rows and sheets, selection, replacing, one undo step, the report and the keys');
process.exit(0);
