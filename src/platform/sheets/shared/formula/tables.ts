import type { StructuredNode } from './parse';

/** Tables as the formula engine sees them (F-407 C1d): where each one is and what its columns are called, so a
 * structured reference resolves to cells. The rules follow the published help on structured references: a table's name
 * alone, or Table[], is its data rows; #All is everything; #Headers and #Totals are those rows; "@" (#This Row) is the
 * formula's own row, and gives #VALUE! on the header or totals row or outside the table. Column names match whatever
 * their case. */

export type TableShape = {
  name: string;
  sheet: string;
  /** The whole table, header and totals rows included (zero-based, inclusive). */
  top: number; left: number; bottom: number; right: number;
  header: boolean;
  totals: boolean;
  columns: readonly string[];
};

export type StructuredArea = { top: number; left: number; bottom: number; right: number };
export type StructuredProblem = { problem: 'ref' | 'value'; reason: string };

/** The data rows of a table: below its header row and above its totals row. */
export const dataRows = (table: TableShape) => ({ top: table.top + (table.header ? 1 : 0), bottom: table.bottom - (table.totals ? 1 : 0) });

/** The cells a structured reference names in its table, from the formula's cell (for "@"). */
export function structuredArea(table: TableShape, node: Pick<StructuredNode, 'items' | 'first' | 'last'>, row: number, column: number, sheet: string): StructuredArea | StructuredProblem {
  let left = table.left, right = table.right;
  if (node.first !== null) {
    const first = columnOf(table, node.first), last = columnOf(table, node.last ?? node.first);
    if (first < 0 || last < 0) return { problem: 'ref', reason: `The table ${table.name} has no column called “${first < 0 ? node.first : node.last}”.` };
    left = table.left + Math.min(first, last); right = table.left + Math.max(first, last);
  }
  const data = dataRows(table);
  const items = node.items;
  if (items.includes('thisRow')) {
    if (sheet.toLowerCase() !== table.sheet.toLowerCase() || row < data.top || row > data.bottom) {
      return { problem: 'value', reason: `“@” names the cell on this row in ${table.name}, and this row is not one of its data rows.` };
    }
    return { top: row, left, bottom: row, right };
  }
  if (items.includes('headers') && !table.header) return { problem: 'ref', reason: `The table ${table.name} has no header row.` };
  if (items.includes('totals') && !table.totals) return { problem: 'ref', reason: `The table ${table.name} has no totals row.` };
  if (items.includes('all')) return { top: table.top, left, bottom: table.bottom, right };
  const top = items.includes('headers') ? table.top : data.top;
  const bottom = items.includes('totals') ? table.bottom : items.includes('headers') && !items.includes('data') ? table.top : data.bottom;
  // A totals row alone is the bottom row.
  if (items.length === 1 && items[0] === 'totals') return { top: table.bottom, left, bottom: table.bottom, right };
  if (bottom < top) return { problem: 'ref', reason: `The table ${table.name} has no data rows.` };
  return { top, left, bottom, right };
}
const columnOf = (table: TableShape, name: string) => {
  const wanted = name.toLowerCase();
  return table.columns.findIndex(column => column.toLowerCase() === wanted);
};

/** Tables by name, and the table holding a cell. */
export class TableIndex {
  private readonly byName = new Map<string, TableShape>();
  private readonly bySheet = new Map<string, TableShape[]>();
  constructor(tables: Iterable<TableShape> = []) { for (const table of tables) this.add(table); }
  add(table: TableShape) {
    this.byName.set(table.name.toLowerCase(), table);
    const key = table.sheet.toLowerCase();
    this.bySheet.set(key, [...(this.bySheet.get(key) ?? []), table]);
  }
  /** Replaces one sheet's tables. */
  setSheet(sheet: string, tables: readonly TableShape[]) {
    for (const table of this.bySheet.get(sheet.toLowerCase()) ?? []) this.byName.delete(table.name.toLowerCase());
    this.bySheet.delete(sheet.toLowerCase());
    for (const table of tables) this.add(table);
  }
  named(name: string): TableShape | undefined { return this.byName.get(name.toLowerCase()); }
  at(sheet: string, row: number, column: number): TableShape | undefined {
    return this.bySheet.get(sheet.toLowerCase())?.find(table => row >= table.top && row <= table.bottom && column >= table.left && column <= table.right);
  }
  get size() { return this.byName.size; }
  all(): TableShape[] { return [...this.byName.values()]; }
}
