import { compareValues, numberFromText, toBoolean, toNumber, toText } from './coerce';
import { clipRef, deref, operand, visitRef, type EvalContext } from './evaluate';
import { array, errors, FormulaError, isArray, isError, isLambda, isMulti, isRef, type ArrayValue, type EvalValue, type Scalar } from './values';

/** Argument helpers for the function library (F-407 C1). Two rules matter most, as both suites document them:
 * a value typed into the arguments is converted ("2" and TRUE count in SUM("2", TRUE)), but text and TRUE/FALSE inside a
 * reference or an array are skipped by the aggregates; and a function of single values applied to an array gives an
 * array of results (=LEN(A1:A3) spills three lengths). */

export type Grid = Scalar[][];

/** A value as a block of cells: a reference's values, an array's rows, or one value as 1×1. */
export function gridOf(value: EvalValue, ctx: EvalContext): Grid | FormulaError {
  if (isMulti(value)) return errors.value('Several areas cannot be used here.');
  if (isLambda(value)) return errors.calc('A LAMBDA must be called with its values.');
  const read = deref(value, ctx);
  return isArray(read) ? read.rows : [[read]];
}
/** The value back from a block: one cell stays a single value, more stay an array. */
export const fromGrid = (rows: Grid): Scalar | ArrayValue => rows.length === 1 && rows[0].length === 1 ? rows[0][0] : array(rows);
export const flat = (rows: Grid): Scalar[] => rows.length === 1 ? rows[0] : rows.flat();

/** Every value an aggregate reads from its arguments, marked as typed (true) or from a reference/array (false). */
export function* argumentValues(args: EvalValue[], ctx: EvalContext): Generator<{ value: Scalar; typed: boolean }> {
  for (const arg of args) {
    const areas = isMulti(arg) ? arg.areas : [arg];
    for (const area of areas) {
      if (isRef(area) || isArray(area)) {
        const read = deref(area, ctx);
        if (isArray(read)) { for (const row of read.rows) for (const value of row) yield { value, typed: false }; }
        else yield { value: read, typed: false };
      } else if (isLambda(area)) yield { value: errors.calc('A LAMBDA must be called with its values.'), typed: true };
      else yield { value: area, typed: true };
    }
  }
}

/** The same values through a callback (no generator, no array of references built): the fast path for aggregates.
 * `visit` returns false to stop. */
export function eachArgumentValue(args: EvalValue[], ctx: EvalContext, visit: (value: Scalar, typed: boolean) => boolean | void): void {
  let stopped = false;
  const fromArea = (value: Scalar) => { if (visit(value, false) === false) { stopped = true; return false; } };
  for (const arg of args) {
    const areas = isMulti(arg) ? arg.areas : [arg];
    for (const area of areas) {
      if (isRef(area)) visitRef(area, ctx, fromArea);
      else if (isArray(area)) { for (const row of area.rows) { for (const value of row) if (fromArea(value) === false) break; if (stopped) break; } }
      else if (isLambda(area)) stopped = visit(errors.calc('A LAMBDA must be called with its values.'), true) === false;
      else stopped = visit(area, true) === false;
      if (stopped) return;
    }
  }
}

/** The numbers an aggregate counts. `mode` 'plain' (SUM, AVERAGE, MAX…): in references, only numbers; typed values are
 * converted. 'A' (AVERAGEA, MAXA…): in references, text is 0 and TRUE is 1 too. The first error found is returned. */
export function numbersOf(args: EvalValue[], ctx: EvalContext, mode: 'plain' | 'A' = 'plain'): number[] | FormulaError {
  const out: number[] = [];
  let failure: FormulaError | null = null;
  // From a reference or an array: numbers count, errors stop, text and TRUE/FALSE count only in 'A' mode.
  const fromArea = (value: Scalar) => {
    if (typeof value === 'number') out.push(value);
    else if (value !== null) {
      if (isError(value)) { failure = value; return false; }
      if (mode === 'A') out.push(value === true ? 1 : 0);
    }
  };
  for (const arg of args) {
    for (const area of isMulti(arg) ? arg.areas : [arg]) {
      if (isRef(area)) {
        // One column with no formulas in it: read the stored values directly.
        const values = area.left === area.right && ctx.plainColumn ? ctx.plainColumn(area.sheet, area.left) : null;
        if (values) {
          ctx.reads?.(area);
          const clipped = clipRef(area, ctx);
          if (isError(clipped)) return clipped;
          const end = Math.min(clipped.bottom, values.length - 1);
          for (let row = clipped.top; row <= end; row++) {
            const value = values[row];
            if (typeof value === 'number') out.push(value);
            else if (value !== null) {
              if (isError(value)) return value;
              if (mode === 'A') out.push(value === true ? 1 : 0);
            }
          }
        } else visitRef(area, ctx, fromArea);
      } else if (isArray(area)) { for (const row of area.rows) for (const value of row) if (fromArea(value) === false) break; }
      else if (isLambda(area)) return errors.calc('A LAMBDA must be called with its values.');
      else if (typeof area === 'number') out.push(area);
      else if (area === null) out.push(0);
      else if (isError(area)) return area;
      else { const number = toNumber(area); if (isError(number)) return number; out.push(number); }
      if (failure) return failure;
    }
  }
  return out;
}

// ---------- single arguments ----------
export const scalarArg = (value: EvalValue, ctx: EvalContext): Scalar => {
  const read = deref(value, ctx);
  return isArray(read) ? read.rows[0]?.[0] ?? null : read;
};
export const numberArg = (value: EvalValue, ctx: EvalContext): number | FormulaError => toNumber(scalarArg(value, ctx));
export const textArg = (value: EvalValue, ctx: EvalContext): string | FormulaError => toText(scalarArg(value, ctx));
export const booleanArg = (value: EvalValue, ctx: EvalContext): boolean | FormulaError => toBoolean(scalarArg(value, ctx));
/** A whole number, truncated toward zero, as the suites read counts and positions. */
export const integerArg = (value: EvalValue, ctx: EvalContext): number | FormulaError => { const n = numberArg(value, ctx); return isError(n) ? n : Math.trunc(n); };
/** An optional argument: left out gives the fallback. An empty slot (VLOOKUP(x, A:B, 2,)) is a blank, read as 0, ""
 * or FALSE, as both suites do: that trailing comma makes VLOOKUP match exactly. */
export const optional = <T>(args: EvalValue[], index: number, read: (value: EvalValue) => T | FormulaError, fallback: T): T | FormulaError =>
  index >= args.length ? fallback : read(args[index]);

/** Applies a function of single values to its arguments, giving an array when any argument is an array (or a
 * reference to several cells): =ROUND(A1:A3, 1) rounds three values. Arguments stretch as the operators do. */
export function lifted(args: EvalValue[], ctx: EvalContext, f: (...values: Scalar[]) => Scalar): Scalar | ArrayValue {
  const read = args.map(arg => isMulti(arg) ? errors.value('Several areas cannot be used here.') : isLambda(arg) ? errors.calc('A LAMBDA must be called with its values.') : operand(arg, ctx));
  if (!read.some(isArray)) return f(...read as Scalar[]);
  let rows = 1, columns = 1;
  for (const value of read) if (isArray(value)) { rows = Math.max(rows, value.rows.length); columns = Math.max(columns, value.rows[0].length); }
  const out: Scalar[][] = [];
  for (let row = 0; row < rows; row++) {
    const line: Scalar[] = [];
    for (let column = 0; column < columns; column++) {
      const values: Scalar[] = [];
      let outside = false;
      for (const value of read) {
        if (!isArray(value)) { values.push(value as Scalar); continue; }
        const height = value.rows.length, width = value.rows[0].length;
        const r = height === 1 ? 0 : row, c = width === 1 ? 0 : column;
        if (r >= height || c >= width) { outside = true; break; }
        values.push(value.rows[r][c]);
      }
      line.push(outside ? errors.na('The arrays are of different sizes.') : f(...values));
    }
    out.push(line);
  }
  return array(out);
}
/** A numeric function of single values, lifted over arrays: each argument is converted to a number first. */
export const numeric = (f: (...numbers: number[]) => Scalar) => (args: EvalValue[], ctx: EvalContext) =>
  lifted(args, ctx, (...values) => {
    const numbers: number[] = [];
    for (const value of values) { const n = toNumber(value); if (isError(n)) return n; numbers.push(n); }
    return f(...numbers);
  });
/** A finite number or #NUM!. */
export const finite = (value: number, reason = 'The result is not a finite number.'): number | FormulaError => Number.isFinite(value) ? value : errors.num(reason);

// ---------- criteria (COUNTIF, SUMIFS, …) ----------
export type Criterion = (value: Scalar) => boolean;
/** A criterion as COUNTIF reads it: 5, "5", ">5", "<>done", "=", "", "app*", "~*", ">=2026-01-01", TRUE. Text matches
 * whole values without regard to case; * and ? are wildcards and ~ escapes them. */
export function criterion(raw: Scalar): Criterion | FormulaError {
  if (isError(raw)) return raw;
  if (raw === null) return value => value === null || value === '';
  if (typeof raw === 'number') return value => typeof value === 'number' ? value === raw : typeof value === 'string' && numberFromText(value) === raw;
  if (typeof raw === 'boolean') return value => value === raw;
  const match = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(raw)!;
  const op = match[1] ?? '=', operand = match[2];
  if (operand === '') {
    if (op === '=') return value => value === null || value === '';
    if (op === '<>') return value => value !== null && value !== '';
    return () => false;
  }
  const number = numberFromText(operand);
  const upper = operand.toUpperCase();
  const bool = upper === 'TRUE' ? true : upper === 'FALSE' ? false : null;
  if (op === '=' || op === '<>') {
    const equals: Criterion = number !== null ? value => typeof value === 'number' ? value === number : typeof value === 'string' && (numberFromText(value) === number || wildcardTest(operand)(value))
      : bool !== null ? value => value === bool
      : (() => { const test = wildcardTest(operand); return (value: Scalar) => typeof value === 'string' && test(value); })();
    return op === '=' ? equals : value => !equals(value);
  }
  const order = (value: Scalar): number | null => {
    if (number !== null) return typeof value === 'number' ? compareValues(value, number) : null;
    if (bool !== null) return typeof value === 'boolean' ? compareValues(value, bool) : null;
    return typeof value === 'string' ? compareValues(value, operand) : null;
  };
  const test = { '<': (n: number) => n < 0, '>': (n: number) => n > 0, '<=': (n: number) => n <= 0, '>=': (n: number) => n >= 0 }[op as '<' | '>' | '<=' | '>=']!;
  return value => { const n = order(value); return n !== null && test(n); };
}
/** A whole-value text test with * and ? wildcards (~ escapes), ignoring case. */
export function wildcardTest(pattern: string): (text: string) => boolean {
  if (!/[*?~]/.test(pattern)) { const lower = pattern.toLowerCase(); return text => text.toLowerCase() === lower; }
  let source = '';
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === '~' && index + 1 < pattern.length && '*?~'.includes(pattern[index + 1])) { source += `\\${pattern[++index]}`; continue; }
    source += char === '*' ? '[\\s\\S]*' : char === '?' ? '[\\s\\S]' : char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  const regex = new RegExp(`^${source}$`, 'i');
  return text => regex.test(text);
}

/** Equality for lookups: numbers with numbers, text with text ignoring case, booleans with booleans. */
export function sameValue(a: Scalar, b: Scalar): boolean {
  if (isError(a) || isError(b)) return false;
  if (a === null || b === null) return a === b || a === '' || b === '';
  if (typeof a !== typeof b) return false;
  return compareValues(a, b) === 0;
}
