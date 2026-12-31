/** Values of the Sheet formula engine (F-407 Phase C1, our own code). The rules follow the public descriptions of
 * spreadsheet formulas: ECMA-376 Part 1, section 18.17 (formulas), OASIS OpenFormula (ODF 1.3 part 4) and the office
 * makers' published function documentation. No other engine's code was read.
 *
 * A cell holds a number, text, TRUE/FALSE, an error or nothing (blank). A formula may also produce a reference (to
 * cells) or an array (a block of values that spills into the cells beside it). Dates are numbers: days since
 * 30 December 1899 in the 1900 date system, with the 1900 leap-day quirk kept for files from both office suites. */

export const ERROR_CODES = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#SPILL!', '#CALC!', '#GETTING_DATA'] as const;
export type ErrorCode = typeof ERROR_CODES[number];

/** An error value. `reason` is shown to the operator (why the cell has it); it is not part of the value. */
export class FormulaError {
  constructor(readonly code: ErrorCode, readonly reason?: string) {}
  toString() { return this.code; }
}
export const isError = (value: unknown): value is FormulaError => value instanceof FormulaError;
export const errors = {
  null: (reason?: string) => new FormulaError('#NULL!', reason),
  div0: (reason?: string) => new FormulaError('#DIV/0!', reason),
  value: (reason?: string) => new FormulaError('#VALUE!', reason),
  ref: (reason?: string) => new FormulaError('#REF!', reason),
  name: (reason?: string) => new FormulaError('#NAME?', reason),
  num: (reason?: string) => new FormulaError('#NUM!', reason),
  na: (reason?: string) => new FormulaError('#N/A', reason),
  spill: (reason?: string) => new FormulaError('#SPILL!', reason),
  calc: (reason?: string) => new FormulaError('#CALC!', reason),
};

/** What a cell can hold: null is blank (missing, never zero until a formula reads it as a number). */
export type Scalar = number | string | boolean | FormulaError | null;

/** A rectangle of cells on one sheet, zero-based and inclusive. A whole column runs to the last row. */
export type RangeRef = { kind: 'ref'; sheet: string; top: number; left: number; bottom: number; right: number };
/** Several rectangles (the union operator, "A1:B2,D4"). */
export type MultiRef = { kind: 'multi'; areas: RangeRef[] };
/** A block of values, row by row; every row has the same length. */
export type ArrayValue = { kind: 'array'; rows: Scalar[][] };
/** A function value (LAMBDA): its parameter names and its body, evaluated where it is called. */
export type LambdaValue = { kind: 'lambda'; params: string[]; call: (args: EvalValue[]) => EvalValue };

export type EvalValue = Scalar | RangeRef | MultiRef | ArrayValue | LambdaValue;

export const MAX_ROWS = 1_048_576, MAX_COLUMNS = 16_384;

export const isRef = (value: EvalValue): value is RangeRef => typeof value === 'object' && value !== null && !(value instanceof FormulaError) && (value as RangeRef).kind === 'ref';
export const isMulti = (value: EvalValue): value is MultiRef => typeof value === 'object' && value !== null && !(value instanceof FormulaError) && (value as MultiRef).kind === 'multi';
export const isArray = (value: EvalValue): value is ArrayValue => typeof value === 'object' && value !== null && !(value instanceof FormulaError) && (value as ArrayValue).kind === 'array';
export const isLambda = (value: EvalValue): value is LambdaValue => typeof value === 'object' && value !== null && !(value instanceof FormulaError) && (value as LambdaValue).kind === 'lambda';

export const array = (rows: Scalar[][]): ArrayValue => ({ kind: 'array', rows });
export const refRows = (ref: RangeRef) => ref.bottom - ref.top + 1;
export const refColumns = (ref: RangeRef) => ref.right - ref.left + 1;

/** A, B, …, Z, AA, … for a zero-based column. */
export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}
/** The zero-based column of A, B, …, XFD; -1 when the letters are not a column. */
export function columnIndex(letters: string): number {
  let index = 0;
  for (const char of letters.toUpperCase()) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) return -1;
    index = index * 26 + (code - 64);
  }
  return index >= 1 && index <= MAX_COLUMNS ? index - 1 : -1;
}
/** "B3" for row 2, column 1 (zero-based). */
export const cellName = (row: number, column: number) => `${columnName(column)}${row + 1}`;

/** A sheet name as a formula writes it: quoted when it is not a plain word ('Q3 figures'!A1, 'It''s'!A1). */
export function sheetPrefix(sheet: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(sheet) && columnIndex(sheet.replace(/\d+$/, '')) === -1 ? `${sheet}!` : `'${sheet.replace(/'/g, "''")}'!`;
}

/** The text of a reference, for messages and for writing formulas back: "Sheet1!A1:B4". */
export function refText(ref: RangeRef, withSheet = true): string {
  const prefix = withSheet ? sheetPrefix(ref.sheet) : '';
  if (ref.top === 0 && ref.bottom === MAX_ROWS - 1) return `${prefix}${columnName(ref.left)}:${columnName(ref.right)}`;
  if (ref.left === 0 && ref.right === MAX_COLUMNS - 1) return `${prefix}${ref.top + 1}:${ref.bottom + 1}`;
  const start = cellName(ref.top, ref.left), end = cellName(ref.bottom, ref.right);
  return `${prefix}${start === end ? start : `${start}:${end}`}`;
}

// ---------- dates (1900 system) ----------
const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);

/** The serial number of a calendar day (UTC parts). 1900-01-01 is 1; 1900-02-29 (which did not exist) is 60. */
export function dateSerial(year: number, month: number, day: number): number {
  // Month and day overflow roll over, as DATE does: DATE(2026, 14, 1) is 1 Feb 2027.
  const at = Date.UTC(year, month - 1, day);
  const serial = Math.round((at - EPOCH) / DAY);
  // Before 1 March 1900 the 1900 system counts one day fewer (its 29 February 1900 is serial 60).
  return serial < 61 ? serial - 1 : serial;
}
/** The calendar day of a serial number, as UTC year, month (1-12) and day; serial 60 reads as 1900-02-29. */
export function serialParts(serial: number): { year: number; month: number; day: number; weekday: number } {
  const whole = Math.floor(serial);
  // Serial 0 is 1900-01-00 (a Saturday) and serial 60 the 1900-02-29 that did not exist, as the 1900 system counts them.
  if (whole === 0) return { year: 1900, month: 1, day: 0, weekday: 7 };
  if (whole === 60) return { year: 1900, month: 2, day: 29, weekday: 3 };
  const at = new Date(EPOCH + (whole < 60 ? whole + 1 : whole) * DAY);
  // The 1900 system counts 1900-01-01 as a Sunday (weekday 1), so serials before 60 keep that count.
  const weekday = ((whole % 7) + 7) % 7 || 7;
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(), weekday };
}
/** The time of day of a serial number, in seconds (0-86399), rounded to the nearest second as the office suites do. */
export function serialSeconds(serial: number): number {
  const seconds = Math.round((serial - Math.floor(serial)) * 86_400);
  return seconds >= 86_400 ? 86_399 : seconds;
}
/** A JavaScript time (ms) as a serial number with its fraction of a day. */
export const msToSerial = (ms: number) => { const days = (ms - EPOCH) / DAY; return days < 61 ? days - 1 : days; };
/** A serial number as a JavaScript time (ms, UTC). */
export const serialToMs = (serial: number) => EPOCH + (serial < 61 ? serial + 1 : serial) * DAY;
