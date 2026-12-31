import {
  DATASET_LIMITS,
  type DatasetCell, type DatasetCheck, type DatasetCheckResult, type DatasetColumn, type DatasetDiff, type DatasetPreview, type DatasetProfile, type DatasetRead,
  type DatasetRowChange, type DatasetTransaction, type SchemaChange,
} from '../shared/datasetContract';
import {
  holdReasons, inferColumnType, matchHeaders, nextColumnId, planRows, rowFromText, runChecks, serialToIso, suggestColumns, suggestKeys,
  typeTable, type RawCell,
} from '../shared/datasetTable';
import { readDatasetFile } from './datasetReader';

/**
 * The work of one live-dataset revision, without the database (F-407 Phase A): read the file, match its headers to the
 * dataset's stable columns, type every cell, compare with the current rows by key, run the checks and decide whether
 * the revision can be accepted or must be held. The dataset worker runs this; tests call it directly.
 */

export type IngestInput = {
  bytes: Buffer;
  name: string;
  read: DatasetRead;
  columns: DatasetColumn[];
  key: string[];
  renames: Record<string, string>;
  transaction: DatasetTransaction;
  checks: DatasetCheck[];
  /** Column IDs a consumer or a check uses; a change to one is held. */
  bound: string[];
  previousRows: number;
  nextRevision: number;
  now: number;
};
export type CurrentRow = { id: number; key: string; text: string };

export type IngestPlan = {
  sheets: string[];
  sheet?: string;
  notes: string[];
  /** Columns after this revision: new headers become new columns (suggested meanings, unconfirmed); missing ones are
   * marked `missingSince`; a mapped rename takes its new header. */
  columns: DatasetColumn[];
  changes: SchemaChange[];
  records: number;
  acceptedRows: number;
  misfits: Record<string, number>;
  diff: DatasetDiff;
  checks: DatasetCheckResult[];
  heldReasons: string[];
  close: number[];
  open: Array<{ key: string; text: string }>;
  examples: DatasetRowChange[];
  profile: DatasetProfile;
};

const DISTINCT_CAP = 10_000;
/** Filled counts, ranges of numbers and dates, and distinct counts of names and places, for the Memory record and the
 * dataset view. One pass over the typed rows. */
export function profileRows(rows: Iterable<{ values: Record<string, DatasetCell> }>, columns: readonly DatasetColumn[]): DatasetProfile {
  const profile: DatasetProfile = {};
  const sets = new Map<string, Set<string>>();
  for (const column of columns) {
    profile[column.id] = { filled: 0 };
    if (column.role === 'entity' || column.role === 'place' || column.role === 'dimension') sets.set(column.id, new Set());
  }
  for (const row of rows) {
    for (const column of columns) {
      const value = row.values[column.id];
      if (value === null || value === undefined || value === '') continue;
      const entry = profile[column.id];
      entry.filled++;
      if (typeof value === 'number' || column.type === 'date' || column.type === 'datetime') {
        if (entry.min === undefined || value < entry.min) entry.min = value as number | string;
        if (entry.max === undefined || value > entry.max) entry.max = value as number | string;
      }
      const set = sets.get(column.id);
      if (set) { if (set.size < DISTINCT_CAP) set.add(String(value)); else if (!set.has(String(value))) entry.distinctCapped = true; }
    }
  }
  for (const [id, set] of sets) profile[id].distinct = set.size;
  return profile;
}

export async function previewFile(bytes: Buffer, name: string, read: Partial<DatasetRead>, sha256: string, key?: string[]): Promise<DatasetPreview> {
  const result = await readDatasetFile(bytes, name, read);
  const columns = suggestColumns(result.table);
  const keys = suggestKeys(columns, result.table);
  if (key?.length) {
    const typed = typeTable(result.table, columns, key);
    keys.unshift({ columns: key, unique: typed.rows.filter(row => row.key !== null).length, blank: typed.blankKeys, repeated: typed.repeatedKeys, rows: typed.rows.length });
  }
  return {
    original: sha256, name, bytes: bytes.length,
    read: { format: result.format, headerRow: read.headerRow ?? 1, ...(result.sheet ? { sheet: result.sheet } : {}) },
    sheets: result.sheets, totalRows: result.totalRows, headers: result.table.headers,
    sample: result.table.rows.slice(0, 50).map(row => row.map(displayCell)),
    columns, keys, notes: result.notes,
  };
}

/** A sample cell as the workbook shows it: a date serial as its date, a percent as the percent. */
function displayCell(cell: RawCell): string | number | boolean | null {
  if (cell === undefined || cell === null) return null;
  if (typeof cell !== 'object') return cell;
  if ('serial' in cell) return serialToIso(cell.serial, cell.date1904) ?? cell.serial;
  return `${Number((cell.percent * 100).toPrecision(12))} %`;
}

export async function planIngest(input: IngestInput, current: readonly CurrentRow[]): Promise<IngestPlan> {
  const result = await readDatasetFile(input.bytes, input.name, input.read);
  const table = result.table;
  const matched = matchHeaders(input.columns, table.headers, input.renames);
  const bound = new Set([...input.bound, ...input.key]);
  const columns = input.columns.map(column => ({ ...column }));
  const byPosition = matched.byPosition.slice();
  const changes: SchemaChange[] = [];

  for (const change of matched.changes) {
    if (change.kind === 'added') continue;
    if (change.kind === 'removed') {
      const column = columns.find(entry => entry.id === change.column)!;
      if (column.missingSince === undefined) {
        changes.push({ ...change, bound: bound.has(change.column) });
        column.missingSince = input.nextRevision;
      }
    } else if (change.kind === 'renamed') {
      changes.push({ ...change, bound: bound.has(change.column) });
      const column = columns.find(entry => entry.id === change.column)!;
      column.sourceHeader = change.to;
    }
  }
  for (const column of columns) {
    if (column.missingSince !== undefined && byPosition.some(entry => entry?.id === column.id)) delete column.missingSince;
  }

  // New headers become new columns with suggested meanings; their values are kept from this revision on.
  table.headers.forEach((header, index) => {
    if (byPosition[index]) return;
    if (columns.length >= DATASET_LIMITS.columns) throw Object.assign(new Error(`The file adds columns past the ${DATASET_LIMITS.columns}-column limit.`), { statusCode: 422 });
    const [suggested] = suggestColumns({ headers: [header], rows: table.rows.map(row => [row[index]]) });
    let name = suggested.name === 'Column 1' ? `Column ${index + 1}` : suggested.name;
    for (let n = 2; columns.some(column => column.name.toLowerCase() === name.toLowerCase()); n++) name = `${suggested.name} (${n})`;
    const column: DatasetColumn = { ...suggested, id: nextColumnId(columns), name, confirmed: false };
    columns.push(column);
    byPosition[index] = column;
    changes.push({ kind: 'added', column: column.id, header });
  });

  const typed = typeTable(table, byPosition, input.key);

  // A matched column whose values mostly stopped fitting its type is a type change, not a pile of blanks.
  byPosition.forEach((column, index) => {
    if (!column || changes.some(change => change.kind === 'added' && change.column === column.id)) return;
    const misfit = typed.misfits[column.id] ?? 0;
    if (!typed.rows.length || misfit / typed.rows.length < 0.5) return;
    const inferred = inferColumnType(table.rows.map(row => row[index]).filter(cell => cell !== null && cell !== undefined && cell !== ''));
    if (inferred !== column.type) changes.push({ kind: 'retyped', column: column.id, from: column.type, to: inferred, bound: bound.has(column.id) });
  });

  const currentText = new Map<string, string>(), ids = new Map<string, number>();
  for (const row of current) { currentText.set(row.key, row.text); ids.set(row.key, row.id); }
  const plan = planRows(currentText, typed, columns, input.transaction);
  const present = new Set(byPosition.filter((column): column is DatasetColumn => Boolean(column)).map(column => column.id));
  const checks = runChecks(input.checks, typed, columns, present, input.previousRows, input.now);
  const reasons = holdReasons({ changes, key: input.key, columns, checks, typed, misfits: typed.misfits });
  const acceptedRows = input.transaction === 'snapshot' ? plan.diff.added + plan.diff.changed + plan.diff.unchanged : current.length + plan.diff.added;

  const examples: DatasetRowChange[] = [];
  const opened = new Map(plan.open.map(row => [row.key, row.text]));
  for (const key of plan.close) {
    if (examples.length >= DATASET_LIMITS.changeExamples) break;
    const before = rowFromText(currentText.get(key)!, columns);
    const after = opened.get(key);
    examples.push(after === undefined ? { key, kind: 'removed', before } : { key, kind: 'changed', before, after: rowFromText(after, columns) });
  }
  for (const row of plan.open) {
    if (examples.length >= DATASET_LIMITS.changeExamples) break;
    if (!currentText.has(row.key)) examples.push({ key: row.key, kind: 'added', after: rowFromText(row.text, columns) });
  }

  return {
    sheets: result.sheets, sheet: result.sheet, notes: result.notes, columns, changes,
    records: typed.rows.length, acceptedRows, misfits: typed.misfits,
    diff: { ...plan.diff, blankKeys: typed.blankKeys, repeatedKeys: typed.repeatedKeys, schemaChanges: changes },
    checks, heldReasons: reasons,
    close: plan.close.map(key => ids.get(key)!).filter(id => id !== undefined),
    open: plan.open, examples, profile: profileRows(input.transaction === 'snapshot' ? typed.rows : resultingRows(current, plan, columns), columns),
  };
}

/** The rows an update or append file leaves in the dataset: the current rows it did not close, then the rows it opens.
 * The profile (ranges, distinct counts) describes the whole dataset, not only the new file. */
function* resultingRows(current: readonly CurrentRow[], plan: { close: string[]; open: Array<{ key: string; text: string }> }, columns: readonly DatasetColumn[]) {
  const closed = new Set(plan.close);
  for (const row of current) if (!closed.has(row.key)) yield { values: rowFromText(row.text, columns) };
  for (const row of plan.open) yield { values: rowFromText(row.text, columns) };
}

