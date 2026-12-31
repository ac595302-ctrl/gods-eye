import assert from 'node:assert/strict';
import { emptySheetDocument, type SheetDocument, type SheetFormatRule, type SheetValidation } from '../src/platform/sheets/shared/sheetDocument';
import { applyPatch, copyArea, pasteClip, type Clip } from '../src/platform/sheets/shared/sheetOps';
import { fillArea } from '../src/platform/sheets/shared/sheetFill';
import { joinAreas, placeRules } from '../src/platform/sheets/shared/sheetRuleCopy';
import { formatRuleFromInput, formatRuleInput, newFormatInput, withChoice } from '../src/platform/sheets/shared/sheetFormatInput';

// Cell rules follow copied cells (F-407 C1d-4b), as both suites' help describes: Paste (everything) brings the copied
// cells' data validation and conditional formatting and replaces the rules the pasted-over cells had; Paste formats
// brings conditional formatting only; Paste values and formulas leave rules as they are; Cut moves the rules with the
// cells; the fill handle copies the first cells' rules with their look. A rule's formulas move with its cells. A copy of
// a rule joins the same rule already there, so the rule list stays short. The panel's input reads back the rule it
// shows.

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const area = (text: string) => {
  const [a, b = a] = text.split(':');
  const at = (t: string) => { const m = /^([A-Z]+)(\d+)$/.exec(t)!; return { row: Number(m[2]) - 1, column: m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 }; };
  const x = at(a), y = at(b);
  return { top: x.row, left: x.column, bottom: y.row, right: y.column };
};
const LIST: SheetValidation = { areas: ['B2:B6'], kind: 'list', items: ['Open', 'Closed'] };
const RED: SheetFormatRule = { areas: ['B2:B6'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '60' }, style: { fill: '#ffc7ce' } };
const NEAR: SheetFormatRule = { areas: ['B2:B6'], kind: 'cells', test: { kind: 'formula', formula: '$C2>5' }, style: { bold: true } };
const NEXT: SheetFormatRule = { areas: ['B2:B6'], kind: 'cells', test: { kind: 'formula', formula: 'C2>5' }, style: { italic: true } };
const make = (validations: SheetValidation[] = [LIST], formatRules: SheetFormatRule[] = [RED, NEAR, NEXT]): SheetDocument => {
  const doc = emptySheetDocument('rules', 'Rules');
  doc.sheets[0].cells = { B2: { v: 41 }, B3: { v: 86 }, B4: { v: 23 }, B5: { v: 64 }, B6: { v: 120 }, D2: { v: 1 } };
  doc.sheets[0].validations = structuredClone(validations);
  doc.sheets[0].formatRules = structuredClone(formatRules);
  return doc;
};
const id = (doc: SheetDocument) => doc.sheets[0].id;
const none = () => undefined;
const copy = (doc: SheetDocument, from: string) => copyArea(doc, id(doc), area(from), none);
const where = (doc: SheetDocument) => ({ v: doc.sheets[0].validations?.map(rule => rule.areas.join(', ')), f: doc.sheets[0].formatRules?.map(rule => rule.areas.join(', ')) });
const formulas = (doc: SheetDocument) => doc.sheets[0].formatRules?.flatMap(rule => (rule.kind === 'cells' && rule.test.kind === 'formula' ? [rule.test.formula] : []));

// ---------- paste: everything ----------
{
  const doc = make();
  const before = structuredClone(doc.sheets[0]);
  const result = pasteClip(doc, id(doc), area('F3'), copy(doc, 'B3'));
  same(where(doc), { v: ['B2:B6, F3'], f: ['B2:B6, F3', 'B2:B6, F3', 'B2:B6, F3'] }, 'a pasted cell brings its rules, joined to the same rules');
  same(formulas(doc), ['$C2>5', 'C2>5'], 'the joined rules keep their formulas written for their first cell');
  same(result.patch?.label, 'Paste', 'one change, named as the paste');
  applyPatch(doc, result.patch!, true);
  same(doc.sheets[0].validations, before.validations, 'undo takes the validation back');
  same(doc.sheets[0].formatRules, before.formatRules, 'undo takes the format rules back');
}
{
  // Pasted on another sheet, the copies are rules of that sheet, their formulas moved as the cells moved.
  const doc = make();
  doc.sheets.push({ ...emptySheetDocument('x', 'Other').sheets[0], id: 'other', name: 'Other' });
  const clip = copy(doc, 'B3');
  pasteClip(doc, 'other', area('F3'), clip);
  const other = doc.sheets[1];
  same(other.validations?.map(rule => rule.areas), [['F3']], 'the list comes to the other sheet');
  same(other.formatRules?.map(rule => (rule.kind === 'cells' && rule.test.kind === 'formula' ? rule.test.formula : rule.areas.join())), ['F3', '$C3>5', 'G3>5'], 'formulas move with the cell: $C keeps its column, C moves with it');
}
{
  // A block pasted over a bigger area repeats, and so do its rules: one area, not one per copy.
  const doc = make();
  pasteClip(doc, id(doc), area('D2:D200'), copy(doc, 'B2'));
  same(where(doc).v, ['B2:B6, D2:D200'], 'a list pasted down a column covers it as one area');
  const many = make();
  const started = performance.now();
  pasteClip(many, id(many), area('H1:H500000'), copy(many, 'B2'));
  same(where(many).f, ['B2:B6, H1:H500000', 'B2:B6, H1:H500000', 'B2:B6, H1:H500000'], 'half a million copies of one cell');
  same(performance.now() - started < 1_500, true, 'without one area per copy (quick)');
  // A block with a rule on part of it: the part repeats.
  const part = make();
  pasteClip(part, id(part), area('E1:F4'), copy(part, 'A2:B2'));
  same(where(part).v, ['B2:B6, F1:F4'], 'the rule on one column of a two-column block covers that column of each copy');
}
{
  // Pasted over cells with other rules: the pasted cells take the copy's rules (none here), the rest keep theirs.
  const doc = make([LIST, { areas: ['D2:D4'], kind: 'whole', operator: 'between', first: '0', second: '9' }], [RED, { areas: ['D2:D4'], kind: 'cells', test: { kind: 'empty' }, style: { fill: '#ffeb9c' } }]);
  pasteClip(doc, id(doc), area('D3'), copy(doc, 'A1'));
  same(where(doc), { v: ['B2:B6', 'D2, D4'], f: ['B2:B6', 'D2, D4'] }, 'a pasted cell with no rules leaves the cell with none');
  pasteClip(doc, id(doc), area('D2'), copy(doc, 'B5'));
  same(where(doc), { v: ['B2:B6, D2', 'D4'], f: ['B2:B6, D2', 'D4'] }, 'a cell has one validation: the pasted one replaces the cell’s own');
}
// ---------- paste special ----------
{
  const doc = make();
  pasteClip(doc, id(doc), area('F3'), copy(doc, 'B3'), 'values');
  same(where(doc), { v: ['B2:B6'], f: ['B2:B6', 'B2:B6', 'B2:B6'] }, 'values leave the rules');
  pasteClip(doc, id(doc), area('F3'), copy(doc, 'B3'), 'formulas');
  same(where(doc).v, ['B2:B6'], 'formulas leave the rules');
  pasteClip(doc, id(doc), area('F3'), copy(doc, 'B3'), 'formats');
  same(where(doc), { v: ['B2:B6'], f: ['B2:B6, F3', 'B2:B6, F3', 'B2:B6, F3'] }, 'formats bring the format rules, not the validation');
  const turned = make();
  pasteClip(turned, id(turned), { top: 10, left: 0, bottom: 10, right: 0 }, copy(turned, 'B2:B3'), { what: 'all', transpose: true });
  same(where(turned), { v: ['B2:B6'], f: ['B2:B6', 'B2:B6', 'B2:B6'] }, 'a turned paste leaves the rules as they are');
  const typed = make();
  const text: Clip = { rows: [[{ value: 'x' }]], typed: true };
  pasteClip(typed, id(typed), area('B3'), text);
  same(where(typed).v, ['B2:B6'], 'text from another app leaves the cell’s rules');
}
// ---------- cut ----------
{
  const doc = make();
  const clip = copy(doc, 'B2:B3');
  clip.cut = true;
  const result = pasteClip(doc, id(doc), area('H2'), clip);
  // As a cut formula does, each moved rule still points at the cells it pointed at: H2 tests C2 (not I2). A rule whose
  // formulas then read the same as the rule left behind joins it; the other is a rule of its own, first.
  same(where(doc), { v: ['B4:B6, H2:H3'], f: ['H2:H3', 'B4:B6, H2:H3', 'B4:B6, H2:H3', 'B4:B6'] }, 'a cut moves the rules off its cells to the new place');
  same(formulas(doc), ['C2>5', '$C4>5', 'C4>5'], 'the moved cells test the same cells as before; the rules left start at B4');
  applyPatch(doc, result.patch!, true);
  same(where(doc), { v: ['B2:B6'], f: ['B2:B6', 'B2:B6', 'B2:B6'] }, 'undo puts them back');
  same(formulas(doc), ['$C2>5', 'C2>5'], 'with their formulas');
}
{
  // References to cut cells follow them, in any rule: a list read from cells, a threshold kept in a cell.
  const doc = make([{ areas: ['B2:B6'], kind: 'list', source: '$F$1:$F$3' }], [{ areas: ['B2:B6'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '$F$4' }, style: { bold: true } }]);
  const clip = copy(doc, 'F1:F4');
  clip.cut = true;
  pasteClip(doc, id(doc), area('J1'), clip);
  same(doc.sheets[0].validations?.[0].source, '$J$1:$J$3', 'a list from cut cells reads them at their new place');
  same(doc.sheets[0].formatRules?.[0].kind === 'cells' && doc.sheets[0].formatRules[0].test.kind === 'value' ? doc.sheets[0].formatRules[0].test.first : null, '$J$4', 'a value kept in a cut cell is read there');
  same(where(doc), { v: ['B2:B6'], f: ['B2:B6'] }, 'the rules stay on their own cells');
}
// ---------- fill ----------
{
  const doc = make();
  const patch = fillArea(doc, id(doc), area('B6'), area('B6:B9'), 'copy');
  same(where(doc), { v: ['B2:B9'], f: ['B2:B9', 'B2:B9', 'B2:B9'] }, 'the fill handle takes the rules down with the cells');
  same(formulas(doc), ['$C2>5', 'C2>5'], 'formulas still written for the first cell');
  applyPatch(doc, patch!, true);
  same(where(doc).v, ['B2:B6'], 'undo of the fill takes the rules back');
  const up = make();
  fillArea(up, id(up), area('B2:B3'), area('B1:B3'), 'copy');
  same(where(up).v, ['B1:B6'], 'filling up');
  const filtered = make();
  fillArea(filtered, id(filtered), area('B6'), area('B6:B10'), 'copy', { skipRow: row => row === 7 });
  same(where(filtered).v, ['B2:B7, B9:B10'], 'rows the filter hides are left out, as their cells are');
  const blank = make();
  fillArea(blank, id(blank), area('A1'), area('A1:A5'), 'copy');
  same(where(blank), { v: ['B2:B6'], f: ['B2:B6', 'B2:B6', 'B2:B6'] }, 'cells with no rules fill without changing rules');
}
// ---------- joining areas ----------
same(joinAreas([area('A2:A6'), area('A7'), area('B2:B7')]), [area('A2:B7')], 'areas that line up join');
same(joinAreas([area('A1'), area('C1')]), [area('A1'), area('C1')], 'areas apart stay apart');
same(placeRules(make(), 'Rules', [], { top: 0, left: 0, rowStep: 1, columnStep: 1, rowCount: 1, columnCount: 1 }, [area('A1')], { height: 1, width: 1 }, { validations: false, formats: false }, 'x'), null, 'no kinds, no change');

// ---------- the panel's input ----------
{
  const back = (rule: SheetFormatRule) => formatRuleFromInput(formatRuleInput(rule));
  const rules: SheetFormatRule[] = [
    RED, NEAR,
    { areas: ['B2:B6'], kind: 'cells', test: { kind: 'value', operator: 'between', first: '$F$1', second: '"z"' }, style: { color: '#9c0006', bold: true }, stop: true },
    { areas: ['A2:A9'], kind: 'cells', test: { kind: 'text', operator: 'startsWith', text: 'late*' }, style: { strike: true } },
    { areas: ['A2:A9'], kind: 'cells', test: { kind: 'date', period: 'lastWeek' }, style: { underline: true } },
    { areas: ['A2:A9'], kind: 'cells', test: { kind: 'top', count: 10, percent: true }, style: { fill: '#c6efce' } },
    { areas: ['A2:A9'], kind: 'cells', test: { kind: 'below', deviations: 2 }, style: { border: '#c00000' } },
    { areas: ['A2:A9'], kind: 'cells', test: { kind: 'duplicate' }, style: { italic: true } },
    { areas: ['A2:A9'], kind: 'scale', points: [{ type: 'min', color: '#f8696b' }, { type: 'percentile', value: '50', color: '#ffeb84' }, { type: 'max', color: '#63be7b' }] },
    { areas: ['A2:A9'], kind: 'bar', min: { type: 'number', value: '0' }, max: { type: 'formula', value: 'MAX($A$2:$A$9)' }, color: '#638ec6', gradient: true },
    { areas: ['A2:A9'], kind: 'icons', set: '4Rating', steps: [{ type: 'percent', value: '25' }, { type: 'number', value: '50', over: true }, { type: 'percentile', value: '75' }], reverse: true },
  ];
  for (const rule of rules) same(back(rule), { rule }, `the panel reads back ${rule.kind === 'cells' ? rule.test.kind : rule.kind}`);
  const fresh = newFormatInput('B2:B6');
  same('problem' in formatRuleFromInput(fresh), true, 'a new rule needs its value');
  same(formatRuleFromInput({ ...fresh, first: '60' }), { rule: RED.areas && { areas: ['B2:B6'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '60' }, style: { fill: '#ffc7ce', color: '#9c0006' } } }, 'a new rule as both suites start it: greater than, light red');
  same(formatRuleFromInput({ ...fresh, areas: 'B2:B6, nowhere', first: '1' }), { problem: 'Type the cells as areas on this sheet, for example A2:A40 or A2:A40, C2:C40.' }, 'cells that are not areas');
  same(formatRuleFromInput({ ...fresh, first: '1', style: {} }), { problem: 'Choose how the cells look: a fill, a text colour, or bold, italic, underline or strikethrough.' }, 'a rule needs a look');
  same(formatRuleFromInput({ ...withChoice(fresh, 'top'), count: '1001' }), { problem: 'Type how many values, a whole number from 1 to 1,000.' }, 'top counts from 1 to 1,000');
  same(formatRuleFromInput({ ...withChoice(fresh, 'top'), count: '0', percent: true }), { problem: 'Type a whole percent from 1 to 100.' }, 'top percents from 1 to 100');
  same(formatRuleFromInput(withChoice(fresh, 'formula')), { problem: 'Type a formula that is TRUE for the cells to format, for example =$C2>100 for the first cell.' }, 'a formula rule needs a formula');
  same('problem' in formatRuleFromInput({ ...withChoice(fresh, 'formula'), formula: '=SUM(' }), true, 'a formula that does not read');
  same('problem' in formatRuleFromInput({ ...withChoice(fresh, 'text'), text: 'x'.repeat(256) }), true, 'text to look for is at most 255 characters');
  const scale = formatRuleFromInput(withChoice(fresh, 'scale'));
  same('rule' in scale && scale.rule.kind === 'scale' ? scale.rule.points.map(point => point.type) : null, ['min', 'percentile', 'max'], 'a new colour scale: lowest, middle (50th percentile), highest');
  const dated = formatRuleInput({ areas: ['A2:A9'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: String(46364) }, style: { bold: true } }, true);
  same(dated.first, '2026-12-08', 'a date rule shows its date when the cells hold dates');
  same(formatRuleFromInput(dated), { rule: { areas: ['A2:A9'], kind: 'cells', test: { kind: 'value', operator: 'greater', first: '46364' }, style: { bold: true } } }, 'and reads it back as the same day');
}

if (failures.length) {
  console.error(failures.map(item => `✗ ${item}`).join('\n'));
  process.exit(1);
}
console.log('Rules follow copy, paste, cut and fill; the panel’s input reads back each kind of rule.');
