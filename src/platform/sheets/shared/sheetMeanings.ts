import { meaningText, type ColumnMeaning } from '../../datasets/shared/datasetMeanings';
import { suggestColumns, type RawCell } from '../../datasets/shared/datasetTable';
import { DATASET_LIMITS } from '../../datasets/shared/datasetVocabulary';
import { isDateFormat } from './format';
import { cellAddress, parseArea, type SheetData, type SheetDocument, type SheetTable, type StoredScalar } from './sheetDocument';
import type { ValueAt } from './sheetData';
import { setSheetFields, sheetById, type SheetPatch } from './sheetOps';

/** What each column of a Sheet table means to the other features (F-407 C1d-2, plan section 12): Number, Category,
 * Time, Place, Thing, Note. The app suggests a meaning from the column's name and values with the same suggester the
 * live datasets use; the person confirms or changes it. Only a confirmed meaning is kept in the table (in its field,
 * by column name), so a suggestion follows the data as it changes and never passes for a choice. */

/** Rows read to suggest meanings: enough to see what a column holds, bounded so a large table stays instant. */
export const MEANING_SAMPLE_ROWS = 2_000;

export type TableColumnMeaning = {
  /** The column's name in the table. */
  name: string;
  /** Its column on the sheet. */
  column: number;
  meaning: ColumnMeaning;
  /** Chosen or confirmed by the person (kept in the table); otherwise the app's suggestion. */
  confirmed: boolean;
};

const isStoredError = (value: StoredScalar | undefined): boolean => typeof value === 'object' && value !== null && 'e' in value;

/** A cell as the suggester reads it: a number shown as a date is a date (a serial number); an error is missing. */
function rawCell(doc: SheetDocument, sheet: SheetData, row: number, column: number, valueAt: ValueAt): RawCell {
  const value = valueAt(row, column);
  if (value === undefined || value === null || isStoredError(value)) return null;
  if (typeof value === 'number') {
    const style = sheet.cells[cellAddress(row, column)]?.s;
    const code = style ? doc.styles[style]?.numFmt : undefined;
    if (code && isDateFormat(code)) return { serial: value };
  }
  return value as RawCell;
}

/** A meaning without the fields it does not use. */
export function cleanMeaning(meaning: ColumnMeaning): ColumnMeaning {
  return {
    role: meaning.role,
    ...(meaning.role === 'measure' && meaning.unit?.trim() ? { unit: meaning.unit.trim() } : {}),
    ...(meaning.role === 'measure' && meaning.direction && meaning.direction !== 'neutral' ? { direction: meaning.direction } : {}),
    ...(meaning.role === 'place' && meaning.place ? { place: meaning.place } : {}),
    ...(meaning.role === 'entity' && meaning.entity ? { entity: meaning.entity } : {}),
  };
}
export const sameColumnMeaning = (a: ColumnMeaning, b: ColumnMeaning) => JSON.stringify(cleanMeaning(a)) === JSON.stringify(cleanMeaning(b));

/** Each column of a table with its meaning: the kept one, or the app's suggestion from the first rows. */
export function tableMeanings(doc: SheetDocument, sheet: SheetData, table: SheetTable, valueAt: ValueAt): TableColumnMeaning[] {
  const area = parseArea(table.ref);
  if (!area) return [];
  const kept = (name: string) => table.fields?.[name.toLowerCase()]?.meaning;
  const unconfirmed = table.columns.some(name => !kept(name));
  let suggested: ColumnMeaning[] = [];
  if (unconfirmed) {
    // The suggester reads at most a dataset's number of columns; columns past that are suggested as not used.
    const width = Math.min(table.columns.length, DATASET_LIMITS.columns);
    const top = area.top + (table.header ? 1 : 0), bottom = Math.min(area.bottom - (table.totals ? 1 : 0), top + MEANING_SAMPLE_ROWS - 1);
    const rows: RawCell[][] = [];
    for (let row = top; row <= bottom; row++) {
      const line: RawCell[] = [];
      for (let offset = 0; offset < width; offset++) line.push(rawCell(doc, sheet, row, area.left + offset, valueAt));
      rows.push(line);
    }
    suggested = suggestColumns({ headers: table.columns.slice(0, width), rows }).map(column => cleanMeaning(column));
  }
  return table.columns.map((name, offset) => {
    const own = kept(name);
    return { name, column: area.left + offset, meaning: own ? cleanMeaning(own) : suggested[offset] ?? { role: 'none' }, confirmed: Boolean(own) };
  });
}

/** Keeps (or, with null, forgets) the meanings of some columns of a table, by column name, as one step to undo. */
export function setTableMeanings(doc: SheetDocument, sheetId: string, tableName: string, meanings: Readonly<Record<string, ColumnMeaning | null>>, label: string): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const lower = tableName.toLowerCase();
  const table = sheet.tables?.find(item => item.name.toLowerCase() === lower);
  if (!table) throw new Error(`There is no table called “${tableName}” on this sheet.`);
  const names = new Set(table.columns.map(name => name.toLowerCase()));
  const fields: NonNullable<SheetTable['fields']> = { ...table.fields };
  let changed = false;
  for (const [name, meaning] of Object.entries(meanings)) {
    const key = name.toLowerCase();
    if (!names.has(key)) throw new Error(`The table ${table.name} has no column called “${name}”.`);
    const { filter, meaning: before, ...rest } = fields[key] ?? {};
    const next = meaning ? cleanMeaning(meaning) : undefined;
    if (JSON.stringify(before) === JSON.stringify(next)) continue;
    changed = true;
    // Always filter, then meaning (as setTableFilter writes a field).
    const field = { ...(filter ? { filter } : {}), ...(next ? { meaning: next } : {}), ...rest };
    if (Object.keys(field).length) fields[key] = field; else delete fields[key];
  }
  if (!changed) return null;
  const { fields: _fields, ...base } = table;
  const next: SheetTable = Object.keys(fields).length ? { ...base, fields } : base;
  return setSheetFields(doc, sheetId, { tables: (sheet.tables ?? []).map(item => (item === table ? next : item)) }, label);
}

/** A meaning in words, as a hover note says it: "a number (count)", "a place (port or location code)". */
export function meaningSentence(meaning: ColumnMeaning): string {
  if (meaning.role === 'none') return 'not used by the other features';
  const text = meaningText(meaning);
  const [head, ...rest] = text.split(' · ');
  const lead = head.toLowerCase();
  const article = /^[aeiou]/.test(lead) ? 'an' : 'a';
  const kind = meaning.role === 'place' ? `a place (${lead})` : meaning.role === 'time' ? 'the time of each row' : `${article} ${lead}`;
  return rest.length ? `${kind} (${rest.join(', ')})` : kind;
}
