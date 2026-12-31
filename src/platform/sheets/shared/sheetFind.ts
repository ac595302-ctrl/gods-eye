import { MAX_COLUMNS } from './formula/values';
import { editText } from './sheetDisplay';
import { cellAddress, parseAddress, type SheetDocument, type SheetData } from './sheetDocument';
import { shownText, type ValueAt } from './sheetData';
import type { Area } from './sheetGeometry';
import { combinePatches, enterText, lineStyle, sheetById, type SheetPatch } from './sheetOps';

/** Find and replace (F-407 C1c-3). A search reads what each cell shows ("$1,234.50", "12 Mar 2026"); with formulas
 * ticked, a formula cell is read by its formula instead ("=SUM(B2:B9)"). Matches go row by row, left to right, sheet by
 * sheet. Rows and columns that are hidden (by hand or by the filter), and hidden sheets, are counted but not visited, so
 * the search never stops on a cell nobody can see. A replacement rewrites what is written in the cell, as typing it would: a value that
 * only the number format shows, or a formula's result, cannot be replaced, and the counts say so. */

export type FindOptions = {
  text: string;
  matchCase?: boolean;
  /** The whole of what the cell shows (or its whole formula) must match. */
  wholeCell?: boolean;
  /** Formula cells are read by their formula ("=" included), not by their result. */
  formulas?: boolean;
  /** The text is a regular expression; a replacement may use $1 for its groups. */
  regex?: boolean;
};
export type FindScope = { sheets: string[]; areas?: Area[] };
export type FindHit = { sheetId: string; row: number; column: number };
export type FindResult = { hits: FindHit[]; hidden: number; more: boolean };
/** At most this many matches are listed; the count then says "more than". Enough to step through, bounded in memory. */
export const FIND_HIT_LIMIT = 10_000;

export type Matcher = { test(text: string): boolean; replace(text: string, replacement: string): string };

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The test for one search, or what is wrong with it. */
export function findMatcher(options: FindOptions): Matcher | { problem: string } {
  if (!options.text) return { problem: 'Type what to find.' };
  let source = escapeRegex(options.text);
  // A typed expression is read without the strict Unicode mode, so the escapes people write elsewhere (\-, \/) work.
  const unicode = options.regex ? '' : 'u';
  if (options.regex) {
    try { new RegExp(options.text); } catch { return { problem: 'This is not a regular expression the search can read. Untick Regular expression to find the text as typed.' }; }
    if (new RegExp(options.text).test('')) return { problem: 'This expression also matches empty text. Make it match at least one character.' };
    source = options.text;
  }
  const flags = `${unicode}${options.matchCase ? '' : 'i'}`;
  const whole = options.wholeCell ? new RegExp(`^(?:${source})$`, flags) : null;
  const any = new RegExp(source, `${flags}g`);
  return {
    test: text => { any.lastIndex = 0; return (whole ?? any).test(text); },
    replace: (text, replacement) => {
      any.lastIndex = 0;
      // A typed replacement is kept as typed; only a regular expression reads $1 and $&.
      return options.regex ? text.replace(whole ?? any, replacement) : text.replace(whole ?? any, () => replacement);
    },
  };
}

const lineHidden = (sheet: SheetData, axis: 'rows' | 'columns', index: number) => {
  const line = sheet[axis]?.[String(index)];
  return Boolean(line?.hidden || line?.filtered);
};

/** The text a search reads in a cell: its formula when formulas are ticked and it has one, else what it shows. */
export function searchedText(doc: SheetDocument, sheet: SheetData, row: number, column: number, valueAt: ValueAt, formulas: boolean): string {
  const cell = sheet.cells[cellAddress(row, column)];
  if (formulas && cell?.f !== undefined) return `=${cell.f}`;
  return shownText(doc, sheet, row, column, valueAt);
}

/** Every match in the scope, in order, at most limit (then more is true). placesOf gives places that show a value
 * without holding a cell (a spilled result), as row * MAX_COLUMNS + column. */
export function findCells(
  doc: SheetDocument, options: FindOptions, scope: FindScope,
  valueFor: (sheetId: string) => ValueAt, placesOf: (sheetId: string) => Iterable<number> = () => [], limit = FIND_HIT_LIMIT,
): FindResult | { problem: string } {
  const matcher = findMatcher(options);
  if ('problem' in matcher) return matcher;
  const hits: FindHit[] = [];
  let hidden = 0, more = false;
  for (const sheetId of scope.sheets) {
    const sheet = doc.sheets.find(item => item.id === sheetId);
    if (!sheet) continue;
    const valueAt = valueFor(sheetId);
    // A hidden sheet's matches are counted with the hidden ones: the search never opens a sheet the workbook hides.
    const sheetHidden = Boolean(sheet.state);
    const keys = new Set<number>(placesOf(sheetId));
    for (const address of Object.keys(sheet.cells)) {
      const at = parseAddress(address);
      if (at) keys.add(at.row * MAX_COLUMNS + at.column);
    }
    const ordered = [...keys].sort((a, b) => a - b);
    for (const key of ordered) {
      const row = Math.floor(key / MAX_COLUMNS), column = key % MAX_COLUMNS;
      if (scope.areas && !scope.areas.some(area => row >= area.top && row <= area.bottom && column >= area.left && column <= area.right)) continue;
      const text = searchedText(doc, sheet, row, column, valueAt, Boolean(options.formulas));
      if (!text || !matcher.test(text)) continue;
      if (sheetHidden || lineHidden(sheet, 'rows', row) || lineHidden(sheet, 'columns', column)) { hidden++; continue; }
      if (hits.length >= limit) { more = true; continue; }
      hits.push({ sheetId, row, column });
    }
  }
  return { hits, hidden, more };
}

/** The place of the next match after (or before) a cell, going round to the start (or end). */
export function nextHit(hits: FindHit[], sheetOrder: string[], from: FindHit, backwards = false): number {
  if (!hits.length) return -1;
  const rank = (hit: FindHit) => [sheetOrder.indexOf(hit.sheetId), hit.row, hit.column];
  const compare = (a: FindHit, b: FindHit) => {
    const [x, y] = [rank(a), rank(b)];
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  };
  if (backwards) {
    for (let i = hits.length - 1; i >= 0; i--) if (compare(hits[i], from) < 0) return i;
    return hits.length - 1;
  }
  for (let i = 0; i < hits.length; i++) if (compare(hits[i], from) > 0) return i;
  return 0;
}

export type ReplaceOutcome = {
  patch: SheetPatch | null;
  /** Cells changed. */
  changed: number;
  /** Matches in a formula's result (formulas not ticked), or in a spilled result: the formula would have to change. */
  results: number;
  /** Matches that only the number format shows ("$" or "," added by the format): nothing written to replace. */
  formatted: number;
  /** Formulas that would not read after the change: left as they were. */
  broken: number;
};

/** Replaces the matches in the given cells, as typing the new text would; one undo step. check reads a formula
 * (without "=") and gives the text to write or a problem, as writing it in the cell would. */
export function replaceCells(
  doc: SheetDocument, hits: FindHit[], options: FindOptions, replacement: string,
  check: (formula: string) => string | { problem: string }, typing: { dayFirst?: boolean } = {},
): ReplaceOutcome | { problem: string } {
  const matcher = findMatcher(options);
  if ('problem' in matcher) return matcher;
  const outcome: ReplaceOutcome = { patch: null, changed: 0, results: 0, formatted: 0, broken: 0 };
  const bySheet = new Map<string, Array<{ row: number; column: number; raw: string }>>();
  for (const hit of hits) {
    const sheet = sheetById(doc, hit.sheetId);
    const cell = sheet.cells[cellAddress(hit.row, hit.column)];
    if (!cell || (cell.f !== undefined && !options.formulas)) { outcome.results++; continue; }
    const written = editText(cell, doc.styles[cell.s ?? lineStyle(sheet, hit.row, hit.column) ?? 0]);
    if (!matcher.test(written)) { outcome.formatted++; continue; }
    let raw = matcher.replace(written, replacement);
    if (raw === written) continue;
    if (raw.startsWith('=') && raw.length > 1) {
      const checked = check(raw.slice(1));
      if (typeof checked === 'object') { outcome.broken++; continue; }
      raw = `=${checked}`;
    }
    const list = bySheet.get(hit.sheetId) ?? [];
    list.push({ row: hit.row, column: hit.column, raw });
    bySheet.set(hit.sheetId, list);
    outcome.changed++;
  }
  const patches = [...bySheet].map(([sheetId, entries]) => enterText(doc, sheetId, entries, typing));
  outcome.patch = combinePatches(outcome.changed === 1 ? 'Replace' : `Replace ${outcome.changed.toLocaleString('en-US')} cells`, patches);
  return outcome;
}

const several = (count: number, one: string, many: string) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
/** What a replacement did, in words: how many cells changed and why the other matches did not. */
export function replaceReport(outcome: Omit<ReplaceOutcome, 'patch'>, hidden = 0): string {
  const parts: string[] = [];
  parts.push(outcome.changed ? `Replaced ${several(outcome.changed, 'cell', 'cells')}.` : 'Nothing was replaced.');
  if (outcome.results) parts.push(`${several(outcome.results, 'match is', 'matches are')} in a formula’s result: tick Search in formulas to change the formula instead.`);
  if (outcome.formatted) parts.push(`${several(outcome.formatted, 'match comes', 'matches come')} only from how a number is shown (its format), so there was nothing written to replace.`);
  if (outcome.broken) parts.push(`${several(outcome.broken, 'formula', 'formulas')} would not work after the change and ${outcome.broken === 1 ? 'was' : 'were'} left as before.`);
  if (hidden) parts.push(`${several(hidden, 'match', 'matches')} in hidden rows, columns or sheets ${hidden === 1 ? 'was' : 'were'} left as before.`);
  return parts.join(' ');
}
