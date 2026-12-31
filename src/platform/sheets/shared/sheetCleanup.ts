import { moveFormula } from './formula/references';
import { MAX_COLUMNS, columnName } from './formula/values';
import { areaText, cellAddress, parseArea, type SheetCell, type SheetData, type SheetDocument, type StoredScalar } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { SORT_CELL_LIMIT, shownText, type ValueAt } from './sheetData';
import { combinePatches, setSheetFields, sheetById, typedCell, writeCells, type SheetPatch } from './sheetOps';

/**
 * Data cleanup (F-407 C1d-3): remove duplicate rows, split text to columns, trim spaces. Each is one change to undo.
 *
 * Remove duplicates keeps the first of each set of rows that show the same in the columns compared, as both suites do,
 * and moves the rows it keeps up inside the cells; the cells under them in those cells become empty, and nothing
 * outside the cells moves. Rows compare as they show (as in Excel: 1.00 and 1, or two formats of one date, differ),
 * ignoring capitals unless asked. A table shrinks by the rows removed, its totals row with it. Rows hidden by hand or by
 * a filter stop it: every row that is removed must be one the person can see.
 *
 * Split text puts each part of a column's text in the next columns, read as if typed (numbers, dates) unless kept as
 * text; a part that starts with "=" stays text. Spaces at the ends of each part are removed. Formulas and cells that
 * hold no text are left as they are. The cells the parts go into are replaced: the dialog says how many hold something
 * before anything is written.
 */

const isEmpty = (value: StoredScalar | undefined) => value === undefined || value === null || value === '';
const lineOf = (sheet: SheetData, row: number) => sheet.rows?.[String(row)];
const overlaps = (a: Area, b: Area) => a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left;
const contains = (outer: Area, inner: Area) => outer.top <= inner.top && outer.bottom >= inner.bottom && outer.left <= inner.left && outer.right >= inner.right;

function mergedIn(sheet: SheetData, area: Area): string | undefined {
  return (sheet.merges ?? []).find(text => { const merge = parseArea(text); return merge !== null && overlaps(merge, area); });
}
/** The first cell that shows a result another cell's formula spills into it (it has no cell of its own). */
function spilledIn(sheet: SheetData, area: Area, valueAt: ValueAt): string | undefined {
  for (let r = area.top; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) {
    if (!sheet.cells[cellAddress(r, c)] && !isEmpty(valueAt(r, c))) return cellAddress(r, c);
  }
  return undefined;
}
function tablesOn(sheet: SheetData) {
  return (sheet.tables ?? []).flatMap(table => { const area = parseArea(table.ref); return area ? [{ table, area }] : []; });
}

// ---------- remove duplicates ----------
export type DuplicateOptions = { header: boolean; columns: number[]; matchCase: boolean };

/** Why the rows of an area cannot have their duplicates removed, or null. */
export function duplicatesProblem(doc: SheetDocument, sheetId: string, area: Area, options: DuplicateOptions, valueAt: ValueAt): string | null {
  const sheet = sheetById(doc, sheetId);
  if (!options.columns.length) return 'Choose at least one column to compare.';
  if (options.columns.some(column => column < area.left || column > area.right)) return `Each column to compare must be inside ${areaText(area)}.`;
  if ((area.bottom - area.top + 1) * (area.right - area.left + 1) > SORT_CELL_LIMIT) return `That is more than ${SORT_CELL_LIMIT.toLocaleString('en-US')} cells. Select a smaller area.`;
  const first = area.top + (options.header ? 1 : 0);
  if (area.bottom <= first) return options.header ? 'There is only one row under the header, so no row can repeat another.' : 'Select at least two rows.';
  const merge = mergedIn(sheet, area);
  if (merge) return `Removing rows cannot move merged cells. Unmerge ${merge} first, or choose cells without it.`;
  for (let r = first; r <= area.bottom; r++) {
    const line = lineOf(sheet, r);
    if (line?.hidden || line?.filtered) return `Row ${r + 1} is hidden${line.filtered ? ' by a filter' : ''}. Show all rows first, so you can see each row that is removed.`;
  }
  const spilled = spilledIn(sheet, area, valueAt);
  if (spilled) return `${spilled} shows a result that another cell's formula spills into it. Remove duplicates in the formula's own cells, or paste the results as values first.`;
  for (const { table, area: tableArea } of tablesOn(sheet)) {
    if (!overlaps(tableArea, area)) continue;
    if (!contains(tableArea, area)) return `The cells cross the table ${table.name}. Choose cells inside it, or outside it.`;
    if (area.left !== tableArea.left || area.right !== tableArea.right) return `Choose every column of the table ${table.name}: removing a row from some of its columns would split its rows.`;
  }
  return null;
}

/** The rows under the header that repeat an earlier row in the compared columns, as they show. */
export function repeatedRows(doc: SheetDocument, sheetId: string, area: Area, options: DuplicateOptions, valueAt: ValueAt): { rows: number; repeats: number[] } {
  const sheet = sheetById(doc, sheetId);
  const first = area.top + (options.header ? 1 : 0);
  const seen = new Set<string>();
  const repeats: number[] = [];
  for (let r = first; r <= area.bottom; r++) {
    const key = options.columns.map(column => {
      const text = shownText(doc, sheet, r, column, valueAt);
      return options.matchCase ? text : text.toLocaleLowerCase();
    }).join('\u0000');
    if (seen.has(key)) repeats.push(r);
    else seen.add(key);
  }
  return { rows: Math.max(0, area.bottom - first + 1), repeats };
}

/** Removes the repeated rows (the first of each stays). The patch is null when no row repeats. */
export function removeDuplicateRows(doc: SheetDocument, sheetId: string, area: Area, options: DuplicateOptions, valueAt: ValueAt): { patch: SheetPatch | null; removed: number; kept: number } {
  const problem = duplicatesProblem(doc, sheetId, area, options, valueAt);
  if (problem) throw new Error(problem);
  const sheet = sheetById(doc, sheetId);
  const { rows, repeats } = repeatedRows(doc, sheetId, area, options, valueAt);
  if (!repeats.length) return { patch: null, removed: 0, kept: rows };
  const drop = new Set(repeats);
  const first = area.top + (options.header ? 1 : 0);
  const keep: number[] = [];
  for (let r = first; r <= area.bottom; r++) if (!drop.has(r)) keep.push(r);

  // The last write to a cell decides, so a totals row moved up replaces the emptied row it lands on.
  const writes = new Map<string, { row: number; column: number; cell: SheetCell | undefined }>();
  const put = (row: number, column: number, cell: SheetCell | undefined) => writes.set(cellAddress(row, column), { row, column, cell });
  const moved = (from: number, to: number, column: number): SheetCell | undefined => {
    const cell = sheet.cells[cellAddress(from, column)];
    return cell && (cell.f !== undefined ? { ...cell, f: moveFormula(cell.f, to - from, 0) } : { ...cell });
  };
  keep.forEach((from, index) => {
    const to = first + index;
    if (from !== to) for (let c = area.left; c <= area.right; c++) put(to, c, moved(from, to, c));
  });
  const newBottom = first + keep.length - 1;
  for (let r = newBottom + 1; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) put(r, c, undefined);

  // A table shrinks by the rows removed; its totals row moves up under the last row kept.
  const own = tablesOn(sheet).find(item => contains(item.area, area));
  const patches: Array<SheetPatch | null> = [];
  if (own) {
    const totalsRow = own.table.totals ? own.area.bottom : null;
    if (totalsRow !== null) {
      const to = newBottom + 1;
      for (let c = own.area.left; c <= own.area.right; c++) { put(to, c, moved(totalsRow, to, c)); }
      for (let c = own.area.left; c <= own.area.right; c++) if (totalsRow !== to) put(totalsRow, c, undefined);
    }
    const bottom = newBottom + (totalsRow !== null ? 1 : 0);
    patches.push(writeCells(doc, sheetId, [...writes.values()], 'Remove duplicates'));
    const ref = `${cellAddress(own.area.top, own.area.left)}:${cellAddress(bottom, own.area.right)}`;
    patches.push(setSheetFields(doc, sheetId, { tables: (sheetById(doc, sheetId).tables ?? []).map(table => (table.name === own.table.name ? { ...table, ref } : table)) }, 'Remove duplicates'));
  } else patches.push(writeCells(doc, sheetId, [...writes.values()], 'Remove duplicates'));
  return { patch: combinePatches('Remove duplicates', patches), removed: repeats.length, kept: keep.length };
}

/** What a removal says when it is done, as both suites say it. */
export function duplicatesDoneText(removed: number, kept: number): string {
  if (!removed) return `No row repeats another; all ${kept.toLocaleString('en-US')} rows stay.`;
  return `${removed.toLocaleString('en-US')} repeated ${removed === 1 ? 'row was' : 'rows were'} removed; ${kept.toLocaleString('en-US')} ${kept === 1 ? 'row stays' : 'rows stay'}.`;
}

// ---------- split text to columns ----------
export type SplitSeparator = 'auto' | 'comma' | 'semicolon' | 'tab' | 'space' | 'other';
export type SplitOptions = {
  separator: SplitSeparator;
  /** The separator typed for "other": one or more characters. */
  other?: string;
  /** Two separators in a row make one break, not an empty part. */
  repeatedAsOne: boolean;
  /** A part in double quotes keeps the separators inside it ("" is one quote). */
  quotes: boolean;
  /** Each part stays text as written; otherwise it is read as if typed (numbers, dates, TRUE). */
  asText: boolean;
  dayFirst?: boolean;
};
export const SPLIT_MOST_PARTS = 100;
export const SEPARATOR_TEXT: Readonly<Record<Exclude<SplitSeparator, 'auto' | 'other'>, string>> = { comma: ',', semicolon: ';', tab: '\t', space: ' ' };
/** The separators "Detect" tries, in the order that wins a tie. */
const DETECT: ReadonlyArray<{ text: string; name: string }> = [
  { text: '\t', name: 'a tab' }, { text: ';', name: 'a semicolon' }, { text: ',', name: 'a comma' }, { text: '|', name: 'a bar (|)' }, { text: ' ', name: 'a space' },
];

/** One cell's text in parts. */
export function splitParts(text: string, separator: string, options: Pick<SplitOptions, 'repeatedAsOne' | 'quotes'>): string[] {
  if (!separator) return [text.trim()];
  const parts: string[] = [];
  let current = '', quoted = false, i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { current += '"'; i += 2; continue; }
        quoted = false; i += 1; continue;
      }
      current += ch; i += 1; continue;
    }
    // A quote opens a quoted part only at the part's start (after spaces).
    if (options.quotes && ch === '"' && current.trim() === '') { current = ''; quoted = true; i += 1; continue; }
    if (text.startsWith(separator, i)) {
      parts.push(current);
      current = '';
      i += separator.length;
      if (options.repeatedAsOne) while (text.startsWith(separator, i)) i += separator.length;
      continue;
    }
    current += ch; i += 1;
  }
  parts.push(current);
  return parts.map(part => part.trim());
}

/** The separator most cells hold, or null when none holds one that Detect tries. */
export function detectSeparator(texts: readonly string[]): { text: string; name: string } | null {
  let best: { text: string; name: string } | null = null, most = 0;
  for (const candidate of DETECT) {
    const count = texts.reduce((sum, text) => sum + (text.includes(candidate.text) ? 1 : 0), 0);
    if (count > most) { best = candidate; most = count; }
  }
  return best;
}

export type SplitPlan = {
  separator: string;
  /** How the dialog names it: "a comma", "“ - ”". */
  separatorName: string;
  /** Each row with text, and its parts. */
  rows: Array<{ row: number; parts: string[] }>;
  /** The most parts in one cell: the columns written, the first being the column itself. */
  width: number;
  /** Cells left as they are: formulas, and cells that hold a number, a date or TRUE/FALSE. */
  skipped: { formulas: number; values: number };
  /** Cells to the right that hold something and will be replaced; how many of them are in hidden rows. */
  replaced: number;
  replacedHidden: number;
  /** The first rows' parts, for the preview. */
  preview: Array<{ row: number; parts: string[] }>;
};

/** What splitting a column's cells does. Throws a reason the dialog shows when it cannot be done. */
export function splitPlan(doc: SheetDocument, sheetId: string, area: Area, options: SplitOptions, valueAt: ValueAt): SplitPlan {
  const sheet = sheetById(doc, sheetId);
  if (area.left !== area.right) throw new Error('Select cells in one column to split.');
  if (area.bottom - area.top + 1 > SORT_CELL_LIMIT / 10) throw new Error(`That is more than ${(SORT_CELL_LIMIT / 10).toLocaleString('en-US')} rows. Select fewer cells.`);
  const column = area.left;
  const texts: Array<{ row: number; text: string }> = [];
  const skipped = { formulas: 0, values: 0 };
  for (let r = area.top; r <= area.bottom; r++) {
    const cell = sheet.cells[cellAddress(r, column)];
    if (cell?.f !== undefined) { skipped.formulas += 1; continue; }
    const value = valueAt(r, column);
    if (isEmpty(value)) continue;
    if (typeof value !== 'string') { skipped.values += 1; continue; }
    texts.push({ row: r, text: value });
  }
  if (!texts.length) throw new Error(skipped.formulas || skipped.values ? 'These cells hold no text to split: formulas and numbers are left as they are.' : 'These cells are empty. Select cells with text to split.');

  let separator: string, separatorName: string;
  if (options.separator === 'auto') {
    const found = detectSeparator(texts.map(item => item.text));
    if (!found) throw new Error('No tab, semicolon, comma, bar or space was found in these cells. Choose the separator.');
    separator = found.text; separatorName = found.name;
  } else if (options.separator === 'other') {
    separator = options.other ?? '';
    if (!separator) throw new Error('Type the separator.');
    separatorName = `“${separator}”`;
  } else {
    separator = SEPARATOR_TEXT[options.separator];
    separatorName = `a ${options.separator}`;
  }
  const rows = texts.map(item => ({ row: item.row, parts: splitParts(item.text, separator, options) }));
  const width = rows.reduce((most, item) => Math.max(most, item.parts.length), 0);
  if (width <= 1) throw new Error(`No cell holds ${separatorName} to split at. Choose another separator.`);
  if (width > SPLIT_MOST_PARTS) throw new Error(`A cell splits into ${width.toLocaleString('en-US')} parts; the most is ${SPLIT_MOST_PARTS}. Choose another separator.`);
  if (column + width - 1 >= MAX_COLUMNS) throw new Error('The parts would go past the last column of the sheet.');

  const target: Area = { top: area.top, bottom: area.bottom, left: column, right: column + width - 1 };
  const merge = mergedIn(sheet, target);
  if (merge) throw new Error(`Splitting cannot write into merged cells. Unmerge ${merge} first.`);
  const home = tablesOn(sheet).find(item => contains(item.area, { ...area, left: column, right: column }));
  if (home && target.right > home.area.right) {
    throw new Error(`The parts need columns ${columnName(column)} to ${columnName(target.right)}, past the end of the table ${home.table.name}. Add columns to the table first, or split cells outside it.`);
  }
  if (!home) {
    const crossed = tablesOn(sheet).find(item => overlaps(item.area, target));
    if (crossed) throw new Error(`The parts would be written into the table ${crossed.table.name}. Insert empty columns first, or move the table.`);
  }
  let replaced = 0, replacedHidden = 0;
  for (const { row } of rows) {
    const line = lineOf(sheet, row);
    for (let c = column + 1; c <= target.right; c++) {
      const cell = sheet.cells[cellAddress(row, c)];
      if ((cell && (cell.f !== undefined || !isEmpty(cell.v))) || (!cell && !isEmpty(valueAt(row, c)))) {
        replaced += 1;
        if (line?.hidden || line?.filtered) replacedHidden += 1;
      }
    }
  }
  return { separator, separatorName, rows, width, skipped, replaced, replacedHidden, preview: rows.slice(0, 5) };
}

/** Splits the column's text into the next columns. */
export function splitText(doc: SheetDocument, sheetId: string, area: Area, options: SplitOptions, valueAt: ValueAt): { patch: SheetPatch | null; plan: SplitPlan } {
  const plan = splitPlan(doc, sheetId, area, options, valueAt);
  const sheet = sheetById(doc, sheetId);
  const column = area.left;
  const writes: Array<{ row: number; column: number; cell: SheetCell | undefined }> = [];
  for (const { row, parts } of plan.rows) {
    for (let index = 0; index < plan.width; index++) {
      const part = parts[index] ?? '';
      const at = column + index;
      const current = sheet.cells[cellAddress(row, at)];
      let cell: SheetCell | undefined;
      if (options.asText) {
        cell = { ...(current?.s ? { s: current.s } : {}), ...(current?.link ? { link: current.link } : {}), ...(current?.note ? { note: current.note } : {}), ...(part ? { v: part } : {}) };
        if (!Object.keys(cell).length) cell = undefined;
      } else cell = typedCell(doc, sheet, row, at, part, { dayFirst: options.dayFirst, formulas: false });
      writes.push({ row, column: at, cell });
    }
  }
  return { patch: writeCells(doc, sheetId, writes, 'Split text to columns'), plan };
}

// ---------- trim spaces ----------
/** A text with spaces at the ends of each line removed and runs of spaces inside made one. */
export function trimmedText(text: string): string {
  return text.split('\n').map(line => line.replace(/[ \t ]+/g, ' ').trim()).join('\n').trim();
}

/** Trims the text constants in the areas (formulas are left alone). How many cells changed. */
export function trimSpaces(doc: SheetDocument, sheetId: string, areas: readonly Area[]): { patch: SheetPatch | null; changed: number } {
  const sheet = sheetById(doc, sheetId);
  const writes: Array<{ row: number; column: number; cell: SheetCell | undefined }> = [];
  for (const [address, cell] of Object.entries(sheet.cells)) {
    if (cell.f !== undefined || typeof cell.v !== 'string') continue;
    const at = parseArea(address);
    if (!at || !areas.some(area => contains(area, at))) continue;
    const next = trimmedText(cell.v);
    if (next === cell.v) continue;
    const { v: _v, ...rest } = cell;
    writes.push({ row: at.top, column: at.left, cell: next ? { ...rest, v: next } : (Object.keys(rest).length ? rest : undefined) });
  }
  return { patch: writeCells(doc, sheetId, writes, 'Trim spaces'), changed: writes.length };
}
