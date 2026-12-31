import { booleanArg, flat, fromGrid, gridOf, integerArg, lifted, numberArg, optional, sameValue, scalarArg, textArg, wildcardTest, type Grid } from '../args';
import { compareValues, toBoolean, toNumber, toText } from '../coerce';
import { defineFunctions, deref, evaluate as evaluateNode, intersectWithCell, type EvalContext } from '../evaluate';
import { parseFormula } from '../parse';
import { array, columnName, errors, FormulaError, isArray, isError, isLambda, isMulti, isRef, MAX_COLUMNS, MAX_ROWS, refColumns, refRows, sheetPrefix, type EvalValue, type RangeRef, type Scalar } from '../values';

/** Lookup, reference and dynamic-array functions (F-407 C1). INDEX, OFFSET, INDIRECT, CHOOSE and XLOOKUP give
 * references when they can, so their results work inside A1:INDEX(…) and other reference operators. */

type Comparable = Exclude<Scalar, FormulaError>;
const typeOf = (value: Scalar) => value === null ? 'blank' : isError(value) ? 'error' : typeof value;

/** The position of the last value ≤ target (ascending) or ≥ target (descending), by binary search over a vector, as
 * approximate VLOOKUP and MATCH do. The found value must be of the target's type; -1 when there is none. */
function binarySearch(values: Scalar[], target: Comparable, descending: boolean): number {
  let low = 0, high = values.length - 1, found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const value = values[mid];
    if (value === null || isError(value)) {
      // Skip blanks and errors toward the nearest comparable value below.
      let probe = mid - 1;
      while (probe >= low && (values[probe] === null || isError(values[probe]))) probe--;
      if (probe < low) { low = mid + 1; continue; }
      const order = compareValues(values[probe] as Comparable, target);
      if (descending ? order >= 0 : order <= 0) { found = probe; low = mid + 1; } else high = probe - 1;
      continue;
    }
    const order = compareValues(value, target);
    if (descending ? order >= 0 : order <= 0) { found = mid; low = mid + 1; } else high = mid - 1;
  }
  return found >= 0 && typeOf(values[found]) === typeOf(target) ? found : -1;
}
/** The first exact match (text ignores case; * ? ~ are wildcards when asked), or -1. */
function exactIndex(values: Scalar[], target: Scalar, wildcards: boolean, reverse = false): number {
  const test = wildcards && typeof target === 'string' && /[*?~]/.test(target) ? wildcardTest(target) : null;
  const order = reverse ? values.map((_, i) => values.length - 1 - i) : values.map((_, i) => i);
  for (const i of order) {
    const value = values[i];
    if (test ? typeof value === 'string' && test(value) : sameValue(value, target)) return i;
  }
  return -1;
}
const notFound = (target: Scalar) => errors.na(`${typeof target === 'string' ? `“${target}”` : toText(target as Scalar) as string} is not found.`);

/** A vector's values (one row or one column), or #N/A when the range is two-dimensional. */
function vector(value: EvalValue, ctx: EvalContext): Scalar[] | FormulaError {
  const grid = gridOf(value, ctx);
  if (isError(grid)) return grid;
  if (grid.length > 1 && grid[0].length > 1) return errors.na('A lookup range must be one row or one column.');
  return flat(grid);
}

function match(target: Scalar, values: Scalar[], type: number): number | FormulaError {
  if (isError(target)) return target;
  if (target === null) target = 0;
  if (type === 0) { const i = exactIndex(values, target, true); return i < 0 ? notFound(target) : i + 1; }
  const i = binarySearch(values, target as Comparable, type < 0);
  return i < 0 ? notFound(target) : i + 1;
}

/** XLOOKUP and XMATCH searching: match mode 0 exact, -1 exact or next smaller, 1 exact or next larger, 2 wildcard;
 * search mode 1 first-to-last, -1 last-to-first, 2 binary ascending, -2 binary descending. */
function xSearch(target: Scalar, values: Scalar[], matchMode: number, searchMode: number): number | FormulaError {
  if (isError(target)) return target;
  if (![0, -1, 1, 2].includes(matchMode)) return errors.value('The match mode must be 0, -1, 1 or 2.');
  if (![1, -1, 2, -2].includes(searchMode)) return errors.value('The search mode must be 1, -1, 2 or -2.');
  if (target === null) target = '';
  if (Math.abs(searchMode) === 2) {
    if (matchMode === 2) return errors.value('Wildcards cannot be used with a binary search.');
    const descending = searchMode === -2;
    // pos = how many leading values are ≤ target (ascending) or ≥ target (descending).
    const before = (value: Scalar) => !isError(value) && (descending ? compareValues(value, target as Comparable) >= 0 : compareValues(value, target as Comparable) <= 0);
    let low = 0, high = values.length;
    while (low < high) { const mid = (low + high) >> 1; if (before(values[mid])) low = mid + 1; else high = mid; }
    const pos = low;
    const sameType = (i: number) => i >= 0 && i < values.length && typeOf(values[i]) === typeOf(target);
    if (sameType(pos - 1) && sameValue(values[pos - 1], target)) return pos - 1;
    if (matchMode === 0) return -1;
    // Next smaller sits before pos when ascending and at pos when descending; next larger the other way.
    const candidate = (matchMode === -1) !== descending ? pos - 1 : pos;
    return sameType(candidate) ? candidate : -1;
  }
  const reverse = searchMode === -1;
  const exact = exactIndex(values, target, matchMode === 2, reverse);
  if (exact >= 0 || matchMode === 0 || matchMode === 2) return exact;
  // Next smaller or larger: the closest value of the same type on that side.
  let best = -1;
  const order = reverse ? values.map((_, i) => values.length - 1 - i) : values.map((_, i) => i);
  for (const i of order) {
    const value = values[i];
    if (typeOf(value) !== typeOf(target)) continue;
    const side = compareValues(value as Comparable, target as Comparable);
    if (matchMode === -1 ? side >= 0 : side <= 0) continue;
    if (best < 0) { best = i; continue; }
    const closer = compareValues(value as Comparable, values[best] as Comparable);
    if (matchMode === -1 ? closer > 0 : closer < 0) best = i;
  }
  return best;
}

/** Row `index` (zero-based) of a reference or array, as a reference when possible. */
function rowOf(value: EvalValue, index: number, ctx: EvalContext): EvalValue {
  if (isRef(value)) return { ...value, top: value.top + index, bottom: value.top + index };
  const grid = gridOf(value, ctx);
  return isError(grid) ? grid : fromGrid([grid[index]]);
}
function columnOf(value: EvalValue, index: number, ctx: EvalContext): EvalValue {
  if (isRef(value)) return { ...value, left: value.left + index, right: value.left + index };
  const grid = gridOf(value, ctx);
  return isError(grid) ? grid : fromGrid(grid.map(row => [row[index]]));
}
const sizeOf = (value: EvalValue, ctx: EvalContext): { rows: number; columns: number } | FormulaError => {
  if (isRef(value)) return { rows: refRows(value), columns: refColumns(value) };
  const grid = gridOf(value, ctx);
  return isError(grid) ? grid : { rows: grid.length, columns: grid[0].length };
};

function lookupTable(args: EvalValue[], ctx: EvalContext, vertical: boolean): EvalValue {
  const table = args[1];
  const size = sizeOf(table, ctx);
  if (isError(size)) return size;
  const index = integerArg(args[2], ctx);
  if (isError(index)) return index;
  const limit = vertical ? size.columns : size.rows;
  if (index < 1) return errors.value('The column number must be 1 or more.');
  if (index > limit) return errors.ref('The column number is past the table’s edge.');
  const approximate = optional(args, 3, v => booleanArg(v, ctx), true);
  if (isError(approximate)) return approximate;
  const keys = vertical ? columnOf(table, 0, ctx) : rowOf(table, 0, ctx);
  const keyValues = gridOf(keys, ctx);
  if (isError(keyValues)) return keyValues;
  const values = flat(keyValues);
  const one = (target: Scalar): Scalar => {
    if (isError(target)) return target;
    const position = approximate ? binarySearch(values, (target ?? 0) as Comparable, false) : exactIndex(values, target ?? 0, true);
    if (position < 0) return notFound(target);
    const cell = vertical ? rowOf(columnOf(table, index - 1, ctx), position, ctx) : columnOf(rowOf(table, index - 1, ctx), position, ctx);
    const read = deref(cell, ctx);
    return isArray(read) ? read.rows[0][0] : read;
  };
  const target = deref(args[0], ctx);
  return isArray(target) ? array(target.rows.map(row => row.map(one))) : one(target);
}

function indexFunction(args: EvalValue[], ctx: EvalContext): EvalValue {
  let source = args[0];
  if (isMulti(source)) {
    const area = optional(args, 3, v => integerArg(v, ctx), 1);
    if (isError(area)) return area;
    if (area < 1 || area > source.areas.length) return errors.ref('The area number is outside the references.');
    source = source.areas[area - 1];
  }
  if (isLambda(source)) return errors.calc('A LAMBDA must be called with its values.');
  const size = sizeOf(source, ctx);
  if (isError(size)) return size;
  const rowArg = args.length > 1 ? deref(args[1], ctx) : 0;
  const columnArg = args.length > 2 ? deref(args[2], ctx) : null;
  if (isArray(rowArg) || isArray(columnArg)) {
    return lifted([rowArg, columnArg ?? 0], ctx, (r, c) => {
      const picked = indexPick(source, size, r, args.length > 2 ? c : null, ctx);
      const read = deref(picked, ctx);
      return isArray(read) ? read.rows[0][0] : read;
    });
  }
  return indexPick(source, size, rowArg, args.length > 2 ? columnArg : null, ctx);
}
function indexPick(source: EvalValue, size: { rows: number; columns: number }, rowValue: Scalar, columnValue: Scalar | null, ctx: EvalContext): EvalValue {
  const r = toNumber(rowValue ?? 0);
  if (isError(r)) return r;
  const c = columnValue === null ? null : toNumber(columnValue ?? 0);
  if (isError(c)) return c;
  let row = Math.trunc(r), column = c === null ? null : Math.trunc(c);
  // One index into a single row or column picks along it.
  if (column === null) {
    if (size.rows === 1 && size.columns > 1) { column = row; row = 1; }
    else column = size.columns === 1 ? 1 : 0;
  }
  if (row < 0 || column < 0 || row > size.rows || column > size.columns) return errors.ref('The position is outside the range.');
  if (isRef(source)) {
    return {
      ...source,
      top: row ? source.top + row - 1 : source.top, bottom: row ? source.top + row - 1 : source.bottom,
      left: column ? source.left + column - 1 : source.left, right: column ? source.left + column - 1 : source.right,
    };
  }
  const grid = gridOf(source, ctx);
  if (isError(grid)) return grid;
  const rows = row ? [grid[row - 1]] : grid;
  return fromGrid(rows.map(line => column ? [line[column - 1]] : line));
}

/** A reference written as text, in A1 or R1C1 style (INDIRECT). */
function referenceFromText(text: string, a1: boolean, ctx: EvalContext): EvalValue {
  const trimmed = text.trim();
  if (!trimmed) return errors.ref('The reference text is empty.');
  if (!a1) {
    const match = /^(?:(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!)?R(\[-?\d+\]|\d+)?C(\[-?\d+\]|\d+)?(?::R(\[-?\d+\]|\d+)?C(\[-?\d+\]|\d+)?)?$/i.exec(trimmed);
    if (!match) return errors.ref(`“${text}” is not an R1C1 reference.`);
    const sheet = match[1]?.replace(/''/g, "'") ?? match[2] ?? ctx.sheet;
    const part = (value: string | undefined, current: number) => value === undefined ? current : value.startsWith('[') ? current + Number(value.slice(1, -1)) : Number(value) - 1;
    const top = part(match[3], ctx.row), left = part(match[4], ctx.column);
    const bottom = match[5] !== undefined || match[6] !== undefined ? part(match[5], ctx.row) : top;
    const right = match[5] !== undefined || match[6] !== undefined ? part(match[6], ctx.column) : left;
    if ([top, left, bottom, right].some(n => n < 0) || Math.max(top, bottom) >= MAX_ROWS || Math.max(left, right) >= MAX_COLUMNS) return errors.ref('The reference is outside the sheet.');
    if (!ctx.extent(sheet)) return errors.ref(`The sheet “${sheet}” does not exist.`);
    return { kind: 'ref', sheet, top: Math.min(top, bottom), left: Math.min(left, right), bottom: Math.max(top, bottom), right: Math.max(left, right) };
  }
  try {
    const node = parseFormula(trimmed);
    if (!['cell', 'area', 'name', 'binary', 'spill'].includes(node.type)) return errors.ref(`“${text}” is not a reference.`);
    const value = evaluateNode(node, ctx);
    // An undefined name is not a reference either: #REF!, as the suites give, not #NAME?.
    if (isError(value)) return value.code === '#NAME?' ? errors.ref(`“${text}” is not a reference.`) : value;
    return isRef(value) || isMulti(value) ? value : errors.ref(`“${text}” is not a reference.`);
  } catch {
    return errors.ref(`“${text}” is not a reference.`);
  }
}

// ---------- array shaping ----------
function arrayArg(value: EvalValue, ctx: EvalContext): Grid | FormulaError { return gridOf(value, ctx); }
const pad = (value: Scalar | undefined): Scalar => value === undefined ? errors.na('This row is shorter than the others.') : value;
/** Sort order across types: numbers, text, TRUE/FALSE, errors, then blanks (last whichever way). */
function sortCompare(a: Scalar, b: Scalar, descending: boolean): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const rank = (v: Scalar) => isError(v) ? 3 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
  const ra = rank(a), rb = rank(b);
  let order = ra !== rb ? ra - rb : ra === 3 ? 0 : compareValues(a as Comparable, b as Comparable);
  if (descending) order = -order;
  return order;
}
function sortRows(rows: Scalar[][], keys: Array<{ values: Scalar[]; descending: boolean }>): Scalar[][] {
  const order = rows.map((_, i) => i);
  order.sort((x, y) => {
    for (const key of keys) { const c = sortCompare(key.values[x], key.values[y], key.descending); if (c) return c; }
    return x - y;
  });
  return order.map(i => rows[i]);
}
const transpose = (grid: Grid): Grid => grid[0].map((_, c) => grid.map(row => row[c]));
const rowKey = (row: Scalar[]) => JSON.stringify(row.map(value => value === null ? ['b'] : isError(value) ? ['e', value.code] : typeof value === 'string' ? ['s', value.toLowerCase()] : [typeof value, value]));

defineFunctions({
  // "@A1:A10": one value where a range or array stands, the cell on the formula's row or column (files: _xlfn.SINGLE).
  SINGLE: { min: 1, max: 1, lazy: (args, ctx, evaluate) => {
    const value = evaluate(args[0], ctx);
    if (isRef(value)) return intersectWithCell(value, ctx);
    if (isMulti(value)) return errors.value('“@” needs one area.');
    if (isArray(value)) return value.rows[0]?.[0] ?? null;
    return value;
  } },
  // A1# as files write it: _xlfn.ANCHORARRAY(A1).
  ANCHORARRAY: { min: 1, max: 1, lazy: (args, ctx, evaluate) => {
    const target = args[0];
    if (target.type !== 'cell') return errors.ref('The spill of a formula is named by its one cell.');
    return evaluate({ type: 'spill', sheet: target.sheet, address: target.address }, ctx);
  } },
  VLOOKUP: { min: 3, max: 4, call: (args, ctx) => lookupTable(args, ctx, true) },
  HLOOKUP: { min: 3, max: 4, call: (args, ctx) => lookupTable(args, ctx, false) },
  LOOKUP: { min: 2, max: 3, call: (args, ctx) => {
    const target = scalarArg(args[0], ctx);
    if (isError(target)) return target;
    let keys: Scalar[], results: Scalar[];
    if (args.length > 2) {
      const k = vector(args[1], ctx), r = vector(args[2], ctx);
      if (isError(k)) return k; if (isError(r)) return r;
      keys = k; results = r;
    } else {
      // Array form: search the first row or column of the longer side, return from the last.
      const grid = gridOf(args[1], ctx);
      if (isError(grid)) return grid;
      const tall = grid.length >= grid[0].length;
      keys = tall ? grid.map(row => row[0]) : grid[0];
      results = tall ? grid.map(row => row[row.length - 1]) : grid[grid.length - 1];
    }
    const i = binarySearch(keys, (target ?? 0) as Comparable, false);
    if (i < 0) return notFound(target);
    return results[i] ?? errors.na('The result vector is shorter than the lookup vector.');
  } },
  MATCH: { min: 2, max: 3, call: (args, ctx) => {
    const values = vector(args[1], ctx);
    if (isError(values)) return values;
    const type = optional(args, 2, v => numberArg(v, ctx), 1);
    if (isError(type)) return type;
    return lifted([args[0]], ctx, target => match(target, values, Math.sign(type)));
  } },
  XMATCH: { min: 2, max: 4, call: (args, ctx) => {
    const values = vector(args[1], ctx);
    if (isError(values)) return values;
    const matchMode = optional(args, 2, v => integerArg(v, ctx), 0), searchMode = optional(args, 3, v => integerArg(v, ctx), 1);
    if (isError(matchMode)) return matchMode; if (isError(searchMode)) return searchMode;
    return lifted([args[0]], ctx, target => { const i = xSearch(target, values, matchMode, searchMode); return isError(i) ? i : i < 0 ? notFound(target) : i + 1; });
  } },
  XLOOKUP: { min: 3, max: 6, call: (args, ctx) => {
    const lookupSize = sizeOf(args[1], ctx), returnSize = sizeOf(args[2], ctx);
    if (isError(lookupSize)) return lookupSize; if (isError(returnSize)) return returnSize;
    if (lookupSize.rows > 1 && lookupSize.columns > 1) return errors.value('The lookup range must be one row or one column.');
    // A column of keys returns rows; a row of keys returns columns (a single key cell follows the return range).
    const vertical = lookupSize.rows > 1 || (lookupSize.columns === 1 && returnSize.rows === 1);
    const along = vertical ? lookupSize.rows : lookupSize.columns;
    if ((vertical ? returnSize.rows : returnSize.columns) !== along) return errors.value('The return range must be as long as the lookup range.');
    const values = vector(args[1], ctx);
    if (isError(values)) return values;
    const matchMode = optional(args, 4, v => integerArg(v, ctx), 0), searchMode = optional(args, 5, v => integerArg(v, ctx), 1);
    if (isError(matchMode)) return matchMode; if (isError(searchMode)) return searchMode;
    const one = (target: Scalar): EvalValue => {
      const i = xSearch(target, values, matchMode, searchMode);
      if (isError(i)) return i;
      if (i < 0) return args.length > 3 && args[3] !== null ? args[3] : notFound(target);
      return vertical ? rowOf(args[2], i, ctx) : columnOf(args[2], i, ctx);
    };
    const target = deref(args[0], ctx);
    if (!isArray(target)) return one(target);
    return array(target.rows.map(row => row.map(cell => { const read = deref(one(cell), ctx); return isArray(read) ? read.rows[0][0] : read; })));
  } },
  INDEX: { min: 1, max: 4, call: indexFunction },
  OFFSET: { min: 3, max: 5, volatile: true, call: (args, ctx) => {
    const base = isMulti(args[0]) ? errors.value('OFFSET takes one area.') : args[0];
    if (isError(base)) return base;
    if (!isRef(base)) return errors.value('OFFSET needs a reference.');
    const rows = integerArg(args[1], ctx), columns = integerArg(args[2], ctx);
    if (isError(rows)) return rows; if (isError(columns)) return columns;
    const height = optional(args, 3, v => integerArg(v, ctx), refRows(base)), width = optional(args, 4, v => integerArg(v, ctx), refColumns(base));
    if (isError(height)) return height; if (isError(width)) return width;
    if (height === 0 || width === 0) return errors.ref('OFFSET needs a height and width other than 0.');
    const top = base.top + rows, left = base.left + columns;
    const bottom = top + height + (height > 0 ? -1 : 1), right = left + width + (width > 0 ? -1 : 1);
    const ref: RangeRef = { kind: 'ref', sheet: base.sheet, top: Math.min(top, bottom), left: Math.min(left, right), bottom: Math.max(top, bottom), right: Math.max(left, right) };
    if (ref.top < 0 || ref.left < 0 || ref.bottom >= MAX_ROWS || ref.right >= MAX_COLUMNS) return errors.ref('The offset goes past the sheet’s edge.');
    return ref;
  } },
  INDIRECT: { min: 1, max: 2, volatile: true, call: (args, ctx) => {
    const text = textArg(args[0], ctx);
    if (isError(text)) return text;
    const a1 = optional(args, 1, v => booleanArg(v, ctx), true);
    if (isError(a1)) return a1;
    return referenceFromText(text, a1, ctx);
  } },
  ROW: { min: 0, max: 1, call: (args, ctx) => {
    if (!args.length || args[0] === null) return ctx.row + 1;
    const ref = args[0];
    if (!isRef(ref)) return errors.value('ROW needs a reference.');
    return ref.top === ref.bottom ? ref.top + 1 : array(Array.from({ length: Math.min(refRows(ref), ctx.extent(ref.sheet)?.rows ?? refRows(ref)) }, (_, i) => [ref.top + i + 1]));
  } },
  COLUMN: { min: 0, max: 1, call: (args, ctx) => {
    if (!args.length || args[0] === null) return ctx.column + 1;
    const ref = args[0];
    if (!isRef(ref)) return errors.value('COLUMN needs a reference.');
    return ref.left === ref.right ? ref.left + 1 : array([Array.from({ length: Math.min(refColumns(ref), ctx.extent(ref.sheet)?.columns ?? refColumns(ref)) }, (_, i) => ref.left + i + 1)]);
  } },
  ROWS: { min: 1, max: 1, call: (args, ctx) => { const size = sizeOf(args[0], ctx); return isError(size) ? size : size.rows; } },
  COLUMNS: { min: 1, max: 1, call: (args, ctx) => { const size = sizeOf(args[0], ctx); return isError(size) ? size : size.columns; } },
  AREAS: { min: 1, max: 1, call: (args) => isMulti(args[0]) ? args[0].areas.length : isRef(args[0]) ? 1 : errors.value('AREAS needs a reference.') },
  ADDRESS: { min: 2, max: 5, call: (args, ctx) => lifted(args, ctx, (rowValue, columnValue, absValue = 1, a1Value = true, sheetValue = null) => {
    const row = toNumber(rowValue), column = toNumber(columnValue), abs = toNumber(absValue);
    if (isError(row)) return row; if (isError(column)) return column; if (isError(abs)) return abs;
    const a1 = toBoolean(a1Value); if (isError(a1)) return a1;
    const r = Math.trunc(row), c = Math.trunc(column), mode = Math.trunc(abs);
    if (r < 1 || c < 1 || r > MAX_ROWS || c > MAX_COLUMNS || mode < 1 || mode > 4) return errors.value('ADDRESS needs a row, a column and a mode 1-4 inside the sheet.');
    const rowAbs = mode === 1 || mode === 2, columnAbs = mode === 1 || mode === 3;
    const body = a1
      ? `${columnAbs ? '$' : ''}${columnName(c - 1)}${rowAbs ? '$' : ''}${r}`
      : `R${rowAbs ? r : `[${r}]`}C${columnAbs ? c : `[${c}]`}`;
    if (sheetValue === null || sheetValue === '') return body;
    const sheet = toText(sheetValue); if (isError(sheet)) return sheet;
    return `${sheetPrefix(sheet)}${body}`;
  }) },
  TRANSPOSE: { min: 1, max: 1, call: (args, ctx) => { const grid = arrayArg(args[0], ctx); return isError(grid) ? grid : fromGrid(transpose(grid)); } },
  FILTER: { min: 2, max: 3, call: (args, ctx) => {
    const grid = arrayArg(args[0], ctx), include = arrayArg(args[1], ctx);
    if (isError(grid)) return grid; if (isError(include)) return include;
    const byRows = include[0].length === 1 && include.length === grid.length;
    const byColumns = include.length === 1 && include[0].length === grid[0].length;
    if (!byRows && !byColumns) return errors.value('The include array must match the rows or the columns.');
    const flags = flat(include);
    const keep: boolean[] = [];
    for (const flag of flags) {
      if (isError(flag)) return flag;
      const truth = typeof flag === 'string' ? toBoolean(flag) : flag === null ? false : typeof flag === 'boolean' ? flag : flag !== 0;
      if (isError(truth)) return truth;
      keep.push(truth);
    }
    const result = byRows && (include.length > 1 || grid.length === 1) ? grid.filter((_, i) => keep[i]) : grid.map(row => row.filter((_, i) => keep[i]));
    if (!result.length || !result[0].length) return args.length > 2 ? deref(args[2], ctx) : errors.calc('Nothing matches the filter.');
    return fromGrid(result);
  } },
  SORT: { min: 1, max: 4, call: (args, ctx) => {
    const grid = arrayArg(args[0], ctx);
    if (isError(grid)) return grid;
    const byColumn = optional(args, 3, v => booleanArg(v, ctx), false);
    if (isError(byColumn)) return byColumn;
    const work = byColumn ? transpose(grid) : grid;
    const indexes = args.length > 1 && args[1] !== null ? gridOf(args[1], ctx) : [[1]];
    const orders = args.length > 2 && args[2] !== null ? gridOf(args[2], ctx) : [[1]];
    if (isError(indexes)) return indexes; if (isError(orders)) return orders;
    const indexList = flat(indexes), orderList = flat(orders);
    const keys: Array<{ values: Scalar[]; descending: boolean }> = [];
    for (let k = 0; k < indexList.length; k++) {
      const index = toNumber(indexList[k]), order = toNumber(orderList[Math.min(k, orderList.length - 1)]);
      if (isError(index)) return index; if (isError(order)) return order;
      const i = Math.trunc(index);
      if (i < 1 || i > work[0].length) return errors.value('The sort index is outside the array.');
      if (order !== 1 && order !== -1) return errors.value('The sort order must be 1 or -1.');
      keys.push({ values: work.map(row => row[i - 1]), descending: order === -1 });
    }
    const sortedRows = sortRows(work, keys);
    return fromGrid(byColumn ? transpose(sortedRows) : sortedRows);
  } },
  SORTBY: { min: 2, max: 253, call: (args, ctx) => {
    const grid = arrayArg(args[0], ctx);
    if (isError(grid)) return grid;
    const keys: Array<{ values: Scalar[]; descending: boolean }> = [];
    let byColumns: boolean | null = null;
    for (let i = 1; i < args.length; i += 2) {
      const by = arrayArg(args[i], ctx);
      if (isError(by)) return by;
      const order = i + 1 < args.length ? numberArg(args[i + 1], ctx) : 1;
      if (isError(order)) return order;
      if (order !== 1 && order !== -1) return errors.value('The sort order must be 1 or -1.');
      const columnShaped = by[0].length === 1 && by.length === grid.length;
      const rowShaped = by.length === 1 && by[0].length === grid[0].length && grid.length !== by[0].length;
      const thisByColumns = columnShaped ? false : rowShaped ? true : null;
      if (thisByColumns === null || (byColumns !== null && byColumns !== thisByColumns)) return errors.value('Each sort array must be one column as tall as the array (or one row as wide).');
      byColumns = thisByColumns;
      keys.push({ values: flat(by), descending: order === -1 });
    }
    const work = byColumns ? transpose(grid) : grid;
    const sortedRows = sortRows(work, keys);
    return fromGrid(byColumns ? transpose(sortedRows) : sortedRows);
  } },
  UNIQUE: { min: 1, max: 3, call: (args, ctx) => {
    const grid = arrayArg(args[0], ctx);
    if (isError(grid)) return grid;
    const byColumn = optional(args, 1, v => booleanArg(v, ctx), false), once = optional(args, 2, v => booleanArg(v, ctx), false);
    if (isError(byColumn)) return byColumn; if (isError(once)) return once;
    const work = byColumn ? transpose(grid) : grid;
    const counts = new Map<string, number>();
    for (const row of work) counts.set(rowKey(row), (counts.get(rowKey(row)) ?? 0) + 1);
    const seen = new Set<string>();
    const out = work.filter(row => { const key = rowKey(row); if (seen.has(key)) return false; seen.add(key); return !once || counts.get(key) === 1; });
    if (!out.length) return errors.calc('No value appears exactly once.');
    return fromGrid(byColumn ? transpose(out) : out);
  } },
  TAKE: { min: 2, max: 3, call: (args, ctx) => takeDrop(args, ctx, true) },
  DROP: { min: 2, max: 3, call: (args, ctx) => takeDrop(args, ctx, false) },
  CHOOSEROWS: { min: 2, max: 255, call: (args, ctx) => chooseLines(args, ctx, false) },
  CHOOSECOLS: { min: 2, max: 255, call: (args, ctx) => chooseLines(args, ctx, true) },
  VSTACK: { min: 1, max: 254, call: (args, ctx) => {
    const grids: Grid[] = [];
    for (const arg of args) { const grid = arrayArg(arg, ctx); if (isError(grid)) return grid; grids.push(grid); }
    const width = Math.max(...grids.map(grid => grid[0].length));
    return fromGrid(grids.flatMap(grid => grid.map(row => Array.from({ length: width }, (_, c) => pad(row[c])))));
  } },
  HSTACK: { min: 1, max: 254, call: (args, ctx) => {
    const grids: Grid[] = [];
    for (const arg of args) { const grid = arrayArg(arg, ctx); if (isError(grid)) return grid; grids.push(grid); }
    const height = Math.max(...grids.map(grid => grid.length));
    return fromGrid(Array.from({ length: height }, (_, r) => grids.flatMap(grid => grid[r] ?? new Array(grid[0].length).fill(undefined)).map(pad)));
  } },
  TOCOL: { min: 1, max: 3, call: (args, ctx) => toLine(args, ctx, true) },
  TOROW: { min: 1, max: 3, call: (args, ctx) => toLine(args, ctx, false) },
  WRAPROWS: { min: 2, max: 3, call: (args, ctx) => wrap(args, ctx, true) },
  WRAPCOLS: { min: 2, max: 3, call: (args, ctx) => wrap(args, ctx, false) },
  EXPAND: { min: 2, max: 4, call: (args, ctx) => {
    const grid = arrayArg(args[0], ctx);
    if (isError(grid)) return grid;
    const rows = args[1] === null ? grid.length : integerArg(args[1], ctx);
    const columns = args.length > 2 && args[2] !== null ? integerArg(args[2], ctx) : grid[0].length;
    if (isError(rows)) return rows; if (isError(columns)) return columns;
    if (rows < grid.length || columns < grid[0].length) return errors.value('EXPAND cannot make the array smaller.');
    const filler = args.length > 3 ? scalarArg(args[3], ctx) : errors.na('Added by EXPAND.');
    return fromGrid(Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => grid[r]?.[c] ?? (r < grid.length && c < grid[0].length ? null : filler))));
  } },
  HYPERLINK: { min: 1, max: 2, call: (args, ctx) => args.length > 1 ? scalarArg(args[1], ctx) : scalarArg(args[0], ctx) },
});

function takeDrop(args: EvalValue[], ctx: EvalContext, take: boolean): EvalValue {
  const grid = arrayArg(args[0], ctx);
  if (isError(grid)) return grid;
  const rows = args[1] === null ? null : integerArg(args[1], ctx);
  const columns = args.length > 2 && args[2] !== null ? integerArg(args[2], ctx) : null;
  if (rows !== null && isError(rows)) return rows;
  if (columns !== null && isError(columns)) return columns;
  const slice = <T>(items: T[], n: number | null): T[] => {
    if (n === null) return items;
    if (take) return n >= 0 ? items.slice(0, n) : items.slice(Math.max(0, items.length + n));
    return n >= 0 ? items.slice(n) : items.slice(0, Math.max(0, items.length + n));
  };
  if ((take && (rows === 0 || columns === 0))) return errors.calc('TAKE of zero rows or columns is empty.');
  const out = slice(grid, rows as number | null).map(row => slice(row, columns as number | null));
  if (!out.length || !out[0].length) return errors.calc('Nothing is left.');
  return fromGrid(out);
}
function chooseLines(args: EvalValue[], ctx: EvalContext, columns: boolean): EvalValue {
  const grid = arrayArg(args[0], ctx);
  if (isError(grid)) return grid;
  const work = columns ? transpose(grid) : grid;
  const picked: Scalar[][] = [];
  for (const arg of args.slice(1)) {
    const numbers = gridOf(arg, ctx);
    if (isError(numbers)) return numbers;
    for (const value of flat(numbers)) {
      const n = toNumber(value);
      if (isError(n)) return n;
      const i = Math.trunc(n);
      const index = i > 0 ? i - 1 : work.length + i;
      if (i === 0 || index < 0 || index >= work.length) return errors.value('The position is outside the array.');
      picked.push(work[index]);
    }
  }
  return fromGrid(columns ? transpose(picked) : picked);
}
function toLine(args: EvalValue[], ctx: EvalContext, column: boolean): EvalValue {
  const grid = arrayArg(args[0], ctx);
  if (isError(grid)) return grid;
  const ignore = optional(args, 1, v => integerArg(v, ctx), 0), byColumn = optional(args, 2, v => booleanArg(v, ctx), false);
  if (isError(ignore)) return ignore; if (isError(byColumn)) return byColumn;
  if (ignore < 0 || ignore > 3) return errors.value('The ignore option must be 0 to 3.');
  const values = (byColumn ? transpose(grid) : grid).flat().filter(value => !((ignore & 1) && value === null) && !((ignore & 2) && isError(value)));
  if (!values.length) return errors.calc('Nothing is left.');
  return fromGrid(column ? values.map(value => [value]) : [values]);
}
function wrap(args: EvalValue[], ctx: EvalContext, rows: boolean): EvalValue {
  const grid = arrayArg(args[0], ctx);
  if (isError(grid)) return grid;
  if (grid.length > 1 && grid[0].length > 1) return errors.value('Only a single row or column can be wrapped.');
  const count = integerArg(args[1], ctx);
  if (isError(count)) return count;
  if (count < 1) return errors.num('The wrap count must be 1 or more.');
  const values = flat(grid);
  const filler = args.length > 2 ? scalarArg(args[2], ctx) : errors.na('Added to fill the last line.');
  const lines: Scalar[][] = [];
  for (let i = 0; i < values.length; i += count) lines.push(Array.from({ length: count }, (_, k) => i + k < values.length ? values[i + k] : filler));
  return fromGrid(rows ? lines : transpose(lines));
}
