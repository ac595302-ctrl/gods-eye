import './formula/functions';
import { calledFunctions, deref, evaluate, functionSpec, operand, type EvalContext } from './formula/evaluate';
import { FormulaSyntaxError, parseFormula, type Node } from './formula/parse';
import { structuredArea, TableIndex, type TableShape } from './formula/tables';
import { array, errors, FormulaError, isArray, isError, isLambda, isMulti, isRef, MAX_COLUMNS, MAX_ROWS, msToSerial, type EvalValue, type RangeRef, type Scalar } from './formula/values';

/** A workbook and its recalculation (F-407 C1, our own engine). Cells hold values or formulas; a formula that gives
 * an array spills into the cells beside it, or shows #SPILL! when something is in the way. Only formulas whose inputs
 * changed are recomputed, in dependency order, without deep recursion: a formula that needs a cell not yet computed
 * asks for it and is retried, so a chain of a million cells cannot overflow the stack. A formula that reads its own
 * result (directly or through others) gets #REF! with the reason "Circular reference". */

export type CellInput = {
  value?: Scalar; formula?: string; format?: string;
  /** A formula's result saved in a file (one value, or the rows of its spill). Shown while the formula calls a
   * function this engine does not have yet, so an opened file keeps its numbers. */
  kept?: Scalar | Scalar[][];
};
export type CellView = {
  value: Scalar;
  /** The formula text without "=", when the cell has one. */
  formula?: string;
  format?: string;
  /** For a cell filled by another cell's spill: that cell. */
  spilledFrom?: { row: number; column: number };
  /** Why the cell shows an error, in words. */
  reason?: string;
  /** Why the value is the one saved in the file rather than computed here. */
  note?: string;
};

type Formula = {
  text: string;
  node: Node | null;
  syntaxError?: FormulaError;
  volatile: boolean;
  /** Formulas from older files compute with implicit intersection (one value per cell). */
  legacy: boolean;
  /** The value shown in the cell (the top-left of a spilled array). */
  value: Scalar;
  /** The array result, when it spills. */
  array?: Scalar[][];
  /** The area the result occupies (with the formula's own cell); null when blocked or single. */
  spill: RangeRef | null;
  /** The area a blocked spill wanted. */
  blocked: RangeRef | null;
  /** References read: from the formula's text and those found while computing (INDIRECT, OFFSET…). */
  reads: RangeRef[];
  /** Functions the formula calls that this engine does not have (LET and LAMBDA names excluded). */
  missing: string[];
  /** The result saved in the file, used while a missing function is not a defined name either. */
  kept?: Scalar | Scalar[][];
  /** Set when the shown value is the kept one. */
  note?: string;
  /** The formula names a table (a structured reference, or a name that may be one): its reads follow the tables. */
  tables?: true;
};
type Cell = { value: Scalar; format?: string; formula?: Formula };

const key = (row: number, column: number) => row * MAX_COLUMNS + column;
const NO_VALUES: readonly Scalar[] = [];
const rowOf = (k: number) => Math.floor(k / MAX_COLUMNS);
const columnOf = (k: number) => k % MAX_COLUMNS;
const contains = (ref: RangeRef, sheet: string, row: number, column: number) => row >= ref.top && row <= ref.bottom && column >= ref.left && column <= ref.right && ref.sheet.toLowerCase() === sheet.toLowerCase();
const overlaps = (a: RangeRef, b: RangeRef) => a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right && a.sheet.toLowerCase() === b.sheet.toLowerCase();
const circular = () => errors.ref('Circular reference: this formula reads its own result.');

/** Names a formula binds with LET or LAMBDA (upper case): calling one is not calling a missing function. */
function boundNames(node: Node, into = new Set<string>()): Set<string> {
  switch (node.type) {
    case 'call':
      node.args.forEach((arg, index) => {
        const last = index === node.args.length - 1;
        if (arg.type === 'name' && !last && ((node.name === 'LET' && index % 2 === 0) || node.name === 'LAMBDA')) into.add(arg.name.toUpperCase());
        boundNames(arg, into);
      });
      break;
    case 'invoke': boundNames(node.target, into); node.args.forEach(arg => boundNames(arg, into)); break;
    case 'unary': case 'percent': boundNames(node.arg, into); break;
    case 'binary': boundNames(node.left, into); boundNames(node.right, into); break;
    case 'array': node.rows.forEach(row => row.forEach(item => boundNames(item, into))); break;
    default: break;
  }
  return into;
}

/** Whether this engine can compute a formula's text (without "="): readable, and the functions it lacks. */
export function formulaNeeds(text: string): { readable: boolean; missing: string[] } {
  let node: Node;
  try { node = parseFormula(text.replace(/^=/, '')); } catch { return { readable: false, missing: [] }; }
  const bound = boundNames(node);
  return { readable: true, missing: [...calledFunctions(node)].filter(name => !functionSpec(name) && !bound.has(name)) };
}

/** Whether a formula names something that can stand for several cells (an area, a spill, a name, a function result). */
function readsSeveralCells(node: Node): boolean {
  switch (node.type) {
    case 'area': case 'spill': case 'name': return true;
    case 'call': return node.args.some(readsSeveralCells) || ['OFFSET', 'INDIRECT', 'INDEX', 'CHOOSE', 'IF', 'XLOOKUP'].includes(node.name);
    case 'invoke': return true;
    case 'unary': case 'percent': return readsSeveralCells(node.arg);
    case 'binary': return node.op === ':' || node.op === ',' || node.op === ' ' || readsSeveralCells(node.left) || readsSeveralCells(node.right);
    case 'array': return true;
    default: return false;
  }
}

/** A formula needs another formula's result first. */
class NeedCell { constructor(readonly sheet: string, readonly k: number) {} }

class Sheet {
  readonly cells = new Map<number, Cell>();
  /** Cells filled by a spill → the formula cell that spilled. */
  readonly spilled = new Map<number, number>();
  readonly hidden = new Map<number, 'filtered' | 'hidden'>();
  /** Formula cells whose spill is blocked (a cleared cell may free them). */
  readonly blocked = new Set<number>();
  /** Rows holding a formula, by column (to find the formulas inside a large area quickly). */
  readonly formulaRows = new Map<number, Set<number>>();
  /** Formula cells whose result currently spills. */
  readonly spillAnchors = new Set<number>();
  /** Typed values by column and row (not formula results), for fast area reads. */
  readonly columnValues: Array<Scalar[] | undefined> = [];
  rows = 0; columns = 0;
  constructor(public name: string) {}
  noteValue(row: number, column: number, value: Scalar | undefined) {
    let values = this.columnValues[column];
    if (value === undefined || value === null) { if (values && row < values.length) values[row] = null; return; }
    if (!values) this.columnValues[column] = values = [];
    // Fill the gap so the column stays a plain array (no holes) up to this row.
    for (let at = values.length; at < row; at++) values.push(null);
    values[row] = value;
  }
  noteFormula(row: number, column: number, present: boolean) {
    let rows = this.formulaRows.get(column);
    if (present) { if (!rows) this.formulaRows.set(column, rows = new Set()); rows.add(row); }
    else if (rows) { rows.delete(row); if (!rows.size) this.formulaRows.delete(column); }
  }
  grow(row: number, column: number) { if (row + 1 > this.rows) this.rows = row + 1; if (column + 1 > this.columns) this.columns = column + 1; }
  /** Recomputes the used extent after cells are cleared. */
  shrink() {
    let rows = 0, columns = 0;
    for (const k of this.cells.keys()) { rows = Math.max(rows, rowOf(k) + 1); columns = Math.max(columns, columnOf(k) + 1); }
    for (const k of this.spilled.keys()) { rows = Math.max(rows, rowOf(k) + 1); columns = Math.max(columns, columnOf(k) + 1); }
    this.rows = rows; this.columns = columns;
  }
}

/** Formulas indexed by the cells they read, so a change finds its dependents without scanning formulas.
 * A one-cell reference is a hash entry. An area is kept per column in a segment tree over 64-row leaves: the area's
 * rows split into at most ~28 tree nodes, and a lookup walks the 15 nodes from a row's leaf to the root. Areas wider
 * than 64 columns use one tree for the whole width. Candidates are then checked exactly. */
class DependentIndex {
  private static readonly LEAF_ROWS = 64;
  private static readonly LEAVES = MAX_ROWS / DependentIndex.LEAF_ROWS;
  private static readonly BLOCK_COLUMNS = 1;
  private static readonly WIDE_BLOCK = MAX_COLUMNS / DependentIndex.BLOCK_COLUMNS;
  private static readonly MAX_BLOCKS = 64;
  private readonly exact = new Map<string, Map<number, Set<string>>>();
  private readonly tree = new Map<string, Map<number, Set<string>>>();
  private readonly byFormula = new Map<string, RangeRef[]>();
  get size() { return this.byFormula.size; }

  set(formulaId: string, reads: RangeRef[]) {
    this.remove(formulaId);
    this.byFormula.set(formulaId, reads);
    for (const ref of reads) this.visit(ref, (map, slot) => { let set = map.get(slot); if (!set) map.set(slot, set = new Set()); set.add(formulaId); });
  }
  remove(formulaId: string) {
    const reads = this.byFormula.get(formulaId);
    if (!reads) return;
    for (const ref of reads) this.visit(ref, (map, slot) => { const set = map.get(slot); if (set) { set.delete(formulaId); if (!set.size) map.delete(slot); } });
    this.byFormula.delete(formulaId);
  }
  /** Calls `apply` for every slot a reference occupies. */
  private visit(ref: RangeRef, apply: (map: Map<number, Set<string>>, slot: number) => void) {
    const sheet = ref.sheet.toLowerCase();
    if (ref.top === ref.bottom && ref.left === ref.right) {
      let map = this.exact.get(sheet);
      if (!map) this.exact.set(sheet, map = new Map());
      apply(map, key(ref.top, ref.left));
      return;
    }
    let map = this.tree.get(sheet);
    if (!map) this.tree.set(sheet, map = new Map());
    const first = Math.floor(ref.left / DependentIndex.BLOCK_COLUMNS), last = Math.floor(ref.right / DependentIndex.BLOCK_COLUMNS);
    const blocks = last - first + 1 > DependentIndex.MAX_BLOCKS ? [DependentIndex.WIDE_BLOCK] : Array.from({ length: last - first + 1 }, (_, i) => first + i);
    const nodes = DependentIndex.nodesOf(Math.floor(ref.top / DependentIndex.LEAF_ROWS), Math.floor(ref.bottom / DependentIndex.LEAF_ROWS));
    for (const block of blocks) for (const node of nodes) apply(map, block * 2 * DependentIndex.LEAVES + node);
  }
  /** The segment-tree nodes (heap numbering, leaves at LEAVES…2·LEAVES-1) that exactly cover leaves first…last. */
  private static nodesOf(first: number, last: number): number[] {
    const out: number[] = [];
    let low = first + DependentIndex.LEAVES, high = last + DependentIndex.LEAVES + 1;
    while (low < high) {
      if (low & 1) out.push(low++);
      if (high & 1) out.push(--high);
      low >>= 1; high >>= 1;
    }
    return out;
  }
  /** Formulas that read a cell. */
  dependents(sheet: string, row: number, column: number): string[] {
    const lower = sheet.toLowerCase();
    const out = new Set<string>();
    const exact = this.exact.get(lower)?.get(key(row, column));
    if (exact) for (const id of exact) out.add(id);
    const map = this.tree.get(lower);
    if (map) {
      const leaf = Math.floor(row / DependentIndex.LEAF_ROWS) + DependentIndex.LEAVES;
      for (const block of [Math.floor(column / DependentIndex.BLOCK_COLUMNS), DependentIndex.WIDE_BLOCK]) {
        const base = block * 2 * DependentIndex.LEAVES;
        for (let node = leaf; node >= 1; node >>= 1) {
          const set = map.get(base + node);
          if (set) for (const id of set) if (!out.has(id) && this.byFormula.get(id)!.some(ref => contains(ref, sheet, row, column))) out.add(id);
        }
      }
    }
    return [...out];
  }
  /** Formulas that read any cell of an area (a spill), except its top-left cell. */
  dependentsOfArea(sheet: string, area: RangeRef): string[] {
    const cells = (area.bottom - area.top + 1) * (area.right - area.left + 1);
    const out = new Set<string>();
    if (cells <= 50_000) {
      for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
        if (row === area.top && column === area.left) continue;
        for (const id of this.dependents(sheet, row, column)) out.add(id);
      }
    } else {
      for (const [id, reads] of this.byFormula) if (reads.some(ref => overlaps(ref, area))) out.add(id);
    }
    return [...out];
  }
  /** Formulas that read anything on a sheet (renames and deletions). */
  readersOf(sheet: string): string[] {
    const out: string[] = [];
    for (const [id, reads] of this.byFormula) if (reads.some(ref => ref.sheet.toLowerCase() === sheet.toLowerCase())) out.push(id);
    return out;
  }
}

export type WorkbookOptions = { now?: () => number; random?: () => number;
  /** Keep the list of changed areas for takeChanges() (a view that redraws only what changed). Off by default, so a
   * workbook nobody reads changes from does not gather them. */
  trackChanges?: boolean };

export class Workbook {
  private readonly sheets: Sheet[] = [];
  private readonly sheetsByName = new Map<string, Sheet>();
  private readonly names = new Map<string, { text: string; node: Node | null; sheet?: string }>();
  private readonly tables = new TableIndex();
  /** Formulas that may name a table, so a table change finds them without scanning every cell. */
  private readonly tableReaders = new Set<string>();
  private readonly index = new DependentIndex();
  private readonly dirty = new Set<string>();
  private readonly volatile = new Set<string>();
  private readonly now: () => number;
  private readonly random: () => number;
  /** Formulas being computed (for circular references) and those done in this pass. */
  private stack = new Set<string>();
  private done = new Set<string>();
  /** Areas whose shown values may have changed since takeChanges() was last called (for a view that draws only
   * what changed). */
  private journal: Array<{ sheet: string; top: number; left: number; bottom: number; right: number }> = [];
  private readonly tracking: boolean;
  private note(sheet: string, top: number, left: number, bottom = top, right = left) { if (this.tracking) this.journal.push({ sheet, top, left, bottom, right }); }

  constructor(options: WorkbookOptions = {}) {
    this.now = options.now ?? (() => msToSerial(Date.now() - new Date().getTimezoneOffset() * 60_000));
    this.random = options.random ?? Math.random;
    this.tracking = options.trackChanges === true;
  }

  // ---------- sheets ----------
  sheetNames() { return this.sheets.map(sheet => sheet.name); }
  addSheet(name: string, at = this.sheets.length) {
    if (this.sheet(name)) throw new Error(`A sheet called “${name}” already exists.`);
    if (!name.trim() || /[\\/?*[\]:]/.test(name) || name.length > 31) throw new Error('A sheet name has 1 to 31 characters and none of \\ / ? * [ ] :');
    const sheet = new Sheet(name);
    this.sheets.splice(at, 0, sheet);
    this.sheetsByName.set(name.toLowerCase(), sheet);
    // Formulas that pointed at a missing sheet of this name can now compute.
    for (const id of this.index.readersOf(name)) this.dirty.add(id);
  }
  private sheet(name: string): Sheet | undefined { return this.sheetsByName.get(name.toLowerCase()); }
  private sheetOrThrow(name: string): Sheet {
    const sheet = this.sheet(name);
    if (!sheet) throw new Error(`There is no sheet called “${name}”.`);
    return sheet;
  }

  // ---------- defined names ----------
  /** Defines a name (workbook-wide, or for one sheet) as a formula: "Sheet1!$A$1:$A$10", "0.07", "Rates*2". */
  defineName(name: string, formula: string, sheet?: string) {
    let node: Node | null = null;
    try { node = parseFormula(formula.replace(/^=/, '')); } catch { node = null; }
    this.names.set(`${sheet ? `${sheet.toLowerCase()}!` : ''}${name.toUpperCase()}`, { text: formula.replace(/^=/, ''), node, sheet });
    this.dirtyAll();
  }
  // ---------- tables ----------
  /** Sets the tables on a sheet (where each is and its column names). Formulas that name tables read their new cells. */
  setTables(sheetName: string, tables: ReadonlyArray<Omit<TableShape, 'sheet'>>) {
    const sheet = this.sheetOrThrow(sheetName);
    this.tables.setSheet(sheet.name, tables.map(table => ({ ...table, sheet: sheet.name })));
    for (const id of this.tableReaders) {
      const [readerSheet, keyText] = id.split('\u0000');
      const k = Number(keyText);
      const formula = this.sheet(readerSheet)?.cells.get(k)?.formula;
      if (!formula?.node) continue;
      formula.reads = dedupe(this.staticReads(formula.node, readerSheet, 0, rowOf(k), columnOf(k)));
      this.index.set(id, formula.reads);
      this.dirty.add(id);
    }
  }
  private tableFor(name: string | null, sheet: string, row: number, column: number): TableShape | undefined {
    return name === null ? this.tables.at(sheet, row, column) : this.tables.named(name);
  }

  private nameNode(name: string, sheet: string): Node | undefined {
    const scoped = this.names.get(`${sheet.toLowerCase()}!${name.toUpperCase()}`) ?? this.names.get(name.toUpperCase());
    return scoped?.node ?? undefined;
  }

  // ---------- cells ----------
  /** Sets a cell's content: a value, a formula (with or without "="), or nothing (clears it). */
  setCell(sheetName: string, row: number, column: number, input: CellInput | null, options: { legacy?: boolean } = {}) {
    if (row < 0 || column < 0 || row >= MAX_ROWS || column >= MAX_COLUMNS) throw new Error('The cell is outside the sheet.');
    const sheet = this.sheetOrThrow(sheetName);
    const k = key(row, column);
    const id = `${sheet.name}\u0000${k}`;
    const before = sheet.cells.get(k);
    if (before?.formula) { this.clearSpill(sheet, k, before.formula); this.index.remove(id); this.volatile.delete(id); this.tableReaders.delete(id); this.dirty.delete(id); sheet.noteFormula(row, column, false); }
    sheet.noteValue(row, column, input && input.formula === undefined ? input.value : undefined);
    if (!input || (input.value === undefined && input.formula === undefined && input.format === undefined)) {
      sheet.cells.delete(k);
      if (row + 1 >= sheet.rows || column + 1 >= sheet.columns) sheet.shrink();
    } else {
      const cell: Cell = { value: input.formula !== undefined ? 0 : input.value ?? null, format: input.format };
      if (input.formula !== undefined) {
        cell.formula = this.compile(input.formula, sheet.name, Boolean(options.legacy), row, column);
        if (input.kept !== undefined) cell.formula.kept = input.kept;
        this.index.set(id, cell.formula.reads);
        if (cell.formula.volatile) this.volatile.add(id);
        if (cell.formula.tables) this.tableReaders.add(id);
        this.dirty.add(id);
        sheet.noteFormula(row, column, true);
      }
      sheet.cells.set(k, cell);
      sheet.grow(row, column);
    }
    this.note(sheet.name, row, column);
    this.changed(sheet, row, column);
  }
  /** The areas whose shown values may have changed since the last call (cells set, formulas computed, and the cells
   * their spills cover or covered), and starts a new list. Areas may repeat or overlap. */
  takeChanges() { const out = this.journal; this.journal = []; return out; }
  /** Sets a cell's number format without touching its content. */
  setFormat(sheetName: string, row: number, column: number, format: string | undefined) {
    const sheet = this.sheetOrThrow(sheetName);
    const cell = sheet.cells.get(key(row, column));
    if (cell) cell.format = format;
    else if (format) { sheet.cells.set(key(row, column), { value: null, format }); sheet.grow(row, column); }
  }
  setRowHidden(sheetName: string, row: number, state: 'filtered' | 'hidden' | null) {
    const sheet = this.sheetOrThrow(sheetName);
    if (state) sheet.hidden.set(row, state); else sheet.hidden.delete(row);
    // SUBTOTAL and AGGREGATE over this row must recompute.
    for (let column = 0; column < sheet.columns; column++) for (const id of this.index.dependents(sheet.name, row, column)) this.dirty.add(id);
  }

  /** What a cell shows, after recalculate(). */
  get(sheetName: string, row: number, column: number): CellView {
    const sheet = this.sheetOrThrow(sheetName);
    const k = key(row, column);
    const cell = sheet.cells.get(k);
    if (cell?.formula) {
      const value = cell.formula.value;
      return { value, formula: cell.formula.text, format: cell.format, reason: isError(value) ? value.reason : undefined, note: cell.formula.note };
    }
    const anchor = sheet.spilled.get(k);
    if (anchor !== undefined) {
      const f = sheet.cells.get(anchor)!.formula!;
      const value = f.array![row - rowOf(anchor)][column - columnOf(anchor)];
      return { value, format: cell?.format ?? sheet.cells.get(anchor)?.format, spilledFrom: { row: rowOf(anchor), column: columnOf(anchor) }, reason: isError(value) ? value.reason : undefined };
    }
    return { value: cell?.value ?? null, format: cell?.format };
  }
  /** Functions formulas call that this engine does not have, with how many formulas call each (for a file's
   * fidelity table). Defined names holding a LAMBDA are functions of the workbook, not missing. */
  missingFunctions(): Map<string, number> {
    const out = new Map<string, number>();
    for (const sheet of this.sheets) for (const cell of sheet.cells.values()) {
      for (const name of cell.formula?.missing ?? []) if (!this.nameNode(name, sheet.name)) out.set(name, (out.get(name) ?? 0) + 1);
    }
    return out;
  }
  /** The area a formula's result fills (its own cell first), or null for a cell without a spilling formula. */
  spillArea(sheetName: string, row: number, column: number): RangeRef | null {
    return this.sheet(sheetName)?.cells.get(key(row, column))?.formula?.spill ?? null;
  }
  /** Whether a formula written plainly in a file (computed as older apps do, one value per cell) gives the result it
   * gives here. A file writer writes plainly only formulas for which this holds; others are written as dynamic
   * (array) formulas. Call after recalculate(). */
  computesAlikeInOlderApps(sheetName: string, row: number, column: number): boolean {
    const sheet = this.sheetOrThrow(sheetName);
    const formula = sheet.cells.get(key(row, column))?.formula;
    if (!formula?.node || formula.legacy) return true;
    if (formula.spill || formula.blocked) return false;
    if (!readsSeveralCells(formula.node)) return true;
    const ctx = this.context(sheet.name, row, column, []);
    ctx.legacy = true;
    try {
      let result = evaluate(formula.node, ctx);
      if (isRef(result)) result = operand(result, ctx);
      if (isArray(result)) result = result.rows[0]?.[0] ?? 0;
      if (isMulti(result) || isLambda(result) || isRef(result)) return false;
      const value = (result ?? 0) as Scalar;
      return sameScalar(value === null ? 0 : value, formula.value) || (isError(value) && isError(formula.value) && value.code === formula.value.code);
    } catch { return false; }
  }
  /** The value a formula (as a person reads it, without "=") would have in a cell, without putting it there: a cell
   * rule's formula checked against the cell it guards (F-407 C1d-4). An array gives its first value. Call after
   * recalculate(). */
  evaluateAt(sheetName: string, row: number, column: number, text: string): Scalar {
    let node: Node;
    try { node = parseFormula(text.replace(/^=/, '')); } catch (problem) { return errors.name(problem instanceof FormulaSyntaxError ? problem.message : 'The formula cannot be read.'); }
    const sheet = this.sheet(sheetName);
    if (!sheet) return errors.ref(`The sheet “${sheetName}” does not exist.`);
    const ctx = this.context(sheet.name, row, column, []);
    try {
      let result = evaluate(node, ctx);
      if (isRef(result)) result = deref(result, ctx);
      if (isArray(result)) result = result.rows[0]?.[0] ?? 0;
      if (isMulti(result) || isRef(result)) return errors.value('Several cells cannot be one value.');
      if (isLambda(result)) return errors.calc('A LAMBDA must be called with its values.');
      return (result ?? 0) as Scalar;
    } catch (problem) {
      if (problem instanceof NeedCell || problem instanceof RangeError) return errors.calc('The formula cannot be computed here.');
      throw problem;
    }
  }
  /** The used size of a sheet (rows and columns with content or spills). */
  extent(sheetName: string) { const sheet = this.sheetOrThrow(sheetName); return { rows: sheet.rows, columns: sheet.columns }; }

  // ---------- recalculation ----------
  /** Recomputes every formula whose inputs changed, and volatile ones (NOW, RAND, OFFSET, INDIRECT). */
  recalculate() {
    for (const id of this.volatile) this.dirty.add(id);
    for (let round = 0; round < 20 && this.dirty.size; round++) {
      this.expandDirty();
      const pending = this.order([...this.dirty]);
      this.dirty.clear();
      this.pass = new Set(pending);
      this.fullPass = pending.length >= this.index.size;
      this.done = new Set();
      for (const id of pending) this.compute(id);
      this.pass = new Set();
      this.done = new Set();
    }
  }

  /** Adds every formula that reads a dirty formula's cell or spill, and so on: one change reaches the whole chain in
   * one pass. Skipped when every formula is already due (a full calculation). */
  private expandDirty() {
    if (this.dirty.size >= this.index.size) return;
    const queue = [...this.dirty];
    while (queue.length) {
      const id = queue.pop()!;
      const [sheetName, keyText] = id.split('\u0000');
      const sheet = this.sheet(sheetName);
      const k = Number(keyText);
      const formula = sheet?.cells.get(k)?.formula;
      if (!sheet || !formula) continue;
      const readers = this.index.dependents(sheet.name, rowOf(k), columnOf(k));
      if (formula.spill) readers.push(...this.index.dependentsOfArea(sheet.name, formula.spill));
      for (const reader of readers) if (!this.dirty.has(reader)) { this.dirty.add(reader); queue.push(reader); }
    }
  }
  /** Dirty formulas in an order where inputs come first (by the references known before computing). */
  private order(ids: string[]): string[] {
    const wanted = new Set(ids);
    const out: string[] = [];
    const state = new Map<string, 1 | 2>();
    for (const start of ids) {
      if (state.has(start)) continue;
      const stack: Array<{ id: string; deps: string[] | null; at: number }> = [{ id: start, deps: null, at: 0 }];
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (!top.deps) {
          state.set(top.id, 1);
          top.deps = this.formulaInputs(top.id).filter(dep => wanted.has(dep));
        }
        if (top.at < top.deps.length) {
          const dep = top.deps[top.at++];
          if (!state.has(dep)) stack.push({ id: dep, deps: null, at: 0 });
          continue;
        }
        state.set(top.id, 2);
        out.push(top.id);
        stack.pop();
      }
    }
    return out;
  }
  /** Formula cells a formula reads (within its references), for ordering. */
  private formulaInputs(id: string): string[] {
    const formula = this.formulaById(id);
    if (!formula) return [];
    const out: string[] = [];
    for (const ref of formula.reads) {
      const sheet = this.sheet(ref.sheet);
      if (!sheet) continue;
      const bottom = Math.min(ref.bottom, sheet.rows - 1), right = Math.min(ref.right, sheet.columns - 1);
      if (bottom < ref.top || right < ref.left) continue;
      // Formula cells in the area: walk whichever is shorter, the area's rows or the column's formula rows.
      for (let column = ref.left; column <= right; column++) {
        const rows = sheet.formulaRows.get(column);
        if (!rows) continue;
        if (rows.size < bottom - ref.top + 1) { for (const row of rows) if (row >= ref.top && row <= bottom) out.push(`${sheet.name}\u0000${key(row, column)}`); }
        else for (let row = ref.top; row <= bottom; row++) if (rows.has(row)) out.push(`${sheet.name}\u0000${key(row, column)}`);
      }
      // Spills that cover part of the area.
      for (const anchor of sheet.spillAnchors) {
        const spill = sheet.cells.get(anchor)?.formula?.spill;
        if (spill && overlaps(spill, ref)) out.push(`${sheet.name}\u0000${anchor}`);
      }
    }
    return out;
  }

  /** Computes one formula, computing first any formula it turns out to need (no recursion). */
  private compute(start: string) {
    if (this.done.has(start)) return;
    const stack = [start];
    this.stack = new Set([start]);
    while (stack.length) {
      const id = stack[stack.length - 1];
      if (this.done.has(id)) { stack.pop(); this.stack.delete(id); continue; }
      const outcome = this.evaluateFormula(id);
      if (outcome instanceof NeedCell) {
        const needed = `${outcome.sheet}\u0000${outcome.k}`;
        if (this.stack.has(needed)) { this.finish(id, circular()); stack.pop(); this.stack.delete(id); continue; }
        stack.push(needed); this.stack.add(needed);
        continue;
      }
      stack.pop(); this.stack.delete(id);
    }
  }

  private formulaById(id: string): Formula | undefined {
    const [sheetName, k] = id.split('\u0000');
    return this.sheet(sheetName)?.cells.get(Number(k))?.formula;
  }

  /** Evaluates a formula once; returns the cell it still needs, if any. */
  private evaluateFormula(id: string): NeedCell | void {
    const [sheetName, keyText] = id.split('\u0000');
    const sheet = this.sheet(sheetName);
    const k = Number(keyText);
    const formula = sheet?.cells.get(k)?.formula;
    if (!sheet || !formula) { this.done.add(id); return; }
    formula.note = undefined;
    if (!formula.node) {
      // A file's formula in a form not read here yet (a table's column names, another workbook): keep its saved value.
      if (formula.kept !== undefined) {
        formula.note = 'The value saved in the file: this formula uses a form that is not read here yet.';
        this.finish(id, Array.isArray(formula.kept) ? array(formula.kept.map(line => [...line])) : formula.kept);
        return;
      }
      this.finish(id, formula.syntaxError ?? errors.name('The formula cannot be read.'));
      return;
    }
    if (formula.kept !== undefined && formula.missing.length) {
      const absent = formula.missing.filter(name => !this.nameNode(name, sheet.name));
      if (absent.length) {
        const kept = formula.kept;
        formula.note = `The value saved in the file: ${absent.join(', ')} ${absent.length === 1 ? 'is' : 'are'} not available here yet.`;
        this.finish(id, Array.isArray(kept) ? array(kept.map(line => [...line])) : kept);
        return;
      }
    }
    const reads: RangeRef[] = [];
    const ctx = this.context(sheet.name, rowOf(k), columnOf(k), reads);
    if (formula.legacy) ctx.legacy = true;
    let result: EvalValue;
    try {
      result = evaluate(formula.node, ctx);
      // Read a reference result here, where a cell not yet computed can still be asked for (or found circular).
      if (isRef(result)) result = formula.legacy ? operand(result, ctx) : deref(result, ctx);
    } catch (problem) {
      if (problem instanceof NeedCell) return problem;
      if (problem instanceof RangeError) { this.finish(id, errors.calc('The formula is nested too deeply to compute.')); return; }
      throw problem;
    }
    // References found while computing (INDIRECT, OFFSET, INDEX…) join the formula's inputs.
    const known = new Set(formula.reads.map(refKey));
    const extra = reads.filter(ref => !known.has(refKey(ref)));
    if (extra.length) { formula.reads = [...formula.reads, ...dedupe(extra)]; this.index.set(id, formula.reads); }
    this.finish(id, result, ctx);
  }

  /** Stores a formula's result: one value, or an array that spills when the cells it needs are free. */
  private finish(id: string, result: EvalValue, ctx?: EvalContext) {
    const [sheetName, keyText] = id.split('\u0000');
    const sheet = this.sheet(sheetName)!;
    const k = Number(keyText);
    const formula = sheet.cells.get(k)!.formula!;
    this.done.add(id);
    let value: Scalar;
    let rows: Scalar[][] | null = null;
    if (isMulti(result)) value = errors.value('Several areas cannot be shown in one cell.');
    else if (isLambda(result)) value = errors.calc('A LAMBDA must be called with its values.');
    else {
      const read = ctx ? deref(result, ctx) : (result as Scalar);
      if (isArray(read)) {
        if (formula.legacy || (read.rows.length === 1 && read.rows[0].length === 1)) value = read.rows[0][0] ?? 0;
        else { rows = read.rows.map(line => line.map(item => item ?? 0)); value = rows[0][0]; }
      } else value = read;
    }
    if (value === null) value = 0;
    const previousSpill = formula.spill, previousBlocked = formula.blocked, previousArray = formula.array;
    this.clearSpill(sheet, k, formula);
    if (rows) {
      const area: RangeRef = { kind: 'ref', sheet: sheet.name, top: rowOf(k), left: columnOf(k), bottom: rowOf(k) + rows.length - 1, right: columnOf(k) + rows[0].length - 1 };
      const obstacle = area.bottom >= MAX_ROWS || area.right >= MAX_COLUMNS ? 'the sheet’s edge' : this.obstacle(sheet, area, k);
      if (obstacle) {
        value = errors.spill(`The result needs ${rows.length} × ${rows[0].length} cells, but ${obstacle} is in the way.`);
        formula.blocked = area;
        sheet.blocked.add(k);
      } else {
        formula.array = rows;
        formula.spill = area;
        sheet.spillAnchors.add(k);
        for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
          if (row === area.top && column === area.left) continue;
          sheet.spilled.set(key(row, column), k);
        }
        sheet.grow(area.bottom, area.right);
      }
    }
    const changedValue = !sameScalar(formula.value, value);
    formula.value = value;
    this.note(sheet.name, rowOf(k), columnOf(k));
    if (formula.spill) this.note(sheet.name, formula.spill.top, formula.spill.left, formula.spill.bottom, formula.spill.right);
    // Formulas that read the cells a spill covers (or covered) see new values: recompute those outside this pass.
    const spillChanged = !sameArea(previousSpill, formula.spill) || !sameRows(previousArray, formula.array);
    if (spillChanged) for (const area of [previousSpill, formula.spill]) if (area) this.dirtyReadersOf(sheet, area, id);
    // In a full calculation every reader is already due in this pass.
    if (!this.fullPass && (changedValue || !sameArea(previousBlocked, formula.blocked))) {
      for (const dep of this.index.dependents(sheet.name, rowOf(k), columnOf(k))) if (dep !== id && !this.pass.has(dep)) this.dirty.add(dep);
    }
  }
  /** Marks formulas that read an area (except the spilling formula) for the next round, unless still due in this one. */
  private dirtyReadersOf(sheet: Sheet, area: RangeRef, except: string) {
    for (const dep of this.index.dependentsOfArea(sheet.name, area)) if (dep !== except && !this.pendingInPass(dep)) this.dirty.add(dep);
  }
  private clearSpill(sheet: Sheet, k: number, formula: Formula) {
    const area = formula.spill;
    if (area) {
      this.note(sheet.name, area.top, area.left, area.bottom, area.right);
      for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
        const cellKey = key(row, column);
        if (sheet.spilled.get(cellKey) === k) sheet.spilled.delete(cellKey);
      }
      if (area.bottom + 1 >= sheet.rows || area.right + 1 >= sheet.columns) sheet.shrink();
    }
    sheet.blocked.delete(k);
    sheet.spillAnchors.delete(k);
    formula.spill = null; formula.blocked = null; formula.array = undefined;
  }
  /** What stops a spill: a cell with content, or another formula's spill. Null when the area is free. */
  private obstacle(sheet: Sheet, area: RangeRef, self: number): string | null {
    for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
      const k = key(row, column);
      if (k === self) continue;
      const cell = sheet.cells.get(k);
      if (cell && (cell.formula || cell.value !== null)) return `a value in ${cellLabel(row, column)}`;
      const other = sheet.spilled.get(k);
      if (other !== undefined && other !== self) return `the spill of ${cellLabel(rowOf(other), columnOf(other))}`;
    }
    return null;
  }

  /** After a cell changes: dependents, spills that covered it and blocked spills that wanted it are recomputed. */
  private changed(sheet: Sheet, row: number, column: number) {
    for (const id of this.index.dependents(sheet.name, row, column)) this.dirty.add(id);
    const anchor = sheet.spilled.get(key(row, column));
    if (anchor !== undefined) this.dirty.add(`${sheet.name}\u0000${anchor}`);
    for (const k of sheet.blocked) { const blocked = sheet.cells.get(k)?.formula?.blocked; if (blocked && contains(blocked, sheet.name, row, column)) this.dirty.add(`${sheet.name}\u0000${k}`); }
  }
  private dirtyAll() { for (const id of this.allFormulaIds()) this.dirty.add(id); }
  private *allFormulaIds() { for (const sheet of this.sheets) for (const [k, cell] of sheet.cells) if (cell.formula) yield `${sheet.name}\u0000${k}`; }

  private compile(text: string, sheet: string, legacy: boolean, row: number, column: number): Formula {
    const body = text.replace(/^=/, '');
    let node: Node | null = null, syntaxError: FormulaError | undefined;
    try { node = parseFormula(body); }
    catch (problem) { syntaxError = errors.name(problem instanceof FormulaSyntaxError ? problem.message : 'The formula cannot be read.'); }
    const called = node ? [...calledFunctions(node)] : [];
    const volatile = called.some(name => functionSpec(name)?.volatile);
    const bound = node ? boundNames(node) : new Set<string>();
    const missing = called.filter(name => !functionSpec(name) && !bound.has(name));
    const formula: Formula = { text: body, node, syntaxError, volatile, legacy, value: 0, spill: null, blocked: null, reads: node ? dedupe(this.staticReads(node, sheet, 0, row, column)) : [], missing };
    if (node && namesTables(node)) formula.tables = true;
    return formula;
  }
  /** The references a formula's text names (cells, areas, spills and defined names). */
  private staticReads(node: Node, sheet: string, depth: number, row: number, column: number): RangeRef[] {
    if (depth > 20) return [];
    const reads = (item: Node, deeper = depth) => this.staticReads(item, sheet, deeper, row, column);
    switch (node.type) {
      case 'cell': return [{ kind: 'ref', sheet: node.sheet ?? sheet, top: node.address.row, left: node.address.column, bottom: node.address.row, right: node.address.column }];
      case 'spill': return [{ kind: 'ref', sheet: node.sheet ?? sheet, top: node.address.row, left: node.address.column, bottom: node.address.row, right: node.address.column }];
      case 'area': return [{ kind: 'ref', sheet: node.sheet ?? sheet, top: Math.min(node.start.row, node.end.row), left: Math.min(node.start.column, node.end.column), bottom: Math.max(node.start.row, node.end.row), right: Math.max(node.start.column, node.end.column) }];
      case 'name': {
        const defined = this.nameNode(node.name, sheet);
        if (defined) return reads(defined, depth + 1);
        return this.tables.named(node.name) ? reads({ type: 'structured', table: node.name, items: [], first: null, last: null }) : [];
      }
      case 'structured': {
        const table = this.tableFor(node.table, sheet, row, column);
        const area = table && structuredArea(table, node, row, column, sheet);
        return table && area && !('problem' in area) ? [{ kind: 'ref', sheet: table.sheet, ...area }] : [];
      }
      case 'call': return node.args.flatMap(arg => reads(arg));
      case 'invoke': return [...reads(node.target), ...node.args.flatMap(arg => reads(arg))];
      case 'unary': case 'percent': return reads(node.arg);
      case 'binary': return [...reads(node.left), ...reads(node.right)];
      default: return [];
    }
  }

  private context(sheet: string, row: number, column: number, reads: RangeRef[]): EvalContext {
    return {
      sheet, row, column,
      cell: (sheetName, r, c) => this.read(sheetName, r, c),
      eachCell: (sheetName, top, left, bottom, right, visit) => this.eachCell(sheetName, top, left, bottom, right, visit),
      plainColumn: (sheetName, column) => {
        const target = this.sheet(sheetName);
        if (!target || target.formulaRows.has(column)) return null;
        for (const anchor of target.spillAnchors) { const spill = target.cells.get(anchor)?.formula?.spill; if (spill && column >= spill.left && column <= spill.right) return null; }
        return target.columnValues[column] ?? NO_VALUES;
      },
      extent: name => { const s = this.sheet(name); return s ? { rows: s.rows, columns: s.columns } : null; },
      name: (name, sheetName) => this.nameNode(name, sheetName),
      table: (name, sheetName, r, c) => this.tableFor(name, sheetName, r, c),
      reads: ref => { reads.push(ref); },
      formulaOf: (sheetName, r, c) => { const f = this.sheet(sheetName)?.cells.get(key(r, c))?.formula; return f?.node ? { node: f.node, text: f.text } : null; },
      rowHidden: (sheetName, r) => this.sheet(sheetName)?.hidden.get(r) ?? null,
      sheetNames: () => this.sheetNames(),
      // A formula's spill area; a formula with a single value is its own one-cell area; a blocked spill has none.
      spillRange: (sheetName, r, c) => {
        const target = this.sheet(sheetName);
        const f = target?.cells.get(key(r, c))?.formula;
        if (!target || !f || f.blocked) return null;
        return f.spill ?? { kind: 'ref', sheet: target.name, top: r, left: c, bottom: r, right: c };
      },
      now: this.now,
      random: this.random,
    };
  }
  /** A cell's current value for a formula; a formula that is not yet up to date is asked for first. */
  private read(sheetName: string, row: number, column: number): Scalar {
    const sheet = this.sheet(sheetName);
    if (!sheet) return errors.ref(`The sheet “${sheetName}” does not exist.`);
    const k = key(row, column);
    const cell = sheet.cells.get(k);
    if (cell?.formula) {
      const id = `${sheet.name}\u0000${k}`;
      if (this.pendingInPass(id)) {
        if (this.stack.has(id)) return circular();
        throw new NeedCell(sheet.name, k);
      }
      return cell.formula.value;
    }
    const anchor = sheet.spilled.get(k);
    if (anchor !== undefined) {
      const id = `${sheet.name}\u0000${anchor}`;
      if (this.pendingInPass(id)) { if (this.stack.has(id)) return circular(); throw new NeedCell(sheet.name, anchor); }
      const f = sheet.cells.get(anchor)!.formula!;
      return f.array?.[row - rowOf(anchor)]?.[column - columnOf(anchor)] ?? null;
    }
    return cell?.value ?? null;
  }
  /** Visits an area row by row. Typed values come straight from the column arrays; formula and spilled cells go
   * through read(), which asks for a formula not yet computed. */
  private eachCell(sheetName: string, top: number, left: number, bottom: number, right: number, visit: (value: Scalar) => boolean | void) {
    const sheet = this.sheet(sheetName);
    if (!sheet) { visit(errors.ref(`The sheet “${sheetName}” does not exist.`)); return; }
    const spills = sheet.spilled.size > 0;
    if (left === right) {
      const values = sheet.columnValues[left], formulas = sheet.formulaRows.get(left);
      if (!formulas && !spills) {
        const end = Math.min(bottom, values ? values.length - 1 : -1);
        for (let row = top; row <= end; row++) if (visit(values![row]) === false) return;
        for (let row = Math.max(top, end + 1); row <= bottom; row++) if (visit(null) === false) return;
        return;
      }
      for (let row = top; row <= bottom; row++) {
        const value = formulas?.has(row) || (spills && sheet.spilled.has(key(row, left))) ? this.read(sheet.name, row, left) : values?.[row] ?? null;
        if (visit(value) === false) return;
      }
      return;
    }
    for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) {
      const formulas = sheet.formulaRows.get(column);
      const value = formulas?.has(row) || (spills && sheet.spilled.has(key(row, column))) ? this.read(sheet.name, row, column) : sheet.columnValues[column]?.[row] ?? null;
      if (visit(value) === false) return;
    }
  }
  /** Ids due in the current pass that are not computed yet. */
  private pass = new Set<string>();
  private fullPass = false;
  private pendingInPass(id: string) { return this.pass.has(id) && !this.done.has(id); }

}

/** Whether a formula may name a table: a structured reference, or a plain name (a table's name alone is its data). */
function namesTables(node: Node): boolean {
  switch (node.type) {
    case 'structured': case 'name': return true;
    case 'call': return node.args.some(namesTables);
    case 'invoke': return namesTables(node.target) || node.args.some(namesTables);
    case 'unary': case 'percent': return namesTables(node.arg);
    case 'binary': return namesTables(node.left) || namesTables(node.right);
    case 'array': return node.rows.some(line => line.some(namesTables));
    default: return false;
  }
}

const refKey = (ref: RangeRef) => `${ref.sheet}\u0000${ref.top}:${ref.left}:${ref.bottom}:${ref.right}`;
function dedupe(refs: RangeRef[]): RangeRef[] { const seen = new Map<string, RangeRef>(); for (const ref of refs) seen.set(refKey(ref), ref); return [...seen.values()]; }
const sameArea = (a: RangeRef | null, b: RangeRef | null) => a === b || (!!a && !!b && refKey(a) === refKey(b));
function sameRows(a: Scalar[][] | undefined, b: Scalar[][] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length || a[0].length !== b[0].length) return false;
  for (let r = 0; r < a.length; r++) for (let c = 0; c < a[r].length; c++) if (!sameScalar(a[r][c], b[r][c])) return false;
  return true;
}
const sameScalar = (a: Scalar, b: Scalar) => a === b || (isError(a) && isError(b) && a.code === b.code && a.reason === b.reason);
function cellLabel(row: number, column: number) {
  let name = '';
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return `${name}${row + 1}`;
}
