import type {
  ColumnType,
  DatasetCell,
  DatasetCheck,
  DatasetCheckResult,
  DatasetColumn,
  DatasetDiff,
  DatasetTransaction,
  EntityKind,
  EntityScheme,
  PlaceMatch,
  SchemaChange,
} from './datasetContract';
// Values from the vocabulary, not the contract, so a Sheet can suggest column meanings without loading the schemas.
import { COLUMN_ID_PATTERN, DATASET_LIMITS, datasetCheckSentence } from './datasetVocabulary';

/**
 * Pure table logic for live datasets: typing cells, suggesting what each column means, building row keys, comparing a
 * new table with the accepted rows, finding schema changes and running checks. No I/O; the server store calls these.
 */

/** A cell as a reader gives it. `date` marks a workbook number whose display format is a date (an Excel serial). */
export type RawCell = string | number | boolean | null | undefined | { serial: number; date1904?: boolean } | { percent: number };
export type RawTable = { headers: string[]; rows: RawCell[][] };

const MISSING = new Set(['', 'na', 'n/a', 'null', 'none', '-', '—', '–', '#n/a']);
const TRUE_WORDS = new Set(['true', 'yes']);
const FALSE_WORDS = new Set(['false', 'no']);

export function plainHeader(header: string): string {
  return header.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}
const compact = (header: string) => plainHeader(header).replace(/ /g, '');

/** One latitude/longitude vocabulary for every feature (Analytics and World Map disagreed before 7 Dec). */
export const LATITUDE_HEADERS: ReadonlySet<string> = new Set(['lat', 'latitude', 'latdeg', 'latitudedeg', 'latdd', 'latitudedd', 'ycoord', 'y']);
export const LONGITUDE_HEADERS: ReadonlySet<string> = new Set(['lng', 'lon', 'long', 'longitude', 'londeg', 'longitudedeg', 'londd', 'longitudedd', 'xcoord', 'x']);

/** A unit written in the header itself: "Volume (t)", "Fill [%]". Never guessed from the values. */
export function headerUnit(header: string): string | undefined {
  const match = /[([]\s*([^()[\]]{1,20}?)\s*[)\]]\s*$/.exec(header.trim());
  if (!match) return undefined;
  const unit = match[1].trim();
  return /^[\p{L}\p{Sc}%/°.\d\s-]+$/u.test(unit) ? unit : undefined;
}

function rawText(cell: RawCell): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'object') return 'serial' in cell ? String(cell.serial) : String(cell.percent);
  return String(cell).trim();
}

export function isMissing(cell: RawCell): boolean {
  if (cell === null || cell === undefined) return true;
  if (typeof cell !== 'string') return false;
  return MISSING.has(cell.trim().toLowerCase());
}

/** Parses "1,234.5", "-12", "12%", "$ 40" to the number shown. Currency markers are dropped, never turned into a code. */
export function parseNumber(cell: RawCell): number | undefined {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : undefined;
  if (cell && typeof cell === 'object') return 'percent' in cell ? round15(cell.percent * 100) : cell.serial;
  if (typeof cell !== 'string') return undefined;
  let text = cell.trim();
  if (!text) return undefined;
  let negative = false;
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1).trim(); }
  text = text.replace(/^[\p{Sc}]\s*|\s*[\p{Sc}]$/gu, '').replace(/%$/, '').trim();
  if (!/^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?([eE][-+]?\d+)?$|^[-+]?\.\d+$/.test(text)) return undefined;
  const value = Number(text.replace(/,/g, ''));
  if (!Number.isFinite(value)) return undefined;
  return negative ? -value : value;
}
const round15 = (value: number) => Number(value.toPrecision(15));

/** Excel serial (1900 or 1904 system) to an ISO date or UTC instant. Serial 60 in the 1900 system is not a real day. */
export function serialToIso(serial: number, date1904 = false): string | undefined {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958465) return undefined;
  if (!date1904 && Math.floor(serial) === 60) return undefined;
  const days = serial + (date1904 ? 1462 : serial < 60 ? 1 : 0);
  const iso = new Date(Math.round(days * 86400000) + Date.UTC(1899, 11, 30)).toISOString();
  return Number.isInteger(serial) ? iso.slice(0, 10) : iso.replace('.000Z', 'Z');
}

type DayOrder = 'dmy' | 'mdy' | 'ambiguous' | 'none';
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const SLASH_DATE = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/;

function validDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Day order of a column of d/m/y or m/d/y dates: decided only by a part above 12; otherwise ambiguous (kept as text). */
export function slashDayOrder(values: readonly RawCell[]): DayOrder {
  let firstOver = false, secondOver = false, seen = false;
  for (const value of values) {
    const match = typeof value === 'string' ? SLASH_DATE.exec(value.trim()) : null;
    if (!match) continue;
    seen = true;
    if (Number(match[1]) > 12) firstOver = true;
    if (Number(match[2]) > 12) secondOver = true;
  }
  if (!seen) return 'none';
  if (firstOver && !secondOver) return 'dmy';
  if (secondOver && !firstOver) return 'mdy';
  return 'ambiguous';
}

export function parseDate(cell: RawCell, order: DayOrder = 'none'): string | undefined {
  if (cell && typeof cell === 'object' && 'serial' in cell) return serialToIso(cell.serial, cell.date1904);
  if (typeof cell !== 'string') return undefined;
  const text = cell.trim();
  let match = ISO_DATE.exec(text);
  if (match) return validDay(+match[1], +match[2], +match[3]) ? text : undefined;
  match = ISO_INSTANT.exec(text);
  if (match) {
    if (!validDay(+match[1], +match[2], +match[3])) return undefined;
    // A time without a zone is not a UTC instant; keep it as written.
    if (!match[7]) return undefined;
    const time = Date.parse(text.replace(' ', 'T'));
    return Number.isFinite(time) ? new Date(time).toISOString().replace('.000Z', 'Z') : undefined;
  }
  match = SLASH_DATE.exec(text);
  if (match && (order === 'dmy' || order === 'mdy')) {
    const day = order === 'dmy' ? +match[1] : +match[2], month = order === 'dmy' ? +match[2] : +match[1], year = +match[3];
    return validDay(year, month, day) ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : undefined;
  }
  return undefined;
}

function parseBoolean(cell: RawCell): boolean | undefined {
  if (typeof cell === 'boolean') return cell;
  if (typeof cell !== 'string') return undefined;
  const word = cell.trim().toLowerCase();
  return TRUE_WORDS.has(word) ? true : FALSE_WORDS.has(word) ? false : undefined;
}

/** Converts a raw cell to the column's type. Returns `undefined` when the cell does not fit the type. */
export function typedCell(cell: RawCell, type: ColumnType, order: DayOrder = 'none'): DatasetCell | undefined {
  if (isMissing(cell)) return null;
  switch (type) {
    case 'number': return parseNumber(cell);
    case 'boolean': return parseBoolean(cell);
    case 'date': {
      const iso = parseDate(cell, order);
      return iso && iso.length === 10 ? iso : iso ? iso.slice(0, 10) : undefined;
    }
    case 'datetime': return parseDate(cell, order);
    default: {
      const text = rawText(cell);
      return text.length > DATASET_LIMITS.cellChars ? text.slice(0, DATASET_LIMITS.cellChars) : text;
    }
  }
}

const SAMPLE = 2000;
function filled(rows: readonly RawCell[][], column: number): RawCell[] {
  const values: RawCell[] = [];
  for (const row of rows) {
    if (!isMissing(row[column])) values.push(row[column]);
    if (values.length >= SAMPLE) break;
  }
  return values;
}
const share = (values: readonly RawCell[], test: (value: RawCell) => boolean) => values.length ? values.filter(test).length / values.length : 0;

export function inferColumnType(values: readonly RawCell[]): ColumnType {
  if (!values.length) return 'text';
  if (share(values, value => typeof value === 'object' && value !== null && 'serial' in value) >= 0.95) {
    return values.some(value => typeof value === 'object' && value !== null && 'serial' in value && !Number.isInteger(value.serial)) ? 'datetime' : 'date';
  }
  if (share(values, value => parseNumber(value) !== undefined) >= 0.95) return 'number';
  if (share(values, value => parseBoolean(value) !== undefined) >= 0.95) return 'boolean';
  const order = slashDayOrder(values);
  if (share(values, value => typeof value === 'string' && ISO_DATE.test(value.trim()) && parseDate(value) !== undefined) >= 0.95) return 'date';
  if (share(values, value => parseDate(value) !== undefined && rawText(value).length > 10) >= 0.95) return 'datetime';
  if ((order === 'dmy' || order === 'mdy') && share(values, value => parseDate(value, order) !== undefined) >= 0.95) return 'date';
  return 'text';
}

const PLACE_HEADERS: ReadonlyArray<[RegExp, PlaceMatch]> = [
  [/^(un ?locode|locode|port code|port locode|location code)$/, 'un-locode'],
  [/^(iata|iata code|airport iata|airport code)$/, 'iata'],
  [/^(icao|icao code|airport icao)$/, 'icao'],
  [/^(country|country code|iso2|iso3|iso country|country iso)$/, 'country'],
  [/^(port|port name|city|place|location|site|site name|town|region)$/, 'name'],
];
const ENTITY_HEADERS: ReadonlyArray<[RegExp, EntityKind, EntityScheme]> = [
  [/^((vessel|ship) )?(imo|imo number|imo no)$/, 'vessel', 'imo'],
  [/^((vessel|ship) )?mmsi$/, 'vessel', 'mmsi'],
  [/^(vessel|vessel name|ship|ship name)$/, 'vessel', 'name'],
  [/^((company|issuer) )?lei$/, 'organization', 'lei'],
  [/^((company|issuer) )?cik$/, 'organization', 'cik'],
  [/^(figi)$/, 'instrument', 'figi'],
  [/^(ticker|symbol)$/, 'instrument', 'ticker'],
  [/^(company|operator|issuer|retailer|owner|carrier|shipper|organization|organisation|firm|brand)( name)?$/, 'organization', 'name'],
  [/^(person|person name|full name|contact)$/, 'person', 'name'],
  [/^(facility|plant|terminal|warehouse|store|mine)( name)?$/, 'facility', 'name'],
];
const PATTERNS: Partial<Record<PlaceMatch | EntityScheme, RegExp>> = {
  'un-locode': /^[A-Z]{2}\s?[A-Z2-9]{3}$/,
  iata: /^[A-Z]{3}$/,
  icao: /^[A-Z]{4}$/,
  country: /^[A-Z]{2,3}$/,
  imo: /^(IMO\s?)?\d{7}$/i,
  mmsi: /^\d{9}$/,
  lei: /^[A-Z0-9]{18}\d{2}$/,
  cik: /^\d{1,10}$/,
  figi: /^BBG[A-Z0-9]{9}$/,
  ticker: /^[A-Z][A-Z0-9.\-]{0,9}$/,
};
const TIME_HEADER = /^(date|time|timestamp|day|week|month|quarter|year|period|as of|observed|observed at|acquired|acquired at|datetime|updated|reported|report date)$/;
const ID_HEADER = /(^| )(id|code|key|number|no)$/;

export function suggestColumns(table: RawTable): DatasetColumn[] {
  if (table.headers.length > DATASET_LIMITS.columns) throw new Error(`This table has ${table.headers.length} columns; a live dataset holds at most ${DATASET_LIMITS.columns}.`);
  const used = new Set<string>();
  return table.headers.map((header, index) => {
    const source = header.trim();
    let name = source || `Column ${index + 1}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${source || `Column ${index + 1}`} (${n})`;
    used.add(name.toLowerCase());
    const values = filled(table.rows, index);
    const type = inferColumnType(values);
    const base: DatasetColumn = { id: `c${index + 1}`, name, sourceHeader: source, type, role: 'none', confirmed: false };
    return { ...base, ...suggestMeaning(source, type, values) };
  });
}

function suggestMeaning(header: string, type: ColumnType, values: readonly RawCell[]): Partial<DatasetColumn> {
  const plain = plainHeader(header), tight = compact(header);
  if (type === 'number' && LATITUDE_HEADERS.has(tight) && share(values, value => Math.abs(parseNumber(value) ?? 999) <= 90) >= 0.95) return { role: 'latitude', unit: 'deg' };
  if (type === 'number' && LONGITUDE_HEADERS.has(tight) && share(values, value => Math.abs(parseNumber(value) ?? 999) <= 180) >= 0.95) return { role: 'longitude', unit: 'deg' };
  if (type === 'date' || type === 'datetime') return { role: 'time' };
  for (const [pattern, match] of PLACE_HEADERS) {
    if (!pattern.test(plain)) continue;
    const valuePattern = PATTERNS[match];
    if (valuePattern && share(values, value => valuePattern.test(rawText(value).toUpperCase())) < 0.9) continue;
    // A "Port" or "Location" column of codes typed in capitals (NLRTM, SGSIN) holds location codes, not names.
    if (match === 'name' && values.length && share(values, value => PATTERNS['un-locode']!.test(rawText(value).trim())) >= 0.9) return { role: 'place', place: { match: 'un-locode' } };
    return { role: 'place', place: { match } };
  }
  for (const [pattern, kind, scheme] of ENTITY_HEADERS) {
    if (!pattern.test(plain)) continue;
    const valuePattern = PATTERNS[scheme];
    if (valuePattern && share(values, value => valuePattern.test(rawText(value).toUpperCase())) < 0.9) continue;
    // A registry number (IMO, MMSI, LEI, CIK, FIGI) is an identifier: text, so leading zeros stay and it is never summed.
    return { role: 'entity', entity: { kind, scheme }, ...(scheme !== 'name' && scheme !== 'ticker' ? { type: 'text' as const } : {}) };
  }
  if (TIME_HEADER.test(plain)) return { role: 'time' };
  const unit = headerUnit(header);
  if (type === 'number') return ID_HEADER.test(plain) ? { role: 'dimension' } : { role: 'measure', ...(unit ? { unit } : {}) };
  if (type === 'boolean') return { role: 'dimension' };
  const distinct = new Set(values.map(value => rawText(value).toLowerCase())).size;
  const averageLength = values.length ? values.reduce<number>((sum, value) => sum + rawText(value).length, 0) / values.length : 0;
  if (averageLength > 80) return { role: 'note' };
  if (distinct <= 50 || distinct <= values.length * 0.2) return { role: 'dimension' };
  return { role: 'none' };
}

/** Builds the column map used for typing: header position → column, by source header (normalized). */
export function matchHeaders(columns: readonly DatasetColumn[], headers: readonly string[], renames: Readonly<Record<string, string>> = {}): { byPosition: Array<DatasetColumn | undefined>; changes: SchemaChange[]; unmatched: string[] } {
  const norm = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
  const wanted = new Map<string, DatasetColumn>();
  for (const column of columns) wanted.set(norm(renames[column.id] ?? column.sourceHeader), column);
  const byPosition: Array<DatasetColumn | undefined> = [];
  const seen = new Set<string>();
  const unmatched: string[] = [];
  headers.forEach((header, index) => {
    const column = wanted.get(norm(header));
    if (column && !seen.has(column.id)) { byPosition[index] = column; seen.add(column.id); }
    else { byPosition[index] = undefined; unmatched.push(header); }
  });
  const changes: SchemaChange[] = [];
  for (const column of columns) {
    if (seen.has(column.id)) {
      const renamed = renames[column.id];
      if (renamed !== undefined && norm(renamed) !== norm(column.sourceHeader)) changes.push({ kind: 'renamed', column: column.id, from: column.sourceHeader, to: renamed, bound: false });
      continue;
    }
    changes.push({ kind: 'removed', column: column.id, header: column.sourceHeader, bound: false });
  }
  for (const header of unmatched) changes.push({ kind: 'added', column: '', header });
  return { byPosition, changes, unmatched };
}

export function nextColumnId(columns: readonly DatasetColumn[]): string {
  let max = 0;
  for (const column of columns) {
    if (!COLUMN_ID_PATTERN.test(column.id)) continue;
    max = Math.max(max, Number(column.id.slice(1)));
  }
  return `c${max + 1}`;
}

export type TypedTable = {
  rows: Array<{ key: string | null; values: Record<string, DatasetCell> }>;
  /** Cells that did not fit their column's type, per column ID (kept as missing, counted, never coerced). */
  misfits: Record<string, number>;
  blankKeys: number;
  repeatedKeys: number;
};

/** Canonical key text. Each part is typed; parts are joined by the unit separator. The unit and record separators in
 * a cell become spaces, so neither ever appears inside a part (the stored row uses the record separator). */
export function keyText(values: Record<string, DatasetCell>, key: readonly string[]): string | null {
  const parts: string[] = [];
  for (const column of key) {
    const value = values[column];
    if (value === null || value === undefined || value === '') return null;
    parts.push(typeof value === 'string' ? value.trim().replace(/[\u001e\u001f]/g, ' ') : String(value));
  }
  return parts.join('\u001f');
}

export function typeTable(table: RawTable, byPosition: ReadonlyArray<DatasetColumn | undefined>, key: readonly string[]): TypedTable {
  if (table.rows.length > DATASET_LIMITS.rows) throw new Error(`This table has ${table.rows.length.toLocaleString('en-US')} rows; a live dataset holds at most ${DATASET_LIMITS.rows.toLocaleString('en-US')}.`);
  const orders = byPosition.map((column, index) => column && (column.type === 'date' || column.type === 'datetime') ? slashDayOrder(filled(table.rows, index)) : 'none' as DayOrder);
  const misfits: Record<string, number> = {};
  const counts = new Map<string, number>();
  const rows: TypedTable['rows'] = [];
  for (const raw of table.rows) {
    if (raw.every(isMissing)) continue;
    const values: Record<string, DatasetCell> = {};
    byPosition.forEach((column, index) => {
      if (!column) return;
      const typed = typedCell(raw[index], column.type, orders[index]);
      if (typed === undefined) { misfits[column.id] = (misfits[column.id] || 0) + 1; values[column.id] = null; }
      else values[column.id] = typed;
    });
    const rowKey = keyText(values, key);
    if (rowKey !== null) counts.set(rowKey, (counts.get(rowKey) || 0) + 1);
    rows.push({ key: rowKey, values });
  }
  let blankKeys = 0, repeatedKeys = 0;
  for (const row of rows) {
    if (row.key === null) { blankKeys++; continue; }
    if ((counts.get(row.key) || 0) > 1) { repeatedKeys++; row.key = null; }
  }
  return { rows, misfits, blankKeys, repeatedKeys };
}

export type KeyCandidate = { columns: string[]; unique: number; blank: number; repeated: number; rows: number };

/** Key suggestions: single columns with unique, filled values first, then a thing or place with a time. */
export function suggestKeys(columns: readonly DatasetColumn[], table: RawTable): KeyCandidate[] {
  const typed = typeTable(table, columns, []);
  const measure = (key: string[]): KeyCandidate => {
    const counts = new Map<string, number>();
    let blank = 0;
    for (const row of typed.rows) {
      const text = keyText(row.values, key);
      if (text === null) blank++;
      else counts.set(text, (counts.get(text) || 0) + 1);
    }
    let repeated = 0, unique = 0;
    for (const count of counts.values()) { if (count > 1) repeated += count; else unique++; }
    return { columns: key, unique, blank, repeated, rows: typed.rows.length };
  };
  const identifying = columns.filter(column => column.role === 'entity' || column.role === 'place' || column.role === 'dimension' || /(^| )(id|code|key)$/.test(plainHeader(column.sourceHeader)));
  const times = columns.filter(column => column.role === 'time');
  const candidates: KeyCandidate[] = [];
  for (const column of columns) {
    if (column.role === 'measure' || column.role === 'note' || column.role === 'latitude' || column.role === 'longitude') continue;
    const result = measure([column.id]);
    if (result.blank === 0 && result.repeated === 0 && result.rows > 0) candidates.push(result);
    if (candidates.length >= 3) break;
  }
  outer: for (const thing of identifying) {
    for (const time of times) {
      if (candidates.length >= 6) break outer;
      const result = measure([thing.id, time.id]);
      if (result.repeated === 0 && result.rows > 0) candidates.push(result);
    }
  }
  return candidates.sort((a, b) => (a.blank + a.repeated) - (b.blank + b.repeated) || a.columns.length - b.columns.length).slice(0, 6);
}

/** Canonical stored form of a row: an object by column ID in column order, so equal rows have equal text and a row
 * version written before a column existed still reads (the missing column is null). */
export function rowText(values: Record<string, DatasetCell>, columns: readonly DatasetColumn[]): string {
  const ordered: Record<string, DatasetCell> = {};
  for (const column of columns) ordered[column.id] = values[column.id] ?? null;
  return JSON.stringify(ordered);
}
export function rowFromText(text: string, columns: readonly DatasetColumn[]): Record<string, DatasetCell> {
  const stored = JSON.parse(text) as Record<string, DatasetCell>;
  const values: Record<string, DatasetCell> = {};
  for (const column of columns) values[column.id] = stored[column.id] ?? null;
  return values;
}

export type RowPlan = {
  /** Keys whose current version ends at this revision (changed or removed). */
  close: string[];
  /** New versions starting at this revision (added or changed). */
  open: Array<{ key: string; text: string }>;
  diff: Pick<DatasetDiff, 'added' | 'removed' | 'changed' | 'unchanged'> & { ignored: number };
};

/**
 * Compares the typed table with the current accepted rows (key → canonical text).
 * snapshot: the table replaces the rows. update: new and changed keys; nothing removed. append: new keys only; a
 * changed existing key is ignored and counted.
 */
export function planRows(current: ReadonlyMap<string, string>, typed: TypedTable, columns: readonly DatasetColumn[], transaction: DatasetTransaction): RowPlan {
  const plan: RowPlan = { close: [], open: [], diff: { added: 0, removed: 0, changed: 0, unchanged: 0, ignored: 0 } };
  const seen = new Set<string>();
  for (const row of typed.rows) {
    if (row.key === null) continue;
    seen.add(row.key);
    const text = rowText(row.values, columns);
    const before = current.get(row.key);
    if (before === undefined) { plan.open.push({ key: row.key, text }); plan.diff.added++; continue; }
    if (before === text) { plan.diff.unchanged++; continue; }
    if (transaction === 'append') { plan.diff.ignored++; continue; }
    plan.close.push(row.key); plan.open.push({ key: row.key, text }); plan.diff.changed++;
  }
  if (transaction === 'snapshot') {
    for (const key of current.keys()) {
      if (seen.has(key)) continue;
      plan.close.push(key); plan.diff.removed++;
    }
  } else plan.diff.unchanged += [...current.keys()].filter(key => !seen.has(key)).length;
  return plan;
}

function checkLabel(check: DatasetCheck, columns: readonly DatasetColumn[]): string {
  return datasetCheckSentence(check, id => columns.find(column => column.id === id)?.name);
}

/** Runs the dataset's checks on a typed table. `previousRows` is the accepted row count (for row-drop). */
export function runChecks(checks: readonly DatasetCheck[], typed: TypedTable, columns: readonly DatasetColumn[], present: ReadonlySet<string>, previousRows: number, now: number): DatasetCheckResult[] {
  const results: DatasetCheckResult[] = [];
  const rows = typed.rows;
  for (const check of checks) {
    let failing = 0, detail = '';
    switch (check.kind) {
      case 'required-columns': {
        const missing = check.columns.filter(id => !present.has(id));
        failing = missing.length ? rows.length : 0;
        detail = missing.length ? `Missing: ${missing.map(id => columns.find(column => column.id === id)?.name ?? id).join(', ')}` : 'All present';
        break;
      }
      case 'range':
        failing = rows.filter(row => { const value = row.values[check.column]; return typeof value === 'number' && ((check.min !== undefined && value < check.min) || (check.max !== undefined && value > check.max)); }).length;
        break;
      case 'allowed-values': {
        const allowed = new Set(check.values.map(value => value.toLowerCase()));
        failing = rows.filter(row => { const value = row.values[check.column]; return value !== null && value !== undefined && !allowed.has(String(value).toLowerCase()); }).length;
        break;
      }
      case 'not-blank':
        failing = rows.filter(row => row.values[check.column] === null || row.values[check.column] === undefined || row.values[check.column] === '').length;
        break;
      case 'not-future': {
        const limit = now + check.toleranceHours * 3600000;
        failing = rows.filter(row => { const value = row.values[check.column]; return typeof value === 'string' && Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value) > limit; }).length;
        break;
      }
      case 'row-drop': {
        const drop = previousRows > 0 ? (previousRows - rows.length) / previousRows * 100 : 0;
        failing = drop > check.maxDropPercent ? previousRows - rows.length : 0;
        detail = previousRows > 0 ? `${previousRows.toLocaleString('en-US')} → ${rows.length.toLocaleString('en-US')} rows (${drop > 0 ? '−' : '+'}${Math.abs(drop).toFixed(1)} %)` : 'First revision';
        break;
      }
      case 'compare': {
        const test = (a: number, b: number) => check.op === '<' ? a < b : check.op === '<=' ? a <= b : check.op === '=' ? a === b : check.op === '>=' ? a >= b : a > b;
        failing = rows.filter(row => { const a = row.values[check.left], b = row.values[check.right]; return typeof a === 'number' && typeof b === 'number' && !test(a, b); }).length;
        break;
      }
    }
    if (!detail) detail = failing ? `${failing.toLocaleString('en-US')} of ${rows.length.toLocaleString('en-US')} rows fail` : 'All rows pass';
    results.push({ check: check.id, label: checkLabel(check, columns), result: failing ? (check.severity === 'hold' ? 'fail' : 'warn') : 'pass', severity: check.severity, detail, failingRows: failing });
  }
  return results;
}

/** Plain-language reasons a revision must wait for the operator. Empty when it can be accepted. */
export function holdReasons(input: {
  changes: readonly SchemaChange[];
  key: readonly string[];
  columns: readonly DatasetColumn[];
  checks: readonly DatasetCheckResult[];
  typed: TypedTable;
  misfits: Readonly<Record<string, number>>;
}): string[] {
  const reasons: string[] = [];
  const name = (id: string) => input.columns.find(column => column.id === id)?.name ?? id;
  for (const change of input.changes) {
    if (change.kind === 'removed' && input.key.includes(change.column)) reasons.push(`The key column “${change.header}” is missing.`);
    else if (change.kind === 'removed' && change.bound) reasons.push(`“${change.header}” is missing and something uses it.`);
    else if (change.kind === 'renamed' && change.bound) reasons.push(`“${change.from}” is now called “${change.to}”.`);
    else if (change.kind === 'retyped' && (change.bound || input.key.includes(change.column))) reasons.push(`“${name(change.column)}” changed from ${change.from} to ${change.to}.`);
  }
  for (const result of input.checks) if (result.result === 'fail') reasons.push(`Check failed: ${result.label} (${result.detail}).`);
  const total = input.typed.rows.length;
  const unkeyed = input.typed.blankKeys + input.typed.repeatedKeys;
  if (total > 0 && unkeyed / total >= 0.2) reasons.push(`${unkeyed.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} rows have a blank or repeated key.`);
  for (const [column, count] of Object.entries(input.misfits)) {
    const filledCount = input.typed.rows.length;
    if (filledCount > 0 && count / filledCount >= 0.05) reasons.push(`${count.toLocaleString('en-US')} values in “${name(column)}” no longer fit its type.`);
  }
  return reasons;
}
