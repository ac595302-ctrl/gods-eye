import { tableTokens, type StructuredNode } from './formula/parse';
import { sheetLiteral, structuredText } from './formula/print';
import { moveFormula } from './formula/references';
import { dataRows, structuredArea, TableIndex, type TableShape } from './formula/tables';
import { columnName } from './formula/values';
import { areaText, cellAddress, freeTableId, parseAddress, parseArea, tableId, tableShape, type CellStyle, type DefinedName, type SheetCell, type SheetData, type SheetDocument, type SheetTable } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { filteredRows, tableFilterArea as tableFilterAreaOf, tableRules as tableRulesOf, type ValueAt } from './sheetData';
import { applyPatch, combinePatches, setSheetFields, sheetById, styleAt, writeCells, type CellChange, type SheetPatch } from './sheetOps';
import { shiftCells } from './sheetStructure';

/** Tables in the Sheet (F-407 C1d), as both suites make them: "Make table" over an area (Excel's Ctrl+T, Google Sheets'
 * Convert to table) gives it a name, a header row of unique column names and banded rows. Formulas name the table and
 * its columns (Orders[Amount], [@Amount]); renaming either rewrites every formula that names it. Typing in the row just
 * below or the column just right of a table makes it grow; a formula typed in an empty column of a table fills the
 * column (one more undo keeps it in one cell). A totals row can be shown under the data. Convert to range turns the
 * table back into plain cells, its formulas naming the cells. Rules come from the suites' published help. */

export const TABLE_NAME_RULE = 'A table name starts with a letter, an underscore or a backslash, then has only letters, digits, periods and underscores (no spaces), up to 255 characters. It cannot look like a cell (A1, R1C1), be C or R, or be TRUE or FALSE.';
export const DEFAULT_TABLE_STYLE = 'TableStyleMedium2';

/** Why a name cannot be a table's name, or null. `except` is the table's own name when renaming it. */
export function tableNameProblem(doc: SheetDocument, name: string, except?: string): string | null {
  const text = name.trim();
  if (!/^[A-Za-z_\\][A-Za-z0-9_.\\]*$/.test(text) || text.length > 255 || /^[cr]$/i.test(text) || /^(TRUE|FALSE)$/i.test(text)
    || /^\$?[A-Za-z]{1,3}\$?\d+$/.test(text) || /^R\d*C\d*$/i.test(text)) return TABLE_NAME_RULE;
  const lower = text.toLowerCase();
  if (except?.toLowerCase() !== lower && allTables(doc).some(({ table }) => table.name.toLowerCase() === lower)) return `There is already a table called “${text}”.`;
  if (doc.names.some(item => item.name.toLowerCase() === lower)) return `“${text}” is already a defined name in this workbook.`;
  return null;
}
/** The next free default name: Table1, Table2… */
export function nextTableName(doc: SheetDocument): string {
  const taken = new Set([...allTables(doc).map(({ table }) => table.name.toLowerCase()), ...doc.names.map(item => item.name.toLowerCase())]);
  let n = 1;
  while (taken.has(`table${n}`)) n++;
  return `Table${n}`;
}
export const allTables = (doc: SheetDocument) => doc.sheets.flatMap(sheet => (sheet.tables ?? []).map(table => ({ sheet, table })));
/** The table holding a cell on a sheet, with its area. */
export function tableAt(sheet: SheetData, row: number, column: number): { table: SheetTable; area: Area } | null {
  for (const table of sheet.tables ?? []) {
    const area = parseArea(table.ref);
    if (area && row >= area.top && row <= area.bottom && column >= area.left && column <= area.right) return { table, area };
  }
  return null;
}
export function findTable(doc: SheetDocument, name: string): { sheet: SheetData; table: SheetTable; area: Area } | null {
  const lower = name.toLowerCase();
  for (const { sheet, table } of allTables(doc)) if (table.name.toLowerCase() === lower) { const area = parseArea(table.ref); if (area) return { sheet, table, area }; }
  return null;
}
/** The table with an identity (see SheetTable.id), wherever it is now. */
export function findTableById(doc: SheetDocument, id: string): { sheet: SheetData; table: SheetTable; area: Area } | null {
  for (const { sheet, table } of allTables(doc)) if (tableId(table) === id) { const area = parseArea(table.ref); if (area) return { sheet, table, area }; }
  return null;
}
/** Every table of the workbook, for the formula helpers. */
export function tableIndex(doc: SheetDocument): TableIndex {
  return new TableIndex(doc.sheets.flatMap(sheet => (sheet.tables ?? []).flatMap(table => { const shape = tableShape(table); return shape ? [{ ...shape, sheet: sheet.name }] : []; })));
}

/** A column name made unique among `taken` (lower case) the way Excel does: "Amount" → "Amount2"; a blank one is
 * "Column" and its place. */
function uniqueName(raw: string, place: number, taken: Set<string>): string {
  const base = raw.trim() ? raw.replace(/[\r\n]+/g, ' ').slice(0, 255) : `Column${place + 1}`;
  let name = base, n = 2;
  while (taken.has(name.toLowerCase())) name = `${base}${n++}`;
  taken.add(name.toLowerCase());
  return name;
}
/** Header texts as column names: blank ones named by place, repeats numbered on. */
export function uniqueHeaders(texts: readonly string[]): string[] {
  const taken = new Set<string>();
  return texts.map((text, place) => uniqueName(text, place, taken));
}
/** A table with its fields (filter rules and meanings, kept by column name) carried over from `before`, column by
 * column in place: a renamed column takes its field along; a new column has none. `before` has the same left column. */
export function withFields(table: SheetTable, before: SheetTable): SheetTable {
  const { fields: _fields, ...rest } = table;
  if (!before.fields) return rest;
  const fields: NonNullable<SheetTable['fields']> = {};
  table.columns.forEach((name, offset) => {
    const old = before.columns[offset];
    const field = old === undefined ? undefined : before.fields![old.toLowerCase()];
    if (field) fields[name.toLowerCase()] = field;
  });
  return Object.keys(fields).length ? { ...rest, fields } : rest;
}

// ---------- formulas that name tables ----------
type Rewrite = (node: StructuredNode, own: string | undefined) => StructuredNode | null;
/** A formula with its structured references (and table names standing alone) rewritten; the rest of the text as the
 * person wrote it. Text that does not read is left as it is. */
export function rewriteTableReferences(text: string, own: string | undefined, rewrite: Rewrite, renameAlone?: (name: string) => string | null): string {
  let tokens;
  try { tokens = tableTokens(text); } catch { return text; }
  let out = text;
  for (const token of [...tokens].reverse()) {
    let replacement: string | null = null;
    if (token.kind === 'structured') {
      const next = rewrite(token.node, own);
      if (next) replacement = structuredText(next, 'display', own);
    } else if (renameAlone) replacement = renameAlone(token.name);
    if (replacement !== null) out = out.slice(0, token.start) + replacement + out.slice(token.end);
  }
  return out;
}
/** Every formula of the workbook (cells and defined names) passed through a rewrite: the cell changes and the names.
 * A defined name belongs to no cell: its sheet is given as "". */
function rewriteWorkbook(doc: SheetDocument, rewrite: (text: string, own: string | undefined, sheet: string, row: number, column: number) => string): { cells: CellChange[]; names: DefinedName[] | null } {
  const cells: CellChange[] = [];
  for (const sheet of doc.sheets) for (const [address, cell] of Object.entries(sheet.cells)) {
    if (cell.f === undefined) continue;
    const at = parseAddress(address);
    if (!at) continue;
    const own = tableAt(sheet, at.row, at.column)?.table.name;
    const f = rewrite(cell.f, own, sheet.name, at.row, at.column);
    if (f !== cell.f) cells.push({ sheet: sheet.id, address, before: cell, after: { ...cell, f } });
  }
  let changed = false;
  const names = doc.names.map(item => { const formula = rewrite(item.formula, undefined, '', 0, 0); if (formula !== item.formula) changed = true; return formula === item.formula ? item : { ...item, formula }; });
  return { cells, names: changed ? names : null };
}
const sameName = (a: string | null | undefined, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

// ---------- making a table ----------
export type MakeTableOptions = {
  /** The area's first row holds the column names; otherwise a header row is added above the data. */
  header: boolean;
  name?: string;
  /** What a cell shows (its header text becomes the column's name). */
  text(row: number, column: number): string;
};
/** Why an area cannot become a table, or null. */
export function makeTableProblem(doc: SheetDocument, sheetId: string, area: Area): string | null {
  const sheet = sheetById(doc, sheetId);
  for (const table of sheet.tables ?? []) {
    const other = parseArea(table.ref);
    if (other && overlaps(other, area)) return `This area overlaps the table ${table.name}; a cell belongs to one table.`;
  }
  for (const text of sheet.merges ?? []) {
    const other = parseArea(text);
    if (other && overlaps(other, area)) return 'A table cannot hold merged cells. Unmerge them first (Format > Merge cells).';
  }
  const filter = sheet.filter ? parseArea(sheet.filter) : null;
  if (filter && overlaps(filter, area) && !filterFits(filter, area)) return `The filter on ${sheet.filter} covers part of this area. Turn it off first (Data > Remove filter), or make the table over the filter’s cells: the table then keeps its rules.`;
  if (area.right - area.left + 1 > 16_384) return 'A table has at most 16,384 columns.';
  return null;
}
/** Makes a table over an area, as one step to undo. Throws with the reason when it cannot. */
export function makeTable(doc: SheetDocument, sheetId: string, area: Area, options: MakeTableOptions): SheetPatch {
  const problem = makeTableProblem(doc, sheetId, area);
  if (problem) throw new Error(problem);
  const name = options.name?.trim() || nextTableName(doc);
  const nameProblem = tableNameProblem(doc, name);
  if (nameProblem) throw new Error(nameProblem);
  const patches: Array<SheetPatch | null> = [];
  let bottom = area.bottom;
  if (!options.header) {
    // A header row is added above the data: the area's cells move down one row.
    patches.push(shiftCells(doc, { sheet: sheetId, axis: 'rows', at: area.top, count: 1, band: { from: area.left, to: area.right } }));
    bottom += 1;
  } else if (bottom === area.top) bottom += 1; // A table keeps at least one data row.
  const sheet = sheetById(doc, sheetId);
  const width = area.right - area.left + 1;
  const columns = uniqueHeaders(Array.from({ length: width }, (_, offset) => (options.header ? options.text(area.top, area.left + offset) : '')));
  patches.push(writeCells(doc, sheetId, columns.map((column, offset) => ({ row: area.top, column: area.left + offset, cell: headerCell(sheet.cells[cellAddress(area.top, area.left + offset)], column) })), 'Make table'));
  const id = freeTableId(doc, name);
  const table: SheetTable = { ...(id ? { id } : {}), name, ref: `${cellAddress(area.top, area.left)}:${cellAddress(bottom, area.right)}`, header: true, columns, style: DEFAULT_TABLE_STYLE };
  // A filter over the same cells becomes the table's own (as in Excel): its rules stay, by column name, and the rows
  // it hides stay hidden.
  const current = sheetById(doc, sheetId);
  const filter = current.filter ? parseArea(current.filter) : null;
  const moved = filter && options.header && filterFits(filter, area);
  if (moved) {
    const fields: NonNullable<SheetTable['fields']> = {};
    for (const [key, rule] of Object.entries(current.filterRules ?? {})) {
      const name = columns[Number(key) - area.left];
      if (name !== undefined) fields[name.toLowerCase()] = { filter: rule };
    }
    if (Object.keys(fields).length) table.fields = fields;
  }
  patches.push(setSheetFields(doc, sheetId, { tables: [...(current.tables ?? []), table], ...(moved ? { filter: undefined, filterRules: undefined } : {}) }, 'Make table'));
  return combinePatches('Make table', patches)!;
}
/** A sheet filter a table made over its cells can take in: the same header row and columns, no rows below the table. */
const filterFits = (filter: Area, area: Area) => filter.top === area.top && filter.left === area.left && filter.right === area.right && filter.bottom <= Math.max(area.bottom, area.top + 1);
/** A header cell holds its column's name as text; its style stays. */
const headerCell = (cell: SheetCell | undefined, name: string): SheetCell => ({ ...(cell?.s ? { s: cell.s } : {}), ...(cell?.note ? { note: cell.note } : {}), v: name });

// ---------- renaming ----------
/** Renames a table and every formula that names it. */
export function renameTable(doc: SheetDocument, from: string, to: string): SheetPatch | null {
  const found = findTable(doc, from);
  if (!found) throw new Error(`There is no table called “${from}”.`);
  const next = to.trim();
  if (next === found.table.name) return null;
  const problem = tableNameProblem(doc, next, found.table.name);
  if (problem) throw new Error(problem);
  const old = found.table.name;
  const { cells, names } = rewriteWorkbook(doc, (text, own) => rewriteTableReferences(text, own,
    node => (sameName(node.table, old) ? { ...node, table: next } : null),
    alone => (sameName(alone, old) ? next : null)));
  // The table keeps its identity (the old name's, when it had none of its own), so what follows it still finds it.
  const tables = (found.sheet.tables ?? []).map(table => (table === found.table ? { ...table, id: tableId(table), name: next } : table));
  const patch: SheetPatch = {
    label: 'Rename table', cells,
    sheets: [{ sheet: found.sheet.id, before: { tables: found.sheet.tables }, after: { tables } }],
    ...(names ? { doc: { before: { names: doc.names }, after: { names } } } : {}),
  };
  applyPatch(doc, patch);
  return patch;
}

// ---------- following edits ----------
export type TableFollow = {
  /** Header names, growth and new rows' formulas: part of the same step as the edit. */
  patch: SheetPatch | null;
  /** A formula typed in an empty column filled down it: its own step, so one undo keeps it in one cell. */
  fill: SheetPatch | null;
  message?: string;
};
/** What tables do after cells are written (typed or pasted): a header cell renames its column (a blank one is named by
 * place, a repeated one numbered on, and formulas follow); a cell written in the row just below or the column just
 * right makes the table grow; new rows take the formulas their columns share. `written` are the cells written; `text`
 * reads what a cell shows now. */
export function followTables(doc: SheetDocument, sheetId: string, written: ReadonlyArray<{ row: number; column: number }>, text: (row: number, column: number) => string): TableFollow {
  const sheet = sheetById(doc, sheetId);
  if (!sheet.tables?.length || !written.length) return { patch: null, fill: null };
  const patches: Array<SheetPatch | null> = [];
  const filled = (row: number, column: number) => { const cell = sheet.cells[cellAddress(row, column)]; return cell !== undefined && (cell.f !== undefined || (cell.v !== undefined && cell.v !== null && cell.v !== '')); };
  let tables = [...sheet.tables];
  const renames: Array<{ table: string; from: string; to: string }> = [];
  for (let index = 0; index < tables.length; index++) {
    const table = tables[index];
    const area = parseArea(table.ref);
    if (!area) continue;
    const inColumns = (column: number) => column >= area.left && column <= area.right;
    let { bottom, right } = area;
    // The row just below: rows written one after another under the table join it (not past a totals row).
    if (!table.totals) {
      const rowsBelow = new Set(written.filter(at => inColumns(at.column) && at.row > area.bottom && filled(at.row, at.column)).map(at => at.row));
      while (rowsBelow.has(bottom + 1) && !otherTableAt(tables, index, bottom + 1, area.left, area.right, 'row')) bottom++;
    }
    // The column just right.
    const columnsRight = new Set(written.filter(at => at.row >= area.top && at.row <= bottom && at.column > area.right && filled(at.row, at.column)).map(at => at.column));
    while (columnsRight.has(right + 1) && !otherTableAt(tables, index, right + 1, area.top, bottom, 'column') && !mergeTouches(sheet, area.top, right + 1, bottom)) right++;
    // Header names: written header cells first keep the names the others leave free.
    const headerWritten = new Set(written.filter(at => table.header && at.row === area.top && at.column >= area.left && at.column <= right).map(at => at.column));
    const columns = [...table.columns];
    for (let column = area.right + 1; column <= right; column++) columns.push('');
    const taken = new Set<string>();
    for (let offset = 0; offset < columns.length; offset++) if (!headerWritten.has(area.left + offset) && offset < table.columns.length) taken.add(columns[offset].toLowerCase());
    const headerWrites: Array<{ row: number; column: number; cell: SheetCell }> = [];
    for (let offset = 0; offset < columns.length; offset++) {
      const column = area.left + offset;
      const isNew = offset >= table.columns.length;
      if (!headerWritten.has(column) && !isNew) continue;
      const name = uniqueName(table.header ? text(area.top, column) : '', offset, taken);
      if (!isNew && name !== columns[offset]) renames.push({ table: table.name, from: columns[offset], to: name });
      columns[offset] = name;
      const header = sheet.cells[cellAddress(area.top, column)];
      if (table.header && (text(area.top, column) !== name || header?.f !== undefined || typeof header?.v !== 'string')) headerWrites.push({ row: area.top, column, cell: headerCell(sheet.cells[cellAddress(area.top, column)], name) });
    }
    if (headerWrites.length) patches.push(writeCells(doc, sheetId, headerWrites, 'Table header'));
    // New rows take the formula each column shares.
    if (bottom > area.bottom) {
      const data = { top: area.top + (table.header ? 1 : 0), bottom: area.bottom };
      const writes: Array<{ row: number; column: number; cell: SheetCell }> = [];
      for (let column = area.left; column <= right; column++) {
        const shared = sharedFormula(sheet, column, data.top, data.bottom);
        if (shared === null) continue;
        for (let row = area.bottom + 1; row <= bottom; row++) if (!filled(row, column)) {
          const style = sheet.cells[cellAddress(data.bottom, column)]?.s;
          const note = sheet.cells[cellAddress(row, column)]?.note;
          writes.push({ row, column, cell: { ...(style ? { s: style } : {}), ...(note ? { note } : {}), f: moveFormula(shared, row - data.top, 0) } });
        }
      }
      if (writes.length) patches.push(writeCells(doc, sheetId, writes, 'Table row'));
    }
    if (bottom !== area.bottom || right !== area.right || columns.some((name, offset) => name !== table.columns[offset])) {
      tables = tables.map((item, at) => (at === index ? withFields({ ...item, ref: `${cellAddress(area.top, area.left)}:${cellAddress(bottom, right)}`, columns }, table) : item));
    }
  }
  if (tables.some((table, index) => table !== sheet.tables![index])) patches.push(setSheetFields(doc, sheetId, { tables }, 'Table'));
  if (renames.length) {
    const { cells, names } = rewriteWorkbook(doc, (formula, own) => rewriteTableReferences(formula, own, node => renameColumn(node, own, renames)));
    if (cells.length || names) {
      const patch: SheetPatch = { label: 'Table header', cells, ...(names ? { doc: { before: { names: doc.names }, after: { names } } } : {}) };
      applyPatch(doc, patch);
      patches.push(patch);
    }
  }
  const patch = combinePatches('Table', patches);
  const fill = calculatedColumn(doc, sheetId, written);
  return { patch, fill, ...(fill ? { message: 'The formula was filled down the column, as tables do. Undo once to keep it in one cell.' } : {}) };
}
function renameColumn(node: StructuredNode, own: string | undefined, renames: ReadonlyArray<{ table: string; from: string; to: string }>): StructuredNode | null {
  const table = node.table ?? own;
  if (!table || node.first === null) return null;
  let first = node.first, last = node.last ?? node.first;
  for (const rename of renames) {
    if (!sameName(table, rename.table)) continue;
    if (sameName(first, rename.from)) first = rename.to;
    if (sameName(last, rename.from)) last = rename.to;
  }
  return first === node.first && last === node.last ? null : { ...node, first, last };
}
/** The formula every data cell of a column holds (moved to the first data row), or null. */
function sharedFormula(sheet: SheetData, column: number, top: number, bottom: number): string | null {
  let shared: string | null = null;
  for (let row = top; row <= bottom; row++) {
    const f = sheet.cells[cellAddress(row, column)]?.f;
    if (f === undefined) return null;
    const moved = moveFormula(f, top - row, 0);
    if (shared === null) shared = moved; else if (moved !== shared) return null;
  }
  return shared;
}
/** A formula written in one data cell of a table column whose other data cells are empty is filled down the column. */
function calculatedColumn(doc: SheetDocument, sheetId: string, written: ReadonlyArray<{ row: number; column: number }>): SheetPatch | null {
  if (written.length !== 1) return null;
  const sheet = sheetById(doc, sheetId);
  const [{ row, column }] = written;
  const cell = sheet.cells[cellAddress(row, column)];
  const found = tableAt(sheet, row, column);
  if (!found || cell?.f === undefined) return null;
  const shape = tableShape(found.table);
  if (!shape) return null;
  const data = dataRows({ ...shape, sheet: sheet.name });
  if (row < data.top || row > data.bottom || data.bottom === data.top) return null;
  for (let r = data.top; r <= data.bottom; r++) {
    if (r === row) continue;
    const other = sheet.cells[cellAddress(r, column)];
    if (other && (other.f !== undefined || (other.v !== undefined && other.v !== null && other.v !== ''))) return null;
  }
  const writes = [];
  for (let r = data.top; r <= data.bottom; r++) if (r !== row) {
    const style = sheet.cells[cellAddress(r, column)]?.s ?? cell.s;
    const note = sheet.cells[cellAddress(r, column)]?.note;
    writes.push({ row: r, column, cell: { ...(style ? { s: style } : {}), ...(note ? { note } : {}), f: moveFormula(cell.f, r - row, 0) } });
  }
  return writeCells(doc, sheetId, writes, 'Fill the column');
}
function otherTableAt(tables: readonly SheetTable[], self: number, line: number, from: number, to: number, axis: 'row' | 'column'): boolean {
  return tables.some((table, index) => {
    if (index === self) return false;
    const area = parseArea(table.ref);
    if (!area) return false;
    return axis === 'row' ? line >= area.top && line <= area.bottom && area.right >= from && area.left <= to : line >= area.left && line <= area.right && area.bottom >= from && area.top <= to;
  });
}
function mergeTouches(sheet: SheetData, top: number, column: number, bottom: number): boolean {
  return (sheet.merges ?? []).some(text => { const area = parseArea(text); return !!area && column >= area.left && column <= area.right && area.bottom >= top && area.top <= bottom; });
}
const overlaps = (a: Area, b: Area) => a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;

// ---------- totals row ----------
/** Shows or hides a table's totals row. Shown: the row under the data (cells below move down when it is not empty),
 * "Total" in the first column and SUBTOTAL(109, …) under the last column when it holds numbers (103, a count,
 * otherwise), which leaves out rows a filter hides. Hidden: the row's cells are cleared. */
export function setTotalsRow(doc: SheetDocument, sheetId: string, name: string, shown: boolean, isNumberColumn: (column: number) => boolean): SheetPatch | null {
  const found = findTable(doc, name);
  if (!found || found.sheet.id !== sheetId) throw new Error(`There is no table called “${name}” on this sheet.`);
  const { table, area } = found;
  if (Boolean(table.totals) === shown) return null;
  const patches: Array<SheetPatch | null> = [];
  const sheet = found.sheet;
  if (shown) {
    const below = area.bottom + 1;
    let busy = false;
    for (let column = area.left; column <= area.right; column++) { const cell = sheet.cells[cellAddress(below, column)]; if (cell && (cell.v !== undefined || cell.f !== undefined)) busy = true; }
    if (busy) patches.push(shiftCells(doc, { sheet: sheetId, axis: 'rows', at: below, count: 1, band: { from: area.left, to: area.right } }));
    const last = table.columns.length - 1;
    const writes: Array<{ row: number; column: number; cell: SheetCell }> = [];
    if (last > 0) writes.push({ row: below, column: area.left, cell: { v: 'Total' } });
    const lastName = table.columns[last];
    const reference = structuredText({ type: 'structured', table: null, items: [], first: lastName, last: lastName }, 'display');
    writes.push({ row: below, column: area.right, cell: { f: `SUBTOTAL(${isNumberColumn(area.right) ? 109 : 103},${reference})` } });
    patches.push(writeCells(doc, sheetId, writes, 'Totals row'));
    const current = sheetById(doc, sheetId);
    patches.push(setSheetFields(doc, sheetId, { tables: (current.tables ?? []).map(item => (item.name === table.name ? { ...item, ref: `${cellAddress(area.top, area.left)}:${cellAddress(below, area.right)}`, totals: true } : item)) }, 'Totals row'));
  } else {
    const writes = [];
    for (let column = area.left; column <= area.right; column++) writes.push({ row: area.bottom, column, cell: undefined });
    patches.push(writeCells(doc, sheetId, writes, 'Totals row'));
    patches.push(setSheetFields(doc, sheetId, { tables: (sheet.tables ?? []).map(item => (item === table ? { ...withoutTotals(item), ref: `${cellAddress(area.top, area.left)}:${cellAddress(area.bottom - 1, area.right)}` } : item)) }, 'Totals row'));
  }
  return combinePatches(shown ? 'Show totals row' : 'Hide totals row', patches);
}
const withoutTotals = (table: SheetTable): SheetTable => { const { totals: _totals, ...rest } = table; return rest; };

// ---------- convert to range ----------
/** Structured references and table names in a formula as cell references: a column is an absolute area ($C$2:$C$9),
 * "@" the cell on the formula's row with its column fixed ($C5). `only` limits it to one table. A defined name's
 * formula (sheet "") always names the sheet. */
export function structuredToCells(text: string, index: TableIndex, sheet: string, row: number, column: number, only?: string): string {
  const own = index.at(sheet, row, column)?.name;
  const cells = (table: TableShape | undefined, node: Pick<StructuredNode, 'items' | 'first' | 'last'>): string | null => {
    if (!table || (only && !sameName(table.name, only))) return null;
    const area = structuredArea(table, node, row, column, sheet);
    if ('problem' in area) return area.problem === 'ref' ? '#REF!' : '#VALUE!';
    const prefix = table.sheet.toLowerCase() === sheet.toLowerCase() ? '' : `${sheetLiteral(table.sheet)}!`;
    const thisRow = node.items.includes('thisRow');
    const corner = (r: number, c: number) => `$${columnName(c)}${thisRow ? '' : '$'}${r + 1}`;
    return area.top === area.bottom && area.left === area.right ? `${prefix}${corner(area.top, area.left)}` : `${prefix}${corner(area.top, area.left)}:${corner(area.bottom, area.right)}`;
  };
  let tokens;
  try { tokens = tableTokens(text); } catch { return text; }
  let out = text;
  for (const token of [...tokens].reverse()) {
    const replacement = token.kind === 'structured'
      ? cells(token.node.table === null ? (own ? index.named(own) : undefined) : index.named(token.node.table), token.node)
      : cells(index.named(token.name), { items: [], first: null, last: null });
    if (replacement !== null) out = out.slice(0, token.start) + replacement + out.slice(token.end);
  }
  return out;
}
/** Turns a table back into plain cells: formulas that named it name its cells, and its header stays bold. Its filter,
 * when it has rules, becomes the sheet's filter (the rows it hides stay hidden) unless the sheet has a filter already;
 * then its rows come back. */
export function convertToRange(doc: SheetDocument, sheetId: string, name: string, valueAt: ValueAt): SheetPatch {
  const found = findTable(doc, name);
  if (!found || found.sheet.id !== sheetId) throw new Error(`There is no table called “${name}” on this sheet.`);
  const index = tableIndex(doc);
  const { cells, names } = rewriteWorkbook(doc, (text, _own, sheet, row, column) => structuredToCells(text, index, sheet, row, column, found.table.name));
  const rest = (found.sheet.tables ?? []).filter(table => table !== found.table);
  const filterArea = tableFilterAreaOf(found.table);
  const rules = filterArea ? tableRulesOf(found.table, filterArea) : {};
  const keepsFilter = Boolean(filterArea && Object.keys(rules).length && !found.sheet.filter);
  const before = { tables: found.sheet.tables, filter: found.sheet.filter, filterRules: found.sheet.filterRules, rows: found.sheet.rows };
  const after = keepsFilter
    ? { tables: rest.length ? rest : undefined, filter: areaText(filterArea!), filterRules: rules, rows: found.sheet.rows }
    : { tables: rest.length ? rest : undefined, filter: found.sheet.filter, filterRules: found.sheet.filterRules, rows: filteredRows(doc, found.sheet, valueAt, { tables: rest }) };
  const patch: SheetPatch = {
    label: 'Convert to range', cells, reload: true,
    sheets: [{ sheet: sheetId, before, after }],
    ...(names ? { doc: { before: { names: doc.names }, after: { names } } } : {}),
  };
  applyPatch(doc, patch);
  const header: Array<{ row: number; column: number; cell: SheetCell }> = [];
  if (found.table.header) {
    for (let column = found.area.left; column <= found.area.right; column++) {
      const cell = found.sheet.cells[cellAddress(found.area.top, column)];
      const style: CellStyle = { ...(cell?.s ? doc.styles[cell.s] : {}) };
      style.font = { ...style.font, bold: true };
      header.push({ row: found.area.top, column, cell: { ...cell, s: styleAt(doc, style) } });
    }
  }
  return combinePatches('Convert to range', [patch, writeCells(doc, sheetId, header, 'Convert to range')])!;
}
