import assert from 'node:assert/strict';

// Data cleanup (F-407 C1d-3): remove duplicate rows, split text to columns and trim spaces. Expected sheets are worked
// out by hand from the rules both suites document (the first row of each set stays; rows compare as they show; parts
// read as if typed); dates are serial days from 1899-12-30.
const { emptySheetDocument, scalarToStored, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
const clean = await import('../src/platform/sheets/shared/sheetCleanup');
const { applyPatch } = await import('../src/platform/sheets/shared/sheetOps');
import type { SheetCell, SheetDocument } from '../src/platform/sheets/shared/sheetDocument';

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const throwsWith = (run: () => unknown, pattern: RegExp, message: string) => {
  try { run(); failures.push(`${message}: did not throw`); } catch (problem) { if (!pattern.test((problem as Error).message)) failures.push(`${message}: ${(problem as Error).message}`); }
};
const make = (cells: Record<string, SheetCell>) => { const doc = emptySheetDocument('clean', 'Clean'); doc.sheets[0].cells = structuredClone(cells); return doc; };
const valuesOf = (doc: SheetDocument) => {
  const workbook = sheetDocumentWorkbook(doc);
  return (row: number, column: number) => { const value = workbook.get(doc.sheets[0].name, row, column).value; return value === null ? undefined : scalarToStored(value); };
};
const column = (doc: SheetDocument, letter: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => { const cell = doc.sheets[0].cells[`${letter}${from + k}`]; return cell?.f !== undefined ? `=${cell.f}` : cell?.v ?? null; });
const area = (top: number, left: number, bottom: number, right: number) => ({ top, left, bottom, right });
const sid = 's1';

// ---------- remove duplicates ----------
const people: Record<string, SheetCell> = {
  A1: { v: 'Name' }, B1: { v: 'City' }, C1: { v: 'Score' },
  A2: { v: 'Ana' }, B2: { v: 'Lima' }, C2: { v: 10 },
  A3: { v: 'ana' }, B3: { v: 'Lima' }, C3: { v: 10 },
  A4: { v: 'Ben' }, B4: { v: 'Oslo' }, C4: { v: 7 },
  A5: { v: 'Ana' }, B5: { v: 'Lima' }, C5: { v: 12 },
  A6: { v: 'Ben' }, B6: { v: 'Oslo' }, C6: { v: 7 },
  A7: { v: 'Cy' }, B7: { v: 'Rome' }, C7: { f: 'LEN(A7)*5' },
  E2: { v: 'keep' },
};
{
  const doc = make(people);
  const all = { header: true, columns: [0, 1, 2], matchCase: false };
  same(clean.repeatedRows(doc, sid, area(0, 0, 6, 2), all, valuesOf(doc)), { rows: 6, repeats: [2, 5] }, 'rows 3 and 6 repeat rows 2 and 4 (capitals ignored)');
  same(clean.repeatedRows(doc, sid, area(0, 0, 6, 2), { ...all, matchCase: true }, valuesOf(doc)).repeats, [5], 'with capitals matched only row 6 repeats');
  same(clean.repeatedRows(doc, sid, area(0, 0, 6, 2), { ...all, columns: [0] }, valuesOf(doc)).repeats, [2, 4, 5], 'by name alone: ana, the second Ana and the second Ben');
  const before = structuredClone(doc.sheets[0].cells);
  const done = clean.removeDuplicateRows(doc, sid, area(0, 0, 6, 2), all, valuesOf(doc));
  same([done.removed, done.kept], [2, 4], 'two removed, four stay');
  same(column(doc, 'A', 1, 7), ['Name', 'Ana', 'Ben', 'Ana', 'Cy', null, null], 'names move up; the emptied rows are at the bottom');
  same(column(doc, 'C', 1, 7), ['Score', 10, 7, 12, '=LEN(A5)*5', null, null], 'a formula moves with its row');
  same(valuesOf(doc)(4, 2), 10, 'and computes from its new row');
  same(doc.sheets[0].cells.E2, { v: 'keep' }, 'a cell outside the area does not move');
  same(clean.duplicatesDoneText(done.removed, done.kept), '2 repeated rows were removed; 4 rows stay.', 'the done text');
  same(clean.duplicatesDoneText(0, 5), 'No row repeats another; all 5 rows stay.', 'nothing to remove');
  applyPatch(doc, done.patch!, true);
  same(doc.sheets[0].cells, before, 'one undo puts every cell back');
}
{
  // As they show: 1.00 and 1 differ, as in Excel.
  const doc = make({ A1: { v: 1, s: 1 }, A2: { v: 1 }, A3: { v: 1, s: 1 } });
  doc.styles.push({ numFmt: '0.00' });
  same(clean.repeatedRows(doc, sid, area(0, 0, 2, 0), { header: false, columns: [0], matchCase: false }, valuesOf(doc)).repeats, [2], 'only the second 1.00 repeats; 1 shows differently');
}
{
  const doc = make(people);
  const all = { header: true, columns: [0, 1, 2], matchCase: false };
  const problem = (options = all, where = area(0, 0, 6, 2)) => clean.duplicatesProblem(doc, sid, where, options, valuesOf(doc));
  same(problem({ ...all, columns: [] }), 'Choose at least one column to compare.', 'no column');
  same(problem(all, area(0, 0, 1, 2)), 'There is only one row under the header, so no row can repeat another.', 'one row');
  doc.sheets[0].rows = { 3: { hidden: true } };
  same(problem(), 'Row 4 is hidden. Show all rows first, so you can see each row that is removed.', 'a hidden row stops it');
  doc.sheets[0].rows = { 3: { filtered: true } };
  same(problem(), 'Row 4 is hidden by a filter. Show all rows first, so you can see each row that is removed.', 'a filtered row stops it');
  doc.sheets[0].rows = undefined;
  doc.sheets[0].merges = ['A5:B5'];
  same(problem(), 'Removing rows cannot move merged cells. Unmerge A5:B5 first, or choose cells without it.', 'merged cells stop it');
}
{
  // A table: it shrinks by the rows removed and its totals row moves up under the last row kept.
  const doc = make({
    A1: { v: 'X' }, B1: { v: 'Y' },
    A2: { v: 'a' }, B2: { v: 1 }, A3: { v: 'a' }, B3: { v: 1 }, A4: { v: 'b' }, B4: { v: 2 }, A5: { v: 'a' }, B5: { v: 1 },
    A6: { v: 'Total' }, B6: { f: 'SUBTOTAL(109,T[Y])' },
  });
  doc.sheets[0].tables = [{ name: 'T', ref: 'A1:B6', header: true, totals: true, columns: ['X', 'Y'] }];
  const options = { header: true, columns: [0, 1], matchCase: false };
  same(clean.duplicatesProblem(doc, sid, area(0, 0, 4, 2), options, valuesOf(doc)), 'The cells cross the table T. Choose cells inside it, or outside it.', 'crossing a table');
  same(clean.duplicatesProblem(doc, sid, area(0, 0, 4, 0), { ...options, columns: [0] }, valuesOf(doc)), 'Choose every column of the table T: removing a row from some of its columns would split its rows.', 'some columns of a table');
  const before = structuredClone(doc.sheets[0]);
  const done = clean.removeDuplicateRows(doc, sid, area(0, 0, 4, 1), options, valuesOf(doc));
  same([done.removed, done.kept], [2, 2], 'two of the four rows repeat');
  same([column(doc, 'A', 1, 6), column(doc, 'B', 1, 6)], [['X', 'a', 'b', 'Total', null, null], ['Y', 1, 2, '=SUBTOTAL(109,T[Y])', null, null]], 'kept rows, then the totals row');
  same(doc.sheets[0].tables?.[0].ref, 'A1:B4', 'the table ends at its totals row');
  same(valuesOf(doc)(3, 1), 3, 'the total adds the rows kept');
  applyPatch(doc, done.patch!, true);
  same(doc.sheets[0], before, 'one undo puts the table and its cells back');
}

// ---------- split text ----------
same(clean.splitParts('a, b,,c', ',', { repeatedAsOne: false, quotes: false }), ['a', 'b', '', 'c'], 'two commas make an empty part; spaces at the ends go');
same(clean.splitParts('a, b,,c', ',', { repeatedAsOne: true, quotes: false }), ['a', 'b', 'c'], 'repeated separators as one');
same(clean.splitParts('"Smith, John",42', ',', { repeatedAsOne: false, quotes: true }), ['Smith, John', '42'], 'a quoted part keeps its comma');
same(clean.splitParts('"say ""hi""", x', ',', { repeatedAsOne: false, quotes: true }), ['say "hi"', 'x'], 'two quotes in a quoted part are one');
same(clean.splitParts('"Smith, John",42', ',', { repeatedAsOne: false, quotes: false }), ['"Smith', 'John"', '42'], 'without quotes the comma splits');
same(clean.splitParts('a - b - c', ' - ', { repeatedAsOne: false, quotes: true }), ['a', 'b', 'c'], 'a separator of several characters');
same(clean.detectSeparator(['a;b', 'c;d e']), { text: ';', name: 'a semicolon' }, 'the separator most cells hold');
same(clean.detectSeparator(['x y', 'p,q r'])?.name, 'a space', 'space in both, comma in one');
same(clean.detectSeparator(['a,b c'])?.name, 'a comma', 'a tie goes to the comma before the space');
same(clean.detectSeparator(['abc']), null, 'nothing to split at');
{
  const cells: Record<string, SheetCell> = {
    A1: { v: 'Name,Age,Joined' }, A2: { v: 'Ana,34,2026-01-05' }, A3: { v: 'Ben,,12/3/2026' }, A4: { f: 'UPPER("a,b")' }, A5: { v: 42 },
    A6: { v: 'Cy' }, A7: { v: '=1+1,x' }, B2: { v: 'old' }, C6: { v: 'gone' }, D2: { v: 'stay' },
  };
  const doc = make(cells);
  const options = { separator: 'comma' as const, repeatedAsOne: false, quotes: true, asText: false };
  const plan = clean.splitPlan(doc, sid, area(0, 0, 6, 0), options, valuesOf(doc));
  same([plan.width, plan.skipped, plan.replaced, plan.replacedHidden, plan.separatorName], [3, { formulas: 1, values: 1 }, 2, 0, 'a comma'], 'three columns; a formula and a number left; B2 and C6 replaced');
  same(plan.preview.map(item => item.parts), [['Name', 'Age', 'Joined'], ['Ana', '34', '2026-01-05'], ['Ben', '', '12/3/2026'], ['Cy'], ['=1+1', 'x']], 'the preview rows');
  const before = structuredClone(doc.sheets[0].cells);
  const done = clean.splitText(doc, sid, area(0, 0, 6, 0), options, valuesOf(doc));
  same([column(doc, 'A', 1, 7), column(doc, 'B', 1, 7), column(doc, 'C', 1, 7)], [
    ['Name', 'Ana', 'Ben', '=UPPER("a,b")', 42, 'Cy', '=1+1'],
    ['Age', 34, null, null, null, null, 'x'],
    ['Joined', 46027, 46359, null, null, null, null],
  ], 'parts read as typed: a number and dates; "=1+1" stays text; the formula and the number stay');
  same(typeof doc.sheets[0].cells.A7?.v, 'string', 'a part that starts with = is text, not a formula');
  same(doc.styles[doc.sheets[0].cells.C2?.s ?? 0]?.numFmt, 'yyyy-mm-dd', 'a date part shows as written');
  same(doc.sheets[0].cells.D2, { v: 'stay' }, 'a cell past the parts is left');
  applyPatch(doc, done.patch!, true);
  same(doc.sheets[0].cells, before, 'one undo puts every cell back');
  clean.splitText(doc, sid, area(0, 0, 6, 0), { ...options, asText: true }, valuesOf(doc));
  same(column(doc, 'B', 1, 3), ['Age', '34', null], 'kept as text, 34 stays text');
}
{
  const doc = make({ A1: { v: 'abc' }, A2: { v: 'def' } });
  const plan = (options: Partial<Parameters<typeof clean.splitPlan>[3]>, where = area(0, 0, 1, 0)) => () => clean.splitPlan(doc, sid, where, { separator: 'auto', repeatedAsOne: false, quotes: true, asText: false, ...options }, valuesOf(doc));
  throwsWith(plan({}), /^No tab, semicolon, comma, bar or space was found/, 'detect finds nothing');
  throwsWith(plan({ separator: 'other', other: '' }), /^Type the separator\.$/, 'other without text');
  throwsWith(plan({ separator: 'comma' }), /^No cell holds a comma to split at/, 'no comma');
  throwsWith(plan({}, area(0, 0, 1, 1)), /^Select cells in one column/, 'two columns');
  doc.sheets[0].cells.A1 = { v: Array.from({ length: 102 }, (_, i) => String(i)).join(',') };
  throwsWith(plan({ separator: 'comma' }), /splits into 102 parts; the most is 100/, 'too many parts');
  doc.sheets[0].cells.A1 = { v: 'a,b,c' };
  doc.sheets[0].tables = [{ name: 'T', ref: 'C1:D3', header: true, columns: ['P', 'Q'] }];
  throwsWith(plan({ separator: 'comma' }), /^The parts would be written into the table T\./, 'into a table');
  doc.sheets[0].tables = [{ name: 'T', ref: 'A1:B3', header: true, columns: ['P', 'Q'] }];
  throwsWith(plan({ separator: 'comma' }), /^The parts need columns A to C, past the end of the table T\./, 'past a table’s end');
}

// ---------- trim spaces ----------
{
  const doc = make({ A1: { v: '  a   b  ' }, A2: { v: 'x \n  y  ' }, A3: { f: 'TRIM(A1)' }, A4: { v: 'clean' }, A5: { v: '   ', s: 1 }, B1: { v: '  outside ' } });
  doc.styles.push({ font: { bold: true } });
  const done = clean.trimSpaces(doc, sid, [area(0, 0, 4, 0)]);
  same(done.changed, 3, 'three cells change');
  same([doc.sheets[0].cells.A1, doc.sheets[0].cells.A2, doc.sheets[0].cells.A3, doc.sheets[0].cells.A4, doc.sheets[0].cells.A5], [{ v: 'a b' }, { v: 'x\ny' }, { f: 'TRIM(A1)' }, { v: 'clean' }, { s: 1 }],
    'ends trimmed, inner runs made one, each line; a formula left; an all-space cell keeps its style only');
  same(doc.sheets[0].cells.B1, { v: '  outside ' }, 'outside the cells nothing changes');
  same(clean.trimmedText(' a  b '), 'a b', 'no-break spaces count');
}

if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('data cleanup: duplicates removed as they show (first kept, formulas moved, tables shrink), text split as typed with refusals, spaces trimmed; each one undo');
