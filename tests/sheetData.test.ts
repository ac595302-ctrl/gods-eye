import assert from 'node:assert/strict';

// Sorting and filtering (F-407 C1c-3): the order both suites document, sorts that move formulas with their rows and
// leave hidden rows in place, filter rules of every kind, the rows they mark, the value list, SUBTOTAL, structure
// changes and the rules in xlsx and ods files. Expected states are worked out by hand.
const { emptySheetDocument, scalarToStored, sheetDocumentWorkbook } = await import('../src/platform/sheets/shared/sheetDocument');
const data = await import('../src/platform/sheets/shared/sheetData');
const { applyPatch } = await import('../src/platform/sheets/shared/sheetOps');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
const { writeXlsx } = await import('../src/platform/sheets/shared/files/xlsxWrite');
const { readXlsx } = await import('../src/platform/sheets/shared/files/xlsxRead');
const { writeOds } = await import('../src/platform/sheets/shared/files/odsWrite');
const { readOds } = await import('../src/platform/sheets/shared/files/odsRead');
import type { FilterRule, SheetCell, SheetDocument } from '../src/platform/sheets/shared/sheetDocument';

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const make = (cells: Record<string, SheetCell>) => { const doc = emptySheetDocument('data', 'Data'); doc.sheets[0].cells = structuredClone(cells); return doc; };
/** Values as the engine computes them. */
const valuesOf = (doc: SheetDocument) => {
  const workbook = sheetDocumentWorkbook(doc);
  return (row: number, column: number) => { const value = workbook.get(doc.sheets[0].name, row, column).value; return value === null ? undefined : scalarToStored(value); };
};
const column = (doc: SheetDocument, letter: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => { const cell = doc.sheets[0].cells[`${letter}${from + k}`]; return cell?.f !== undefined ? `=${cell.f}` : cell?.v ?? null; });
const enc = new TextEncoder();
const pkgOf = (parts: Array<[string, string]>) => { const map = new Map(parts); return { names: [...map.keys()], read: (name: string) => (map.has(name) ? enc.encode(map.get(name)!) : undefined) }; };

// ---------- the order ----------
{
  const items = [3, 'b', true, { e: '#N/A' as const }, null, 'A', 1, false];
  same([...items].sort((a, b) => data.compareValues(a, b)), [1, 3, 'A', 'b', false, true, { e: '#N/A' }, null], 'numbers, text (case ignored), FALSE then TRUE, errors, then empty');
  same([...items].sort((a, b) => data.compareValues(a, b, true)), [{ e: '#N/A' }, true, false, 'b', 'A', 3, 1, null], 'descending turns the order round; empty cells stay last');
}

// ---------- the block around a cell ----------
{
  const cells: Record<string, SheetCell> = { G1: { v: 'apart' }, D4: { v: 'corner' } };
  for (const address of ['A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3', 'C3']) cells[address] = { v: 1 };
  const doc = make(cells);
  same(data.currentRegion(doc.sheets[0], 1, 1), { top: 0, left: 0, bottom: 3, right: 3 }, 'the region takes in a diagonal neighbour (D4) and stops at empty lines (G1 stays out)');
  same(data.currentRegion(doc.sheets[0], 9, 9), { top: 9, left: 9, bottom: 9, right: 9 }, 'an empty cell with no neighbours is its own region');
}

// ---------- headers ----------
{
  const doc = make({ A1: { v: 'Name' }, B1: { v: 'Score' }, A2: { v: 'x' }, B2: { v: 4 }, D1: { v: 'p' }, D2: { v: 'q' } });
  const valueAt = valuesOf(doc);
  same(data.guessHeader(doc, doc.sheets[0], { top: 0, left: 0, bottom: 1, right: 1 }, valueAt), true, 'text over a column of numbers is a header');
  same(data.guessHeader(doc, doc.sheets[0], { top: 0, left: 3, bottom: 1, right: 3 }, valueAt), false, 'text over text is not');
  doc.styles.push({ font: { bold: true } });
  doc.sheets[0].cells.D1.s = 1;
  same(data.guessHeader(doc, doc.sheets[0], { top: 0, left: 3, bottom: 1, right: 3 }, valueAt), true, 'bold text over plain text is');
}

// ---------- sorting ----------
{
  const doc = make({
    A1: { v: 'Name' }, B1: { v: 'Score' }, C1: { v: 'Double' }, E1: { f: 'B3' },
    A2: { v: 'b' }, B2: { v: 2 }, C2: { f: 'B2*2' },
    A3: { v: 'a' }, B3: { v: 3 }, C3: { f: 'B3*2' },
    A4: { v: 'c' }, B4: { v: 1 }, C4: { f: 'B4*2' },
    A5: { v: 'a' }, B5: { v: 1 }, C5: { f: 'B5*2' },
  });
  const area = { top: 0, left: 0, bottom: 4, right: 2 };
  const patch = data.sortArea(doc, 's1', area, [{ column: 1 }], true, valuesOf(doc));
  same([column(doc, 'A', 1, 5), column(doc, 'B', 2, 5), column(doc, 'C', 2, 5)], [['Name', 'c', 'a', 'b', 'a'], [1, 1, 2, 3], ['=B2*2', '=B3*2', '=B4*2', '=B5*2']], 'by score: equal scores keep their order, and each formula still reads its own row');
  same([patch?.label, doc.sheets[0].cells.E1], ['Sort A to Z', { f: 'B3' }], 'named for undo; a formula outside the area keeps its reference');
  applyPatch(doc, patch!, true);
  same(column(doc, 'A', 2, 5), ['b', 'a', 'c', 'a'], 'undo puts the rows back');
  data.sortArea(doc, 's1', area, [{ column: 0 }, { column: 1, descending: true }], true, valuesOf(doc));
  same([column(doc, 'A', 2, 5), column(doc, 'B', 2, 5)], [['a', 'a', 'b', 'c'], [3, 1, 2, 1]], 'by name, then by score high to low');
  // Row 3 (a, 1) is hidden by hand: it stays; the rows shown (a 3, b 2, c 1) are sorted by score around it.
  doc.sheets[0].rows = { '2': { hidden: true } };
  data.sortArea(doc, 's1', area, [{ column: 1 }], true, valuesOf(doc));
  same([column(doc, 'A', 2, 5), column(doc, 'B', 2, 5)], [['c', 'a', 'b', 'a'], [1, 1, 2, 3]], 'a hidden row stays where it is; the rows around it are sorted');
}
{
  const doc = make({ A1: { v: 2 }, A2: { v: 1 }, B1: { v: 'x' } });
  doc.sheets[0].merges = ['B1:B2'];
  same(data.sortProblem(doc, 's1', { top: 0, left: 0, bottom: 1, right: 1 }, [{ column: 0 }], false, valuesOf(doc)), 'Sorting cannot move merged cells. Unmerge B1:B2 first, or sort an area without it.', 'a merged area is refused with the reason');
  same(data.sortProblem(doc, 's1', { top: 0, left: 0, bottom: 1, right: 0 }, [{ column: 0 }], true, valuesOf(doc)), 'There is only one row under the header; there is nothing to put in order.', 'one row under a header has nothing to sort');
  const spill = make({ A1: { f: 'SEQUENCE(3)' } });
  same(data.sortProblem(spill, 's1', { top: 0, left: 0, bottom: 2, right: 0 }, [{ column: 0 }], false, valuesOf(spill)), 'A2 shows a result that another cell\'s formula spills into it. Sort the formula\'s own cells, or paste the results as values first.', 'cells a formula spills into are refused');
}

// ---------- filter rules ----------
{
  const pass = (rule: FilterRule, value: number | string | boolean | null, text = value === null ? '' : String(value)) => data.rulePasses(rule, value, text);
  same([pass({ values: ['East'] }, 'east'), pass({ values: ['East'] }, null), pass({ values: ['East'], blanks: true }, null), pass({ values: [], blanks: true }, 'x')], [true, false, true, false], 'a value list ignores case; empty cells only with blanks; an empty list with blanks keeps only empty cells');
  same(['contains', 'notContains', 'startsWith', 'endsWith', 'textIs'].map(kind => pass({ conditions: [{ kind, text: 'ST' } as never] }, 'East')), [true, false, false, true, false], 'text tests ignore case');
  same([pass({ conditions: [{ kind: 'eq', value: 'E*t' }] }, 'East'), pass({ conditions: [{ kind: 'eq', value: 'E~*t' }] }, 'E*t'), pass({ conditions: [{ kind: 'eq', value: 'E?st' }] }, 'Coast')], [true, true, false], 'equal reads * and ? as wildcards; ~ keeps one literal');
  same([pass({ conditions: [{ kind: 'gt', value: '10' }] }, 12), pass({ conditions: [{ kind: 'gt', value: '10' }] }, '12'), pass({ conditions: [{ kind: 'le', value: '10%' }] }, 0.1)], [true, false, true], 'number tests compare numbers only; 10% reads as 0.1');
  same([pass({ conditions: [{ kind: 'between', value: '20', value2: '5' }] }, 5), pass({ conditions: [{ kind: 'notBetween', value: '5', value2: '20' }] }, 21), pass({ conditions: [{ kind: 'notBetween', value: '5', value2: '20' }] }, null)], [true, true, false], 'between takes its ends in either order; not between keeps no empty cells');
  same([pass({ conditions: [{ kind: 'gt', value: '2026-03-01' }] }, 46083), pass({ conditions: [{ kind: 'gt', value: '2026-03-01' }] }, 46082)], [true, false], 'a typed date compares as the date (1 March 2026 is 46082)');
  same([pass({ conditions: [{ kind: 'gt', value: '10' }, { kind: 'lt', value: '0' }], any: true }, -1), pass({ conditions: [{ kind: 'gt', value: '0' }, { kind: 'lt', value: '10' }] }, 12)], [true, false], 'two tests: either (any) or both');
  same([pass({ conditions: [{ kind: 'ne', value: 'x' }] }, null), pass({ conditions: [{ kind: 'empty' }] }, ''), pass({ conditions: [{ kind: 'notEmpty' }] }, 0)], [true, true, true], 'not equal keeps empty cells; empty and not empty');
}

// ---------- the filter on a sheet ----------
{
  const doc = make({
    A1: { v: 'Region' }, B1: { v: 'Amount' },
    A2: { v: 'East' }, B2: { v: 12 },
    A3: { v: 'West' }, B3: { v: 30 },
    A4: { v: 'east' }, B4: { v: 5 },
    A5: { v: 'North' }, B5: { v: 20 },
    A6: {}, B6: { v: 7 },
    A7: { v: 'East' }, B7: { v: 40 },
    D1: { f: 'SUBTOTAL(9,B2:B7)' }, D2: { f: 'SUBTOTAL(109,B2:B7)' },
  });
  const area = data.filterAreaFor(doc.sheets[0], { top: 1, left: 0, bottom: 1, right: 0 }, { row: 1, column: 0 }, valuesOf(doc));
  same(area, { top: 0, left: 0, bottom: 6, right: 1 }, 'a filter made from one cell covers the block around it');
  doc.sheets[0].rows = { '4': { hidden: true } };
  const patch = data.setFilter(doc, 's1', area, { '0': { values: ['East'], blanks: true } }, valuesOf(doc), 'Filter');
  same([doc.sheets[0].filter, doc.sheets[0].rows, patch?.reload], ['A1:B7', { '2': { filtered: true }, '4': { hidden: true, filtered: true } }, true], 'West and North are filtered; the row hidden by hand stays hidden; East, east and the empty cell stay');
  same(data.filterCounts(doc.sheets[0]), { shown: 4, total: 6 }, 'four of six data rows show');
  const values = data.filterValues(doc, 's1', 0, valuesOf(doc));
  same([values.values.map(item => [item.text, item.count]), values.blanks, values.rows], [[['East', 3], ['North', 1], ['West', 1]], 1, 6], 'the value list of the filtered column shows every value (its own rule is left out), East and east as one');
  data.setFilter(doc, 's1', area, { '0': { values: ['East'], blanks: true }, '1': { conditions: [{ kind: 'top', count: 2 }] } }, valuesOf(doc), 'Filter');
  same(Object.keys(doc.sheets[0].rows ?? {}).filter(key => doc.sheets[0].rows![key].filtered).sort(), ['1', '2', '3', '4', '5'], 'top 2 amounts (40 and 30) among all rows, and East: only row 7 shows');
  same(data.filterValues(doc, 's1', 1, valuesOf(doc)).values.map(item => item.text), ['5', '7', '12', '40'], 'the amounts list shows the rows the region rule keeps, in number order');
  data.setFilter(doc, 's1', area, { '1': { conditions: [{ kind: 'aboveAverage' }] } }, valuesOf(doc), 'Filter');
  same(Object.keys(doc.sheets[0].rows ?? {}).filter(key => doc.sheets[0].rows![key].filtered).sort(), ['1', '3', '5'], 'above the average (19): 30, 20 and 40 stay');
  const workbook = sheetDocumentWorkbook(doc);
  same([workbook.get('Sheet1', 0, 3).value, workbook.get('Sheet1', 1, 3).value], [90, 70], 'SUBTOTAL 9 leaves out filtered rows only (90); 109 also leaves out the row hidden by hand (70)');
  data.setFilter(doc, 's1', null, {}, valuesOf(doc), 'Remove filter');
  same([doc.sheets[0].filter, doc.sheets[0].filterRules, doc.sheets[0].rows], [undefined, undefined, { '4': { hidden: true } }], 'removing the filter brings back what it hid and nothing else');
}
{
  const doc = make({ A1: { v: 'K' }, A2: { v: 1 }, A3: { v: 2 }, A4: { v: 3 }, B1: { v: 'L' } });
  doc.sheets[0].filter = 'A1:B3';
  same(data.grownFilterArea(doc.sheets[0], { top: 0, left: 0, bottom: 2, right: 1 }, valuesOf(doc)), { top: 0, left: 0, bottom: 3, right: 1 }, 'reapplying takes in a row typed under the area');
  doc.sheets[0].filterRules = { '1': { values: ['x'] } };
  applyPatch(doc, shiftCells(doc, { sheet: 's1', axis: 'columns', at: 1, count: 1 }));
  same([doc.sheets[0].filter, doc.sheets[0].filterRules], ['A1:C3', { '2': { values: ['x'] } }], 'a column inserted inside the area moves the rule with its column');
  applyPatch(doc, shiftCells(doc, { sheet: 's1', axis: 'columns', at: 2, count: -1 }));
  same([doc.sheets[0].filter, doc.sheets[0].filterRules], ['A1:B3', undefined], 'deleting the rule\'s column removes its rule');
}

// ---------- rules in files ----------
{
  const rules: Record<string, FilterRule> = {
    '0': { values: ['East', 'Coast & Sea'], blanks: true },
    '1': { conditions: [{ kind: 'between', value: '5', value2: '20' }] },
    '2': { conditions: [{ kind: 'contains', text: 'a*b' }] },
    '3': { conditions: [{ kind: 'top', count: 10, percent: true }] },
    '4': { conditions: [{ kind: 'gt', value: '1' }, { kind: 'lt', value: '-1' }], any: true },
    '5': { conditions: [{ kind: 'notEmpty' }] },
    '6': { conditions: [{ kind: 'startsWith', text: 'Ab' }] },
    '7': { conditions: [{ kind: 'aboveAverage' }] },
  };
  const doc = make({ A1: { v: 'h' } });
  doc.sheets[0].filter = 'A1:H5';
  doc.sheets[0].filterRules = rules;
  doc.sheets[0].rows = { '2': { filtered: true }, '3': { hidden: true } };
  const xlsx = writeXlsx(doc);
  const fromXlsx = readXlsx(pkgOf(xlsx.parts), { id: 'x' });
  same([fromXlsx.sheets[0].filterRules, fromXlsx.sheets[0].rows, xlsx.fidelity.find(note => note.part === 'Filter rules')], [rules, { '2': { filtered: true }, '3': { filtered: true } }, undefined], 'xlsx keeps every rule; a row hidden by hand inside a filter with rules comes back filtered (the format has one kind of hidden row)');
  const ods = writeOds(doc);
  const fromOds = readOds(pkgOf(ods.parts), { id: 'o' });
  const { '7': _average, ...withoutAverage } = rules;
  same([fromOds.sheets[0].filterRules, fromOds.sheets[0].rows, ods.fidelity.find(note => note.part === 'Filter rules')?.detail], [withoutAverage, { '2': { filtered: true }, '3': { hidden: true } }, 'Some filter tests are not written (average and wildcard tests); this format cannot hold them. The rows they hide stay hidden.'], 'ods keeps every rule but the average, says so, and keeps hidden and filtered rows apart');
}

assert.deepEqual(failures, [], `${failures.length} sort and filter checks failed:\n${failures.join('\n')}`);
console.log('sheet data: sort order, regions, headers, sorting, filter rules, the filter on a sheet, SUBTOTAL, structure and files');
