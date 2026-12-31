import type { ColumnEdit, DatasetColumn } from '../../datasets/shared/datasetContract';
import { applyMeaning, meaningOf } from '../../datasets/shared/datasetMeanings';
import { keyText, serialToIso, suggestColumns, suggestKeys, typeTable, type KeyCandidate } from '../../datasets/shared/datasetTable';
import { DATASET_LIMITS } from '../../datasets/shared/datasetVocabulary';
import { formatSections, hasCalendarDate, isDateFormat } from './format';
import { cellAddress, parseArea, type SheetData, type SheetDocument, type SheetTable } from './sheetDocument';
import { shownText, type ValueAt } from './sheetData';
import type { TableColumnMeaning } from './sheetMeanings';

/**
 * A Sheet table as the rows of a live dataset (F-407 C1d-2b, plan section 12). The table is the source: each save of the
 * sheet sends its rows, as they are shown, as one JSON file (a list of rows, the column names first) that the dataset
 * reader reads like any upload. One translation serves the preview and every version:
 *  - a formula sends its result; a cell that shows an error is sent blank, and counted;
 *  - a number shown as a date is sent as an ISO date (yyyy-mm-dd), or as an ISO instant when its format shows a time;
 *    a number shown only as a time of day or an elapsed time is sent as the text shown;
 *  - a number shown as a percentage is sent as the percentage (25 for 25 %), as a workbook upload reads it;
 *  - the header row and the totals row are not rows; a row with every cell blank is left out;
 *  - the meanings kept with the table are the dataset's meanings (confirmed); the other columns go with the app's
 *    suggestion, which never overrides a meaning chosen elsewhere.
 */

export type TableCell = string | number | boolean | null;
export type TableRows = {
  headers: string[];
  rows: TableCell[][];
  /** Cells that show an error (sent blank). */
  errors: number;
  /** Rows left out because every cell in them is blank. */
  blankRows: number;
  /** Per column: its filled cells are shown as percentages (the column's unit is then %). */
  percent: boolean[];
};

type CellKind = 'plain' | 'date' | 'instant' | 'shown' | 'percent';
const kindOf = (code: string | undefined): CellKind => {
  if (!code) return 'plain';
  if (isDateFormat(code)) {
    if (!hasCalendarDate(code)) return 'shown';
    const timed = formatSections(code).some(section => section.tokens.some(token => (token.kind === 'date' && /^[hs]/i.test(token.part)) || token.kind === 'ampm'));
    return timed ? 'instant' : 'date';
  }
  return formatSections(code)[0]?.tokens.some(token => token.kind === 'percent') ? 'percent' : 'plain';
};

/** Cells read between pauses when the rows are read in steps (a large table must not hold the window). */
const STEP_CELLS = 25_000;

/** The table's rows as they are shown, or why they cannot be sent (too large, an area that cannot be read). */
export function tableRows(doc: SheetDocument, sheet: SheetData, table: SheetTable, valueAt: ValueAt): TableRows | { problem: string } {
  const steps = readRows(doc, sheet, table, valueAt);
  for (;;) { const step = steps.next(); if (step.done) return step.value; }
}

/** The same, reading a large table in steps with a pause between them. Null when `stale()` says the sheet changed
 * while it was read (the rows would mix two versions of it). */
export async function tableRowsInSteps(doc: SheetDocument, sheet: SheetData, table: SheetTable, valueAt: ValueAt, options: { stale(): boolean; pause?(): Promise<void> }): Promise<TableRows | { problem: string } | null> {
  const pause = options.pause ?? (() => new Promise<void>(resolve => { setTimeout(resolve, 0); }));
  const steps = readRows(doc, sheet, table, valueAt);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    await pause();
    if (options.stale()) return null;
  }
}

function* readRows(doc: SheetDocument, sheet: SheetData, table: SheetTable, valueAt: ValueAt): Generator<void, TableRows | { problem: string }> {
  const area = parseArea(table.ref);
  if (!area) return { problem: `The area of the table ${table.name} cannot be read.` };
  const width = table.columns.length;
  if (width > DATASET_LIMITS.columns) return { problem: `The table has ${width.toLocaleString('en-US')} columns; a live dataset holds at most ${DATASET_LIMITS.columns.toLocaleString('en-US')}.` };
  const top = area.top + (table.header ? 1 : 0), bottom = area.bottom - (table.totals ? 1 : 0);
  const count = Math.max(0, bottom - top + 1);
  if (count > DATASET_LIMITS.rows) return { problem: `The table has ${count.toLocaleString('en-US')} rows; a live dataset holds at most ${DATASET_LIMITS.rows.toLocaleString('en-US')}.` };
  if (count * width > DATASET_LIMITS.cells) return { problem: `The table has ${(count * width).toLocaleString('en-US')} cells; a live dataset holds at most ${DATASET_LIMITS.cells.toLocaleString('en-US')} in one version.` };
  const kinds = new Map<number, CellKind>();
  const filled = new Array<number>(width).fill(0), percent = new Array<number>(width).fill(0);
  const rows: TableCell[][] = [];
  let errors = 0, blankRows = 0, read = 0;
  for (let row = top; row <= bottom; row++) {
    const line: TableCell[] = new Array(width);
    let any = false;
    for (let offset = 0; offset < width; offset++) {
      const column = area.left + offset;
      const value = valueAt(row, column);
      let cell: TableCell = null;
      if (value !== undefined && value !== null && value !== '') {
        if (typeof value === 'object') errors++;
        else if (typeof value === 'number') {
          const style = sheet.cells[cellAddress(row, column)]?.s ?? 0;
          let kind = kinds.get(style);
          if (kind === undefined) { kind = kindOf(style ? doc.styles[style]?.numFmt : undefined); kinds.set(style, kind); }
          if (kind === 'date') cell = serialToIso(Math.floor(value)) ?? value;
          else if (kind === 'instant') { const iso = serialToIso(value); cell = iso ? (iso.length === 10 ? `${iso}T00:00:00Z` : iso) : value; }
          else if (kind === 'shown') cell = shownText(doc, sheet, row, column, valueAt);
          else if (kind === 'percent') { cell = Number((value * 100).toPrecision(15)); percent[offset]++; }
          else cell = value;
        } else cell = value;
      }
      if (cell !== null) { any = true; filled[offset]++; }
      line[offset] = cell;
    }
    if (any) rows.push(line); else blankRows++;
    read += width;
    if (read >= STEP_CELLS) { read = 0; yield; }
  }
  return { headers: [...table.columns], rows, errors, blankRows, percent: filled.map((n, offset) => n > 0 && percent[offset] / n >= 0.95) };
}

/** The file a version sends: the column names, then each row. The same rows always give the same bytes. */
export const tableRowsJson = (rows: TableRows) => JSON.stringify([rows.headers, ...rows.rows]);

/** What a column of the dataset is, from the meaning shown for it in the table (kept, or the app's suggestion). */
function columnWith(column: DatasetColumn, own: TableColumnMeaning, percent: boolean): DatasetColumn {
  const meaning = own.meaning;
  const next = applyMeaning(column, meaningOf(meaning));
  delete next.unit; delete next.direction;
  if (next.role === 'measure') {
    const unit = meaning.unit ?? (percent ? '%' : undefined);
    if (unit) next.unit = unit;
    if (meaning.direction && meaning.direction !== 'neutral') next.direction = meaning.direction;
  }
  if (next.role === 'latitude' || next.role === 'longitude') next.unit = 'deg';
  return { ...next, confirmed: own.confirmed };
}

/** The dataset's columns: names and types from the rows (as the dataset reader sees them), meanings from the table. */
export function tableDatasetColumns(rows: TableRows, meanings: readonly TableColumnMeaning[]): DatasetColumn[] {
  return suggestColumns({ headers: rows.headers, rows: rows.rows }).map((column, index) => (meanings[index] ? columnWith(column, meanings[index], rows.percent[index]) : column));
}

/** Keys that identify every row (single columns first, then a thing or place with a time), as the dataset suggests them. */
export const tableDatasetKeys = (rows: TableRows, columns: readonly DatasetColumn[]): KeyCandidate[] => suggestKeys(columns, { headers: rows.headers, rows: rows.rows });

/** How well a chosen key identifies the rows: rows with a different key, rows that share one, rows with it blank. */
export function measureKey(rows: TableRows, columns: readonly DatasetColumn[], key: readonly string[]): KeyCandidate {
  const typed = typeTable({ headers: rows.headers, rows: rows.rows }, columns, []);
  const counts = new Map<string, number>();
  let blank = 0;
  for (const row of typed.rows) {
    const text = keyText(row.values, key);
    if (text === null) blank++; else counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  let repeated = 0, unique = 0;
  for (const n of counts.values()) { if (n > 1) repeated += n; else unique++; }
  return { columns: [...key], unique, blank, repeated, rows: typed.rows.length };
}

/** A column that can identify a row (a key column): not a number to measure, a note or half of a point. */
export const canIdentify = (column: Pick<DatasetColumn, 'role'>) => !['measure', 'note', 'latitude', 'longitude'].includes(column.role);

/** Whether the table can be a live dataset now, or what it needs first; `fix` names the control that gives it. */
export function tableDatasetReadiness(rows: TableRows | { problem: string }, columns: readonly DatasetColumn[]): { ready: true } | { ready: false; reason: string; fix?: 'meanings' } {
  if ('problem' in rows) return { ready: false, reason: rows.problem };
  if (!rows.rows.length) return { ready: false, reason: 'The table has no rows yet. Add at least one row.' };
  if (!columns.some(canIdentify)) return { ready: false, reason: 'Needs a column that identifies each row: every column is a number or a note.', fix: 'meanings' };
  return { ready: true };
}

/** The meaning edits that bring the dataset's columns in line with the meanings kept with the table (by column name).
 * Only a kept meaning is sent: a suggestion in the sheet never replaces a meaning chosen in Analytics. */
export function meaningEdits(columns: readonly DatasetColumn[], meanings: readonly TableColumnMeaning[], percent: readonly boolean[] = []): ColumnEdit[] {
  const edits: ColumnEdit[] = [];
  meanings.forEach((own, index) => {
    if (!own.confirmed) return;
    const column = columns.find(entry => entry.missingSince === undefined && entry.name.toLowerCase() === own.name.toLowerCase());
    if (!column) return;
    const next = columnWith(column, own, Boolean(percent[index]));
    const same = (field: keyof DatasetColumn) => JSON.stringify(column[field] ?? null) === JSON.stringify(next[field] ?? null);
    if (column.confirmed && (['role', 'type', 'unit', 'direction', 'place', 'entity'] as const).every(same)) return;
    edits.push({
      id: column.id, role: next.role, type: next.type, confirmed: true,
      unit: next.unit ?? null, direction: next.direction ?? null, place: next.place ?? null, entity: next.entity ?? null,
    });
  });
  return edits;
}

