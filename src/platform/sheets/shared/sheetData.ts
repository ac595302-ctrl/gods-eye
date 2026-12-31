import { moveFormula } from './formula/references';
import { isError, MAX_COLUMNS, MAX_ROWS, type Scalar } from './formula/values';
import { readTyped } from './input';
import { shownCell } from './sheetDisplay';
import { areaText, cellAddress, parseArea, storedToScalar, type FilterCondition, type FilterRule, type SheetCell, type SheetData, type SheetDocument, type SheetLine, type SheetTable, type StoredScalar } from './sheetDocument';
import type { Area } from './sheetGeometry';
import type { ColumnMeaning } from '../../datasets/shared/datasetMeanings';
import { lineStyle, setSheetFields, sheetById, writeCells, type SheetPatch } from './sheetOps';

/** Sorting and filtering (F-407 C1c-3), as both suites do them. A sort puts the rows of an area in order by one or more
 * columns: numbers, then text, then FALSE and TRUE, then errors, with empty cells last in both directions; equal rows
 * keep their order. Hidden rows stay where they are (only what a person sees is sorted). Formulas move with their row,
 * so a formula that reads its own row still does. A filter keeps a header row and per-column rules; rows that fail a
 * rule are marked filtered (not hidden by hand) and come back when the rule is removed. A table has a filter of its own
 * (F-407 C1d-2), as in both suites: its header row down to its last data row, with rules kept by column name so they
 * follow the table. A row is filtered while any filter on the sheet leaves it out. */

/** What a cell holds now: the engine's result for a formula, else the stored value. */
export type ValueAt = (row: number, column: number) => StoredScalar | undefined;

const isEmpty = (value: StoredScalar | undefined) => value === undefined || value === null || value === '';
const hasContent = (cell: SheetCell | undefined) => Boolean(cell) && (cell!.f !== undefined || !isEmpty(cell!.v));
const rowHidden = (sheet: SheetData, row: number) => { const line = sheet.rows?.[String(row)]; return Boolean(line?.hidden || line?.filtered); };

// ---------- the area around a cell ----------
/** The current region: the block around a cell bounded by empty rows and columns (diagonal neighbours count). */
export function currentRegion(sheet: SheetData, row: number, column: number, valueAt?: ValueAt): Area {
  const filled = (r: number, c: number) => r >= 0 && c >= 0 && r < MAX_ROWS && c < MAX_COLUMNS
    && (hasContent(sheet.cells[cellAddress(r, c)]) || (valueAt ? !isEmpty(valueAt(r, c)) : false));
  const area: Area = { top: row, left: column, bottom: row, right: column };
  const lineFilled = (r: number | null, c: number | null) => {
    if (r !== null) { for (let k = area.left - 1; k <= area.right + 1; k++) if (filled(r, k)) return true; return false; }
    for (let k = area.top - 1; k <= area.bottom + 1; k++) if (filled(k, c!)) return true;
    return false;
  };
  for (let grew = true; grew;) {
    grew = false;
    if (area.top > 0 && lineFilled(area.top - 1, null)) { area.top--; grew = true; }
    if (area.bottom < MAX_ROWS - 1 && lineFilled(area.bottom + 1, null)) { area.bottom++; grew = true; }
    if (area.left > 0 && lineFilled(null, area.left - 1)) { area.left--; grew = true; }
    if (area.right < MAX_COLUMNS - 1 && lineFilled(null, area.right + 1)) { area.right++; grew = true; }
  }
  return area;
}

/** An area cut down to the rows that hold something (a whole-column selection sorts what is there, not a million rows). */
export function usedPart(sheet: SheetData, area: Area): Area | null {
  let bottom = -1, top = MAX_ROWS;
  for (const [address, cell] of Object.entries(sheet.cells)) {
    if (!hasContent(cell)) continue;
    const match = /^([A-Z]+)(\d+)$/.exec(address);
    if (!match) continue;
    const r = Number(match[2]) - 1;
    const c = columnNumber(match[1]);
    if (c < area.left || c > area.right || r < area.top || r > area.bottom) continue;
    if (r > bottom) bottom = r;
    if (r < top) top = r;
  }
  return bottom < 0 || top > bottom ? null : { ...area, bottom };
}
const columnNumber = (letters: string) => { let n = 0; for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

// ---------- order ----------
const collator = new Intl.Collator(undefined, { sensitivity: 'accent', numeric: false });
/** 0 numbers, 1 text, 2 TRUE/FALSE, 3 errors, 4 empty. */
const rank = (value: StoredScalar | undefined) => isEmpty(value) ? 4 : typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : typeof value === 'boolean' ? 2 : 3;
/** Both suites' sort order; empty cells are last in both directions. */
export function compareValues(a: StoredScalar | undefined, b: StoredScalar | undefined, descending = false): number {
  const ra = rank(a), rb = rank(b);
  if (ra === 4 || rb === 4) return ra === rb ? 0 : ra === 4 ? 1 : -1;
  const result = ra !== rb ? ra - rb
    : ra === 0 ? (a as number) - (b as number)
    : ra === 1 ? collator.compare(a as string, b as string)
    : ra === 2 ? Number(a) - Number(b) : 0;
  return descending ? -result : result;
}

// ---------- sorting ----------
export type SortKey = { column: number; descending?: boolean };
export const SORT_CELL_LIMIT = 1_000_000;

/** Whether the first row of an area reads as a header: it is text over columns that hold numbers, dates or TRUE/FALSE,
 * or it is bold over rows that are not; the filter area's first row always is. */
export function guessHeader(doc: SheetDocument, sheet: SheetData, area: Area, valueAt: ValueAt): boolean {
  const filter = sheet.filter ? parseArea(sheet.filter) : null;
  if (filter && filter.top === area.top && filter.left <= area.left && filter.right >= area.right) return true;
  if (area.bottom <= area.top) return false;
  const top: Array<StoredScalar | undefined> = [];
  for (let c = area.left; c <= area.right; c++) top.push(valueAt(area.top, c));
  const filledTop = top.filter(value => !isEmpty(value));
  if (!filledTop.length || filledTop.some(value => typeof value !== 'string')) return false;
  const lastLook = Math.min(area.bottom, area.top + 20);
  for (let c = area.left; c <= area.right; c++) {
    if (typeof top[c - area.left] !== 'string') continue;
    for (let r = area.top + 1; r <= lastLook; r++) { const value = valueAt(r, c); if (typeof value === 'number' || typeof value === 'boolean') return true; }
  }
  const bold = (r: number, c: number) => {
    const cell = sheet.cells[cellAddress(r, c)];
    return doc.styles[cell?.s ?? lineStyle(sheet, r, c) ?? 0]?.font?.bold === true;
  };
  let topBold = true, nextBold = true;
  for (let c = area.left; c <= area.right; c++) {
    if (!isEmpty(top[c - area.left]) && !bold(area.top, c)) topBold = false;
    if (!isEmpty(valueAt(area.top + 1, c)) && !bold(area.top + 1, c)) nextBold = false;
  }
  return topBold && !nextBold;
}

/** Why an area cannot be sorted, or null. */
export function sortProblem(doc: SheetDocument, sheetId: string, area: Area, keys: SortKey[], header: boolean, valueAt: ValueAt): string | null {
  const sheet = sheetById(doc, sheetId);
  if (!keys.length) return 'Choose a column to sort by.';
  const outside = keys.find(key => key.column < area.left || key.column > area.right);
  if (outside) return 'Each sort column must be inside the area being sorted.';
  if ((area.bottom - area.top + 1) * (area.right - area.left + 1) > SORT_CELL_LIMIT) return `That sorts more than ${SORT_CELL_LIMIT.toLocaleString('en-US')} cells. Select a smaller area.`;
  if (area.bottom - area.top < (header ? 2 : 1)) return header ? 'There is only one row under the header; there is nothing to put in order.' : 'Select at least two rows to sort.';
  for (const text of sheet.merges ?? []) {
    const merge = parseArea(text);
    if (merge && merge.top <= area.bottom && merge.bottom >= area.top && merge.left <= area.right && merge.right >= area.left) return `Sorting cannot move merged cells. Unmerge ${text} first, or sort an area without it.`;
  }
  for (let r = area.top; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) {
    if (!sheet.cells[cellAddress(r, c)] && !isEmpty(valueAt(r, c))) return `${cellAddress(r, c)} shows a result that another cell's formula spills into it. Sort the formula's own cells, or paste the results as values first.`;
  }
  return null;
}

/** Sorts the rows of an area by the keys (the first key decides, the next breaks ties). Null when nothing moves. */
export function sortArea(doc: SheetDocument, sheetId: string, area: Area, keys: SortKey[], header: boolean, valueAt: ValueAt): SheetPatch | null {
  const problem = sortProblem(doc, sheetId, area, keys, header, valueAt);
  if (problem) throw new Error(problem);
  const sheet = sheetById(doc, sheetId);
  const slots: number[] = [];
  for (let r = area.top + (header ? 1 : 0); r <= area.bottom; r++) if (!rowHidden(sheet, r)) slots.push(r);
  const entries = slots.map(row => ({ row, keys: keys.map(key => valueAt(row, key.column)) }));
  entries.sort((a, b) => {
    for (let k = 0; k < keys.length; k++) { const order = compareValues(a.keys[k], b.keys[k], keys[k].descending); if (order) return order; }
    return 0;
  });
  if (entries.every((entry, index) => entry.row === slots[index])) return null;
  const writes: Array<{ row: number; column: number; cell: SheetCell | undefined }> = [];
  entries.forEach((entry, index) => {
    const target = slots[index];
    if (entry.row === target) return;
    for (let c = area.left; c <= area.right; c++) {
      const cell = sheet.cells[cellAddress(entry.row, c)];
      writes.push({ row: target, column: c, cell: cell && (cell.f !== undefined ? { ...cell, f: moveFormula(cell.f, target - entry.row, 0) } : { ...cell }) });
    }
  });
  const label = keys.length === 1 ? (keys[0].descending ? 'Sort Z to A' : 'Sort A to Z') : 'Sort';
  return writeCells(doc, sheetId, writes, label);
}

// ---------- filter rules ----------
/** The text a cell shows, as the filter's value list names it. */
export function shownText(doc: SheetDocument, sheet: SheetData, row: number, column: number, valueAt: ValueAt): string {
  const value = valueAt(row, column);
  if (isEmpty(value)) return '';
  const cell = sheet.cells[cellAddress(row, column)];
  return shownCell(storedToScalar(value), doc.styles[cell?.s ?? lineStyle(sheet, row, column) ?? 0], 255).text;
}

const typed = (text: string): Scalar => readTyped(text.trim(), { formulas: false }).value;
const sameNumber = (a: number, b: number) => Number(a.toPrecision(15)) === Number(b.toPrecision(15));
/** * any characters, ? one, ~ before either keeps it literal; the whole text must match; case is ignored. */
export function wildcardPattern(pattern: string): RegExp {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '~' && (pattern[i + 1] === '*' || pattern[i + 1] === '?' || pattern[i + 1] === '~')) { source += `\\${pattern[++i]}`; continue; }
    source += ch === '*' ? '[\\s\\S]*' : ch === '?' ? '[\\s\\S]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 'i');
}
const hasWildcard = (text: string) => /(^|[^~])[*?]/.test(text);

/** Figures a column's tests need from every data row: its average, and the cut-off for top or bottom N. */
type ColumnFigures = { numbers: number[]; average: number | null };
function cutOff(figures: ColumnFigures, condition: Extract<FilterCondition, { kind: 'top' | 'bottom' }>): number | null {
  const sorted = [...figures.numbers].sort((a, b) => (condition.kind === 'top' ? b - a : a - b));
  if (!sorted.length) return null;
  const count = condition.percent ? Math.ceil((sorted.length * Math.max(0, Math.min(100, condition.count))) / 100) : Math.floor(condition.count);
  if (count < 1) return null;
  return sorted[Math.min(sorted.length, count) - 1];
}

/** Whether one cell passes one test. value is what the cell holds; text what it shows. */
export function conditionPasses(condition: FilterCondition, value: StoredScalar | undefined, text: string, figures?: ColumnFigures): boolean {
  const blank = isEmpty(value);
  const lower = text.toLowerCase();
  switch (condition.kind) {
    case 'empty': return blank;
    case 'notEmpty': return !blank;
    case 'contains': return lower.includes(condition.text.toLowerCase());
    case 'notContains': return !lower.includes(condition.text.toLowerCase());
    case 'startsWith': return !blank && lower.startsWith(condition.text.toLowerCase());
    case 'endsWith': return !blank && lower.endsWith(condition.text.toLowerCase());
    case 'textIs': return lower === condition.text.toLowerCase();
    case 'eq': case 'ne': {
      const want = typed(condition.value);
      const equal = typeof want === 'number' ? typeof value === 'number' && sameNumber(value, want)
        : typeof want === 'boolean' ? value === want
        : isError(want) ? typeof value === 'object' && value !== null && value.e === want.code
        : typeof want === 'string' && (want === '' ? blank : hasWildcard(want) ? wildcardPattern(want).test(text) : lower === want.replace(/~([*?~])/g, '$1').toLowerCase());
      return condition.kind === 'eq' ? equal : !equal;
    }
    case 'gt': case 'ge': case 'lt': case 'le': return compared(condition.kind, value, typed(condition.value));
    case 'between': case 'notBetween': {
      if (blank) return false;
      const [low, high] = ordered(typed(condition.value), typed(condition.value2));
      const inside = compared('ge', value, low) && compared('le', value, high);
      return condition.kind === 'between' ? inside : !inside;
    }
    case 'top': case 'bottom': {
      if (typeof value !== 'number' || !figures) return false;
      const edge = cutOff(figures, condition);
      return edge !== null && (condition.kind === 'top' ? value >= edge : value <= edge);
    }
    case 'aboveAverage': case 'belowAverage':
      return typeof value === 'number' && figures?.average !== null && figures?.average !== undefined && (condition.kind === 'aboveAverage' ? value > figures.average : value < figures.average);
  }
}
function compared(kind: 'gt' | 'ge' | 'lt' | 'le', value: StoredScalar | undefined, want: Scalar): boolean {
  let order: number;
  if (typeof want === 'number') { if (typeof value !== 'number') return false; order = value - want; }
  else if (typeof want === 'string' && want !== '') { if (typeof value !== 'string' || value === '') return false; order = collator.compare(value, want); }
  else return false;
  return kind === 'gt' ? order > 0 : kind === 'ge' ? order >= 0 : kind === 'lt' ? order < 0 : order <= 0;
}
function ordered(a: Scalar, b: Scalar): [Scalar, Scalar] {
  if (typeof a === 'number' && typeof b === 'number') return a <= b ? [a, b] : [b, a];
  if (typeof a === 'string' && typeof b === 'string') return collator.compare(a, b) <= 0 ? [a, b] : [b, a];
  return [a, b];
}

/** Whether a cell passes a column's rule. */
export function rulePasses(rule: FilterRule, value: StoredScalar | undefined, text: string, figures?: ColumnFigures): boolean {
  // A value list keeps the values named (and empty cells with blanks); an empty list with blanks keeps only empty cells.
  if (rule.values) {
    const blank = isEmpty(value);
    if (blank ? !rule.blanks : !rule.values.some(item => item.toLowerCase() === text.toLowerCase())) return false;
  }
  const tests = rule.conditions ?? [];
  if (!tests.length) return true;
  return rule.any ? tests.some(test => conditionPasses(test, value, text, figures)) : tests.every(test => conditionPasses(test, value, text, figures));
}
const needsFigures = (rule: FilterRule) => (rule.conditions ?? []).some(test => test.kind === 'top' || test.kind === 'bottom' || test.kind === 'aboveAverage' || test.kind === 'belowAverage');
function columnFigures(area: Area, column: number, valueAt: ValueAt): ColumnFigures {
  const numbers: number[] = [];
  for (let r = area.top + 1; r <= area.bottom; r++) { const value = valueAt(r, column); if (typeof value === 'number') numbers.push(value); }
  return { numbers, average: numbers.length ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length : null };
}
/** A rule that keeps everything is no rule. */
export const ruleIsEmpty = (rule: FilterRule | undefined) => !rule || (!rule.values && !(rule.conditions?.length));

/** Which data rows of the filter area pass every rule (except the one column left out, for that column's value list). */
export function passingRows(doc: SheetDocument, sheet: SheetData, area: Area, rules: Record<string, FilterRule>, valueAt: ValueAt, except?: number): boolean[] {
  const active = Object.entries(rules).map(([key, rule]) => ({ column: Number(key), rule })).filter(item => item.column !== except && !ruleIsEmpty(item.rule) && item.column >= area.left && item.column <= area.right);
  const figures = new Map(active.filter(item => needsFigures(item.rule)).map(item => [item.column, columnFigures(area, item.column, valueAt)]));
  const out: boolean[] = [];
  for (let r = area.top + 1; r <= area.bottom; r++) {
    out.push(active.every(({ column, rule }) => rulePasses(rule, valueAt(r, column), shownText(doc, sheet, r, column, valueAt), figures.get(column))));
  }
  return out;
}

export type FilterValue = { text: string; count: number; value: StoredScalar | undefined };
/** The values a column shows in the rows the other columns' rules keep, in sort order (as each suite's list shows them). */
export function filterValues(doc: SheetDocument, sheetId: string, column: number, valueAt: ValueAt, table?: string): { values: FilterValue[]; blanks: number; rows: number } {
  const sheet = sheetById(doc, sheetId);
  const view = filterOf(sheet, table);
  if (!view) return { values: [], blanks: 0, rows: 0 };
  const { area } = view;
  const keep = passingRows(doc, sheet, area, view.rules, valueAt, column);
  const byText = new Map<string, FilterValue>();
  let blanks = 0, rows = 0;
  keep.forEach((kept, index) => {
    if (!kept) return;
    rows++;
    const r = area.top + 1 + index;
    const value = valueAt(r, column);
    if (isEmpty(value)) { blanks++; return; }
    const text = shownText(doc, sheet, r, column, valueAt);
    const key = text.toLowerCase();
    const found = byText.get(key);
    if (found) found.count++; else byText.set(key, { text, count: 1, value });
  });
  const values = [...byText.values()].sort((a, b) => compareValues(a.value, b.value) || collator.compare(a.text, b.text));
  return { values, blanks, rows };
}

// ---------- the filters of a sheet ----------
/** A filter as the menus and the grid see it: the sheet's own (no table) or a table's, its area (header row first) and
 * its rules by sheet column. */
export type FilterView = { table?: string; area: Area; rules: Record<string, FilterRule> };

/** A table's filter area: its header row down to its last data row (a totals row is not filtered). Null for a table
 * without a header row or with its filter buttons hidden. */
export function tableFilterArea(table: SheetTable): Area | null {
  if (!table.header || table.buttons === false) return null;
  const area = parseArea(table.ref);
  if (!area) return null;
  return { ...area, bottom: area.bottom - (table.totals ? 1 : 0) };
}
/** A table's rules by sheet column, from its fields (kept by column name). */
export function tableRules(table: SheetTable, area: Area): Record<string, FilterRule> {
  const rules: Record<string, FilterRule> = {};
  table.columns.forEach((name, offset) => {
    const rule = table.fields?.[name.toLowerCase()]?.filter;
    if (!ruleIsEmpty(rule) && area.left + offset <= area.right) rules[String(area.left + offset)] = rule!;
  });
  return rules;
}
/** Every filter on the sheet: its own, then each table's. */
export function filterViews(sheet: SheetData): FilterView[] {
  const views: FilterView[] = [];
  const own = sheet.filter ? parseArea(sheet.filter) : null;
  if (own) views.push({ area: own, rules: sheet.filterRules ?? {} });
  for (const table of sheet.tables ?? []) {
    const area = tableFilterArea(table);
    if (area) views.push({ table: table.name, area, rules: tableRules(table, area) });
  }
  return views;
}
/** The sheet's filter (no table given) or a table's. */
export function filterOf(sheet: SheetData, table?: string): FilterView | null {
  const lower = table?.toLowerCase();
  return filterViews(sheet).find(view => (lower === undefined ? view.table === undefined : view.table?.toLowerCase() === lower)) ?? null;
}
/** The filter a cell is in: its table's when the cell is in a table, else the sheet's. */
export function filterAt(sheet: SheetData, row: number, column: number): FilterView | null {
  return filterViews(sheet).find(view => row >= view.area.top && row <= view.area.bottom && column >= view.area.left && column <= view.area.right) ?? null;
}

/** The rows' marks after a change to the filters: a row is filtered while any filter leaves it out; rows hidden by
 * hand stay hidden. `next` gives what changes (the sheet's filter or the tables); the rest is read from the sheet. */
export function filteredRows(doc: SheetDocument, sheet: SheetData, valueAt: ValueAt, next: Partial<Pick<SheetData, 'filter' | 'filterRules' | 'tables'>>): Record<string, SheetLine> | undefined {
  const rows: Record<string, SheetLine> = {};
  for (const [key, line] of Object.entries(sheet.rows ?? {})) {
    const { filtered: _filtered, ...rest } = line;
    if (Object.keys(rest).length) rows[key] = rest;
  }
  const after = { ...sheet, ...next } as SheetData;
  for (const view of filterViews(after)) {
    if (!Object.keys(view.rules).length) continue;
    passingRows(doc, after, view.area, view.rules, valueAt).forEach((pass, index) => {
      if (pass) return;
      const key = String(view.area.top + 1 + index);
      rows[key] = { ...rows[key], filtered: true };
    });
  }
  return Object.keys(rows).length ? rows : undefined;
}

// ---------- making, changing and removing the filter ----------
/** Sets the filter area and rules and marks the rows they hide; with area null the filter goes and every row it hid
 * comes back (unless a table's filter hides it). Rows hidden by hand stay hidden. */
export function setFilter(doc: SheetDocument, sheetId: string, area: Area | null, rules: Record<string, FilterRule>, valueAt: ValueAt, label: string): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const kept: Record<string, FilterRule> = {};
  if (area) for (const [key, rule] of Object.entries(rules)) { const column = Number(key); if (!ruleIsEmpty(rule) && column >= area.left && column <= area.right) kept[key] = rule; }
  const next = { filter: area ? areaText(area) : undefined, filterRules: Object.keys(kept).length ? kept : undefined };
  const patch = setSheetFields(doc, sheetId, { ...next, rows: filteredRows(doc, sheet, valueAt, next) }, label);
  // Filtered rows change what SUBTOTAL and AGGREGATE count.
  if (patch) patch.reload = true;
  return patch;
}

/** Sets a table's filter: its rules by sheet column, or null to hide its filter buttons (every row it hid comes back,
 * as when a filter is removed). Shows the buttons when they were hidden. Meanings given by column name (null forgets
 * one) change in the same step, as a column menu applies both. */
export function setTableFilter(doc: SheetDocument, sheetId: string, name: string, rules: Record<string, FilterRule> | null, valueAt: ValueAt, label: string,
  meanings?: Readonly<Record<string, ColumnMeaning | null>>): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const lower = name.toLowerCase();
  const table = sheet.tables?.find(item => item.name.toLowerCase() === lower);
  const area = table ? parseArea(table.ref) : null;
  if (!table || !area) throw new Error(`There is no table called “${name}” on this sheet.`);
  if (!table.header) throw new Error(`The table ${table.name} has no header row, so it has no filter buttons.`);
  const newMeanings = new Map(Object.entries(meanings ?? {}).map(([column, meaning]) => [column.toLowerCase(), meaning]));
  for (const column of newMeanings.keys()) {
    if (!table.columns.some(item => item.toLowerCase() === column)) throw new Error(`The table ${table.name} has no column called “${column}”.`);
  }
  const fields: NonNullable<SheetTable['fields']> = {};
  table.columns.forEach((column, offset) => {
    const key = column.toLowerCase();
    const { filter: _old, meaning: kept, ...rest } = table.fields?.[key] ?? {};
    const rule = rules?.[String(area.left + offset)];
    const meaning = newMeanings.has(key) ? newMeanings.get(key) ?? undefined : kept;
    // Always filter, then meaning: the same field written twice compares equal, so an unchanged menu makes no step.
    const field = { ...(!ruleIsEmpty(rule) ? { filter: rule } : {}), ...(meaning ? { meaning } : {}), ...rest };
    if (Object.keys(field).length) fields[key] = field;
  });
  const { buttons: _buttons, fields: _fields, ...base } = table;
  const changed: SheetTable = { ...base, ...(rules ? {} : { buttons: false as const }), ...(Object.keys(fields).length ? { fields } : {}) };
  const tables = (sheet.tables ?? []).map(item => (item === table ? changed : item));
  const patch = setSheetFields(doc, sheetId, { tables, rows: filteredRows(doc, sheet, valueAt, { tables }) }, label);
  if (patch) patch.reload = true;
  return patch;
}

/** The filter area made for a selection: the selection itself when it covers several cells, else the block around the
 * active cell. Null when there is nothing to filter. */
export function filterAreaFor(sheet: SheetData, selection: Area, active: { row: number; column: number }, valueAt: ValueAt): Area | null {
  const single = selection.top === selection.bottom && selection.left === selection.right;
  const base = single ? currentRegion(sheet, active.row, active.column, valueAt) : selection;
  const area = base.bottom >= MAX_ROWS - 1 ? usedPart(sheet, base) : base;
  if (!area) return null;
  if (single && area.top === area.bottom && area.left === area.right && isEmpty(valueAt(area.top, area.left))) return null;
  return area;
}

/** Reapplying takes in rows typed directly under the area (the block grows down while a row below holds something). */
export function grownFilterArea(sheet: SheetData, area: Area, valueAt: ValueAt): Area {
  let bottom = area.bottom;
  const filledRow = (r: number) => { for (let c = area.left; c <= area.right; c++) if (hasContent(sheet.cells[cellAddress(r, c)]) || !isEmpty(valueAt(r, c))) return true; return false; };
  while (bottom < MAX_ROWS - 1 && filledRow(bottom + 1)) bottom++;
  return { ...area, bottom };
}

/** How many data rows a filter shows, of how many (null when its rules hide nothing). */
export function filterCounts(sheet: SheetData, table?: string): { shown: number; total: number } | null {
  const view = filterOf(sheet, table);
  if (!view || !Object.keys(view.rules).length) return null;
  const { area } = view;
  let hidden = 0;
  for (const [key, line] of Object.entries(sheet.rows ?? {})) { const r = Number(key); if (line.filtered && r > area.top && r <= area.bottom) hidden++; }
  const total = area.bottom - area.top;
  return { shown: total - hidden, total };
}
