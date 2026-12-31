import { criterion, finite, flat, gridOf, integerArg, lifted, numberArg, numbersOf, numeric, optional, scalarArg, type Grid } from '../args';
import { toNumber } from '../coerce';
import { defineFunctions, type EvalContext } from '../evaluate';
import { choose, factorial, roundTo, sig15, toMultiple } from '../numbers';
import { array, errors, FormulaError, isError, isRef, type EvalValue, type Scalar } from '../values';

/** Math and trigonometry functions (F-407 C1), as the suites' published function reference describes them. */

export const sum = (numbers: number[]) => { let total = 0; for (const n of numbers) total += n; return total; };
const aggregate = (f: (numbers: number[]) => Scalar) => (args: EvalValue[], ctx: EvalContext) => {
  const numbers = numbersOf(args, ctx);
  return isError(numbers) ? numbers : f(numbers);
};

/** The cells of a criteria range and the values beside them, for SUMIF, SUMIFS, COUNTIFS, AVERAGEIFS, MAXIFS… */
export function conditionalCells(args: EvalValue[], ctx: EvalContext, valueRange: EvalValue | null, pairsFrom: number): { values: Scalar[]; keep: boolean[] } | FormulaError {
  const pairs: { cells: Scalar[]; test: (value: Scalar) => boolean }[] = [];
  let height = -1, width = -1;
  for (let index = pairsFrom; index < args.length; index += 2) {
    const range = gridOf(args[index], ctx);
    if (isError(range)) return range;
    if (index + 1 >= args.length) return errors.value('Each criteria range needs its criterion.');
    const test = criterion(scalarArg(args[index + 1], ctx));
    if (isError(test)) return test;
    if (height < 0) { height = range.length; width = range[0].length; }
    else if (range.length !== height || range[0].length !== width) return errors.value('Every criteria range must be the same size.');
    pairs.push({ cells: flat(range), test });
  }
  let values: Scalar[] = [];
  if (valueRange !== null) {
    const grid = gridOf(valueRange, ctx);
    if (isError(grid)) return grid;
    if (grid.length !== height || grid[0].length !== width) return errors.value('The range to add up must be the same size as the criteria ranges.');
    values = flat(grid);
  }
  const keep = pairs[0].cells.map((_, cell) => pairs.every(pair => pair.test(pair.cells[cell])));
  return { values, keep };
}

/** SUMIF's third argument takes the size of the first, starting at its own top-left cell (as both suites do). */
export function resizedTo(target: EvalValue, like: Grid, ctx: EvalContext): Grid | FormulaError {
  if (isRef(target)) return gridOf({ ...target, bottom: target.top + like.length - 1, right: target.left + like[0].length - 1 }, ctx);
  const grid = gridOf(target, ctx);
  if (isError(grid)) return grid;
  return like.map((row, r) => row.map((_, c) => grid[r]?.[c] ?? null));
}

function sumIf(args: EvalValue[], ctx: EvalContext): Scalar {
  const range = gridOf(args[0], ctx);
  if (isError(range)) return range;
  const test = criterion(scalarArg(args[1], ctx));
  if (isError(test)) return test;
  const values = args.length > 2 ? resizedTo(args[2], range, ctx) : range;
  if (isError(values)) return values;
  let total = 0;
  for (let r = 0; r < range.length; r++) for (let c = 0; c < range[r].length; c++) {
    if (!test(range[r][c])) continue;
    const value = values[r][c];
    if (isError(value)) return value;
    if (typeof value === 'number') total += value;
  }
  return total;
}
function sumIfs(args: EvalValue[], ctx: EvalContext): Scalar {
  if (args.length % 2 === 0) return errors.value('SUMIFS takes the range to add up, then pairs of a range and a criterion.');
  const cells = conditionalCells(args, ctx, args[0], 1);
  if (isError(cells)) return cells;
  let total = 0;
  for (let index = 0; index < cells.keep.length; index++) {
    if (!cells.keep[index]) continue;
    const value = cells.values[index];
    if (isError(value)) return value;
    if (typeof value === 'number') total += value;
  }
  return total;
}

function sumProduct(args: EvalValue[], ctx: EvalContext): Scalar {
  const grids: Grid[] = [];
  for (const arg of args) {
    const grid = gridOf(arg, ctx);
    if (isError(grid)) return grid;
    if (grids.length && (grid.length !== grids[0].length || grid[0].length !== grids[0][0].length)) return errors.value('SUMPRODUCT needs arrays of the same size.');
    grids.push(grid);
  }
  let total = 0;
  for (let r = 0; r < grids[0].length; r++) for (let c = 0; c < grids[0][0].length; c++) {
    let product = 1;
    for (const grid of grids) {
      const value = grid[r][c];
      if (isError(value)) return value;
      product *= typeof value === 'number' ? value : 0;
    }
    total += product;
  }
  return total;
}

function ceilingLegacy(n: number, step: number): Scalar {
  if (step === 0 || n === 0) return 0;
  if (n > 0 && step < 0) return errors.num('A positive number needs a positive multiple.');
  // A negative number with a negative multiple rounds away from zero; with a positive multiple, toward zero.
  return n < 0 && step < 0 ? -toMultiple(-n, -step, 'ceil') : toMultiple(n, step, 'ceil');
}
function floorLegacy(n: number, step: number): Scalar {
  if (step === 0) return n === 0 ? 0 : errors.div0('The multiple is zero.');
  if (n > 0 && step < 0) return errors.num('A positive number needs a positive multiple.');
  return n < 0 && step < 0 ? -toMultiple(-n, -step, 'floor') : toMultiple(n, step, 'floor');
}
/** CEILING.MATH and FLOOR.MATH: the multiple's sign is ignored; `mode` sends negative numbers the other way. */
function mathRound(n: number, step: number, mode: number, up: boolean): Scalar {
  step = Math.abs(step);
  if (step === 0 || n === 0) return 0;
  if (n > 0 || mode === 0) return toMultiple(n, step, up ? 'ceil' : 'floor');
  // Negative with a mode: CEILING.MATH goes away from zero, FLOOR.MATH toward zero.
  return -toMultiple(-n, step, up ? 'ceil' : 'floor');
}

const gcd2 = (a: number, b: number): number => { while (b) [a, b] = [b, a % b]; return a; };
function wholeNumbers(args: EvalValue[], ctx: EvalContext): number[] | FormulaError {
  const numbers = numbersOf(args, ctx);
  if (isError(numbers)) return numbers;
  const out: number[] = [];
  for (const n of numbers) { if (n < 0 || n >= 2 ** 53) return errors.num('The numbers must be 0 or more.'); out.push(Math.trunc(n)); }
  return out;
}

function matrix(value: EvalValue, ctx: EvalContext): number[][] | FormulaError {
  const grid = gridOf(value, ctx);
  if (isError(grid)) return grid;
  const out: number[][] = [];
  for (const row of grid) {
    const line: number[] = [];
    for (const cell of row) {
      if (isError(cell)) return cell;
      if (typeof cell !== 'number') return errors.value('A matrix holds numbers only.');
      line.push(cell);
    }
    out.push(line);
  }
  return out;
}
/** LU decomposition with partial pivoting: the determinant, and the inverse when asked. */
function lu(m: number[][]): { det: number; inverse: () => number[][] | null } {
  const n = m.length;
  const a = m.map(row => [...row]);
  const perm = a.map((_, i) => i);
  let det = 1;
  for (let k = 0; k < n; k++) {
    let pivot = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(a[i][k]) > Math.abs(a[pivot][k])) pivot = i;
    if (a[pivot][k] === 0) return { det: 0, inverse: () => null };
    if (pivot !== k) { [a[pivot], a[k]] = [a[k], a[pivot]]; [perm[pivot], perm[k]] = [perm[k], perm[pivot]]; det = -det; }
    det *= a[k][k];
    for (let i = k + 1; i < n; i++) {
      a[i][k] /= a[k][k];
      for (let j = k + 1; j < n; j++) a[i][j] -= a[i][k] * a[k][j];
    }
  }
  return {
    det,
    inverse: () => {
      const inv: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
      for (let col = 0; col < n; col++) {
        const y = new Array(n).fill(0);
        for (let i = 0; i < n; i++) {
          let s = perm[i] === col ? 1 : 0;
          for (let j = 0; j < i; j++) s -= a[i][j] * y[j];
          y[i] = s;
        }
        for (let i = n - 1; i >= 0; i--) {
          let s = y[i];
          for (let j = i + 1; j < n; j++) s -= a[i][j] * inv[j][col];
          inv[i][col] = s / a[i][i];
        }
      }
      return inv;
    },
  };
}

const ROMAN: Array<[number, string]> = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];

/** A whole number in a base (2-36), as BASE and the DEC2… functions write it. */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function inBase(n: number, radix: number): string {
  if (n === 0) return '0';
  let text = '';
  for (let rest = n; rest > 0; rest = Math.floor(rest / radix)) text = DIGITS[rest % radix] + text;
  return text;
}
/** DEC2BIN, DEC2OCT, DEC2HEX: negative numbers in ten-digit two's complement; `places` pads with zeros. */
function decTo(radix: number, bits: number) {
  return (args: EvalValue[], ctx: EvalContext) => lifted(args, ctx, (value, placesValue) => {
    const n = toNumber(value); if (isError(n)) return n;
    const whole = Math.trunc(n);
    const limit = 2 ** (bits - 1);
    if (whole < -limit || whole >= limit) return errors.num(`The number is outside what ${bits} bits can hold.`);
    const text = whole < 0 ? inBase(2 ** bits + whole, radix) : inBase(whole, radix);
    if (placesValue === undefined || whole < 0) return text;
    const places = toNumber(placesValue); if (isError(places)) return places;
    if (places < text.length || places > 10) return errors.num('There are fewer places than digits.');
    return text.padStart(Math.trunc(places), '0');
  });
}
/** BIN2DEC, OCT2DEC, HEX2DEC: at most ten digits; ten digits starting with the top bit set are negative. */
function toDec(radix: number, bits: number) {
  return (args: EvalValue[], ctx: EvalContext) => lifted(args, ctx, value => {
    const text = (typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '').trim().toUpperCase();
    if (!text || text.length > 10 || [...text].some(char => DIGITS.indexOf(char) < 0 || DIGITS.indexOf(char) >= radix)) return errors.num('This is not a number in that base.');
    const n = parseInt(text, radix);
    return n >= 2 ** (bits - 1) ? n - 2 ** bits : n;
  });
}

defineFunctions({
  SUM: { min: 1, max: 255, call: aggregate(sum) },
  SUMSQ: { min: 1, max: 255, call: aggregate(numbers => numbers.reduce((total, n) => total + n * n, 0)) },
  PRODUCT: { min: 1, max: 255, call: aggregate(numbers => numbers.length ? numbers.reduce((total, n) => total * n, 1) : 0) },
  SUMIF: { min: 2, max: 3, call: sumIf },
  SUMIFS: { min: 3, max: 255, call: sumIfs },
  SUMPRODUCT: { min: 1, max: 255, call: sumProduct },
  SUMX2MY2: { min: 2, max: 2, call: (args, ctx) => pairwise(args, ctx, (x, y) => x * x - y * y) },
  SUMX2PY2: { min: 2, max: 2, call: (args, ctx) => pairwise(args, ctx, (x, y) => x * x + y * y) },
  SUMXMY2: { min: 2, max: 2, call: (args, ctx) => pairwise(args, ctx, (x, y) => (x - y) ** 2) },
  ABS: { min: 1, max: 1, call: numeric(Math.abs) },
  SIGN: { min: 1, max: 1, call: numeric(n => Math.sign(n)) },
  INT: { min: 1, max: 1, call: numeric(n => Math.floor(n)) },
  TRUNC: { min: 1, max: 2, call: numeric((n, digits = 0) => roundTo(n, digits, 'down')) },
  ROUND: { min: 2, max: 2, call: numeric((n, digits) => roundTo(n, digits, 'half')) },
  ROUNDUP: { min: 2, max: 2, call: numeric((n, digits) => roundTo(n, digits, 'up')) },
  ROUNDDOWN: { min: 2, max: 2, call: numeric((n, digits) => roundTo(n, digits, 'down')) },
  MROUND: { min: 2, max: 2, call: numeric((n, step) => step === 0 || n === 0 ? 0 : Math.sign(n) !== Math.sign(step) ? errors.num('The number and the multiple must have the same sign.') : toMultiple(n, step, 'half')) },
  CEILING: { min: 1, max: 2, call: numeric((n, step = 1) => ceilingLegacy(n, step)) },
  FLOOR: { min: 1, max: 2, call: numeric((n, step = 1) => floorLegacy(n, step)) },
  'CEILING.MATH': { min: 1, max: 3, call: numeric((n, step = 1, mode = 0) => mathRound(n, step, mode, true)) },
  'FLOOR.MATH': { min: 1, max: 3, call: numeric((n, step = 1, mode = 0) => mathRound(n, step, mode, false)) },
  'CEILING.PRECISE': { min: 1, max: 2, call: numeric((n, step = 1) => mathRound(n, step, 0, true)) },
  'ISO.CEILING': { min: 1, max: 2, call: numeric((n, step = 1) => mathRound(n, step, 0, true)) },
  'FLOOR.PRECISE': { min: 1, max: 2, call: numeric((n, step = 1) => mathRound(n, step, 0, false)) },
  EVEN: { min: 1, max: 1, call: numeric(n => { const up = Math.ceil(sig15(Math.abs(n)) / 2) * 2; return n < 0 ? -up : up; }) },
  ODD: { min: 1, max: 1, call: numeric(n => { const a = Math.ceil(sig15(Math.abs(n))); const up = a % 2 === 1 ? a : a + 1; return n < 0 ? -up : up; }) },
  MOD: { min: 2, max: 2, call: numeric((n, d) => d === 0 ? errors.div0('Division by zero.') : sig15(n - d * Math.floor(n / d))) },
  QUOTIENT: { min: 2, max: 2, call: numeric((n, d) => d === 0 ? errors.div0('Division by zero.') : Math.trunc(n / d)) },
  POWER: { min: 2, max: 2, call: numeric((a, b) => a === 0 && b === 0 ? errors.num('0^0 is not defined.') : a === 0 && b < 0 ? errors.div0('Zero to a negative power.') : finite(Math.pow(a, b), 'A negative number to a fractional power.')) },
  SQRT: { min: 1, max: 1, call: numeric(n => n < 0 ? errors.num('The square root of a negative number.') : Math.sqrt(n)) },
  SQRTPI: { min: 1, max: 1, call: numeric(n => n < 0 ? errors.num('The square root of a negative number.') : Math.sqrt(n * Math.PI)) },
  EXP: { min: 1, max: 1, call: numeric(n => finite(Math.exp(n))) },
  LN: { min: 1, max: 1, call: numeric(n => n <= 0 ? errors.num('The logarithm needs a number above 0.') : Math.log(n)) },
  LOG10: { min: 1, max: 1, call: numeric(n => n <= 0 ? errors.num('The logarithm needs a number above 0.') : Math.log10(n)) },
  LOG: { min: 1, max: 2, call: numeric((n, base = 10) => n <= 0 || base <= 0 ? errors.num('The logarithm needs numbers above 0.') : base === 1 ? errors.div0('A logarithm in base 1.') : base === 10 ? Math.log10(n) : base === 2 ? Math.log2(n) : Math.log(n) / Math.log(base)) },
  PI: { min: 0, max: 0, call: () => Math.PI },
  FACT: { min: 1, max: 1, call: numeric(n => n < 0 ? errors.num('A factorial needs a number of 0 or more.') : finite(factorial(Math.trunc(n)))) },
  FACTDOUBLE: { min: 1, max: 1, call: numeric(n => { if (n < -1) return errors.num('A double factorial needs −1 or more.'); let r = 1; for (let k = Math.trunc(n); k > 1; k -= 2) r *= k; return finite(r); }) },
  COMBIN: { min: 2, max: 2, call: numeric((n, k) => { n = Math.trunc(n); k = Math.trunc(k); return n < 0 || k < 0 || n < k ? errors.num('COMBIN needs 0 ≤ chosen ≤ number.') : finite(choose(n, k)); }) },
  COMBINA: { min: 2, max: 2, call: numeric((n, k) => { n = Math.trunc(n); k = Math.trunc(k); return n < 0 || k < 0 || (n === 0 && k > 0) ? errors.num('COMBINA needs numbers of 0 or more.') : k === 0 ? 1 : finite(choose(n + k - 1, k)); }) },
  PERMUT: { min: 2, max: 2, call: numeric((n, k) => { n = Math.trunc(n); k = Math.trunc(k); if (n < 0 || k < 0 || n < k) return errors.num('PERMUT needs 0 ≤ chosen ≤ number.'); let r = 1; for (let i = 0; i < k; i++) r *= n - i; return finite(r); }) },
  PERMUTATIONA: { min: 2, max: 2, call: numeric((n, k) => { n = Math.trunc(n); k = Math.trunc(k); return n < 0 || k < 0 ? errors.num('PERMUTATIONA needs numbers of 0 or more.') : finite(Math.pow(n, k)); }) },
  GCD: { min: 1, max: 255, call: (args, ctx) => { const numbers = wholeNumbers(args, ctx); return isError(numbers) ? numbers : numbers.reduce(gcd2, 0); } },
  LCM: { min: 1, max: 255, call: (args, ctx) => { const numbers = wholeNumbers(args, ctx); if (isError(numbers)) return numbers; if (numbers.includes(0)) return 0; return finite(numbers.reduce((a, b) => a / gcd2(a, b) * b, 1)); } },
  RAND: { min: 0, max: 0, volatile: true, call: (_args, ctx) => ctx.random() },
  RANDBETWEEN: { min: 2, max: 2, volatile: true, call: (args, ctx) => lifted(args, ctx, (a, b) => {
    const low = toNumber(a), high = toNumber(b);
    if (isError(low)) return low; if (isError(high)) return high;
    const bottom = Math.ceil(low), top = Math.floor(high);
    return bottom > top ? errors.num('The bottom is above the top.') : bottom + Math.floor(ctx.random() * (top - bottom + 1));
  }) },
  RANDARRAY: { min: 0, max: 5, volatile: true, call: (args, ctx) => {
    const rows = optional(args, 0, v => integerArg(v, ctx), 1), columns = optional(args, 1, v => integerArg(v, ctx), 1);
    const low = optional(args, 2, v => numberArg(v, ctx), 0), high = optional(args, 3, v => numberArg(v, ctx), 1);
    const whole = optional(args, 4, v => { const s = scalarArg(v, ctx); return s === null ? false : typeof s === 'boolean' ? s : toNumber(s) !== 0; }, false);
    for (const value of [rows, columns, low, high, whole]) if (isError(value)) return value;
    if ((rows as number) < 1 || (columns as number) < 1) return errors.calc('RANDARRAY needs at least one row and one column.');
    if ((low as number) > (high as number)) return errors.value('The minimum is above the maximum.');
    const draw = () => whole ? Math.ceil(low as number) + Math.floor(ctx.random() * (Math.floor(high as number) - Math.ceil(low as number) + 1)) : (low as number) + ctx.random() * ((high as number) - (low as number));
    return array(Array.from({ length: rows as number }, () => Array.from({ length: columns as number }, draw)));
  } },
  SEQUENCE: { min: 1, max: 4, call: (args, ctx) => {
    const rows = integerArg(args[0], ctx), columns = optional(args, 1, v => integerArg(v, ctx), 1);
    const start = optional(args, 2, v => numberArg(v, ctx), 1), step = optional(args, 3, v => numberArg(v, ctx), 1);
    for (const value of [rows, columns, start, step]) if (isError(value)) return value;
    if ((rows as number) < 1 || (columns as number) < 1) return errors.calc('SEQUENCE needs at least one row and one column.');
    if ((rows as number) * (columns as number) > 1_048_576 * 16) return errors.num('The sequence is too large.');
    return array(Array.from({ length: rows as number }, (_, r) => Array.from({ length: columns as number }, (_, c) => sig15((start as number) + (r * (columns as number) + c) * (step as number)))));
  } },
  SIN: { min: 1, max: 1, call: numeric(Math.sin) },
  COS: { min: 1, max: 1, call: numeric(Math.cos) },
  TAN: { min: 1, max: 1, call: numeric(Math.tan) },
  ASIN: { min: 1, max: 1, call: numeric(n => Math.abs(n) > 1 ? errors.num('ASIN needs a number from −1 to 1.') : Math.asin(n)) },
  ACOS: { min: 1, max: 1, call: numeric(n => Math.abs(n) > 1 ? errors.num('ACOS needs a number from −1 to 1.') : Math.acos(n)) },
  ATAN: { min: 1, max: 1, call: numeric(Math.atan) },
  // The suites take x first: ATAN2(x, y).
  ATAN2: { min: 2, max: 2, call: numeric((x, y) => x === 0 && y === 0 ? errors.div0('ATAN2 of the origin.') : Math.atan2(y, x)) },
  SINH: { min: 1, max: 1, call: numeric(n => finite(Math.sinh(n))) },
  COSH: { min: 1, max: 1, call: numeric(n => finite(Math.cosh(n))) },
  TANH: { min: 1, max: 1, call: numeric(Math.tanh) },
  ASINH: { min: 1, max: 1, call: numeric(Math.asinh) },
  ACOSH: { min: 1, max: 1, call: numeric(n => n < 1 ? errors.num('ACOSH needs a number of 1 or more.') : Math.acosh(n)) },
  ATANH: { min: 1, max: 1, call: numeric(n => Math.abs(n) >= 1 ? errors.num('ATANH needs a number between −1 and 1.') : Math.atanh(n)) },
  COT: { min: 1, max: 1, call: numeric(n => n === 0 ? errors.div0('COT of 0.') : 1 / Math.tan(n)) },
  CSC: { min: 1, max: 1, call: numeric(n => n === 0 ? errors.div0('CSC of 0.') : 1 / Math.sin(n)) },
  SEC: { min: 1, max: 1, call: numeric(n => 1 / Math.cos(n)) },
  COTH: { min: 1, max: 1, call: numeric(n => n === 0 ? errors.div0('COTH of 0.') : 1 / Math.tanh(n)) },
  CSCH: { min: 1, max: 1, call: numeric(n => n === 0 ? errors.div0('CSCH of 0.') : 1 / Math.sinh(n)) },
  SECH: { min: 1, max: 1, call: numeric(n => 1 / Math.cosh(n)) },
  ACOT: { min: 1, max: 1, call: numeric(n => Math.PI / 2 - Math.atan(n)) },
  ACOTH: { min: 1, max: 1, call: numeric(n => Math.abs(n) <= 1 ? errors.num('ACOTH needs a number outside −1 to 1.') : 0.5 * Math.log((n + 1) / (n - 1))) },
  DEGREES: { min: 1, max: 1, call: numeric(n => n * 180 / Math.PI) },
  RADIANS: { min: 1, max: 1, call: numeric(n => n * Math.PI / 180) },
  MMULT: { min: 2, max: 2, call: (args, ctx) => {
    const a = matrix(args[0], ctx), b = matrix(args[1], ctx);
    if (isError(a)) return a; if (isError(b)) return b;
    if (a[0].length !== b.length) return errors.value('MMULT needs as many columns in the first array as rows in the second.');
    return array(a.map(row => b[0].map((_, j) => row.reduce((total, value, k) => total + value * b[k][j], 0))));
  } },
  MDETERM: { min: 1, max: 1, call: (args, ctx) => {
    const m = matrix(args[0], ctx); if (isError(m)) return m;
    if (m.length !== m[0].length) return errors.value('MDETERM needs a square array.');
    return sig15(lu(m).det);
  } },
  MINVERSE: { min: 1, max: 1, call: (args, ctx) => {
    const m = matrix(args[0], ctx); if (isError(m)) return m;
    if (m.length !== m[0].length) return errors.value('MINVERSE needs a square array.');
    const inverse = lu(m).inverse();
    return inverse ? array(inverse.map(row => row.map(sig15))) : errors.num('The matrix has no inverse.');
  } },
  MUNIT: { min: 1, max: 1, call: (args, ctx) => {
    const n = integerArg(args[0], ctx); if (isError(n)) return n;
    if (n < 1) return errors.value('MUNIT needs a size of 1 or more.');
    return array(Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => r === c ? 1 : 0)));
  } },
  ROMAN: { min: 1, max: 2, call: numeric(n => {
    n = Math.trunc(n);
    if (n < 0 || n > 3999) return errors.value('ROMAN takes 0 to 3999.');
    let text = '';
    for (const [value, letters] of ROMAN) while (n >= value) { text += letters; n -= value; }
    return text;
  }) },
  ARABIC: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => {
    const text = (typeof value === 'string' ? value : '').trim().toUpperCase();
    const negative = text.startsWith('-');
    const body = negative ? text.slice(1) : text;
    if (!/^[MDCLXVI]*$/.test(body)) return errors.value('This is not a Roman numeral.');
    const values: Record<string, number> = { M: 1000, D: 500, C: 100, L: 50, X: 10, V: 5, I: 1 };
    let total = 0;
    for (let i = 0; i < body.length; i++) { const v = values[body[i]], next = values[body[i + 1]] ?? 0; total += v < next ? -v : v; }
    return negative ? -total : total;
  }) },
  BASE: { min: 2, max: 3, call: numeric((n, radix, length = 0) => {
    n = Math.trunc(n); radix = Math.trunc(radix);
    if (n < 0 || n >= 2 ** 53 || radix < 2 || radix > 36 || length < 0) return errors.num('BASE needs a number of 0 or more and a base from 2 to 36.');
    return inBase(n, radix).padStart(Math.trunc(length), '0');
  }) },
  DECIMAL: { min: 2, max: 2, call: (args, ctx) => lifted(args, ctx, (value, radixValue) => {
    const radix = toNumber(radixValue); if (isError(radix)) return radix;
    const text = (typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '').trim().toUpperCase();
    const base = Math.trunc(radix);
    if (base < 2 || base > 36 || !text || [...text].some(char => DIGITS.indexOf(char) < 0 || DIGITS.indexOf(char) >= base)) return errors.num('This is not a number in that base.');
    return [...text].reduce((total, char) => total * base + DIGITS.indexOf(char), 0);
  }) },
  DEC2BIN: { min: 1, max: 2, call: decTo(2, 10) },
  DEC2OCT: { min: 1, max: 2, call: decTo(8, 30) },
  DEC2HEX: { min: 1, max: 2, call: decTo(16, 40) },
  BIN2DEC: { min: 1, max: 1, call: toDec(2, 10) },
  OCT2DEC: { min: 1, max: 1, call: toDec(8, 30) },
  HEX2DEC: { min: 1, max: 1, call: toDec(16, 40) },
  BITAND: { min: 2, max: 2, call: numeric((a, b) => bitArgs(a, b) ?? Number(BigInt(a) & BigInt(b))) },
  BITOR: { min: 2, max: 2, call: numeric((a, b) => bitArgs(a, b) ?? Number(BigInt(a) | BigInt(b))) },
  BITXOR: { min: 2, max: 2, call: numeric((a, b) => bitArgs(a, b) ?? Number(BigInt(a) ^ BigInt(b))) },
  BITLSHIFT: { min: 2, max: 2, call: numeric((a, s) => bitArgs(a, 0) ?? (Math.abs(s) > 53 ? errors.num('The shift is too large.') : finite(s >= 0 ? a * 2 ** Math.trunc(s) : Math.floor(a / 2 ** Math.trunc(-s))))) },
  BITRSHIFT: { min: 2, max: 2, call: numeric((a, s) => bitArgs(a, 0) ?? (Math.abs(s) > 53 ? errors.num('The shift is too large.') : finite(s >= 0 ? Math.floor(a / 2 ** Math.trunc(s)) : a * 2 ** Math.trunc(-s)))) },
  DELTA: { min: 1, max: 2, call: numeric((a, b = 0) => a === b ? 1 : 0) },
  GESTEP: { min: 1, max: 2, call: numeric((a, step = 0) => a >= step ? 1 : 0) },
});

function bitArgs(a: number, b: number): FormulaError | null {
  return a < 0 || b < 0 || !Number.isInteger(a) || !Number.isInteger(b) || a >= 2 ** 48 || b >= 2 ** 48 ? errors.num('Bit functions take whole numbers from 0 to 2^48.') : null;
}
function pairwise(args: EvalValue[], ctx: EvalContext, f: (x: number, y: number) => number): Scalar {
  const a = gridOf(args[0], ctx), b = gridOf(args[1], ctx);
  if (isError(a)) return a; if (isError(b)) return b;
  const xs = flat(a), ys = flat(b);
  if (xs.length !== ys.length) return errors.na('The arrays are of different sizes.');
  let total = 0;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i];
    if (isError(x)) return x; if (isError(y)) return y;
    if (typeof x === 'number' && typeof y === 'number') total += f(x, y);
  }
  return total;
}
