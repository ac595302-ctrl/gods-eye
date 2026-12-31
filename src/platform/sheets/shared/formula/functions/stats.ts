import { argumentValues, criterion, eachArgumentValue, flat, gridOf, integerArg, lifted, numberArg, numbersOf, numeric, optional, scalarArg, type Grid } from '../args';
import { toBoolean, toNumber } from '../coerce';
import { calledFunctions, defineFunctions, deref, type EvalContext } from '../evaluate';
import { betaI, choose, erf, gamma, gammaP, logGamma, normalCdf, normalInverse, normalPdf, sig15, solveIncreasing } from '../numbers';
import { array, errors, FormulaError, isArray, isError, isMulti, isRef, type ArrayValue, type EvalValue, type Scalar } from '../values';
import { conditionalCells, resizedTo, sum } from './math';

/** Statistical functions (F-407 C1), following the suites' published function reference. */

const mean = (xs: number[]) => sum(xs) / xs.length;
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
function variance(xs: number[], sample: boolean): number | FormulaError {
  const n = xs.length;
  if (n < (sample ? 2 : 1)) return errors.div0(sample ? 'A sample variance needs at least two numbers.' : 'There are no numbers.');
  const m = mean(xs);
  let squares = 0;
  for (const x of xs) squares += (x - m) ** 2;
  return squares / (sample ? n - 1 : n);
}
const deviation = (xs: number[], sample: boolean) => { const v = variance(xs, sample); return isError(v) ? v : Math.sqrt(v); };

/** PERCENTILE.INC on sorted numbers. */
function percentileInc(xs: number[], k: number): number | FormulaError {
  if (!xs.length) return errors.num('There are no numbers.');
  if (k < 0 || k > 1) return errors.num('The percentile must be from 0 to 1.');
  const rank = k * (xs.length - 1), low = Math.floor(rank);
  return low + 1 < xs.length ? xs[low] + (rank - low) * (xs[low + 1] - xs[low]) : xs[low];
}
/** PERCENTILE.EXC on sorted numbers. */
function percentileExc(xs: number[], k: number): number | FormulaError {
  const n = xs.length, rank = k * (n + 1);
  if (!n || rank < 1 || rank > n) return errors.num('The percentile is outside what the numbers can give.');
  const low = Math.floor(rank);
  return low < n ? xs[low - 1] + (rank - low) * (xs[low] - xs[low - 1]) : xs[low - 1];
}
function quartile(xs: number[], quart: number, exclusive: boolean): number | FormulaError {
  const q = Math.trunc(quart);
  if (exclusive ? q < 1 || q > 3 : q < 0 || q > 4) return errors.num(exclusive ? 'QUARTILE.EXC takes 1, 2 or 3.' : 'QUARTILE takes 0 to 4.');
  return exclusive ? percentileExc(xs, q / 4) : percentileInc(xs, q / 4);
}
function modes(xs: number[]): number[] {
  const counts = new Map<number, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  let best = 1;
  for (const count of counts.values()) best = Math.max(best, count);
  if (best < 2) return [];
  return [...counts].filter(([, count]) => count === best).map(([x]) => x);
}
function kth(xs: number[], k: number, largest: boolean): number | FormulaError {
  const index = Math.ceil(k);
  if (!xs.length || index < 1 || index > xs.length) return errors.num('k is outside the number of values.');
  const s = sorted(xs);
  return largest ? s[s.length - index] : s[index - 1];
}

/** The functions SUBTOTAL and AGGREGATE share, by their number. */
type Stat = (xs: number[], all: Scalar[]) => Scalar;
const STATS: Record<number, Stat> = {
  1: xs => xs.length ? mean(xs) : errors.div0('There are no numbers.'),
  2: xs => xs.length,
  3: (_xs, all) => all.filter(value => value !== null).length,
  4: xs => xs.length ? Math.max(...xs) : 0,
  5: xs => xs.length ? Math.min(...xs) : 0,
  6: xs => xs.length ? xs.reduce((a, b) => a * b, 1) : 0,
  7: xs => deviation(xs, true),
  8: xs => deviation(xs, false),
  9: xs => sum(xs),
  10: xs => variance(xs, true),
  11: xs => variance(xs, false),
  12: xs => xs.length ? median(xs) : errors.num('There are no numbers.'),
  13: xs => { const m = modes(xs); return m.length ? m[0] : errors.na('No number repeats.'); },
};
function median(xs: number[]): number {
  const s = sorted(xs), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The cells of SUBTOTAL/AGGREGATE references, skipping nested subtotals, hidden rows and errors as asked. */
function referencedCells(refs: EvalValue[], ctx: EvalContext, skip: { hidden: boolean; errors: boolean; nested: boolean }): Scalar[] | FormulaError {
  const out: Scalar[] = [];
  for (const arg of refs) {
    const areas = isMulti(arg) ? arg.areas : isRef(arg) ? [arg] : null;
    if (!areas) {
      const read = deref(arg, ctx);
      for (const value of isArray(read) ? read.rows.flat() : [read]) { if (isError(value) && skip.errors) continue; out.push(value); }
      continue;
    }
    for (const area of areas) {
      ctx.reads?.(area);
      const extent = ctx.extent(area.sheet);
      if (!extent) return errors.ref(`The sheet “${area.sheet}” does not exist.`);
      const bottom = Math.min(area.bottom, extent.rows - 1), right = Math.min(area.right, extent.columns - 1);
      for (let row = area.top; row <= bottom; row++) {
        const hidden = ctx.rowHidden?.(area.sheet, row) ?? null;
        if (hidden === 'filtered' || (hidden === 'hidden' && skip.hidden)) continue;
        for (let column = area.left; column <= right; column++) {
          if (skip.nested) {
            const formula = ctx.formulaOf?.(area.sheet, row, column);
            if (formula) { const called = calledFunctions(formula.node); if (called.has('SUBTOTAL') || called.has('AGGREGATE')) continue; }
          }
          const value = ctx.cell(area.sheet, row, column);
          if (isError(value) && skip.errors) continue;
          out.push(value);
        }
      }
    }
  }
  return out;
}
function applyStat(stat: Stat, values: Scalar[]): Scalar {
  const xs: number[] = [];
  for (const value of values) { if (isError(value)) return value; if (typeof value === 'number') xs.push(value); }
  return stat(xs, values);
}

function countIfs(args: EvalValue[], ctx: EvalContext): Scalar {
  if (args.length % 2) return errors.value('COUNTIFS takes pairs of a range and a criterion.');
  const cells = conditionalCells(args, ctx, null, 0);
  return isError(cells) ? cells : cells.keep.filter(Boolean).length;
}
/** AVERAGEIFS, MAXIFS, MINIFS: the numbers beside the rows that meet every criterion. */
function numbersIfs(args: EvalValue[], ctx: EvalContext): number[] | FormulaError {
  if (args.length % 2 === 0) return errors.value('Give the range of values, then pairs of a range and a criterion.');
  const cells = conditionalCells(args, ctx, args[0], 1);
  if (isError(cells)) return cells;
  const out: number[] = [];
  for (let i = 0; i < cells.keep.length; i++) {
    if (!cells.keep[i]) continue;
    const value = cells.values[i];
    if (isError(value)) return value;
    if (typeof value === 'number') out.push(value);
  }
  return out;
}

/** Two arrays as pairs of numbers (both cells numbers), for CORREL, SLOPE, COVARIANCE… */
function pairs(a: EvalValue, b: EvalValue, ctx: EvalContext): { xs: number[]; ys: number[] } | FormulaError {
  const ga = gridOf(a, ctx), gb = gridOf(b, ctx);
  if (isError(ga)) return ga; if (isError(gb)) return gb;
  const fa = flat(ga), fb = flat(gb);
  if (fa.length !== fb.length) return errors.na('The two arrays have different numbers of values.');
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < fa.length; i++) {
    if (isError(fa[i])) return fa[i] as FormulaError;
    if (isError(fb[i])) return fb[i] as FormulaError;
    if (typeof fa[i] === 'number' && typeof fb[i] === 'number') { xs.push(fa[i] as number); ys.push(fb[i] as number); }
  }
  return { xs, ys };
}
function regression(knownY: EvalValue, knownX: EvalValue, ctx: EvalContext) {
  const p = pairs(knownY, knownX, ctx);
  if (isError(p)) return p;
  const { xs: ys, ys: xs } = p;
  if (xs.length < 1) return errors.div0('There are no pairs of numbers.');
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return { n: xs.length, mx, my, sxy, sxx, syy, xs, ys };
}

// ---------- distributions ----------
const studentCdf = (t: number, df: number) => { const x = df / (df + t * t); const tail = 0.5 * betaI(x, df / 2, 0.5); return t >= 0 ? 1 - tail : tail; };
const studentPdf = (t: number, df: number) => Math.exp(logGamma((df + 1) / 2) - logGamma(df / 2)) / Math.sqrt(df * Math.PI) * (1 + t * t / df) ** (-(df + 1) / 2);
const chiCdf = (x: number, df: number) => gammaP(df / 2, x / 2);
const fCdf = (x: number, d1: number, d2: number) => x <= 0 ? 0 : betaI(d1 * x / (d1 * x + d2), d1 / 2, d2 / 2);
/** The inverse of an increasing distribution function by bracketing then bisection. */
function inverse(cdf: (x: number) => number, p: number, low: number, start: number): number | FormulaError {
  let high = start;
  while (cdf(high) < p && high < 1e300) high *= 2;
  let lo = low;
  if (low === -Infinity) { lo = -start; while (cdf(lo) > p && lo > -1e300) lo *= 2; }
  const x = solveIncreasing(cdf, p, lo, high);
  return x === null ? errors.num('The probability cannot be reached.') : x;
}
const probability = (p: number, open = true) => open ? p > 0 && p < 1 : p >= 0 && p <= 1;

function binomial(k: number, n: number, p: number, cumulative: boolean): number {
  const term = (i: number) => choose(n, i) * p ** i * (1 - p) ** (n - i);
  if (!cumulative) return term(k);
  let total = 0;
  for (let i = 0; i <= k; i++) total += term(i);
  return Math.min(1, total);
}
function poisson(k: number, mean: number, cumulative: boolean): number {
  const term = (i: number) => Math.exp(-mean + i * Math.log(mean) - logGamma(i + 1));
  if (!cumulative) return mean === 0 ? (k === 0 ? 1 : 0) : term(k);
  if (mean === 0) return 1;
  let total = 0;
  for (let i = 0; i <= k; i++) total += term(i);
  return Math.min(1, total);
}

function tTest(a: EvalValue, b: EvalValue, tails: number, type: number, ctx: EvalContext): Scalar {
  if (tails !== 1 && tails !== 2) return errors.num('Tails must be 1 or 2.');
  if (![1, 2, 3].includes(type)) return errors.num('The test type must be 1, 2 or 3.');
  let t: number, df: number;
  if (type === 1) {
    const p = pairs(a, b, ctx);
    if (isError(p)) return p;
    const ga = gridOf(a, ctx), gb = gridOf(b, ctx);
    if (!isError(ga) && !isError(gb) && flat(ga).length !== flat(gb).length) return errors.na('A paired test needs arrays of the same size.');
    const d = p.xs.map((x, i) => x - p.ys[i]);
    if (d.length < 2) return errors.div0('A paired test needs at least two pairs.');
    const sd = deviation(d, true);
    if (isError(sd)) return sd;
    if (sd === 0) return errors.div0('The differences do not vary.');
    t = mean(d) / (sd / Math.sqrt(d.length)); df = d.length - 1;
  } else {
    const xa = numbersOf([a], ctx), xb = numbersOf([b], ctx);
    if (isError(xa)) return xa; if (isError(xb)) return xb;
    if (xa.length < 2 || xb.length < 2) return errors.div0('Each array needs at least two numbers.');
    const va = variance(xa, true) as number, vb = variance(xb, true) as number;
    if (type === 2) {
      df = xa.length + xb.length - 2;
      const pooled = ((xa.length - 1) * va + (xb.length - 1) * vb) / df;
      t = (mean(xa) - mean(xb)) / Math.sqrt(pooled * (1 / xa.length + 1 / xb.length));
    } else {
      const sa = va / xa.length, sb = vb / xb.length;
      t = (mean(xa) - mean(xb)) / Math.sqrt(sa + sb);
      df = (sa + sb) ** 2 / (sa ** 2 / (xa.length - 1) + sb ** 2 / (xb.length - 1));
    }
    if (!Number.isFinite(t)) return errors.div0('The arrays do not vary.');
  }
  const oneTail = 1 - studentCdf(Math.abs(t), df);
  return tails === 1 ? oneTail : 2 * oneTail;
}

function percentRank(args: EvalValue[], ctx: EvalContext, exclusive: boolean): Scalar {
  const xs = numbersOf([args[0]], ctx);
  if (isError(xs)) return xs;
  const x = numberArg(args[1], ctx);
  if (isError(x)) return x;
  const significance = optional(args, 2, v => integerArg(v, ctx), 3);
  if (isError(significance)) return significance;
  if (significance < 1) return errors.num('Significance must be 1 or more.');
  const s = sorted(xs), n = s.length;
  if (!n) return errors.num('There are no numbers.');
  if (x < s[0] || x > s[n - 1]) return errors.na('The value is outside the numbers.');
  const rankOf = (value: number) => { let below = 0; while (below < n && s[below] < value) below++; return exclusive ? (below + 1) / (n + 1) : n === 1 ? 1 : below / (n - 1); };
  let result: number;
  if (s.includes(x)) result = rankOf(x);
  else {
    let upper = 0; while (s[upper] < x) upper++;
    const a = s[upper - 1], b = s[upper];
    result = rankOf(a) + (x - a) / (b - a) * (rankOf(b) - rankOf(a));
  }
  const scale = 10 ** significance;
  return Math.floor(sig15(result * scale)) / scale;
}

function rank(args: EvalValue[], ctx: EvalContext, average: boolean): Scalar {
  const x = numberArg(args[0], ctx);
  if (isError(x)) return x;
  const xs = numbersOf([args[1]], ctx);
  if (isError(xs)) return xs;
  const order = optional(args, 2, v => numberArg(v, ctx), 0);
  if (isError(order)) return order;
  const ascending = order !== 0;
  const ties = xs.filter(value => value === x).length;
  if (!ties) return errors.na('The number is not in the list.');
  const before = xs.filter(value => ascending ? value < x : value > x).length;
  return average ? before + (ties + 1) / 2 : before + 1;
}

function frequency(args: EvalValue[], ctx: EvalContext): Scalar | ReturnType<typeof array> {
  const data = numbersOf([args[0]], ctx), bins = numbersOf([args[1]], ctx);
  if (isError(data)) return data; if (isError(bins)) return bins;
  const order = bins.map((bin, index) => ({ bin, index })).sort((a, b) => a.bin - b.bin);
  const counts = new Array(bins.length + 1).fill(0);
  for (const x of data) {
    const slot = order.find(item => x <= item.bin);
    counts[slot ? slot.index : bins.length]++;
  }
  return array(counts.map(count => [count]));
}

/** A distribution function of numbers with a final TRUE/FALSE "cumulative" argument, lifted over arrays. */
const withCumulative = (f: (numbers: number[], cumulative: boolean) => Scalar) => (args: EvalValue[], ctx: EvalContext) => lifted(args, ctx, (...values) => {
  const numbers: number[] = [];
  for (const value of values.slice(0, -1)) { const n = toNumber(value); if (isError(n)) return n; numbers.push(n); }
  const cumulative = toBoolean(values[values.length - 1]);
  return isError(cumulative) ? cumulative : f(numbers, cumulative);
});

defineFunctions({
  COUNT: { min: 1, max: 255, call: (args, ctx) => {
    let count = 0;
    eachArgumentValue(args, ctx, (value, typed) => {
      if (typeof value === 'number') count++;
      else if (typed && (typeof value === 'boolean' || (typeof value === 'string' && !isError(toNumber(value))))) count++;
    });
    return count;
  } },
  COUNTA: { min: 1, max: 255, call: (args, ctx) => { let count = 0; eachArgumentValue(args, ctx, (value, typed) => { if (value !== null || typed) count++; }); return count; } },
  COUNTBLANK: { min: 1, max: 1, call: (args, ctx) => { const grid = gridOf(args[0], ctx); return isError(grid) ? grid : flat(grid).filter(value => value === null || value === '').length; } },
  COUNTIF: { min: 2, max: 2, call: (args, ctx) => countIfs(args, ctx) },
  COUNTIFS: { min: 2, max: 254, call: countIfs },
  AVERAGE: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : xs.length ? mean(xs) : errors.div0('There are no numbers to average.'); } },
  AVERAGEA: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx, 'A'); return isError(xs) ? xs : xs.length ? mean(xs) : errors.div0('There are no values to average.'); } },
  AVERAGEIF: { min: 2, max: 3, call: (args, ctx) => {
    const range = gridOf(args[0], ctx); if (isError(range)) return range;
    const test = criterion(scalarArg(args[1], ctx)); if (isError(test)) return test;
    const values = args.length > 2 ? resizedTo(args[2], range, ctx) : range; if (isError(values)) return values;
    const xs: number[] = [];
    for (let r = 0; r < range.length; r++) for (let c = 0; c < range[r].length; c++) {
      if (!test(range[r][c])) continue;
      const value = values[r][c];
      if (isError(value)) return value;
      if (typeof value === 'number') xs.push(value);
    }
    return xs.length ? mean(xs) : errors.div0('No cell meets the criterion.');
  } },
  AVERAGEIFS: { min: 3, max: 255, call: (args, ctx) => { const xs = numbersIfs(args, ctx); return isError(xs) ? xs : xs.length ? mean(xs) : errors.div0('No cell meets every criterion.'); } },
  MAX: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : xs.length ? xs.reduce((a, b) => Math.max(a, b)) : 0; } },
  MIN: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : xs.length ? xs.reduce((a, b) => Math.min(a, b)) : 0; } },
  MAXA: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx, 'A'); return isError(xs) ? xs : xs.length ? xs.reduce((a, b) => Math.max(a, b)) : 0; } },
  MINA: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx, 'A'); return isError(xs) ? xs : xs.length ? xs.reduce((a, b) => Math.min(a, b)) : 0; } },
  MAXIFS: { min: 3, max: 255, call: (args, ctx) => { const xs = numbersIfs(args, ctx); return isError(xs) ? xs : xs.length ? xs.reduce((a, b) => Math.max(a, b)) : 0; } },
  MINIFS: { min: 3, max: 255, call: (args, ctx) => { const xs = numbersIfs(args, ctx); return isError(xs) ? xs : xs.length ? xs.reduce((a, b) => Math.min(a, b)) : 0; } },
  MEDIAN: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : xs.length ? median(xs) : errors.num('There are no numbers.'); } },
  MODE: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); if (isError(xs)) return xs; const m = modes(xs); return m.length ? m[0] : errors.na('No number repeats.'); } },
  'MODE.SNGL': { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); if (isError(xs)) return xs; const m = modes(xs); return m.length ? m[0] : errors.na('No number repeats.'); } },
  'MODE.MULT': { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); if (isError(xs)) return xs; const m = modes(xs); return m.length ? array(m.map(x => [x])) : errors.na('No number repeats.'); } },
  LARGE: { min: 2, max: 2, call: (args, ctx) => { const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs; return lifted([args[1]], ctx, k => { const n = toNumber(k); return isError(n) ? n : kth(xs, n, true); }); } },
  SMALL: { min: 2, max: 2, call: (args, ctx) => { const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs; return lifted([args[1]], ctx, k => { const n = toNumber(k); return isError(n) ? n : kth(xs, n, false); }); } },
  RANK: { min: 2, max: 3, call: (args, ctx) => rank(args, ctx, false) },
  'RANK.EQ': { min: 2, max: 3, call: (args, ctx) => rank(args, ctx, false) },
  'RANK.AVG': { min: 2, max: 3, call: (args, ctx) => rank(args, ctx, true) },
  PERCENTILE: { min: 2, max: 2, call: (args, ctx) => { const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs; const k = numberArg(args[1], ctx); return isError(k) ? k : percentileInc(sorted(xs), k); } },
  'PERCENTILE.INC': { min: 2, max: 2, call: (args, ctx) => { const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs; const k = numberArg(args[1], ctx); return isError(k) ? k : percentileInc(sorted(xs), k); } },
  'PERCENTILE.EXC': { min: 2, max: 2, call: (args, ctx) => { const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs; const k = numberArg(args[1], ctx); return isError(k) ? k : percentileExc(sorted(xs), k); } },
  QUARTILE: { min: 2, max: 2, call: (args, ctx) => { const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs; const q = numberArg(args[1], ctx); return isError(q) ? q : quartile(sorted(xs), q, false); } },
  'QUARTILE.INC': { min: 2, max: 2, call: (args, ctx) => { const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs; const q = numberArg(args[1], ctx); return isError(q) ? q : quartile(sorted(xs), q, false); } },
  'QUARTILE.EXC': { min: 2, max: 2, call: (args, ctx) => { const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs; const q = numberArg(args[1], ctx); return isError(q) ? q : quartile(sorted(xs), q, true); } },
  PERCENTRANK: { min: 2, max: 3, call: (args, ctx) => percentRank(args, ctx, false) },
  'PERCENTRANK.INC': { min: 2, max: 3, call: (args, ctx) => percentRank(args, ctx, false) },
  'PERCENTRANK.EXC': { min: 2, max: 3, call: (args, ctx) => percentRank(args, ctx, true) },
  STDEV: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : deviation(xs, true); } },
  'STDEV.S': { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : deviation(xs, true); } },
  STDEVP: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : deviation(xs, false); } },
  'STDEV.P': { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : deviation(xs, false); } },
  STDEVA: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx, 'A'); return isError(xs) ? xs : deviation(xs, true); } },
  STDEVPA: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx, 'A'); return isError(xs) ? xs : deviation(xs, false); } },
  VAR: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : variance(xs, true); } },
  'VAR.S': { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : variance(xs, true); } },
  VARP: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : variance(xs, false); } },
  'VAR.P': { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); return isError(xs) ? xs : variance(xs, false); } },
  VARA: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx, 'A'); return isError(xs) ? xs : variance(xs, true); } },
  VARPA: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx, 'A'); return isError(xs) ? xs : variance(xs, false); } },
  AVEDEV: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); if (isError(xs)) return xs; if (!xs.length) return errors.num('There are no numbers.'); const m = mean(xs); return mean(xs.map(x => Math.abs(x - m))); } },
  DEVSQ: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); if (isError(xs)) return xs; if (!xs.length) return errors.num('There are no numbers.'); const m = mean(xs); return sum(xs.map(x => (x - m) ** 2)); } },
  GEOMEAN: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); if (isError(xs)) return xs; if (!xs.length || xs.some(x => x <= 0)) return errors.num('GEOMEAN needs numbers above 0.'); return Math.exp(mean(xs.map(Math.log))); } },
  HARMEAN: { min: 1, max: 255, call: (args, ctx) => { const xs = numbersOf(args, ctx); if (isError(xs)) return xs; if (!xs.length || xs.some(x => x <= 0)) return errors.num('HARMEAN needs numbers above 0.'); return xs.length / sum(xs.map(x => 1 / x)); } },
  TRIMMEAN: { min: 2, max: 2, call: (args, ctx) => {
    const xs = numbersOf([args[0]], ctx); if (isError(xs)) return xs;
    const percent = numberArg(args[1], ctx); if (isError(percent)) return percent;
    if (percent < 0 || percent >= 1 || !xs.length) return errors.num('TRIMMEAN takes a share from 0 to under 1.');
    const cut = Math.floor(xs.length * percent / 2);
    return mean(sorted(xs).slice(cut, xs.length - cut));
  } },
  SKEW: { min: 1, max: 255, call: (args, ctx) => {
    const xs = numbersOf(args, ctx); if (isError(xs)) return xs;
    const n = xs.length; const sd = deviation(xs, true);
    if (n < 3 || isError(sd) || sd === 0) return errors.div0('SKEW needs at least three numbers that vary.');
    const m = mean(xs);
    return n / ((n - 1) * (n - 2)) * sum(xs.map(x => ((x - m) / sd) ** 3));
  } },
  'SKEW.P': { min: 1, max: 255, call: (args, ctx) => {
    const xs = numbersOf(args, ctx); if (isError(xs)) return xs;
    const sd = deviation(xs, false);
    if (!xs.length || isError(sd) || sd === 0) return errors.div0('SKEW.P needs numbers that vary.');
    const m = mean(xs);
    return mean(xs.map(x => ((x - m) / sd) ** 3));
  } },
  KURT: { min: 1, max: 255, call: (args, ctx) => {
    const xs = numbersOf(args, ctx); if (isError(xs)) return xs;
    const n = xs.length; const sd = deviation(xs, true);
    if (n < 4 || isError(sd) || sd === 0) return errors.div0('KURT needs at least four numbers that vary.');
    const m = mean(xs);
    return n * (n + 1) / ((n - 1) * (n - 2) * (n - 3)) * sum(xs.map(x => ((x - m) / sd) ** 4)) - 3 * (n - 1) ** 2 / ((n - 2) * (n - 3));
  } },
  CORREL: { min: 2, max: 2, call: (args, ctx) => correl(args, ctx) },
  PEARSON: { min: 2, max: 2, call: (args, ctx) => correl(args, ctx) },
  RSQ: { min: 2, max: 2, call: (args, ctx) => { const r = correl(args, ctx); return isError(r) ? r : (r as number) ** 2; } },
  COVAR: { min: 2, max: 2, call: (args, ctx) => covariance(args, ctx, false) },
  'COVARIANCE.P': { min: 2, max: 2, call: (args, ctx) => covariance(args, ctx, false) },
  'COVARIANCE.S': { min: 2, max: 2, call: (args, ctx) => covariance(args, ctx, true) },
  SLOPE: { min: 2, max: 2, call: (args, ctx) => { const r = regression(args[0], args[1], ctx); if (isError(r)) return r; return r.sxx === 0 ? errors.div0('The x values do not vary.') : r.sxy / r.sxx; } },
  INTERCEPT: { min: 2, max: 2, call: (args, ctx) => { const r = regression(args[0], args[1], ctx); if (isError(r)) return r; return r.sxx === 0 ? errors.div0('The x values do not vary.') : r.my - r.sxy / r.sxx * r.mx; } },
  STEYX: { min: 2, max: 2, call: (args, ctx) => { const r = regression(args[0], args[1], ctx); if (isError(r)) return r; if (r.n < 3 || r.sxx === 0) return errors.div0('STEYX needs at least three pairs whose x values vary.'); return Math.sqrt((r.syy - r.sxy ** 2 / r.sxx) / (r.n - 2)); } },
  FORECAST: { min: 3, max: 3, call: (args, ctx) => forecast(args, ctx) },
  'FORECAST.LINEAR': { min: 3, max: 3, call: (args, ctx) => forecast(args, ctx) },
  TREND: { min: 1, max: 4, call: (args, ctx) => trend(args, ctx, false) },
  GROWTH: { min: 1, max: 4, call: (args, ctx) => trend(args, ctx, true) },
  FREQUENCY: { min: 2, max: 2, call: frequency },
  STANDARDIZE: { min: 3, max: 3, call: numeric((x, m, sd) => sd <= 0 ? errors.num('The standard deviation must be above 0.') : (x - m) / sd) },
  'NORM.DIST': { min: 4, max: 4, call: withCumulative(([x, m, sd], cumulative) => sd <= 0 ? errors.num('The standard deviation must be above 0.') : cumulative ? normalCdf((x - m) / sd) : normalPdf((x - m) / sd) / sd) },
  NORMDIST: { min: 4, max: 4, call: withCumulative(([x, m, sd], cumulative) => sd <= 0 ? errors.num('The standard deviation must be above 0.') : cumulative ? normalCdf((x - m) / sd) : normalPdf((x - m) / sd) / sd) },
  'NORM.S.DIST': { min: 2, max: 2, call: withCumulative(([z], cumulative) => cumulative ? normalCdf(z) : normalPdf(z)) },
  NORMSDIST: { min: 1, max: 1, call: numeric(z => normalCdf(z)) },
  'NORM.INV': { min: 3, max: 3, call: numeric((p, m, sd) => !probability(p) || sd <= 0 ? errors.num('NORM.INV needs 0 < p < 1 and a standard deviation above 0.') : m + sd * normalInverse(p)) },
  NORMINV: { min: 3, max: 3, call: numeric((p, m, sd) => !probability(p) || sd <= 0 ? errors.num('NORMINV needs 0 < p < 1 and a standard deviation above 0.') : m + sd * normalInverse(p)) },
  'NORM.S.INV': { min: 1, max: 1, call: numeric(p => probability(p) ? normalInverse(p) : errors.num('The probability must be between 0 and 1.')) },
  NORMSINV: { min: 1, max: 1, call: numeric(p => probability(p) ? normalInverse(p) : errors.num('The probability must be between 0 and 1.')) },
  GAUSS: { min: 1, max: 1, call: numeric(z => normalCdf(z) - 0.5) },
  PHI: { min: 1, max: 1, call: numeric(z => normalPdf(z)) },
  ERF: { min: 1, max: 2, call: numeric((a, b) => b === undefined ? erf(a) : erf(b) - erf(a)) },
  'ERF.PRECISE': { min: 1, max: 1, call: numeric(x => erf(x)) },
  ERFC: { min: 1, max: 1, call: numeric(x => 1 - erf(x)) },
  'ERFC.PRECISE': { min: 1, max: 1, call: numeric(x => 1 - erf(x)) },
  'LOGNORM.DIST': { min: 4, max: 4, call: withCumulative(([x, m, sd], cumulative) => x <= 0 || sd <= 0 ? errors.num('LOGNORM.DIST needs x and the standard deviation above 0.') : cumulative ? normalCdf((Math.log(x) - m) / sd) : normalPdf((Math.log(x) - m) / sd) / (x * sd)) },
  LOGNORMDIST: { min: 3, max: 3, call: numeric((x, m, sd) => x <= 0 || sd <= 0 ? errors.num('LOGNORMDIST needs x and the standard deviation above 0.') : normalCdf((Math.log(x) - m) / sd)) },
  'LOGNORM.INV': { min: 3, max: 3, call: numeric((p, m, sd) => !probability(p) || sd <= 0 ? errors.num('LOGNORM.INV needs 0 < p < 1 and a standard deviation above 0.') : Math.exp(m + sd * normalInverse(p))) },
  LOGINV: { min: 3, max: 3, call: numeric((p, m, sd) => !probability(p) || sd <= 0 ? errors.num('LOGINV needs 0 < p < 1 and a standard deviation above 0.') : Math.exp(m + sd * normalInverse(p))) },
  'CONFIDENCE.NORM': { min: 3, max: 3, call: numeric((alpha, sd, size) => !probability(alpha) || sd <= 0 || size < 1 ? errors.num('CONFIDENCE.NORM needs 0 < alpha < 1, a deviation above 0 and a size of 1 or more.') : -normalInverse(alpha / 2) * sd / Math.sqrt(Math.trunc(size))) },
  CONFIDENCE: { min: 3, max: 3, call: numeric((alpha, sd, size) => !probability(alpha) || sd <= 0 || size < 1 ? errors.num('CONFIDENCE needs 0 < alpha < 1, a deviation above 0 and a size of 1 or more.') : -normalInverse(alpha / 2) * sd / Math.sqrt(Math.trunc(size))) },
  'CONFIDENCE.T': { min: 3, max: 3, call: numeric((alpha, sd, size) => {
    const n = Math.trunc(size);
    if (!probability(alpha) || sd <= 0 || n < 1) return errors.num('CONFIDENCE.T needs 0 < alpha < 1, a deviation above 0 and a size of 1 or more.');
    if (n === 1) return errors.div0('CONFIDENCE.T needs a size of 2 or more.');
    const t = inverse(x => studentCdf(x, n - 1), 1 - alpha / 2, 0, 1);
    return isError(t) ? t : t * sd / Math.sqrt(n);
  }) },
  'T.DIST': { min: 3, max: 3, call: withCumulative(([t, df], cumulative) => df < 1 ? errors.num('Degrees of freedom must be 1 or more.') : cumulative ? studentCdf(t, Math.trunc(df)) : studentPdf(t, Math.trunc(df))) },
  'T.DIST.RT': { min: 2, max: 2, call: numeric((t, df) => df < 1 ? errors.num('Degrees of freedom must be 1 or more.') : 1 - studentCdf(t, Math.trunc(df))) },
  'T.DIST.2T': { min: 2, max: 2, call: numeric((t, df) => df < 1 || t < 0 ? errors.num('T.DIST.2T needs t ≥ 0 and 1 or more degrees of freedom.') : 2 * (1 - studentCdf(t, Math.trunc(df)))) },
  TDIST: { min: 3, max: 3, call: numeric((t, df, tails) => df < 1 || t < 0 || (Math.trunc(tails) !== 1 && Math.trunc(tails) !== 2) ? errors.num('TDIST needs t ≥ 0, 1 or more degrees of freedom and 1 or 2 tails.') : Math.trunc(tails) * (1 - studentCdf(t, Math.trunc(df)))) },
  'T.INV': { min: 2, max: 2, call: numeric((p, df) => !probability(p) || df < 1 ? errors.num('T.INV needs 0 < p < 1 and 1 or more degrees of freedom.') : inverse(x => studentCdf(x, Math.trunc(df)), p, -Infinity, 1)) },
  'T.INV.2T': { min: 2, max: 2, call: numeric((p, df) => p <= 0 || p > 1 || df < 1 ? errors.num('T.INV.2T needs 0 < p ≤ 1 and 1 or more degrees of freedom.') : inverse(x => studentCdf(x, Math.trunc(df)), 1 - p / 2, -Infinity, 1)) },
  TINV: { min: 2, max: 2, call: numeric((p, df) => p <= 0 || p > 1 || df < 1 ? errors.num('TINV needs 0 < p ≤ 1 and 1 or more degrees of freedom.') : inverse(x => studentCdf(x, Math.trunc(df)), 1 - p / 2, -Infinity, 1)) },
  'T.TEST': { min: 4, max: 4, call: (args, ctx) => { const tails = integerArg(args[2], ctx), type = integerArg(args[3], ctx); if (isError(tails)) return tails; if (isError(type)) return type; return tTest(args[0], args[1], tails, type, ctx); } },
  TTEST: { min: 4, max: 4, call: (args, ctx) => { const tails = integerArg(args[2], ctx), type = integerArg(args[3], ctx); if (isError(tails)) return tails; if (isError(type)) return type; return tTest(args[0], args[1], tails, type, ctx); } },
  'CHISQ.DIST': { min: 3, max: 3, call: withCumulative(([x, df], cumulative) => x < 0 || df < 1 ? errors.num('CHISQ.DIST needs x ≥ 0 and 1 or more degrees of freedom.') : cumulative ? chiCdf(x, Math.trunc(df)) : chiPdf(x, Math.trunc(df))) },
  'CHISQ.DIST.RT': { min: 2, max: 2, call: numeric((x, df) => x < 0 || df < 1 ? errors.num('CHISQ.DIST.RT needs x ≥ 0 and 1 or more degrees of freedom.') : 1 - chiCdf(x, Math.trunc(df))) },
  CHIDIST: { min: 2, max: 2, call: numeric((x, df) => x < 0 || df < 1 ? errors.num('CHIDIST needs x ≥ 0 and 1 or more degrees of freedom.') : 1 - chiCdf(x, Math.trunc(df))) },
  'CHISQ.INV': { min: 2, max: 2, call: numeric((p, df) => p < 0 || p >= 1 || df < 1 ? errors.num('CHISQ.INV needs 0 ≤ p < 1 and 1 or more degrees of freedom.') : p === 0 ? 0 : inverse(x => chiCdf(x, Math.trunc(df)), p, 0, Math.max(1, df))) },
  'CHISQ.INV.RT': { min: 2, max: 2, call: numeric((p, df) => p <= 0 || p > 1 || df < 1 ? errors.num('CHISQ.INV.RT needs 0 < p ≤ 1 and 1 or more degrees of freedom.') : p === 1 ? 0 : inverse(x => chiCdf(x, Math.trunc(df)), 1 - p, 0, Math.max(1, df))) },
  CHIINV: { min: 2, max: 2, call: numeric((p, df) => p <= 0 || p > 1 || df < 1 ? errors.num('CHIINV needs 0 < p ≤ 1 and 1 or more degrees of freedom.') : p === 1 ? 0 : inverse(x => chiCdf(x, Math.trunc(df)), 1 - p, 0, Math.max(1, df))) },
  'CHISQ.TEST': { min: 2, max: 2, call: (args, ctx) => chiTest(args, ctx) },
  CHITEST: { min: 2, max: 2, call: (args, ctx) => chiTest(args, ctx) },
  'F.DIST': { min: 4, max: 4, call: withCumulative(([x, d1, d2], cumulative) => x < 0 || d1 < 1 || d2 < 1 ? errors.num('F.DIST needs x ≥ 0 and 1 or more degrees of freedom.') : cumulative ? fCdf(x, Math.trunc(d1), Math.trunc(d2)) : fPdf(x, Math.trunc(d1), Math.trunc(d2))) },
  'F.DIST.RT': { min: 3, max: 3, call: numeric((x, d1, d2) => x < 0 || d1 < 1 || d2 < 1 ? errors.num('F.DIST.RT needs x ≥ 0 and 1 or more degrees of freedom.') : 1 - fCdf(x, Math.trunc(d1), Math.trunc(d2))) },
  FDIST: { min: 3, max: 3, call: numeric((x, d1, d2) => x < 0 || d1 < 1 || d2 < 1 ? errors.num('FDIST needs x ≥ 0 and 1 or more degrees of freedom.') : 1 - fCdf(x, Math.trunc(d1), Math.trunc(d2))) },
  'F.INV': { min: 3, max: 3, call: numeric((p, d1, d2) => p < 0 || p >= 1 || d1 < 1 || d2 < 1 ? errors.num('F.INV needs 0 ≤ p < 1 and 1 or more degrees of freedom.') : p === 0 ? 0 : inverse(x => fCdf(x, Math.trunc(d1), Math.trunc(d2)), p, 0, 1)) },
  'F.INV.RT': { min: 3, max: 3, call: numeric((p, d1, d2) => p <= 0 || p > 1 || d1 < 1 || d2 < 1 ? errors.num('F.INV.RT needs 0 < p ≤ 1 and 1 or more degrees of freedom.') : p === 1 ? 0 : inverse(x => fCdf(x, Math.trunc(d1), Math.trunc(d2)), 1 - p, 0, 1)) },
  FINV: { min: 3, max: 3, call: numeric((p, d1, d2) => p <= 0 || p > 1 || d1 < 1 || d2 < 1 ? errors.num('FINV needs 0 < p ≤ 1 and 1 or more degrees of freedom.') : p === 1 ? 0 : inverse(x => fCdf(x, Math.trunc(d1), Math.trunc(d2)), 1 - p, 0, 1)) },
  'BINOM.DIST': { min: 4, max: 4, call: withCumulative(([k, n, p], cumulative) => { k = Math.trunc(k); n = Math.trunc(n); return k < 0 || k > n || p < 0 || p > 1 ? errors.num('BINOM.DIST needs 0 ≤ successes ≤ trials and 0 ≤ p ≤ 1.') : binomial(k, n, p, cumulative); }) },
  BINOMDIST: { min: 4, max: 4, call: withCumulative(([k, n, p], cumulative) => { k = Math.trunc(k); n = Math.trunc(n); return k < 0 || k > n || p < 0 || p > 1 ? errors.num('BINOMDIST needs 0 ≤ successes ≤ trials and 0 ≤ p ≤ 1.') : binomial(k, n, p, cumulative); }) },
  'BINOM.INV': { min: 3, max: 3, call: numeric((n, p, alpha) => binomialInverse(n, p, alpha)) },
  CRITBINOM: { min: 3, max: 3, call: numeric((n, p, alpha) => binomialInverse(n, p, alpha)) },
  'POISSON.DIST': { min: 3, max: 3, call: withCumulative(([k, m], cumulative) => k < 0 || m < 0 ? errors.num('POISSON.DIST needs x ≥ 0 and a mean ≥ 0.') : poisson(Math.trunc(k), m, cumulative)) },
  POISSON: { min: 3, max: 3, call: withCumulative(([k, m], cumulative) => k < 0 || m < 0 ? errors.num('POISSON needs x ≥ 0 and a mean ≥ 0.') : poisson(Math.trunc(k), m, cumulative)) },
  'EXPON.DIST': { min: 3, max: 3, call: withCumulative(([x, rate], cumulative) => x < 0 || rate <= 0 ? errors.num('EXPON.DIST needs x ≥ 0 and a rate above 0.') : cumulative ? 1 - Math.exp(-rate * x) : rate * Math.exp(-rate * x)) },
  EXPONDIST: { min: 3, max: 3, call: withCumulative(([x, rate], cumulative) => x < 0 || rate <= 0 ? errors.num('EXPONDIST needs x ≥ 0 and a rate above 0.') : cumulative ? 1 - Math.exp(-rate * x) : rate * Math.exp(-rate * x)) },
  'WEIBULL.DIST': { min: 4, max: 4, call: withCumulative(([x, a, b], cumulative) => x < 0 || a <= 0 || b <= 0 ? errors.num('WEIBULL.DIST needs x ≥ 0 and alpha and beta above 0.') : cumulative ? 1 - Math.exp(-((x / b) ** a)) : a / b ** a * x ** (a - 1) * Math.exp(-((x / b) ** a))) },
  WEIBULL: { min: 4, max: 4, call: withCumulative(([x, a, b], cumulative) => x < 0 || a <= 0 || b <= 0 ? errors.num('WEIBULL needs x ≥ 0 and alpha and beta above 0.') : cumulative ? 1 - Math.exp(-((x / b) ** a)) : a / b ** a * x ** (a - 1) * Math.exp(-((x / b) ** a))) },
  GAMMA: { min: 1, max: 1, call: numeric(x => Number.isInteger(x) && x <= 0 ? errors.num('GAMMA is not defined at 0 and negative whole numbers.') : sig15(gamma(x))) },
  GAMMALN: { min: 1, max: 1, call: numeric(x => x <= 0 ? errors.num('GAMMALN needs a number above 0.') : logGamma(x)) },
  'GAMMALN.PRECISE': { min: 1, max: 1, call: numeric(x => x <= 0 ? errors.num('GAMMALN.PRECISE needs a number above 0.') : logGamma(x)) },
  'GAMMA.DIST': { min: 4, max: 4, call: withCumulative(([x, a, b], cumulative) => x < 0 || a <= 0 || b <= 0 ? errors.num('GAMMA.DIST needs x ≥ 0 and alpha and beta above 0.') : cumulative ? gammaP(a, x / b) : Math.exp((a - 1) * Math.log(x) - x / b - logGamma(a) - a * Math.log(b))) },
  GAMMADIST: { min: 4, max: 4, call: withCumulative(([x, a, b], cumulative) => x < 0 || a <= 0 || b <= 0 ? errors.num('GAMMADIST needs x ≥ 0 and alpha and beta above 0.') : cumulative ? gammaP(a, x / b) : Math.exp((a - 1) * Math.log(x) - x / b - logGamma(a) - a * Math.log(b))) },
  'GAMMA.INV': { min: 3, max: 3, call: numeric((p, a, b) => p < 0 || p >= 1 || a <= 0 || b <= 0 ? errors.num('GAMMA.INV needs 0 ≤ p < 1 and alpha and beta above 0.') : p === 0 ? 0 : inverse(x => gammaP(a, x / b), p, 0, a * b)) },
  GAMMAINV: { min: 3, max: 3, call: numeric((p, a, b) => p < 0 || p >= 1 || a <= 0 || b <= 0 ? errors.num('GAMMAINV needs 0 ≤ p < 1 and alpha and beta above 0.') : p === 0 ? 0 : inverse(x => gammaP(a, x / b), p, 0, a * b)) },
  'BETA.DIST': { min: 4, max: 6, call: (args, ctx) => lifted(args, ctx, (xv, av, bv, cv, lowv = 0, highv = 1) => {
    const [x, a, b, low, high] = [xv, av, bv, lowv, highv].map(v => toNumber(v as Scalar));
    for (const n of [x, a, b, low, high]) if (isError(n)) return n;
    const cumulative = toBoolean(cv); if (isError(cumulative)) return cumulative;
    const [xn, an, bn, lo, hi] = [x, a, b, low, high] as number[];
    if (an <= 0 || bn <= 0 || xn < lo || xn > hi || lo === hi) return errors.num('BETA.DIST needs alpha and beta above 0 and A ≤ x ≤ B.');
    const z = (xn - lo) / (hi - lo);
    return cumulative ? betaI(z, an, bn) : Math.exp((an - 1) * Math.log(z) + (bn - 1) * Math.log(1 - z) - (logGamma(an) + logGamma(bn) - logGamma(an + bn))) / (hi - lo);
  }) },
  'BETA.INV': { min: 3, max: 5, call: numeric((p, a, b, low = 0, high = 1) => p <= 0 || p >= 1 || a <= 0 || b <= 0 || low >= high ? errors.num('BETA.INV needs 0 < p < 1, alpha and beta above 0 and A < B.') : (() => { const z = solveIncreasing(x => betaI(x, a, b), p, 0, 1); return z === null ? errors.num('The probability cannot be reached.') : low + z * (high - low); })()) },
  FISHER: { min: 1, max: 1, call: numeric(x => Math.abs(x) >= 1 ? errors.num('FISHER needs a number between −1 and 1.') : 0.5 * Math.log((1 + x) / (1 - x))) },
  FISHERINV: { min: 1, max: 1, call: numeric(y => Math.tanh(y)) },
  'Z.TEST': { min: 2, max: 3, call: (args, ctx) => zTest(args, ctx) },
  ZTEST: { min: 2, max: 3, call: (args, ctx) => zTest(args, ctx) },
  SUBTOTAL: { min: 2, max: 255, call: (args, ctx) => {
    const code = integerArg(args[0], ctx);
    if (isError(code)) return code;
    const stat = STATS[code > 100 ? code - 100 : code];
    if (!stat || (code > 11 && code < 101) || code > 111) return errors.value('SUBTOTAL takes 1-11 or 101-111.');
    const values = referencedCells(args.slice(1), ctx, { hidden: code > 100, errors: false, nested: true });
    return isError(values) ? values : applyStat(stat, values);
  } },
  AGGREGATE: { min: 3, max: 255, call: (args, ctx) => {
    const code = integerArg(args[0], ctx), option = integerArg(args[1], ctx);
    if (isError(code)) return code; if (isError(option)) return option;
    if (code < 1 || code > 19 || option < 0 || option > 7) return errors.value('AGGREGATE takes a function 1-19 and an option 0-7.');
    const skip = { hidden: [1, 3, 5, 7].includes(option), errors: [2, 3, 6, 7].includes(option), nested: option < 4 };
    if (code <= 13) {
      const values = referencedCells(args.slice(2), ctx, skip);
      return isError(values) ? values : applyStat(STATS[code], values);
    }
    const values = referencedCells([args[2]], ctx, skip);
    if (isError(values)) return values;
    const xs: number[] = [];
    for (const value of values) { if (isError(value)) return value; if (typeof value === 'number') xs.push(value); }
    const k = args.length > 3 ? numberArg(args[3], ctx) : errors.value('This AGGREGATE function needs k.');
    if (isError(k)) return k;
    const s = sorted(xs);
    switch (code) {
      case 14: return kth(xs, k, true);
      case 15: return kth(xs, k, false);
      case 16: return percentileInc(s, k);
      case 17: return quartile(s, k, false);
      case 18: return percentileExc(s, k);
      default: return quartile(s, k, true);
    }
  } },
});

function correl(args: EvalValue[], ctx: EvalContext): Scalar {
  const p = pairs(args[0], args[1], ctx);
  if (isError(p)) return p;
  const n = p.xs.length;
  if (n < 2) return errors.div0('There are fewer than two pairs of numbers.');
  const mx = mean(p.xs), my = mean(p.ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (p.xs[i] - mx) * (p.ys[i] - my); sxx += (p.xs[i] - mx) ** 2; syy += (p.ys[i] - my) ** 2; }
  return sxx === 0 || syy === 0 ? errors.div0('One of the arrays does not vary.') : sxy / Math.sqrt(sxx * syy);
}
function covariance(args: EvalValue[], ctx: EvalContext, sample: boolean): Scalar {
  const p = pairs(args[0], args[1], ctx);
  if (isError(p)) return p;
  const n = p.xs.length;
  if (n < (sample ? 2 : 1)) return errors.div0('There are too few pairs of numbers.');
  const mx = mean(p.xs), my = mean(p.ys);
  let total = 0;
  for (let i = 0; i < n; i++) total += (p.xs[i] - mx) * (p.ys[i] - my);
  return total / (sample ? n - 1 : n);
}
function forecast(args: EvalValue[], ctx: EvalContext): Scalar | ArrayValue {
  const r = regression(args[1], args[2], ctx);
  if (isError(r)) return r;
  if (r.sxx === 0) return errors.div0('The known x values do not vary.');
  const slope = r.sxy / r.sxx, intercept = r.my - slope * r.mx;
  return lifted([args[0]], ctx, x => { const n = toNumber(x); return isError(n) ? n : intercept + slope * n; });
}
/** TREND and GROWTH for one x variable (several x columns are listed as not yet supported). */
function trend(args: EvalValue[], ctx: EvalContext, exponential: boolean): Scalar | ReturnType<typeof array> {
  const ys = gridOf(args[0], ctx);
  if (isError(ys)) return ys;
  const yValues = flat(ys);
  const xGrid: Grid | FormulaError = args.length > 1 && args[1] !== null ? gridOf(args[1], ctx) : ys.map((row, r) => row.map((_, c) => ys.length === 1 ? c + 1 : r + 1));
  if (isError(xGrid)) return xGrid;
  const xValues = flat(xGrid);
  if (xValues.length !== yValues.length) return errors.ref('TREND with several x columns is not available yet; give one x value per known y.');
  const xs: number[] = [], ys2: number[] = [];
  for (let i = 0; i < xValues.length; i++) {
    const x = xValues[i], y = yValues[i];
    if (typeof x !== 'number' || typeof y !== 'number') return errors.value('The known values must be numbers.');
    if (exponential && y <= 0) return errors.num('GROWTH needs known y values above 0.');
    xs.push(x); ys2.push(exponential ? Math.log(y) : y);
  }
  const constant = args.length > 3 && args[3] !== null ? toBoolean(scalarArg(args[3], ctx)) : true;
  if (isError(constant)) return constant;
  const mx = constant ? mean(xs) : 0, my = constant ? mean(ys2) : 0;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys2[i] - my); sxx += (xs[i] - mx) ** 2; }
  if (sxx === 0) return errors.div0('The known x values do not vary.');
  const slope = sxy / sxx, intercept = my - slope * mx;
  const target = args.length > 2 && args[2] !== null ? args[2] : args.length > 1 && args[1] !== null ? args[1] : array(xGrid);
  return lifted([target], ctx, x => { const n = toNumber(x); if (isError(n)) return n; const y = intercept + slope * n; return exponential ? Math.exp(y) : y; });
}
const chiPdf = (x: number, df: number) => x === 0 ? (df === 2 ? 0.5 : df < 2 ? Infinity : 0) : Math.exp((df / 2 - 1) * Math.log(x) - x / 2 - (df / 2) * Math.log(2) - logGamma(df / 2));
const fPdf = (x: number, d1: number, d2: number) => x === 0 ? (d1 === 2 ? 1 : d1 < 2 ? Infinity : 0) : Math.exp(0.5 * (d1 * Math.log(d1 * x) + d2 * Math.log(d2) - (d1 + d2) * Math.log(d1 * x + d2)) - Math.log(x) - (logGamma(d1 / 2) + logGamma(d2 / 2) - logGamma((d1 + d2) / 2)));
function chiTest(args: EvalValue[], ctx: EvalContext): Scalar {
  const actual = gridOf(args[0], ctx), expected = gridOf(args[1], ctx);
  if (isError(actual)) return actual; if (isError(expected)) return expected;
  if (actual.length !== expected.length || actual[0].length !== expected[0].length) return errors.na('The two ranges must be the same size.');
  let statistic = 0;
  for (let r = 0; r < actual.length; r++) for (let c = 0; c < actual[0].length; c++) {
    const a = actual[r][c], e = expected[r][c];
    if (typeof a !== 'number' || typeof e !== 'number') continue;
    if (e === 0) return errors.div0('An expected value is 0.');
    statistic += (a - e) ** 2 / e;
  }
  const rows = actual.length, columns = actual[0].length;
  const df = rows > 1 && columns > 1 ? (rows - 1) * (columns - 1) : rows * columns - 1;
  return df < 1 ? errors.na('There are too few values for the test.') : 1 - chiCdf(statistic, df);
}
function binomialInverse(n: number, p: number, alpha: number): Scalar {
  n = Math.trunc(n);
  if (n < 0 || p < 0 || p > 1 || alpha < 0 || alpha > 1) return errors.num('BINOM.INV needs trials ≥ 0, 0 ≤ p ≤ 1 and 0 ≤ alpha ≤ 1.');
  let total = 0;
  for (let k = 0; k <= n; k++) { total += choose(n, k) * p ** k * (1 - p) ** (n - k); if (total >= alpha - 1e-15) return k; }
  return n;
}
function zTest(args: EvalValue[], ctx: EvalContext): Scalar {
  const xs = numbersOf([args[0]], ctx);
  if (isError(xs)) return xs;
  if (!xs.length) return errors.na('There are no numbers.');
  const mu = numberArg(args[1], ctx);
  if (isError(mu)) return mu;
  const sigma = args.length > 2 ? numberArg(args[2], ctx) : deviation(xs, true);
  if (isError(sigma)) return sigma;
  if (sigma === 0) return errors.div0('The numbers do not vary.');
  return 1 - normalCdf((mean(xs) - mu) / (sigma / Math.sqrt(xs.length)));
}
