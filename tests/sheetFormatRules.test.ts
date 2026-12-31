import assert from 'node:assert/strict';

// Format rules (F-407 C1d-4b): both suites' conditional formatting. Expected behaviour is taken from both suites' public
// help: tests of a cell's value (compared with numbers or text, ignoring case), text that contains, starts or ends with
// something (contains: * and ? as wildcards, ~ to keep one literal, as Excel's SEARCH; starts and ends with: the text as
// written, as Excel's LEFT and RIGHT), dates from today (Excel's "A date occurring", weeks from
// Sunday), empty cells and errors, duplicates (ignoring case), the top or bottom N or N % (ties included), values above
// or below the average (or N standard deviations from it), a custom formula; colour scales, data bars and icon sets.
// Excel's order: the first rule wins what two rules set, rules that set different things all apply, Stop If True ends a
// cell's rules. A rule's formulas are written for its first cell and move with each cell; rules follow their cells
// when rows and columns are inserted or deleted, and sheet names when sheets change.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { checkSheetDocument, emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const fr = await import('../src/platform/sheets/shared/sheetFormatRules');
const { duplicateSheet, removeSheet, renameSheet } = await import('../src/platform/sheets/shared/sheetOps');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
const { dateSerial, FormulaError } = await import('../src/platform/sheets/shared/formula/values');
import type { FormatTest, SheetCell, SheetDocument, SheetFormatRule, StoredScalar } from '../src/platform/sheets/shared/sheetDocument';

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const today = dateSerial(2026, 12, 8); // a Tuesday
const passes = (test: FormatTest, value: Parameters<typeof fr.testPasses>[1], more: Partial<Parameters<typeof fr.testPasses>[2]> = {}) => fr.testPasses(test, value, { today, ...more });

// ---------- comparing values ----------
{
  const cmp = fr.compareTest;
  same([cmp('greater', 60, 50), cmp('greater', 50, 50), cmp('greaterOrEqual', 50, 50), cmp('less', 3, 5)], [true, false, true, true], 'numbers compare by value');
  same([cmp('equal', 'Closed', 'closed'), cmp('notEqual', 'Open', 'closed'), cmp('less', 'apple', 'Banana')], [true, true, true], 'text compares ignoring case');
  same([cmp('greater', 'abc', 5), cmp('equal', 'abc', 5), cmp('notEqual', 'abc', 5)], [false, false, true], 'text and numbers do not compare, except as not equal');
  same([cmp('less', null, 5), cmp('less', '', 5), cmp('notEqual', null, 5)], [false, false, false], 'an empty cell never passes (as in Google Sheets)');
  same([cmp('between', 15, 20, 10), cmp('between', 20, 10, 20), cmp('notBetween', 25, 10, 20), cmp('notBetween', 15, 10, 20)], [true, true, true, false], 'between takes its two values in either order and includes them');
  same(cmp('greater', new FormulaError('#DIV/0!'), 0), false, 'an error never passes a value test');
}
// ---------- text ----------
{
  const t = (operator: 'contains' | 'notContains' | 'startsWith' | 'endsWith' | 'is', text: string): FormatTest => ({ kind: 'text', operator, text });
  same([passes(t('contains', 'late'), 'Running LATE'), passes(t('contains', 'late'), 'on time')], [true, false], 'contains ignores case');
  same([passes(t('contains', 'a*c'), 'xxabbbcxx'), passes(t('contains', 'a?c'), 'abc'), passes(t('contains', 'a?c'), 'abbc')], [true, true, false], '* is any run and ? one character');
  same([passes(t('contains', '~*'), 'a*b'), passes(t('contains', '~*'), 'ab')], [true, false], '~ keeps a wildcard literal');
  same([passes(t('startsWith', 'inv'), 'Invoice 12'), passes(t('endsWith', '12'), 'Invoice 12'), passes(t('is', 'open'), 'Open'), passes(t('is', 'open'), 'Opened')], [true, true, true, false], 'starts, ends and is exactly');
  same([passes(t('startsWith', 'a*'), 'a*b'), passes(t('startsWith', 'a*'), 'abc'), passes(t('endsWith', '?'), 'why?'), passes(t('endsWith', '?'), 'why'), passes(t('is', 'a~*'), 'a~*')], [true, false, true, false, true], 'starts, ends and is compare the text as written (no wildcards)');
  same(passes(t('contains', '2.5'), 12.5), true, 'a number is read in General form');
  same([passes(t('notContains', 'x'), null), passes(t('contains', 'x'), new FormulaError('#N/A')), passes(t('notContains', 'x'), new FormulaError('#N/A'))], [true, false, true], 'empty and error cells pass "does not contain" (as both suites)');
  same(passes(t('contains', '(a.b)'), 'x(a.b)y'), true, 'other characters are literal');
}
// ---------- dates ----------
{
  const d = (period: Parameters<typeof fr.inPeriod>[1]) => (serial: number) => fr.inPeriod(serial, period, today);
  const day = (m: number, dd: number, y = 2026) => dateSerial(y, m, dd);
  same([d('today')(today), d('today')(today + 0.75), d('yesterday')(today - 1), d('tomorrow')(today + 1)], [true, true, true, true], 'today (with a time), yesterday, tomorrow');
  same([d('last7Days')(day(12, 2)), d('last7Days')(day(12, 1)), d('last7Days')(day(12, 9))], [true, false, false], 'the last 7 days end today');
  same([d('thisWeek')(day(12, 6)), d('thisWeek')(day(12, 12)), d('thisWeek')(day(12, 13)), d('lastWeek')(day(11, 29)), d('lastWeek')(day(12, 5)), d('nextWeek')(day(12, 19))], [true, true, false, true, true, true], 'weeks start on Sunday');
  same([d('thisMonth')(day(12, 31)), d('lastMonth')(day(11, 1)), d('nextMonth')(day(1, 31, 2027)), d('nextMonth')(day(12, 31))], [true, true, true, false], 'months, across a year');
  same(passes({ kind: 'date', period: 'today' }, 'today'), false, 'text is not a date');
}
// ---------- tests that read all the rule's cells ----------
{
  const stats = fr.ruleStats([10, 20, 20, 30, 40, 'x', null, true]);
  same([stats.numbers, stats.mean, stats.min, stats.max], [[10, 20, 20, 30, 40], 24, 10, 40], 'statistics read only numbers');
  same(Math.round(stats.deviation * 1000) / 1000, Math.round(Math.sqrt(130) * 1000) / 1000, 'the sample standard deviation');
  const keep = (test: FormatTest) => [10, 20, 20, 30, 40].filter(value => passes(test, value, { stats }));
  same(keep({ kind: 'top', count: 2 }), [30, 40], 'top 2');
  same(keep({ kind: 'top', count: 3 }), [20, 20, 30, 40], 'top 3 takes every tie');
  same(keep({ kind: 'top', count: 40, percent: true }), [30, 40], 'top 40 % of five values is two');
  same(keep({ kind: 'bottom', count: 10, percent: true }), [10], 'bottom 10 % is at least one value');
  same(keep({ kind: 'bottom', count: 9 }), [10, 20, 20, 30, 40], 'more than there are takes all');
  same(keep({ kind: 'above' }), [30, 40], 'above the average (24)');
  same(keep({ kind: 'below' }), [10, 20, 20], 'below the average');
  same(keep({ kind: 'above', deviations: 1 }), [40], 'one standard deviation above (35.4)');
  same(passes({ kind: 'above' }, 'x', { stats }), false, 'text is not above or below');
  const words = fr.ruleStats(['a', 'A', 'b', 3, 3, '', new FormulaError('#N/A')]);
  const dup = (value: Parameters<typeof fr.testPasses>[1]) => [passes({ kind: 'duplicate' }, value, { stats: words }), passes({ kind: 'unique' }, value, { stats: words })];
  same([dup('a'), dup('b'), dup(3), dup(''), dup(new FormulaError('#N/A'))], [[true, false], [false, true], [true, false], [false, false], [false, false]], 'duplicates ignore case; blanks and errors are neither');
  same([fr.percentile([1, 2, 3, 4, 5], 50), fr.percentile([1, 2, 3, 4], 25), fr.percentile([], 50)], [3, 1.75, 0], 'percentiles as PERCENTILE.INC');
}
// ---------- empty, errors ----------
same([passes({ kind: 'empty' }, null), passes({ kind: 'empty' }, ''), passes({ kind: 'empty' }, ' '), passes({ kind: 'notEmpty' }, 0)], [true, true, false, true], 'empty: no value or empty text; a space is text');
same([passes({ kind: 'error' }, new FormulaError('#REF!')), passes({ kind: 'notError' }, null), passes({ kind: 'notError' }, new FormulaError('#N/A'))], [true, true, false], 'errors');
// ---------- colours, bars, icons ----------
{
  const points = [{ at: 0, color: '#000000' }, { at: 10, color: '#ffffff' }];
  same([fr.scaleColor(5, points), fr.scaleColor(-3, points), fr.scaleColor(30, points)], ['#808080', '#000000', '#ffffff'], 'a scale mixes between its points and keeps its ends');
  same(fr.scaleColor(75, [{ at: 0, color: '#ff0000' }, { at: 50, color: '#ffff00' }, { at: 100, color: '#00ff00' }]), '#80ff00', 'three points: between the middle and the top');
  same(fr.barLook(25, 0, 100, '#638ec6', false), { from: 0, to: 0.25, color: '#638ec6', gradient: false, negative: false }, 'a bar as long as its place');
  same(fr.barLook(-25, -50, 50, '#638ec6', true), { from: 0.25, to: 0.5, color: '#ff0000', gradient: true, negative: true, axis: 0.5 }, 'a negative bar grows left from the axis, in red');
  same(fr.barLook(5, 5, 5, '#638ec6', false).to, 1, 'equal ends give a full bar at the top');
  const steps = [{ at: 33 }, { at: 67 }];
  same([10, 33, 66, 67, 100].map(value => fr.iconIndex(value, steps)), [0, 1, 1, 2, 2], 'icons from the steps reached');
  same(fr.iconIndex(67, [{ at: 33 }, { at: 67, over: true as const }]), 1, 'a step passed only above its value');
  same(fr.defaultSteps(3), [{ type: 'percent', value: '33' }, { type: 'percent', value: '67' }], 'three icons: steps at 33 % and 67 %');
}

// ---------- looks of a block: order, stop, scales, formulas ----------
const area = (text: string) => { const [a, b = a] = text.split(':'); const at = (t: string) => { const m = /^([A-Z]+)(\d+)$/.exec(t)!; return { row: Number(m[2]) - 1, column: m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 }; }; const x = at(a), y = at(b); return { top: x.row, left: x.column, bottom: y.row, right: y.column }; };
const make = (cells: Record<string, SheetCell>) => { const doc = emptySheetDocument('fmt', 'Formats'); doc.sheets[0].cells = structuredClone(cells); return doc; };
const lookSource = (doc: SheetDocument, rules: SheetFormatRule[], probe: (formula: string, cells: Array<[number, number]>) => StoredScalar[] = () => []) => {
  const sheet = doc.sheets[0];
  const read = (_: string, row: number, column: number) => Object.entries(sheet.cells).find(([address]) => { const a = area(address); return a.top === row && a.left === column; })?.[1]?.v;
  return {
    doc, sheet, rules, read, today,
    valueCells: () => Object.keys(sheet.cells).map(address => { const a = area(address); return [a.top, a.left] as const; }),
    probe: async (formula: string, _anchor: [number, number], cells: Array<[number, number]>) => probe(formula, cells),
  };
};
{
  const doc = make({ A1: { v: 60 }, A2: { v: 10 }, A3: { v: 'x' } });
  const rules: SheetFormatRule[] = [
    { areas: ['A1:A3'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '50' }, style: { fill: '#ff0000' } },
    { areas: ['A1:A3'], kind: 'cells', test: { kind: 'notEmpty' }, style: { fill: '#00ff00', bold: true } },
  ];
  const looks = await new fr.FormatRuleLooks(lookSource(doc, rules), 100).block(area('A1:B10'));
  same(looks.get(0), { style: { fill: '#ff0000', bold: true } }, 'the first rule wins the fill; the second still makes it bold');
  same(looks.get(100), { style: { fill: '#00ff00', bold: true } }, 'where only the second passes, its look');
  same(looks.get(200), { style: { fill: '#00ff00', bold: true } }, 'text passes "not empty"');
  same(looks.has(300), false, 'an empty cell has no look');
  const stopped = await new fr.FormatRuleLooks(lookSource(doc, [{ ...rules[0], stop: true } as SheetFormatRule, rules[1]]), 100).block(area('A1:A3'));
  same([stopped.get(0), stopped.get(100)], [{ style: { fill: '#ff0000' } }, { style: { fill: '#00ff00', bold: true } }], 'Stop if true ends a cell’s rules only where its test passes');
}
{
  const doc = make({ A1: { v: 0 }, A2: { v: 50 }, A3: { v: 100 }, A4: { v: 'n/a' } });
  const rules: SheetFormatRule[] = [
    { areas: ['A1:A4'], kind: 'cells', test: { kind: 'value', operator: 'equal', first: '100' }, style: { color: '#9c0006' } },
    { areas: ['A1:A4'], kind: 'scale', points: [{ type: 'min', color: '#000000' }, { type: 'max', color: '#ffffff' }] },
    { areas: ['A1:A4'], kind: 'bar', min: { type: 'min' }, max: { type: 'max' }, color: '#638ec6', barOnly: true },
    { areas: ['A1:A4'], kind: 'icons', set: '3Arrows', steps: fr.defaultSteps(3) },
  ];
  const looks = await new fr.FormatRuleLooks(lookSource(doc, rules), 100).block(area('A1:A4'));
  same(looks.get(100), { fill: '#808080', bar: { from: 0, to: 0.5, color: '#638ec6', gradient: false, negative: false }, icon: { set: '3Arrows', index: 1 }, hideText: true }, 'a scale’s fill, a bar and an icon together');
  same(looks.get(200)?.style, { color: '#9c0006' }, 'a test’s text colour with them');
  same(looks.get(200)?.icon, { set: '3Arrows', index: 2 }, 'the top icon');
  same(looks.has(300), false, 'text has no scale, bar or icon');
  const reversed = await new fr.FormatRuleLooks(lookSource(doc, [{ areas: ['A1:A4'], kind: 'icons', set: '3Arrows', steps: fr.defaultSteps(3), reverse: true }]), 100).block(area('A1:A1'));
  same(reversed.get(0)?.icon, { set: '3Arrows', index: 2 }, 'a reversed set gives the lowest value the top icon');
  const filled = await new fr.FormatRuleLooks(lookSource(doc, [{ areas: ['A1:A4'], kind: 'cells', test: { kind: 'notEmpty' }, style: { fill: '#123456' } }, rules[1]]), 100).block(area('A1:A1'));
  same(filled.get(0), { style: { fill: '#123456' } }, 'a test’s fill above a scale wins');
}
{
  // Formula tests and formula values go to the engine (here a stand-in that reads column B), one call per rule.
  const doc = make({ A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, B1: { v: 9 }, B2: { v: 1 }, B3: { v: 7 } });
  const calls: string[] = [];
  const probe = (formula: string, cells: Array<[number, number]>) => { calls.push(formula); return cells.map(([row]) => (formula === '$B1>5' ? [true, false, true][row] : [9, 1, 7][row])); };
  const rules: SheetFormatRule[] = [
    { areas: ['A1:A3'], kind: 'cells', test: { kind: 'formula', formula: '$B1>5' }, style: { italic: true } },
    { areas: ['A1:A3'], kind: 'cells', test: { kind: 'value', operator: 'less', first: 'B1' }, style: { underline: true } },
    { areas: ['A1:A3'], kind: 'cells', test: { kind: 'value', operator: 'less', first: 'MAX(B1:B3)/2' }, style: { strike: true } },
  ];
  const looks = await new fr.FormatRuleLooks(lookSource(doc, rules, probe), 100).block(area('A1:A3'));
  same([looks.get(0)?.style, looks.get(100)?.style, looks.get(200)?.style], [{ italic: true, underline: true, strike: true }, undefined, { italic: true, underline: true, strike: true }], 'formula tests, a cell read in the window, a formula value from the engine');
  same(calls, ['$B1>5', 'MAX(B1:B3)/2'], 'only what the window cannot read goes to the engine');
}

// ---------- words ----------
same([
  fr.describeFormatRule({ areas: ['A1'], kind: 'cells', test: { kind: 'value', operator: 'between', first: '10', second: '$B$1' }, style: {} }),
  fr.describeFormatRule({ areas: ['A1'], kind: 'cells', test: { kind: 'text', operator: 'notContains', text: 'late' }, style: {} }),
  fr.describeFormatRule({ areas: ['A1'], kind: 'cells', test: { kind: 'top', count: 10, percent: true }, style: {} }),
  fr.describeFormatRule({ areas: ['A1'], kind: 'cells', test: { kind: 'above', deviations: 2 }, style: {} }),
  fr.describeFormatRule({ areas: ['A1'], kind: 'icons', set: '4Rating', steps: fr.defaultSteps(4) }),
], ['Value between 10 and =$B$1', 'Text does not contain “late”', 'Top 10 %', '2 standard deviations above the average', 'Icon set: 4 ratings'], 'rules in words');

// ---------- stored rules ----------
{
  const doc = make({});
  const bad = (rule: unknown, message: string) => {
    const copy = structuredClone(doc) as unknown as { sheets: Array<{ formatRules: unknown[] }> };
    copy.sheets[0].formatRules = [rule];
    try { checkSheetDocument(copy); failures.push(`${message}: not refused`); } catch { /* refused */ }
  };
  bad({ areas: ['A1'], kind: 'sparkle' }, 'an unknown kind');
  bad({ areas: ['A1'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: 5 }, style: {} }, 'a value that is not a formula');
  bad({ areas: ['A1'], kind: 'cells', test: { kind: 'top', count: 1001 }, style: {} }, 'a top count over 1,000');
  bad({ areas: ['A1'], kind: 'cells', test: { kind: 'empty' }, style: { fill: 'red' } }, 'a colour that is not #rrggbb');
  bad({ areas: ['A1'], kind: 'scale', points: [{ type: 'min', color: '#000000' }] }, 'a scale with one point');
  bad({ areas: ['A1'], kind: 'icons', set: '3Arrows', steps: fr.defaultSteps(4) }, 'an icon set with a step too many');
  const good = structuredClone(doc);
  good.sheets[0].formatRules = [{ areas: ['A1:A9'], kind: 'bar', min: { type: 'number', value: '0' }, max: { type: 'percentile', value: '90' }, color: '#63c384', gradient: true }];
  try { checkSheetDocument(good); } catch (problem) { failures.push(`a good rule is refused: ${(problem as Error).message}`); }
}

// ---------- rules follow their cells ----------
{
  const doc = make({ A1: { v: 1 } });
  doc.sheets.push({ id: 's2', name: 'Other', cells: {} });
  doc.sheets[0].formatRules = [
    { areas: ['B2:B10', 'D2:D4'], kind: 'cells', test: { kind: 'formula', formula: '$C2>Other!$A$1' }, style: { bold: true } },
    { areas: ['F1:F3'], kind: 'scale', points: [{ type: 'number', value: 'Other!$B$1', color: '#000000' }, { type: 'max', color: '#ffffff' }] },
  ];
  shiftCells(doc, { sheet: doc.sheets[0].id, axis: 'rows', at: 0, count: 2 });
  same(doc.sheets[0].formatRules?.map(rule => rule.areas), [['B4:B12', 'D4:D6'], ['F3:F5']], 'inserted rows move the rules’ areas');
  same((doc.sheets[0].formatRules?.[0] as { test: { formula: string } }).test.formula, '$C4>Other!$A$1', 'and their formulas, written for the new first cell');
  shiftCells(doc, { sheet: doc.sheets[0].id, axis: 'rows', at: 3, count: -1 });
  same(doc.sheets[0].formatRules?.[0].areas, ['B4:B11', 'D4:D5'], 'deleting a covered row shrinks the areas');
  shiftCells(doc, { sheet: doc.sheets[0].id, axis: 'columns', at: 5, count: -1 });
  same(doc.sheets[0].formatRules?.length, 1, 'a rule whose cells are all deleted goes');
  shiftCells(doc, { sheet: 's2', axis: 'rows', at: 0, count: 1 });
  same((doc.sheets[0].formatRules?.[0] as { test: { formula: string } }).test.formula, '$C4>Other!$A$2', 'a rule follows the cells it reads on another sheet');
  renameSheet(doc, 's2', 'Limits');
  same((doc.sheets[0].formatRules?.[0] as { test: { formula: string } }).test.formula, '$C4>Limits!$A$2', 'a renamed sheet is renamed in rules');
  const copy = duplicateSheet(doc, doc.sheets[0].id, 's3');
  same(Boolean(copy) && doc.sheets.find(sheet => sheet.id === 's3')?.formatRules?.[0].areas, ['B4:B11', 'D4:D5'], 'a copied sheet keeps its rules');
  removeSheet(doc, 's2');
  same((doc.sheets[0].formatRules?.[0] as { test: { formula: string } }).test.formula, '$C4>#REF!', 'a removed sheet leaves #REF! in rules');
}
{
  const doc = make({});
  const id = doc.sheets[0].id;
  const rule = (areas: string[], fill: string): SheetFormatRule => ({ areas, kind: 'cells', test: { kind: 'formula', formula: 'A1>0' }, style: { fill } });
  fr.addFormatRule(doc, id, rule(['A1:A10'], '#111111'));
  fr.addFormatRule(doc, id, rule(['B1'], '#222222'));
  same(doc.sheets[0].formatRules?.map(item => item.areas[0]), ['B1', 'A1:A10'], 'a new rule goes first');
  fr.moveFormatRule(doc, id, 0, 1);
  same(doc.sheets[0].formatRules?.map(item => item.areas[0]), ['A1:A10', 'B1'], 'moving a rule down');
  fr.clearFormatRules(doc, id, [area('A1:A4')]);
  const cut = doc.sheets[0].formatRules![0] as Extract<SheetFormatRule, { kind: 'cells' }>;
  same([cut.areas, (cut.test as { formula: string }).formula], [['A5:A10'], 'A5>0'], 'clearing part of a rule keeps the rest, its formula moved to its new first cell');
  same(fr.formatRulesIn(doc.sheets[0], [area('B1:C3')]).map(item => item.index), [1], 'the rules in a selection');
  fr.clearFormatRules(doc, id, null);
  same(doc.sheets[0].formatRules, undefined, 'clearing the sheet');
}

// ---------- what a person does ----------
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
{
  const doc = make({ A1: { v: 120 }, A2: { v: 40 }, A3: { f: 'A1+A2' }, B1: { v: 'yes' }, B2: { v: 'no' }, B3: { v: 'yes' } });
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
  const c = new SheetController(session);
  await settle();
  const look = async (row: number, column: number) => { c.ruleLook(row, column); await c.ruleLooksReady(); return c.ruleLook(row, column); };
  same(c.addFormatRule({ areas: ['A1:A3'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '100' }, style: { fill: '#ffc7ce', color: '#9c0006' } }), true, 'a rule is added');
  same(c.message, 'Added a format rule on A1:A3. Undo takes it back.', 'and it says so');
  same([await look(0, 0), await look(1, 0), await look(2, 0)], [{ style: { fill: '#ffc7ce', color: '#9c0006' } }, undefined, { style: { fill: '#ffc7ce', color: '#9c0006' } }], 'a formula’s result is tested too (A3 is 160)');
  c.addFormatRule({ areas: ['A1:A3'], kind: 'cells', test: { kind: 'formula', formula: '$B1="yes"' }, style: { bold: true } });
  same([(await look(0, 0))?.style, (await look(1, 0))?.style], [{ bold: true, fill: '#ffc7ce', color: '#9c0006' }, undefined], 'a formula rule through the engine, laid with the first');
  c.select({ row: 1, column: 0 });
  c.beginEdit({ text: '500' }); c.commitEdit('down');
  await settle();
  same((await look(1, 0))?.style?.fill, '#ffc7ce', 'an edit changes the look');
  same((await look(2, 0))?.style?.fill, '#ffc7ce', 'and the formula that reads it');
  c.previewFormatRule({ index: null, rule: { areas: ['C1:C2'], kind: 'cells', test: { kind: 'empty' }, style: { fill: '#c6efce' } } });
  same((await look(0, 2))?.style, { fill: '#c6efce' }, 'a rule being written shows on the grid');
  same(doc.sheets[0].formatRules?.length, 2, 'without changing the sheet');
  c.previewFormatRule(null);
  same(await look(0, 2), undefined, 'and goes when the panel stops');
  c.selectArea(area('A1:B2'));
  same(c.selectionFormatRules.map(item => item.index), [0, 1], 'the rules in the selection');
  same(c.deleteFormatRule(0), true, 'a rule is deleted');
  c.undo();
  same(doc.sheets[0].formatRules?.length, 2, 'undo brings it back');
  same(c.clearFormatRules('sheet'), true, 'clearing the sheet');
  same(await look(0, 0), undefined, 'leaves no look');
  session.dispose();
}

if (failures.length) {
  console.error(failures.map(item => `✗ ${item}`).join('\n'));
  process.exit(1);
}
console.log('Format rules: tests, order, statistics, scales, bars, icons, engine formulas, structure and the controller pass.');
process.exit(0);
