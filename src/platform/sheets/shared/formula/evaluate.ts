import { compareValues, toNumber, toText } from './coerce';
import type { Node, StructuredNode } from './parse';
import { structuredArea, type TableShape } from './tables';
import { array, errors, FormulaError, isArray, isError, isLambda, isMulti, isRef, MAX_COLUMNS, MAX_ROWS, refText, type ArrayValue, type EvalValue, type RangeRef, type Scalar } from './values';

/** The evaluator (F-407 C1): a syntax tree and the cells it reads give a value. References stay references until an
 * operator or a function needs their values, so ROW, OFFSET, INDEX and the aggregates can tell a typed value from a
 * cell's. Operators work element by element on arrays (a 1-row or 1-column side is stretched to the other's size;
 * cells outside both are #N/A), which is how dynamic-array formulas spill. */

export type EvalContext = {
  /** The sheet and cell the formula is in (zero-based). */
  sheet: string; row: number; column: number;
  /** A cell's value; computing it first when it is a formula that is out of date. */
  cell(sheet: string, row: number, column: number): Scalar;
  /** The last used row and column of a sheet (whole columns and rows are read only that far); null when it does not exist. */
  extent(sheet: string): { rows: number; columns: number } | null;
  /** A defined name (workbook or sheet scope), as a syntax tree; undefined when there is none. */
  name(name: string, sheet: string): Node | undefined;
  /** A table by name, or (name null) the table holding a cell; undefined when there is none. */
  table?(name: string | null, sheet: string, row: number, column: number): TableShape | undefined;
  /** Called for each reference the formula reads, so the workbook can follow references only known when computing. */
  reads?(ref: RangeRef): void;
  /** A cell's formula, when it has one (ISFORMULA, FORMULATEXT, and SUBTOTAL skipping nested subtotals). */
  formulaOf?(sheet: string, row: number, column: number): { node: Node; text: string } | null;
  /** Whether a row is hidden by a filter or by hand (SUBTOTAL 101-111 and AGGREGATE skip them). */
  rowHidden?(sheet: string, row: number): 'filtered' | 'hidden' | null;
  /** The sheet names in order (SHEET, SHEETS). */
  sheetNames?(): string[];
  now(): number;
  random(): number;
  /** The cells a dynamic array formula spilled into (A1#); null when the cell is not the top-left of a spill. */
  spillRange?(sheet: string, row: number, column: number): RangeRef | null;
  /** Visits an area's values row by row without building it (fast path for aggregates); `visit` returns false to stop. */
  eachCell?(sheet: string, top: number, left: number, bottom: number, right: number, visit: (value: Scalar) => boolean | void): void;
  /** A column's typed values by row when nothing in that column is a formula or spilled (null otherwise), so an
   * aggregate can read it in a tight loop. Rows past the array's end are blank. */
  plainColumn?(sheet: string, column: number): readonly Scalar[] | null;
  /** A formula from an older file: a range where one value is expected gives the value on the formula's row or column. */
  legacy?: boolean;
  /** LET and LAMBDA names in scope (upper case). */
  locals?: Map<string, EvalValue>;
  /** LAMBDA parameters the call left out (ISOMITTED). */
  omitted?: Set<string>;
};

export type FunctionSpec = {
  min: number; max: number;
  /** Evaluated arguments (references stay references). */
  call?: (args: EvalValue[], ctx: EvalContext) => EvalValue;
  /** Arguments as syntax trees, for functions that decide what to evaluate (IF, IFERROR, LET, LAMBDA, CHOOSE…). */
  lazy?: (args: Node[], ctx: EvalContext, evaluate: (node: Node, ctx: EvalContext) => EvalValue) => EvalValue;
  /** Recomputed on every change (NOW, TODAY, RAND, OFFSET, INDIRECT). */
  volatile?: boolean;
};
const registry = new Map<string, FunctionSpec>();
export function defineFunctions(specs: Record<string, FunctionSpec>) { for (const [name, spec] of Object.entries(specs)) registry.set(name.toUpperCase(), spec); }
export const functionSpec = (name: string) => registry.get(name.toUpperCase());
export const functionNames = () => [...registry.keys()].sort();

/** The values of a reference: a scalar for one cell, an array for several. Whole columns/rows stop at the used extent. */
/** A reference cut to the sheet's used area when it runs to the sheet's edge (whole columns and rows). */
export function clipRef(ref: RangeRef, ctx: EvalContext): RangeRef | FormulaError {
  const extent = ctx.extent(ref.sheet);
  if (!extent) return errors.ref(`The sheet “${ref.sheet}” does not exist.`);
  const bottom = ref.bottom === MAX_ROWS - 1 ? Math.max(ref.top, Math.min(ref.bottom, extent.rows - 1)) : ref.bottom;
  const right = ref.right === MAX_COLUMNS - 1 ? Math.max(ref.left, Math.min(ref.right, extent.columns - 1)) : ref.right;
  if ((bottom - ref.top + 1) * (right - ref.left + 1) > 5_000_000) return errors.num('The range is too large to read at once (more than 5 million cells).');
  return bottom === ref.bottom && right === ref.right ? ref : { ...ref, bottom, right };
}
/** Visits a reference's values row by row, without building an array; `visit` returns false to stop. */
export function visitRef(ref: RangeRef, ctx: EvalContext, visit: (value: Scalar) => boolean | void): void {
  ctx.reads?.(ref);
  const area = clipRef(ref, ctx);
  if (isError(area)) { visit(area); return; }
  if (ctx.eachCell) { ctx.eachCell(area.sheet, area.top, area.left, area.bottom, area.right, visit); return; }
  for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) if (visit(ctx.cell(area.sheet, row, column)) === false) return;
}
export function refValues(ref: RangeRef, ctx: EvalContext): Scalar | ArrayValue {
  ctx.reads?.(ref);
  const area = clipRef(ref, ctx);
  if (isError(area)) return area;
  if (area.top === area.bottom && area.left === area.right) return ctx.cell(area.sheet, area.top, area.left);
  const width = area.right - area.left + 1;
  const rows: Scalar[][] = [];
  let line: Scalar[] = [];
  const take = (value: Scalar) => { line.push(value); if (line.length === width) { rows.push(line); line = []; } };
  if (ctx.eachCell) ctx.eachCell(area.sheet, area.top, area.left, area.bottom, area.right, take);
  else for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) take(ctx.cell(area.sheet, row, column));
  return array(rows);
}

/** A value with its references read: a scalar or an array (several areas are #VALUE!, a function value is #CALC!). */
export function deref(value: EvalValue, ctx: EvalContext): Scalar | ArrayValue {
  if (isRef(value)) return refValues(value, ctx);
  if (isMulti(value)) return errors.value('Several areas cannot be used here.');
  if (isLambda(value)) return errors.calc('A LAMBDA must be called with its values.');
  return value;
}
/** The one cell of a range on the formula's row or column (older files' implicit intersection), or #VALUE!. */
export function intersectWithCell(ref: RangeRef, ctx: EvalContext): RangeRef | FormulaError {
  if (ref.top === ref.bottom && ref.left === ref.right) return ref;
  if (ref.left === ref.right && ctx.row >= ref.top && ctx.row <= ref.bottom && ref.sheet.toLowerCase() === ctx.sheet.toLowerCase()) return { ...ref, top: ctx.row, bottom: ctx.row };
  if (ref.top === ref.bottom && ctx.column >= ref.left && ctx.column <= ref.right && ref.sheet.toLowerCase() === ctx.sheet.toLowerCase()) return { ...ref, left: ctx.column, right: ctx.column };
  return errors.value('The range does not share a row or column with this cell.');
}
/** A value where one value per element is expected (operators, scalar arguments): in an older file's formula a range
 * is first narrowed to the cell on the formula's row or column. */
export function operand(value: EvalValue, ctx: EvalContext): Scalar | ArrayValue {
  if (ctx.legacy && isRef(value)) { const cell = intersectWithCell(value, ctx); return isError(cell) ? cell : deref(cell, ctx); }
  return deref(value, ctx);
}
/** A single value: the top-left of an array (as a cell shows a 1×1 result). */
export function scalarOf(value: EvalValue, ctx: EvalContext): Scalar {
  const read = deref(value, ctx);
  return isArray(read) ? read.rows[0]?.[0] ?? null : read;
}

/** Applies f to two values element by element, stretching a single row, column or value to the other's size. */
export function lift2(a: Scalar | ArrayValue, b: Scalar | ArrayValue, f: (x: Scalar, y: Scalar) => Scalar): Scalar | ArrayValue {
  if (!isArray(a) && !isArray(b)) return f(a, b);
  const rowsA = isArray(a) ? a.rows.length : 1, colsA = isArray(a) ? a.rows[0].length : 1;
  const rowsB = isArray(b) ? b.rows.length : 1, colsB = isArray(b) ? b.rows[0].length : 1;
  const rows = Math.max(rowsA, rowsB), cols = Math.max(colsA, colsB);
  const at = (value: Scalar | ArrayValue, rowCount: number, colCount: number, row: number, column: number): Scalar | undefined => {
    if (!isArray(value)) return value;
    const r = rowCount === 1 ? 0 : row, c = colCount === 1 ? 0 : column;
    return r < rowCount && c < colCount ? value.rows[r][c] : undefined;
  };
  const out: Scalar[][] = [];
  for (let row = 0; row < rows; row++) {
    const line: Scalar[] = [];
    for (let column = 0; column < cols; column++) {
      const x = at(a, rowsA, colsA, row, column), y = at(b, rowsB, colsB, row, column);
      line.push(x === undefined || y === undefined ? errors.na('The arrays are of different sizes.') : f(x, y));
    }
    out.push(line);
  }
  return array(out);
}
/** Applies f to each element of a value. */
export function lift1(a: Scalar | ArrayValue, f: (x: Scalar) => Scalar): Scalar | ArrayValue {
  return isArray(a) ? array(a.rows.map(row => row.map(f))) : f(a);
}

const arithmetic = (op: string) => (x: Scalar, y: Scalar): Scalar => {
  const a = toNumber(x); if (isError(a)) return a;
  const b = toNumber(y); if (isError(b)) return b;
  let result: number;
  switch (op) {
    case '+': result = a + b; break;
    case '-': result = a - b; break;
    case '*': result = a * b; break;
    case '/': if (b === 0) return errors.div0('Division by zero.'); result = a / b; break;
    default:
      if (a === 0 && b === 0) return errors.num('0^0 is not defined.');
      if (a === 0 && b < 0) return errors.div0('Zero to a negative power.');
      result = Math.pow(a, b);
      if (Number.isNaN(result)) return errors.num('A negative number to a fractional power.');
  }
  return Number.isFinite(result) ? result : errors.num('The result is too large.');
};
const comparison = (op: string) => (x: Scalar, y: Scalar): Scalar => {
  if (isError(x)) return x;
  if (isError(y)) return y;
  const order = compareValues(x, y);
  switch (op) {
    case '=': return order === 0;
    case '<>': return order !== 0;
    case '<': return order < 0;
    case '>': return order > 0;
    case '<=': return order <= 0;
    default: return order >= 0;
  }
};
const concatenate = (x: Scalar, y: Scalar): Scalar => {
  const a = toText(x); if (isError(a)) return a;
  const b = toText(y); if (isError(b)) return b;
  return a + b;
};

/** The rectangle around two references on one sheet (the ":" operator). */
function bounding(a: EvalValue, b: EvalValue): EvalValue {
  if (!isRef(a) || !isRef(b)) return errors.value('“:” joins two references.');
  if (a.sheet !== b.sheet) return errors.ref('“:” cannot join references on two sheets.');
  return { kind: 'ref', sheet: a.sheet, top: Math.min(a.top, b.top), left: Math.min(a.left, b.left), bottom: Math.max(a.bottom, b.bottom), right: Math.max(a.right, b.right) };
}
/** The cells two references share (the space operator); #NULL! when they share none. */
function intersect(a: EvalValue, b: EvalValue): EvalValue {
  if (!isRef(a) || !isRef(b)) return errors.value('A space between values intersects references only.');
  const top = Math.max(a.top, b.top), left = Math.max(a.left, b.left), bottom = Math.min(a.bottom, b.bottom), right = Math.min(a.right, b.right);
  if (a.sheet !== b.sheet || top > bottom || left > right) return errors.null('The two ranges do not intersect.');
  return { kind: 'ref', sheet: a.sheet, top, left, bottom, right };
}

export function evaluate(node: Node, ctx: EvalContext): EvalValue {
  switch (node.type) {
    case 'number': return node.value;
    case 'string': return node.value;
    case 'boolean': return node.value;
    case 'error': return new FormulaError(node.code);
    case 'missing': return null;
    case 'cell': {
      const sheet = node.sheet ?? ctx.sheet;
      if (!ctx.extent(sheet)) return errors.ref(`The sheet “${sheet}” does not exist.`);
      return { kind: 'ref', sheet, top: node.address.row, left: node.address.column, bottom: node.address.row, right: node.address.column };
    }
    case 'area': {
      const sheet = node.sheet ?? ctx.sheet;
      if (!ctx.extent(sheet)) return errors.ref(`The sheet “${sheet}” does not exist.`);
      return { kind: 'ref', sheet, top: Math.min(node.start.row, node.end.row), left: Math.min(node.start.column, node.end.column), bottom: Math.max(node.start.row, node.end.row), right: Math.max(node.start.column, node.end.column) };
    }
    case 'name': {
      const local = ctx.locals?.get(node.name.toUpperCase());
      if (local !== undefined) return local;
      const defined = ctx.name(node.name, ctx.sheet);
      // A defined name computes on its own: the cell's LET and LAMBDA names do not reach into it.
      if (defined) return evaluate(defined, { ...ctx, locals: undefined, omitted: undefined });
      // A table's name alone is its data rows.
      if (ctx.table?.(node.name, ctx.sheet, ctx.row, ctx.column)) return evaluate({ type: 'structured', table: node.name, items: [], first: null, last: null }, ctx);
      return errors.name(`“${node.name}” is not a defined name.`);
    }
    case 'structured': return structuredRef(node, ctx);
    case 'spill': {
      const sheet = node.sheet ?? ctx.sheet;
      if (!ctx.extent(sheet)) return errors.ref(`The sheet “${sheet}” does not exist.`);
      const anchor: RangeRef = { kind: 'ref', sheet, top: node.address.row, left: node.address.column, bottom: node.address.row, right: node.address.column };
      ctx.reads?.(anchor);
      // Reading the anchor first brings its spill up to date.
      ctx.cell(sheet, anchor.top, anchor.left);
      return ctx.spillRange?.(sheet, anchor.top, anchor.left) ?? errors.ref(`${refText(anchor)} does not spill.`);
    }
    case 'invoke': {
      const target = evaluate(node.target, ctx);
      if (isError(target)) return target;
      if (!isLambda(target)) return errors.value('Only a LAMBDA can be called with values.');
      return target.call(node.args.map(arg => evaluate(arg, ctx)));
    }
    case 'array': return array(node.rows.map(row => row.map(item => scalarOf(evaluate(item, ctx), ctx))));
    case 'unary': {
      const value = operand(evaluate(node.arg, ctx), ctx);
      return lift1(value, x => { const n = toNumber(x); return isError(n) ? n : node.op === '-' ? -n : n; });
    }
    case 'percent': return lift1(operand(evaluate(node.arg, ctx), ctx), x => { const n = toNumber(x); return isError(n) ? n : n / 100; });
    case 'binary': {
      if (node.op === ':') return bounding(evaluate(node.left, ctx), evaluate(node.right, ctx));
      if (node.op === ' ') return intersect(evaluate(node.left, ctx), evaluate(node.right, ctx));
      if (node.op === ',') {
        const left = evaluate(node.left, ctx), right = evaluate(node.right, ctx);
        const areas = [...(isMulti(left) ? left.areas : isRef(left) ? [left] : []), ...(isMulti(right) ? right.areas : isRef(right) ? [right] : [])];
        if (areas.length === 0 || (!isRef(left) && !isMulti(left)) || (!isRef(right) && !isMulti(right))) return errors.value('“,” joins references only.');
        return { kind: 'multi', areas };
      }
      const left = operand(evaluate(node.left, ctx), ctx), right = operand(evaluate(node.right, ctx), ctx);
      if (node.op === '&') return lift2(left, right, concatenate);
      if (['+', '-', '*', '/', '^'].includes(node.op)) return lift2(left, right, arithmetic(node.op));
      return lift2(left, right, comparison(node.op));
    }
    case 'call': {
      // A LET or LAMBDA name holding a function value is called like a function: =LET(f, LAMBDA(x, x*2), f(3)).
      const local = ctx.locals?.get(node.name);
      if (local !== undefined && isLambda(local)) return local.call(node.args.map(arg => evaluate(arg, ctx)));
      const spec = registry.get(node.name);
      if (!spec) {
        // A defined name that holds a LAMBDA is a function of the workbook: =Double(4) after Double = LAMBDA(x, x*2).
        const defined = ctx.name(node.name, ctx.sheet);
        if (!defined) return errors.name(`The function ${node.name} is not available.`);
        const target = evaluate(defined, { ...ctx, locals: undefined, omitted: undefined });
        if (isError(target)) return target;
        return isLambda(target) ? target.call(node.args.map(arg => evaluate(arg, ctx))) : errors.value(`“${node.name}” is a name, not a function.`);
      }
      if (node.args.length < spec.min || node.args.length > spec.max) return errors.value(`${node.name} takes ${spec.min === spec.max ? spec.min : `${spec.min} to ${spec.max}`} argument${spec.max === 1 ? '' : 's'}.`);
      if (spec.lazy) return spec.lazy(node.args, ctx, evaluate);
      return spec.call!(node.args.map(arg => evaluate(arg, ctx)), ctx);
    }
  }
}

/** The cells a structured reference names, as a reference. */
function structuredRef(node: StructuredNode, ctx: EvalContext): EvalValue {
  const table = ctx.table?.(node.table, ctx.sheet, ctx.row, ctx.column);
  if (!table) return node.table ? errors.name(`There is no table called “${node.table}”.`) : errors.ref('This names a table column, and this cell is not in a table.');
  const area = structuredArea(table, node, ctx.row, ctx.column, ctx.sheet);
  if ('problem' in area) return area.problem === 'value' ? errors.value(area.reason) : errors.ref(area.reason);
  return { kind: 'ref', sheet: table.sheet, ...area };
}

/** The names of the functions a formula calls, for volatility and for the "not available" list. */
export function calledFunctions(node: Node, into = new Set<string>()): Set<string> {
  if (node.type === 'call') { into.add(node.name); node.args.forEach(arg => calledFunctions(arg, into)); }
  else if (node.type === 'unary' || node.type === 'percent') calledFunctions(node.arg, into);
  else if (node.type === 'binary') { calledFunctions(node.left, into); calledFunctions(node.right, into); }
  else if (node.type === 'array') node.rows.flat().forEach(item => calledFunctions(item, into));
  else if (node.type === 'invoke') { calledFunctions(node.target, into); node.args.forEach(arg => calledFunctions(arg, into)); }
  return into;
}
