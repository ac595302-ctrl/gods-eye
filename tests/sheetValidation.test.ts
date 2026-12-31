import assert from 'node:assert/strict';

// Cell rules (F-407 C1d-4a): both suites' data validation. Expected behaviour is taken from both suites' public help:
// a list of items or of cells to choose from (matched ignoring case), whole numbers, numbers, dates, times and text
// lengths compared with one or two values (constants or cells), a custom formula that must be TRUE, an empty cell
// always passes, a refused value is not written (Excel's Stop, Google Sheets' Reject input) while a warning keeps it
// and marks it, rule formulas are written for the first cell and move with each cell, one cell has one rule, and rules
// follow their cells when rows and columns are inserted or deleted and their sheet names when sheets change.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { checkSheetDocument, emptySheetDocument, sheetDocumentWorkbook, scalarToStored } = await import('../src/platform/sheets/shared/sheetDocument');
const rules = await import('../src/platform/sheets/shared/sheetValidation');
const { applyPatch, duplicateSheet, removeSheet, renameSheet } = await import('../src/platform/sheets/shared/sheetOps');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
const { addName } = await import('../src/platform/sheets/shared/sheetNames');
const { moveFormula } = await import('../src/platform/sheets/shared/formula/references');
const { dateSerial } = await import('../src/platform/sheets/shared/formula/values');
import type { SheetCell, SheetDocument, SheetValidation, StoredScalar } from '../src/platform/sheets/shared/sheetDocument';

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const make = (cells: Record<string, SheetCell>, more: Record<string, Record<string, SheetCell>> = {}) => {
  const doc = emptySheetDocument('rules', 'Rules');
  doc.sheets[0].cells = structuredClone(cells);
  for (const [name, sheetCells] of Object.entries(more)) doc.sheets.push({ id: `s-${name}`, name, cells: structuredClone(sheetCells) });
  return doc;
};
const area = (text: string) => { const [a, b = a] = text.split(':'); const at = (t: string) => { const m = /^([A-Z]+)(\d+)$/.exec(t)!; return { row: Number(m[2]) - 1, column: m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 }; }; const x = at(a), y = at(b); return { top: x.row, left: x.column, bottom: y.row, right: y.column }; };
const stored = (doc: SheetDocument) => (sheetId: string, row: number, column: number): StoredScalar | undefined => {
  const sheet = doc.sheets.find(item => item.id === sheetId)!;
  const workbook = sheetDocumentWorkbook(doc);
  const cell = Object.entries(sheet.cells).find(([address]) => { const a = area(address); return a.top === row && a.left === column; })?.[1];
  if (cell?.f === undefined) return cell?.v;
  return scalarToStored(workbook.get(sheet.name, row, column).value);
};
const input = (doc: SheetDocument, value: Parameters<typeof rules.ruleFromInput>[2]) => {
  const made = rules.ruleFromInput(doc, 'Sheet1', value);
  if ('problem' in made) throw new Error(made.problem);
  return made.rule;
};
const problem = (doc: SheetDocument, value: Parameters<typeof rules.ruleFromInput>[2]) => { const made = rules.ruleFromInput(doc, 'Sheet1', value); return 'problem' in made ? made.problem : null; };

// ---------- the dialog's input ----------
{
  const doc = make({ D2: { v: 'North' }, D3: { v: 'South' } }, { Lists: {} });
  same(input(doc, { kind: 'list', items: 'Open, Closed , open,, On hold' }), { kind: 'list', items: ['Open', 'Closed', 'On hold'] }, 'list items are trimmed, and a repeat (ignoring case) and an empty item are left out');
  same(problem(doc, { kind: 'list', items: ' , ' }), 'Type the items, separated by commas (for example Open, Closed, On hold), or give the cells that hold them.', 'a list needs items');
  same(problem(doc, { kind: 'list', items: Array.from({ length: 60 }, (_, i) => `Item ${i}`).join(',') }), 'A typed list can hold at most 255 characters, as in xlsx files. Put the items in cells and give those cells instead.', 'a typed list fits an xlsx file');
  same(input(doc, { kind: 'list', source: '=$D$2:$D$3', items: 'ignored' }), { kind: 'list', source: '$D$2:$D$3' }, 'a list from cells keeps its cells as a formula');
  same(problem(doc, { kind: 'list', source: '=Nowhere' }), 'There is no name “Nowhere” that stands for cells. Give the cells that hold the items, for example $D$2:$D$9.', 'an unknown name is refused');
  same(problem(doc, { kind: 'list', source: 'Missing!A1:A3' }), 'There is no sheet “Missing”.', 'an unknown sheet is refused');
  same(problem(doc, { kind: 'list', source: '=SUM(A1:A3)' }), 'Give the cells that hold the items, for example $D$2:$D$9, or a name that stands for them.', 'a list from a formula that is not cells is refused');
  same(input(doc, { kind: 'whole', operator: 'between', first: '1', second: '10' }), { kind: 'whole', operator: 'between', first: '1', second: '10' }, 'whole numbers between two values');
  same(problem(doc, { kind: 'whole', operator: 'between', first: '1.5', second: '10' }), 'Type a whole number for the lowest value.', 'a whole-number bound is whole');
  same(problem(doc, { kind: 'decimal', operator: 'between', first: '10', second: '1' }), 'The lowest value is greater than the highest. Swap them.', 'the bounds are in order');
  same(problem(doc, { kind: 'decimal', operator: 'greater', first: 'ten' }), 'Type a number or a formula that starts with =, for the compared value.', 'a bound is a number or a formula');
  same(input(doc, { kind: 'date', operator: 'greaterOrEqual', first: '2026-03-01' }), { kind: 'date', operator: 'greaterOrEqual', first: String(dateSerial(2026, 3, 1)) }, 'a date is kept as its serial number, as files keep it');
  same(input(doc, { kind: 'time', operator: 'between', first: '9:00', second: '17:30' }), { kind: 'time', operator: 'between', first: '0.375', second: String(17.5 / 24) }, 'a time is kept as its part of a day');
  same(input(doc, { kind: 'decimal', operator: 'lessOrEqual', first: '=$F$1*2' }), { kind: 'decimal', operator: 'lessOrEqual', first: '$F$1*2' }, 'a bound may be a formula');
  same(problem(doc, { kind: 'decimal', operator: 'less', first: '=SUM(' }) !== null, true, 'an unreadable bound formula is refused');
  same(input(doc, { kind: 'custom', first: '=A1>0' }), { kind: 'custom', first: 'A1>0' }, 'a custom rule keeps its formula');
  same(problem(doc, { kind: 'length', operator: 'lessOrEqual', first: '-1' }), 'A text length cannot be less than 0.', 'a length is not negative');
  same(input(doc, { kind: 'list', items: 'Yes, No', invalid: 'warning', help: ' Pick one ', helpTitle: 'Status', error: 'Only Yes or No.', arrow: false }),
    { kind: 'list', items: ['Yes', 'No'], invalid: 'warning', help: { title: 'Status', text: 'Pick one' }, error: { text: 'Only Yes or No.' }, arrow: false }, 'messages, the warning style and a hidden button are kept');
  const rule: SheetValidation = { areas: ['A1'], kind: 'date', operator: 'between', first: String(dateSerial(2026, 1, 1)), second: 'TODAY()' };
  same(rules.ruleInput(rule).first, '2026-01-01', 'a date bound shows as a date to change');
  same(rules.ruleInput(rule).second, '=TODAY()', 'a formula bound shows with =');
  same(rules.describeRule({ areas: ['A1'], kind: 'whole', operator: 'between', first: '1', second: '10' }), 'Whole number from 1 to 10', 'a rule in a few words');
  same(rules.describeRule({ areas: ['A1'], kind: 'length', operator: 'lessOrEqual', first: '20' }), 'Text of at most 20 characters', 'a length rule in a few words');
  same(rules.describeRule({ areas: ['A1'], kind: 'list', source: 'Lists!$A$1:$A$9' }), 'List from =Lists!$A$1:$A$9', 'a list from cells in a few words');
}

// ---------- checking values ----------
{
  const doc = make({ B1: { v: 5 }, D2: { v: 'North' }, D3: { v: 'South' }, D4: { v: 12 }, D5: { v: 'north' }, E1: { f: 'B1*2' } });
  const sheet = doc.sheets[0];
  const read = stored(doc);
  const check = (rule: Omit<SheetValidation, 'areas'>, value: Parameters<typeof rules.checkValue>[5], at = 'A1', areas = ['A1:A20']) => {
    const a = area(at);
    return rules.checkValue(doc, sheet, { areas, ...rule }, a.top, a.left, value, read);
  };
  same(check({ kind: 'list', items: ['Yes', 'No'] }, 'yes'), true, 'a list matches ignoring case');
  same(check({ kind: 'list', items: ['Yes', 'No'] }, 'Maybe'), false, 'a value not in the list does not pass');
  same(check({ kind: 'list', items: ['1', '2', '10'] }, 10), true, 'a typed number matches the item “10”');
  same(check({ kind: 'list', items: ['Yes', 'No'] }, null), true, 'an empty cell passes');
  same(check({ kind: 'list', source: '$D$2:$D$5' }, 'SOUTH'), true, 'a list from cells matches ignoring case');
  same(check({ kind: 'list', source: '$D$2:$D$5' }, 12), true, 'a number in the cells matches');
  same(check({ kind: 'list', source: '$D$2:$D$5' }, 'East'), false, 'a value not in the cells does not pass');
  same(rules.listItems(doc, sheet, { areas: ['A1'], kind: 'list', source: '$D$2:$D$5' }, 0, 0, read)?.map(item => item.text), ['North', 'South', '12'], 'the items of a list from cells leave out repeats');
  same(rules.listItems(doc, sheet, { areas: ['A1'], kind: 'list', source: 'OFFSET($D$2,0,0,3)' }, 0, 0, read), null, 'a list from another formula is for the engine');
  same(check({ kind: 'whole', operator: 'between', first: '1', second: '10' }, 7), true, 'a whole number in range passes');
  same(check({ kind: 'whole', operator: 'between', first: '1', second: '10' }, 7.5), false, 'a decimal is not a whole number');
  same(check({ kind: 'whole', operator: 'between', first: '1', second: '10' }, '7'), false, 'text is not a number');
  same(check({ kind: 'decimal', operator: 'notBetween', first: '1', second: '10' }, 0.5), true, 'not between');
  same(check({ kind: 'decimal', operator: 'greater', first: 'B1' }, 6, 'A1'), true, 'a bound from a cell');
  same(check({ kind: 'decimal', operator: 'greater', first: 'B1' }, 6, 'A2'), true, 'a relative bound moves with the cell (A2 reads B2, empty, so 0)');
  same(check({ kind: 'decimal', operator: 'greater', first: '$B$1' }, 4, 'A2'), false, 'a fixed bound stays on its cell');
  same(check({ kind: 'decimal', operator: 'lessOrEqual', first: 'E1' }, 10), true, 'a bound from a formula cell reads its result');
  same(check({ kind: 'decimal', operator: 'lessOrEqual', first: '$B$1*2' }, 10), null, 'a bound that is a formula is for the engine');
  same(check({ kind: 'date', operator: 'greaterOrEqual', first: String(dateSerial(2026, 3, 1)) }, dateSerial(2026, 3, 2)), true, 'a later date passes');
  same(check({ kind: 'date', operator: 'greaterOrEqual', first: String(dateSerial(2026, 3, 1)) }, dateSerial(2026, 2, 28)), false, 'an earlier date does not');
  same(check({ kind: 'time', operator: 'between', first: '0.375', second: String(17.5 / 24) }, 0.5), true, 'noon is between 9:00 and 17:30');
  same(check({ kind: 'length', operator: 'lessOrEqual', first: '5' }, 'abcdef'), false, 'six characters are more than five');
  same(check({ kind: 'length', operator: 'equal', first: '5' }, 12345), true, 'a number’s length is its digits');
  same(check({ kind: 'custom', first: 'A1>0' }, 3), null, 'a custom rule is for the engine');
  const reason = (rule: Omit<SheetValidation, 'areas'>, at = 'A1') => { const a = area(at); return rules.ruleReason(doc, sheet, { areas: ['A1:A20'], ...rule }, a.top, a.left, read); };
  same(reason({ kind: 'whole', operator: 'between', first: '1', second: '10' }), 'Type a whole number from 1 to 10.', 'the reason for a whole number');
  same(reason({ kind: 'decimal', operator: 'greater', first: '$B$1' }), 'Type a number greater than 5.', 'a bound from a cell shows its value');
  same(reason({ kind: 'decimal', operator: 'lessOrEqual', first: '$B$1*2' }), 'Type a number of =$B$1*2 or less.', 'a formula bound shows as a formula');
  same(reason({ kind: 'date', operator: 'greaterOrEqual', first: String(dateSerial(2026, 3, 1)) }), 'Type a date on or after 2026-03-01.', 'the reason for a date');
  same(reason({ kind: 'time', operator: 'between', first: '0.375', second: String(17.5 / 24) }), 'Type a time from 09:00 to 17:30.', 'the reason for a time');
  same(reason({ kind: 'length', operator: 'lessOrEqual', first: '5' }), 'Type text of at most 5 characters.', 'the reason for a length');
  same(reason({ kind: 'list', items: ['Yes', 'No'] }), 'Choose one of the list’s items: Yes, No.', 'the reason for a short list');
  same(reason({ kind: 'custom', first: 'A1>0' }, 'A3'), "The value does not pass this cell's rule, =A3>0.", 'a custom rule shows its formula for the cell');
  same(reason({ kind: 'list', items: ['Yes', 'No'], error: { title: 'Status', text: 'Only Yes or No.' } }), 'Status: Only Yes or No.', 'a rule’s own message is used');
}

// ---------- the engine's test of a rule ----------
{
  const doc = make({ A1: { v: 3 }, A2: { v: -1 }, A3: { v: 'x' }, A4: { v: 'Maybe' }, B1: { v: 2 }, B2: { v: 2 }, D1: { v: 'Yes' }, D2: { v: 'No' } });
  const workbook = sheetDocumentWorkbook(doc);
  const test = (rule: SheetValidation, row: number) => {
    const anchor = rules.ruleAnchor(rule);
    return rules.passes(scalarToStored(workbook.evaluateAt('Sheet1', row, 0, moveFormula(rules.ruleFormula(rule), row - anchor.row, 0))));
  };
  const custom: SheetValidation = { areas: ['A1:A4'], kind: 'custom', first: 'A1>B1' };
  same([0, 1].map(row => test(custom, row)), [true, false], 'a custom formula moves to each cell');
  const whole: SheetValidation = { areas: ['A1:A4'], kind: 'whole', operator: 'between', first: '$B$1-10', second: '$B$1*5' };
  same([0, 1, 2].map(row => test(whole, row)), [true, true, false], 'a rule with formula bounds, tested by the engine');
  const list: SheetValidation = { areas: ['A1:A4'], kind: 'list', source: 'OFFSET($D$1,0,0,2)' };
  same([3].map(row => test(list, row)), [false], 'a list from a formula, tested by the engine');
  same(rules.passes(scalarToStored(workbook.evaluateAt('Sheet1', 0, 0, 'SUM('))), false, 'an unreadable formula does not pass');
  same(scalarToStored(workbook.evaluateAt('Sheet1', 0, 0, 'A1:A2*2')), 6, 'an array result gives its first value');
}

// ---------- setting and removing rules ----------
{
  const doc = make({});
  const id = doc.sheets[0].id;
  const set = (areas: string[], rule: Omit<SheetValidation, 'areas'> | null) => rules.setRule(doc, id, areas.map(area), rule);
  const first = set(['A1:A10'], { kind: 'custom', first: 'A1>0' });
  same(doc.sheets[0].validations, [{ areas: ['A1:A10'], kind: 'custom', first: 'A1>0' }], 'a rule is set');
  set(['A1:A3'], { kind: 'list', items: ['Yes'] });
  same(doc.sheets[0].validations, [{ areas: ['A4:A10'], kind: 'custom', first: 'A4>0' }, { areas: ['A1:A3'], kind: 'list', items: ['Yes'] }], 'a new rule takes its cells; the old rule’s formula moves to its new first cell');
  set(['A5'], null);
  same(doc.sheets[0].validations?.[0].areas, ['A4', 'A6:A10'], 'removing a rule from one cell splits its area');
  same(rules.ruleAt(doc.sheets[0], 5, 0)?.first, 'A4>0', 'the rule over two areas keeps its formula for the first cell');
  same(set(['A5'], null), null, 'removing where there is no rule changes nothing');
  const before = structuredClone(doc.sheets[0].validations);
  const patch = set(['A1:A10'], null)!;
  same(doc.sheets[0].validations, undefined, 'removing every rule leaves none');
  applyPatch(doc, patch, true);
  same(doc.sheets[0].validations, before, 'undo brings the rules back');
  same(first?.label, 'Set data validation', 'the step to undo is named');
  same(rules.rulesIn(doc.sheets[0], [area('A2:B3')]).map(rule => rule.kind), ['list'], 'the rules in a selection');
}

// ---------- rules follow their cells ----------
{
  const doc = make({}, { Lists: { A1: { v: 'a' } } });
  const sheet = doc.sheets[0];
  sheet.validations = [
    { areas: ['B2:B10'], kind: 'custom', first: 'B2>$C$1' },
    { areas: ['D2:D10'], kind: 'list', source: 'Lists!$A$1:$A$5' },
  ];
  doc.sheets[1].validations = [{ areas: ['C1:C9'], kind: 'list', source: 'Sheet1!$E$1:$E$4' }];
  const insert = shiftCells(doc, { sheet: sheet.id, axis: 'rows', at: 0, count: 2 })!;
  same(sheet.validations, [{ areas: ['B4:B12'], kind: 'custom', first: 'B4>$C$3' }, { areas: ['D4:D12'], kind: 'list', source: 'Lists!$A$1:$A$5' }], 'rows inserted above move the areas and the cells their formulas read');
  same(doc.sheets[1].validations, [{ areas: ['C1:C9'], kind: 'list', source: 'Sheet1!$E$3:$E$6' }], 'a rule on another sheet that reads the moved cells follows them');
  applyPatch(doc, insert, true);
  same([sheet.validations?.[0].areas, doc.sheets[1].validations?.[0].source], [['B2:B10'], 'Sheet1!$E$1:$E$4'], 'undo puts both back');
  shiftCells(doc, { sheet: sheet.id, axis: 'rows', at: 1, count: -2 });
  same(sheet.validations?.[0], { areas: ['B2:B8'], kind: 'custom', first: 'B2>$C$1' }, 'deleting the rule’s first cell keeps its formula for each cell');
  shiftCells(doc, { sheet: sheet.id, axis: 'rows', at: 4, count: 1 });
  same(sheet.validations?.[0].areas, ['B2:B9'], 'a row inserted inside the area joins it');
  shiftCells(doc, { sheet: sheet.id, axis: 'columns', at: 1, count: -1 });
  same(sheet.validations?.map(rule => rule.areas), [['C2:C9']], 'deleting the rule’s column removes that rule; the next moves left');
  renameSheet(doc, doc.sheets[1].id, 'Choices');
  same(doc.sheets[0].validations?.[0].source, 'Choices!$A$1:$A$5', 'a renamed sheet is renamed in the rules that read it');
  const copy = duplicateSheet(doc, doc.sheets[1].id, 's-copy');
  same(doc.sheets[2].validations?.[0].source, 'Sheet1!$D$1:$D$2', 'a copied sheet keeps its rules (rows 2 and 3 and column B of Sheet1 were deleted above)');
  applyPatch(doc, copy, true);
  removeSheet(doc, doc.sheets[1].id);
  same(doc.sheets[0].validations?.[0].source, '#REF!', 'a rule that read a removed sheet shows #REF!');
}

// ---------- checking documents ----------
{
  const doc = make({});
  doc.sheets[0].validations = [{ areas: ['A1'], kind: 'list', items: ['a'] }];
  same(checkSheetDocument(structuredClone(doc)).sheets[0].validations?.length, 1, 'a document with a rule is read');
  const bad = (rule: unknown, message: string) => {
    const copy = structuredClone(doc) as unknown as { sheets: Array<{ validations: unknown[] }> };
    copy.sheets[0].validations = [rule];
    try { checkSheetDocument(copy); failures.push(`${message}: not refused`); } catch { /* refused */ }
  };
  bad({ areas: ['A1'], kind: 'colour' }, 'an unknown kind');
  bad({ areas: ['nowhere'], kind: 'list', items: [] }, 'an area that is not cells');
  bad({ areas: ['A1'], kind: 'list', items: [3] }, 'an item that is not text');
}

// ---------- what a person does ----------
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
{
  const doc = make({ D1: { v: 'Open' }, D2: { v: 'Closed' }, D3: { v: 'On hold' }, F1: { v: 100 }, H1: { v: 42 } });
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const c = new SheetController(session);
  const id = doc.sheets[0].id;
  await settle();
  const type = (raw: string, all = false) => { c.beginEdit({ text: raw }); return c.commitEdit(all ? null : 'down', all ? { all: true } : {}); };
  const at = (address: string) => { const a = area(address); c.select({ row: a.top, column: a.left }); };

  c.selectArea(area('A1:A5'));
  same(c.setRule(input(doc, { kind: 'list', source: '=$D$1:$D$3', help: 'Where the order is', helpTitle: 'Status' })), true, 'a list rule is set on the selection');
  same(c.message, 'A1:A5 now offers a list. Undo takes it back.', 'and it says so');
  at('A1');
  same(c.listHere?.items?.map(item => item.text), ['Open', 'Closed', 'On hold'], 'the active cell’s list');
  same(c.ruleHelpHere, { title: 'Status', text: 'Where the order is' }, 'its help text');
  same(type('closed'), true, 'a value in the list (another case) is written');
  same(doc.sheets[0].cells.A1, { v: 'closed' }, 'as typed');
  at('A2');
  same(type('Lost'), false, 'a value not in the list is refused');
  same([c.edit?.problem, doc.sheets[0].cells.A2], ['Choose one of the list’s items: Open, Closed, On hold. Escape keeps the cell as it was.', undefined], 'the editor stays open, says why, and nothing is written');
  c.cancelEdit();
  same(c.chooseListItem(c.listHere!.items![2]), true, 'choosing an item writes it');
  same([doc.sheets[0].cells.A2, session.undoLabel], [{ v: 'On hold' }, 'Choose from the list in A2'], 'the item, as a step to undo');

  c.selectArea(area('B1:B5'));
  c.setRule(input(doc, { kind: 'whole', operator: 'between', first: '1', second: '10', invalid: 'warning' }));
  at('B1');
  same(type('12'), true, 'a warning rule keeps the value');
  same([doc.sheets[0].cells.B1, c.message], [{ v: 12 }, 'B1 keeps a value its rule does not take. Type a whole number from 1 to 10.'], 'and says why');
  await c.marksReady();
  same([c.invalidAt(0, 1), c.invalidReason(0, 1)], [true, 'Type a whole number from 1 to 10.'], 'the kept value is marked');
  at('B1');
  type('7');
  await c.marksReady();
  same(c.invalidAt(0, 1), false, 'a value that passes is not marked');

  c.selectArea(area('C1:C5'));
  c.setRule(input(doc, { kind: 'decimal', operator: 'lessOrEqual', first: '=$F$1/2' }));
  at('C1');
  same(type('60'), true, 'a rule with a formula bound waits for the engine');
  await settle(); await c.marksReady(); await settle();
  same([doc.sheets[0].cells.C1, c.message], [undefined, 'C1 was not changed: its rule does not take that value. Type a number of =$F$1/2 or less.'], 'then takes the value back');
  same(session.canRedo, false, 'a taken-back value cannot be redone');
  at('C1');
  type('=H1');
  await settle(); await c.marksReady(); await settle();
  same(doc.sheets[0].cells.C1, { f: 'H1' }, 'a formula whose result passes stays');
  at('C2');
  type('=F1');
  await settle(); await c.marksReady(); await settle();
  same(doc.sheets[0].cells.C2, undefined, 'a formula whose result breaks the rule is taken back');

  c.selectArea(area('E1:E3'));
  c.setRule(input(doc, { kind: 'custom', first: '=E1<>""', invalid: 'quiet' }));
  c.selectArea(area('G1:G3'));
  c.setRule(input(doc, { kind: 'custom', first: '=MOD(G1,2)=0', invalid: 'information' }));
  at('G1');
  type('3');
  await settle(); await c.marksReady(); await settle();
  same([doc.sheets[0].cells.G1, c.message], [{ v: 3 }, "G1 keeps a value its rule does not take. The value does not pass this cell's rule, =MOD(G1,2)=0."], 'a custom rule that keeps the value says so');
  same(c.invalidAt(0, 6), true, 'and the value is marked by the engine');

  // Values written another way (paste, a filled column) are kept and marked, as both suites mark them.
  c.selectArea(area('A3:A4'));
  c.beginEdit({ text: 'Lost' });
  same(c.commitEdit(null, { all: true }), false, 'Ctrl+Enter into list cells is refused too');
  same(c.edit?.problem?.startsWith('A3: '), true, 'and names the first cell');
  c.cancelEdit();
  doc.sheets[0].cells.A4 = { v: 'Lost' };
  session.apply({ label: 'Paste', cells: [{ sheet: id, address: 'A5', before: undefined, after: { v: 'Pasted' } }] });
  await c.marksReady();
  same([c.invalidAt(4, 0), c.invalidAt(0, 0)], [true, false], 'a pasted value its rule does not take is marked');

  c.selectArea(area('A1:B5'));
  same(c.selectionRules.length, 2, 'the rules in the selection');
  same(c.setRule(null), true, 'removing them');
  same(c.message, 'Removed the rules from A1:B5. Undo takes them back.', 'says so');
  c.undo();
  same(c.selectionRules.length, 2, 'undo brings them back');
  session.dispose();
}
{
  // A name that stands for the list's cells.
  const doc = make({ D1: { v: 'Red' }, D2: { v: 'Blue' } });
  const added = addName(doc, { name: 'Colours', refersTo: '=Sheet1!$D$1:$D$2' }, 'Sheet1');
  applyPatch(doc, added.patch);
  same(rules.listItems(doc, doc.sheets[0], { areas: ['A1'], kind: 'list', source: 'Colours' }, 0, 0, stored(doc))?.map(item => item.text), ['Red', 'Blue'], 'a list from a name reads the name’s cells');
}

// ---------- rules in files ----------
{
  const { readXlsx } = await import('../src/platform/sheets/shared/files/xlsxRead');
  const { writeXlsx } = await import('../src/platform/sheets/shared/files/xlsxWrite');
  const { readOds } = await import('../src/platform/sheets/shared/files/odsRead');
  const { writeOds } = await import('../src/platform/sheets/shared/files/odsWrite');
  const { odsRule, xlsxRule } = await import('../src/platform/sheets/shared/files/validationRules');
  const enc = new TextEncoder();
  const pkgOf = (parts: Record<string, string>) => ({ names: Object.keys(parts), read: (name: string) => (parts[name] === undefined ? undefined : enc.encode(parts[name])) });
  const doc = make({ E1: { v: 3 } }, { 'My lists': { A1: { v: 'Red' }, A2: { v: 'Blue' }, A3: { v: 'Green' } } });
  const sheetRules: SheetValidation[] = [
    { areas: ['A2:A20'], kind: 'list', items: ['Open', 'Closed', 'On "hold"'], help: { title: 'Status', text: 'Pick one' }, error: { title: 'Not a status', text: 'Choose from the list.' } },
    { areas: ['B2:B5', 'D2'], kind: 'list', source: "'My lists'!$A$1:$A$3", arrow: false, invalid: 'warning' },
    { areas: ['C2:C9'], kind: 'whole', operator: 'between', first: '1', second: '10', blank: false },
    { areas: ['E2'], kind: 'decimal', operator: 'greater', first: '$E$1*2', invalid: 'information' },
    { areas: ['F2:F4'], kind: 'date', operator: 'greaterOrEqual', first: String(dateSerial(2026, 3, 1)), invalid: 'quiet', help: { text: 'A date', hidden: true } },
    { areas: ['G2'], kind: 'time', operator: 'between', first: '0.375', second: '0.75' },
    { areas: ['H2:H3'], kind: 'length', operator: 'lessOrEqual', first: '5' },
    { areas: ['I2:I5'], kind: 'custom', first: 'AND(I2>0,I2<E$1)' },
    { areas: ['J2'], kind: 'length', operator: 'notBetween', first: '2', second: '4' },
    { areas: ['K1:K1048576'], kind: 'whole', operator: 'notEqual', first: '0' },
  ];
  doc.sheets[0].validations = structuredClone(sheetRules);
  doc.sheets[1].validations = [{ areas: ['C1'], kind: 'list', items: ['Yes', 'No'] }];
  const expected = [sheetRules, [{ areas: ['C1'], kind: 'list', items: ['Yes', 'No'] }]];

  const written = writeXlsx(doc);
  same(written.fidelity.find(item => item.part === 'Data validation')?.count, 11, 'xlsx says the rules are written');
  const xlsx = readXlsx(pkgOf(Object.fromEntries(written.parts)), { id: 'x' });
  same(xlsx.sheets.map(sheet => sheet.validations), expected, 'xlsx keeps every rule, its messages and what it does with a value that breaks it');
  same(checkSheetDocument(structuredClone(xlsx)).sheets[0].validations?.length, 10, 'the read rules are a valid document');

  const odsStart = performance.now();
  const odsWritten = writeOds(doc);
  const odsTime = performance.now() - odsStart;
  same(odsTime < 1500, true, `ODS writes a whole-column rule in runs, not cell by cell (${Math.round(odsTime)} ms)`);
  const content = Object.fromEntries(odsWritten.parts)['content.xml'];
  same(content.length < 60_000, true, `ODS content stays small with a whole-column rule (${content.length} characters)`);
  same(odsWritten.fidelity.find(item => item.part === 'Data validation')?.count, 11, 'ODS says the rules are written');
  const ods = readOds(pkgOf(Object.fromEntries(odsWritten.parts)), { id: 'o' });
  same(ods.sheets.map(sheet => sheet.validations), expected, 'ODS keeps every rule, its messages and what it does with a value that breaks it');
  same(ods.sheets[1].cells.A1, { v: 'Red' }, 'and the cells beside them');

  // The x14 form (a list on another sheet in files from the other suite), whole columns, and rules that check nothing.
  const parts = Object.fromEntries(written.parts);
  const ext = '<extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:dataValidations count="1" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1"><x14:formula1><xm:f>\'My lists\'!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>L2:L4 N2</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>';
  parts['xl/worksheets/sheet1.xml'] = parts['xl/worksheets/sheet1.xml']
    .replace('<dataValidations count="10">', '<dataValidations count="12"><dataValidation type="none" allowBlank="1" showInputMessage="1" prompt="Any value" sqref="M1"/><dataValidation type="decimal" allowBlank="1" showErrorMessage="1" sqref="O:O"><formula1>0</formula1><formula2>1</formula2></dataValidation>')
    .replace('</worksheet>', `${ext}</worksheet>`);
  const extended = readXlsx(pkgOf(parts), { id: 'x2' });
  const read = extended.sheets[0].validations ?? [];
  same([read[0], read[read.length - 1]], [
    { areas: ['O1:O1048576'], kind: 'decimal', operator: 'between', first: '0', second: '1' },
    { areas: ['L2:L4', 'N2'], kind: 'list', source: "'My lists'!$A$1:$A$3" },
  ], 'a whole column and the x14 form are read');
  same(extended.fidelity?.find(item => item.part === 'Data validation not read')?.count, 1, 'a rule that checks nothing is reported, not kept');
  same(xlsxRule({ attrs: { type: 'date', operator: 'lessThan', showErrorMessage: '1' }, formula1: '45000', sqref: 'A1' }, true), { areas: ['A1'], kind: 'date', operator: 'less', first: String(45000 + 1462), blank: false }, 'dates in a 1904 file move to the 1900 count');
  same(xlsxRule({ attrs: { type: 'list' }, formula1: '_xlfn.ANCHORARRAY(Z1)', sqref: 'A1' }, false)?.source, 'Z1#', 'a list from a spilled range reads as written here');

  // OpenDocument rules are written for their base cell; here for the first cell they cover.
  same(odsRule({ name: 'v', condition: 'of:is-true-formula([.A1]>0)', base: 'Sheet1.A1', error: { display: 'true', paragraphs: [] } }, ['B2:B3']),
    { areas: ['B2:B3'], kind: 'custom', first: 'B2>0' }, 'a relative formula moves from the base cell');
  same(odsRule({ name: 'v', condition: 'of:cell-content-is-decimal-number() and of:cell-content-is-between(1;[.$B$1])', base: "'Sheet 1'.$C$4", error: { display: 'true', type: 'stop', paragraphs: ['Too big', 'or small'] } }, ['C4']),
    { areas: ['C4'], kind: 'decimal', operator: 'between', first: '1', second: '$B$1', error: { text: 'Too big\nor small' } }, 'semicolons between values and a repeated prefix are read');
  same(odsRule({ name: 'v', condition: 'of:cell-content-is-date() and cell-content()<100', base: 'Sheet1.A1' }, ['A1'], 1462),
    { areas: ['A1'], kind: 'date', operator: 'less', first: '1562', invalid: 'quiet' }, 'dates move with the file’s start date; no error message shown keeps any value');
  same(odsRule({ name: 'v', condition: 'of:cell-content-is-whole-number() and is-true-formula([.A1]>0)', base: 'Sheet1.A1' }, ['A1']), null, 'a typed test with a formula is not kept');
}

assert.deepEqual(failures, [], `${failures.length} cell rule checks failed:\n${failures.join('\n')}`);
console.log('sheet validation: all checks passed');
