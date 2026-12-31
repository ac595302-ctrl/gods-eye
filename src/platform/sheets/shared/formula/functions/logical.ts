import { argumentValues, flat, gridOf, integerArg, lifted, sameValue, scalarArg } from '../args';
import { toBoolean, toNumber } from '../coerce';
import { defineFunctions, deref, type EvalContext } from '../evaluate';
import type { Node } from '../parse';
import { array, errors, FormulaError, isArray, isError, isLambda, isMulti, isRef, type ArrayValue, type EvalValue, type LambdaValue, type Scalar } from '../values';

/** Logical, LET/LAMBDA and information functions (F-407 C1). IF, IFS, SWITCH, CHOOSE and IFERROR evaluate only the
 * branch they return, so =IF(A1=0, 0, 1/A1) never computes the division it skips. */

type Evaluate = (node: Node, ctx: EvalContext) => EvalValue;

/** A condition: one value, or an array of them (then IF answers element by element). */
function conditionOf(value: EvalValue, ctx: EvalContext): boolean | FormulaError | ArrayValue {
  const read = deref(value, ctx);
  if (isArray(read)) return read;
  return toBoolean(read);
}
/** Picks element by element from two branches by an array of conditions. */
function pickByArray(conditions: ArrayValue, whenTrue: EvalValue, whenFalse: EvalValue, ctx: EvalContext): ArrayValue {
  const t = deref(whenTrue, ctx), f = deref(whenFalse, ctx);
  const at = (value: Scalar | ArrayValue, row: number, column: number): Scalar => {
    if (!isArray(value)) return value;
    const r = value.rows.length === 1 ? 0 : row, c = value.rows[0].length === 1 ? 0 : column;
    return value.rows[r]?.[c] ?? errors.na('The arrays are of different sizes.');
  };
  return array(conditions.rows.map((line, r) => line.map((condition, c) => {
    const truth = toBoolean(condition);
    if (isError(truth)) return truth;
    return at(truth ? t : f, r, c);
  })));
}

function ifFunction(args: Node[], ctx: EvalContext, evaluate: Evaluate): EvalValue {
  const condition = conditionOf(evaluate(args[0], ctx), ctx);
  if (isError(condition)) return condition;
  const branch = (index: number): EvalValue => index < args.length ? (args[index].type === 'missing' ? 0 : evaluate(args[index], ctx)) : false;
  if (isArray(condition)) return pickByArray(condition, branch(1), branch(2), ctx);
  return branch(condition ? 1 : 2);
}

function ifError(args: Node[], ctx: EvalContext, evaluate: Evaluate, only?: '#N/A'): EvalValue {
  const value = evaluate(args[0], ctx);
  const read = isMulti(value) ? errors.value('Several areas cannot be used here.') : isLambda(value) ? errors.calc('A LAMBDA must be called with its values.') : deref(value, ctx);
  const caught = (item: Scalar) => isError(item) && (!only || item.code === only);
  if (isArray(read)) {
    if (!read.rows.some(row => row.some(caught))) return read;
    const fallback = deref(evaluate(args[1], ctx), ctx);
    return array(read.rows.map((row, r) => row.map((item, c) => {
      if (!caught(item)) return item;
      if (!isArray(fallback)) return fallback;
      return fallback.rows[fallback.rows.length === 1 ? 0 : r]?.[fallback.rows[0].length === 1 ? 0 : c] ?? errors.na('The arrays are of different sizes.');
    })));
  }
  if (!caught(read)) return value === null ? 0 : isRef(value) ? (read === null ? 0 : read) : read;
  const fallback = args[1].type === 'missing' ? 0 : evaluate(args[1], ctx);
  return fallback;
}

/** AND, OR and XOR read TRUE/FALSE and numbers; text in references is skipped, typed text must be TRUE or FALSE. */
function logicalValues(args: EvalValue[], ctx: EvalContext): boolean[] | FormulaError {
  const out: boolean[] = [];
  for (const { value, typed } of argumentValues(args, ctx)) {
    if (isError(value)) return value;
    if (typeof value === 'boolean') out.push(value);
    else if (typeof value === 'number') out.push(value !== 0);
    else if (typed && typeof value === 'string') { const truth = toBoolean(value); if (isError(truth)) return truth; out.push(truth); }
    else if (typed && value === null) out.push(false);
  }
  return out.length ? out : errors.value('There are no TRUE/FALSE values to combine.');
}

/** The name a LET or LAMBDA parameter node gives. */
const parameterName = (node: Node) => node.type === 'name' && !/[\s]/.test(node.name) ? node.name.toUpperCase() : null;

function makeLambda(args: Node[], ctx: EvalContext, evaluate: Evaluate): EvalValue {
  const params: string[] = [];
  for (const node of args.slice(0, -1)) {
    const name = parameterName(node);
    if (!name) return errors.value('LAMBDA parameters must be names.');
    if (params.includes(name)) return errors.value(`The LAMBDA parameter ${name} appears twice.`);
    params.push(name);
  }
  const body = args[args.length - 1];
  const scope = ctx.locals;
  const lambda: LambdaValue = {
    kind: 'lambda', params,
    call: (values: EvalValue[]) => {
      if (values.length > params.length) return errors.value(`This LAMBDA takes ${params.length} value${params.length === 1 ? '' : 's'}.`);
      const locals = new Map(scope ?? []);
      const omitted = new Set<string>();
      params.forEach((name, index) => {
        if (index < values.length) locals.set(name, values[index]);
        else { locals.set(name, null); omitted.add(name); }
      });
      return evaluate(body, { ...ctx, locals, omitted });
    },
  };
  return lambda;
}
function lambdaArg(value: EvalValue, arity: number, name: string): LambdaValue | FormulaError {
  if (isError(value)) return value;
  if (!isLambda(value)) return errors.value(`${name} needs a LAMBDA as its last argument.`);
  if (value.params.length !== arity) return errors.value(`${name} needs a LAMBDA with ${arity} parameter${arity === 1 ? '' : 's'}.`);
  return value;
}
/** One value from a LAMBDA call; several cells give #CALC! (an array cannot sit inside one element). */
function single(value: EvalValue, ctx: EvalContext): Scalar {
  if (isLambda(value)) return errors.calc('A LAMBDA must be called with its values.');
  const read = deref(value, ctx);
  if (!isArray(read)) return read;
  return read.rows.length === 1 && read.rows[0].length === 1 ? read.rows[0][0] : errors.calc('Each result must be a single value, not an array.');
}

defineFunctions({
  IF: { min: 1, max: 3, lazy: ifFunction },
  IFS: { min: 2, max: 254, lazy: (args, ctx, evaluate) => {
    if (args.length % 2) return errors.value('IFS takes pairs of a condition and a value.');
    for (let i = 0; i < args.length; i += 2) {
      const condition = conditionOf(evaluate(args[i], ctx), ctx);
      if (isError(condition)) return condition;
      if (isArray(condition)) return errors.value('IFS takes one condition at a time.');
      if (condition) return evaluate(args[i + 1], ctx);
    }
    return errors.na('No condition is TRUE.');
  } },
  IFERROR: { min: 2, max: 2, lazy: (args, ctx, evaluate) => ifError(args, ctx, evaluate) },
  IFNA: { min: 2, max: 2, lazy: (args, ctx, evaluate) => ifError(args, ctx, evaluate, '#N/A') },
  AND: { min: 1, max: 255, call: (args, ctx) => { const values = logicalValues(args, ctx); return isError(values) ? values : values.every(Boolean); } },
  OR: { min: 1, max: 255, call: (args, ctx) => { const values = logicalValues(args, ctx); return isError(values) ? values : values.some(Boolean); } },
  XOR: { min: 1, max: 255, call: (args, ctx) => { const values = logicalValues(args, ctx); return isError(values) ? values : values.filter(Boolean).length % 2 === 1; } },
  NOT: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => { const truth = toBoolean(value); return isError(truth) ? truth : !truth; }) },
  TRUE: { min: 0, max: 0, call: () => true },
  FALSE: { min: 0, max: 0, call: () => false },
  SWITCH: { min: 3, max: 254, lazy: (args, ctx, evaluate) => {
    const subject = scalarArg(evaluate(args[0], ctx), ctx);
    if (isError(subject)) return subject;
    const pairs = args.length - 1;
    for (let i = 1; i + 1 < args.length; i += 2) {
      const candidate = scalarArg(evaluate(args[i], ctx), ctx);
      if (isError(candidate)) return candidate;
      if (sameValue(subject, candidate)) return evaluate(args[i + 1], ctx);
    }
    return pairs % 2 === 1 ? evaluate(args[args.length - 1], ctx) : errors.na('No value matches and there is no default.');
  } },
  CHOOSE: { min: 2, max: 255, lazy: (args, ctx, evaluate) => {
    const index = deref(evaluate(args[0], ctx), ctx);
    if (isArray(index)) {
      const options = args.slice(1).map(arg => deref(evaluate(arg, ctx), ctx));
      return array(index.rows.map((row, r) => row.map((cell, c) => {
        const n = toNumber(cell); if (isError(n)) return n;
        const pick = options[Math.trunc(n) - 1];
        if (pick === undefined) return errors.value('The index is outside the list of values.');
        return isArray(pick) ? pick.rows[pick.rows.length === 1 ? 0 : r]?.[pick.rows[0].length === 1 ? 0 : c] ?? errors.na('The arrays are of different sizes.') : pick;
      })));
    }
    const n = toNumber(index);
    if (isError(n)) return n;
    const position = Math.trunc(n);
    if (position < 1 || position >= args.length) return errors.value('The index is outside the list of values.');
    return args[position].type === 'missing' ? 0 : evaluate(args[position], ctx);
  } },
  LET: { min: 3, max: 253, lazy: (args, ctx, evaluate) => {
    if (args.length % 2 === 0) return errors.value('LET takes pairs of a name and a value, then a calculation.');
    const locals = new Map(ctx.locals ?? []);
    let scope: EvalContext = { ...ctx, locals };
    for (let i = 0; i + 1 < args.length; i += 2) {
      const name = parameterName(args[i]);
      if (!name) return errors.value('LET names must be plain names.');
      locals.set(name, evaluate(args[i + 1], scope));
      scope = { ...ctx, locals };
    }
    return evaluate(args[args.length - 1], scope);
  } },
  LAMBDA: { min: 1, max: 254, lazy: makeLambda },
  ISOMITTED: { min: 1, max: 1, lazy: (args, ctx) => { const name = parameterName(args[0]); return name !== null && (ctx.omitted?.has(name) ?? false); } },
  MAP: { min: 2, max: 254, call: (args, ctx) => {
    const fn = lambdaArg(args[args.length - 1], args.length - 1, 'MAP');
    if (isError(fn)) return fn;
    const grids = [];
    for (const arg of args.slice(0, -1)) { const grid = gridOf(arg, ctx); if (isError(grid)) return grid; grids.push(grid); }
    const rows = Math.max(...grids.map(grid => grid.length)), columns = Math.max(...grids.map(grid => grid[0].length));
    return array(Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => {
      const values: Scalar[] = [];
      for (const grid of grids) {
        const value = grid[grid.length === 1 ? 0 : r]?.[grid[0].length === 1 ? 0 : c];
        if (value === undefined) return errors.na('The arrays are of different sizes.');
        values.push(value);
      }
      return single(fn.call(values), ctx);
    })));
  } },
  REDUCE: { min: 3, max: 3, call: (args, ctx) => {
    const fn = lambdaArg(args[2], 2, 'REDUCE');
    if (isError(fn)) return fn;
    const grid = gridOf(args[1], ctx);
    if (isError(grid)) return grid;
    let accumulator: EvalValue = args[0];
    for (const value of flat(grid)) accumulator = fn.call([accumulator, value]);
    return accumulator;
  } },
  SCAN: { min: 3, max: 3, call: (args, ctx) => {
    const fn = lambdaArg(args[2], 2, 'SCAN');
    if (isError(fn)) return fn;
    const grid = gridOf(args[1], ctx);
    if (isError(grid)) return grid;
    let accumulator: EvalValue = args[0];
    return array(grid.map(row => row.map(value => { accumulator = single(fn.call([accumulator, value]), ctx); return accumulator as Scalar; })));
  } },
  BYROW: { min: 2, max: 2, call: (args, ctx) => {
    const fn = lambdaArg(args[1], 1, 'BYROW');
    if (isError(fn)) return fn;
    const grid = gridOf(args[0], ctx);
    if (isError(grid)) return grid;
    return array(grid.map(row => [single(fn.call([array([row])]), ctx)]));
  } },
  BYCOL: { min: 2, max: 2, call: (args, ctx) => {
    const fn = lambdaArg(args[1], 1, 'BYCOL');
    if (isError(fn)) return fn;
    const grid = gridOf(args[0], ctx);
    if (isError(grid)) return grid;
    return array([grid[0].map((_, c) => single(fn.call([array(grid.map(row => [row[c]]))]), ctx))]);
  } },
  MAKEARRAY: { min: 3, max: 3, call: (args, ctx) => {
    const rows = integerArg(args[0], ctx), columns = integerArg(args[1], ctx);
    if (isError(rows)) return rows; if (isError(columns)) return columns;
    if (rows < 1 || columns < 1) return errors.value('MAKEARRAY needs at least one row and one column.');
    const fn = lambdaArg(args[2], 2, 'MAKEARRAY');
    if (isError(fn)) return fn;
    return array(Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => single(fn.call([r + 1, c + 1]), ctx))));
  } },

  // ---------- information ----------
  ISBLANK: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => value === null) },
  ISNUMBER: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => typeof value === 'number') },
  ISTEXT: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => typeof value === 'string') },
  ISNONTEXT: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => typeof value !== 'string') },
  ISLOGICAL: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => typeof value === 'boolean') },
  ISERROR: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => isError(value)) },
  ISERR: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => isError(value) && value.code !== '#N/A') },
  ISNA: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => isError(value) && value.code === '#N/A') },
  ISEVEN: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => { if (typeof value === 'boolean') return errors.value('ISEVEN needs a number.'); const n = toNumber(value); return isError(n) ? n : Math.trunc(n) % 2 === 0; }) },
  ISODD: { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => { if (typeof value === 'boolean') return errors.value('ISODD needs a number.'); const n = toNumber(value); return isError(n) ? n : Math.abs(Math.trunc(n) % 2) === 1; }) },
  ISREF: { min: 1, max: 1, lazy: (args, ctx, evaluate) => { const value = evaluate(args[0], ctx); return isRef(value) || isMulti(value); } },
  ISFORMULA: { min: 1, max: 1, lazy: (args, ctx, evaluate) => {
    const value = evaluate(args[0], ctx);
    if (!isRef(value)) return errors.value('ISFORMULA needs a reference.');
    return Boolean(ctx.formulaOf?.(value.sheet, value.top, value.left));
  } },
  FORMULATEXT: { min: 1, max: 1, lazy: (args, ctx, evaluate) => {
    const value = evaluate(args[0], ctx);
    if (!isRef(value)) return errors.value('FORMULATEXT needs a reference.');
    const formula = ctx.formulaOf?.(value.sheet, value.top, value.left);
    return formula ? `=${formula.text}` : errors.na('The cell has no formula.');
  } },
  'ERROR.TYPE': { min: 1, max: 1, call: (args, ctx) => lifted(args, ctx, value => {
    if (!isError(value)) return errors.na('The value is not an error.');
    return { '#NULL!': 1, '#DIV/0!': 2, '#VALUE!': 3, '#REF!': 4, '#NAME?': 5, '#NUM!': 6, '#N/A': 7, '#GETTING_DATA': 8, '#SPILL!': 9, '#CALC!': 14 }[value.code];
  }) },
  TYPE: { min: 1, max: 1, call: (args, ctx) => {
    const value = args[0];
    if (isMulti(value)) return 16;
    if (isLambda(value)) return 128;
    const read = deref(value, ctx);
    if (isArray(read)) return 64;
    return read === null || typeof read === 'number' ? 1 : typeof read === 'string' ? 2 : typeof read === 'boolean' ? 4 : 16;
  } },
  N: { min: 1, max: 1, call: (args, ctx) => {
    const value = scalarArg(args[0], ctx);
    return typeof value === 'number' || isError(value) ? value : typeof value === 'boolean' ? (value ? 1 : 0) : 0;
  } },
  T: { min: 1, max: 1, call: (args, ctx) => { const value = scalarArg(args[0], ctx); return typeof value === 'string' || isError(value) ? value : ''; } },
  NA: { min: 0, max: 0, call: () => errors.na() },
  SHEET: { min: 0, max: 1, lazy: (args, ctx, evaluate) => {
    const names = ctx.sheetNames?.() ?? [ctx.sheet];
    if (!args.length) return names.indexOf(ctx.sheet) + 1;
    const value = evaluate(args[0], ctx);
    if (isRef(value)) return names.indexOf(value.sheet) + 1;
    const text = scalarArg(value, ctx);
    const index = typeof text === 'string' ? names.findIndex(name => name.toLowerCase() === text.toLowerCase()) : -1;
    return index >= 0 ? index + 1 : errors.na('There is no sheet with that name.');
  } },
  SHEETS: { min: 0, max: 1, lazy: (args, ctx, evaluate) => {
    if (!args.length) return (ctx.sheetNames?.() ?? [ctx.sheet]).length;
    const value = evaluate(args[0], ctx);
    return isRef(value) ? 1 : isMulti(value) ? new Set(value.areas.map(area => area.sheet)).size : errors.value('SHEETS needs a reference.');
  } },
});
