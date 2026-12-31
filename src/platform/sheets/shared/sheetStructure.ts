import { moveFormula, referencePieces } from './formula/references';
import { columnIndex, columnName, MAX_COLUMNS, MAX_ROWS } from './formula/values';
import { areaText, cellAddress, parseAddress, parseArea, type DefinedName, type SheetCell, type SheetData, type SheetDocument, type SheetLine, type SheetFormatRule, type SheetTable, type SheetValidation } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { rewriteRules, ruleAnchor, ruleAreas } from './sheetValidation';
import { formatRuleAnchor, formatRuleAreas, mapRuleFormulas, rewriteFormatRules } from './sheetFormatRules';
import { sheetById, type CellChange, type SheetPatch } from './sheetOps';

/** Inserting and deleting rows, columns and cells (F-407 C1c-2), as both suites do: cells move, and every formula,
 * defined name, merged area, filter area, table and frozen pane that points at the moved cells follows them. A
 * reference to deleted cells becomes #REF!; an area loses only its deleted lines. Absolute references ($A$1) move too:
 * the cells they name moved. Each edit is one patch, so it is undone in one step. */

export type ShiftAxis = 'rows' | 'columns';
export type Shift = {
  /** The sheet's id. */
  sheet: string;
  axis: ShiftAxis;
  /** The first line (zero-based) that moves or is deleted. */
  at: number;
  /** Lines inserted (more than 0) or deleted (less than 0). */
  count: number;
  /** For "Insert cells" and "Delete cells": the lines across the axis that move (columns for a row shift); the cells
   * outside stay. Absent for whole rows or columns. */
  band?: { from: number; to: number };
  /** Lines that come back as they were: they take no look from the line before them. */
  bare?: true;
};

const limitOf = (axis: ShiftAxis) => (axis === 'rows' ? MAX_ROWS : MAX_COLUMNS);

/** A span of lines [a, b] after the shift, or null when all of it is deleted. */
export function shiftSpan(a: number, b: number, shift: Pick<Shift, 'axis' | 'at' | 'count'>): [number, number] | null {
  const { at, count } = shift;
  if (count > 0) {
    const limit = limitOf(shift.axis);
    const from = a >= at ? a + count : a;
    if (from >= limit) return null;
    return [from, Math.min(limit - 1, b >= at ? b + count : b)];
  }
  const deleted = -count, end = at + deleted - 1;
  if (b < at) return [a, b];
  if (a > end) return [a - deleted, b - deleted];
  const from = a < at ? a : at;
  const to = b > end ? b - deleted : at - 1;
  return to < from ? null : [from, to];
}

const inBand = (from: number, to: number, band: Shift['band']) => !band || (from >= band.from && to <= band.to);

type Corner = { column: number; row: number; columnAbsolute: boolean; rowAbsolute: boolean };
const corner = (text: string): Corner | null => {
  const match = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(text);
  return match ? { columnAbsolute: match[1] === '$', column: columnIndex(match[2]), rowAbsolute: match[3] === '$', row: Number(match[4]) - 1 } : null;
};
const cornerText = (part: Corner) => `${part.columnAbsolute ? '$' : ''}${columnName(part.column)}${part.rowAbsolute ? '$' : ''}${part.row + 1}`;

/** One reference's text after the shift: the same text when it is not touched, null when its cells were deleted. */
export function shiftReferenceText(text: string, shift: Omit<Shift, 'sheet'>): string | null {
  const rows = shift.axis === 'rows';
  const wholeColumns = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})$/.exec(text);
  if (wholeColumns) {
    if (rows || shift.band) return text;
    const left = columnIndex(wholeColumns[2]), right = columnIndex(wholeColumns[4]);
    const span = shiftSpan(Math.min(left, right), Math.max(left, right), shift);
    return span ? `${wholeColumns[1]}${columnName(span[0])}:${wholeColumns[3]}${columnName(span[1])}` : null;
  }
  const wholeRows = /^(\$?)(\d+):(\$?)(\d+)$/.exec(text);
  if (wholeRows) {
    if (!rows || shift.band) return text;
    const top = Number(wholeRows[2]) - 1, bottom = Number(wholeRows[4]) - 1;
    const span = shiftSpan(Math.min(top, bottom), Math.max(top, bottom), shift);
    return span ? `${wholeRows[1]}${span[0] + 1}:${wholeRows[3]}${span[1] + 1}` : null;
  }
  const corners = text.split(':').map(corner);
  if (!corners.length || corners.length > 2 || corners.some(part => !part)) return text;
  const [first, second = first] = corners as Corner[];
  const along = (part: Corner) => (rows ? part.row : part.column);
  const across = (part: Corner) => (rows ? part.column : part.row);
  const [crossFrom, crossTo] = [Math.min(across(first), across(second)), Math.max(across(first), across(second))];
  if (!inBand(crossFrom, crossTo, shift.band)) return text;
  const low = along(first) <= along(second) ? first : second, high = low === first ? second : first;
  const span = shiftSpan(along(low), along(high), shift);
  if (!span) return null;
  if (span[0] === along(low) && span[1] === along(high)) return text;
  const place = (part: Corner, index: number): Corner => (rows ? { ...part, row: index } : { ...part, column: index });
  return corners.length === 1 ? cornerText(place(first, span[0])) : `${cornerText(place(low, span[0]))}:${cornerText(place(high, span[1]))}`;
}

/** A formula's text after a shift of one sheet's cells. `formulaSheet` is the name of the sheet the formula is on
 * (null for a workbook name, whose references always name their sheet). The rest of the text stays as written. */
export function shiftFormula(text: string, formulaSheet: string | null, sheetName: string, shift: Omit<Shift, 'sheet'>): string {
  const pieces = referencePieces(text);
  if (!pieces) return text;
  const target = sheetName.toLowerCase();
  const edits: Array<{ start: number; end: number; text: string }> = [];
  for (const piece of pieces) {
    const sheet = piece.sheet ?? formulaSheet;
    if (sheet === null || sheet.toLowerCase() !== target) continue;
    const moved = shiftReferenceText(piece.text, shift);
    if (moved === piece.text) continue;
    edits.push(moved === null
      ? { start: piece.start, end: piece.end, text: '#REF!' }
      : { start: piece.at, end: piece.end, text: moved + (piece.spill ? '#' : '') });
  }
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}

/** An area's text ("A1:C9") after the shift; null when all of it is deleted or it crosses the edge of a band. */
function shiftAreaText(text: string, shift: Shift): string | null | 'unchanged' {
  const area = parseArea(text);
  if (!area) return 'unchanged';
  const rows = shift.axis === 'rows';
  const [crossFrom, crossTo] = rows ? [area.left, area.right] : [area.top, area.bottom];
  if (!inBand(crossFrom, crossTo, shift.band)) return 'unchanged';
  const span = shiftSpan(rows ? area.top : area.left, rows ? area.bottom : area.right, shift);
  if (!span) return null;
  return areaText(rows ? { ...area, top: span[0], bottom: span[1] } : { ...area, left: span[0], right: span[1] });
}

/** Why a shift cannot be made, in words for the person, or null when it can. */
export function shiftProblem(doc: SheetDocument, shift: Shift): string | null {
  const sheet = sheetById(doc, shift.sheet);
  const rows = shift.axis === 'rows';
  if (shift.count > 0) {
    const limit = limitOf(shift.axis);
    for (const address of Object.keys(sheet.cells)) {
      const at = parseAddress(address);
      if (!at) continue;
      const along = rows ? at.row : at.column, across = rows ? at.column : at.row;
      if (along >= shift.at && along + shift.count >= limit && inBand(across, across, shift.band)) {
        return `There is data in the last ${rows ? 'rows' : 'columns'} of the sheet; inserting would push it off. Clear or move it first.`;
      }
    }
  }
  if (shift.band) {
    for (const text of sheet.merges ?? []) {
      const area = parseArea(text);
      if (!area) continue;
      const [crossFrom, crossTo] = rows ? [area.left, area.right] : [area.top, area.bottom];
      const alongTo = rows ? area.bottom : area.right;
      const crosses = crossFrom < shift.band.from && crossTo >= shift.band.from || crossFrom <= shift.band.to && crossTo > shift.band.to;
      if (crosses && alongTo >= shift.at) return `Part of the merged area ${text} would move. Unmerge it first, or select whole ${rows ? 'rows' : 'columns'}.`;
    }
    for (const table of sheet.tables ?? []) {
      const area = parseArea(table.ref);
      if (!area) continue;
      const [crossFrom, crossTo] = rows ? [area.left, area.right] : [area.top, area.bottom];
      const alongTo = rows ? area.bottom : area.right;
      if (alongTo >= shift.at && crossTo >= shift.band.from && crossFrom <= shift.band.to && !inBand(crossFrom, crossTo, shift.band)) {
        return `Part of the table ${table.name} would move. Select whole ${rows ? 'rows' : 'columns'} of the table, or all of its ${rows ? 'columns' : 'rows'}.`;
      }
    }
  }
  return null;
}

/** Inserts or deletes lines or cells. Throws with a message for the person when the shift cannot be made. */
export function shiftCells(doc: SheetDocument, shift: Shift): SheetPatch | null {
  if (!shift.count) return null;
  const problem = shiftProblem(doc, shift);
  if (problem) throw new Error(problem);
  const sheet = sheetById(doc, shift.sheet);
  const rows = shift.axis === 'rows';
  const plain = { axis: shift.axis, at: shift.at, count: shift.count, band: shift.band };
  const rewrite = (formula: string, onSheet: string | null) => shiftFormula(formula, onSheet, sheet.name, plain);

  // The moved sheet's cells, at their new places, with their formulas rewritten.
  const next: Record<string, SheetCell> = {};
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const at = parseAddress(address);
    if (!at) { next[address] = cell; continue; }
    const along = rows ? at.row : at.column, across = rows ? at.column : at.row;
    let place = along;
    if (inBand(across, across, shift.band)) {
      const span = shiftSpan(along, along, plain);
      if (!span) continue;
      place = span[0];
    }
    const moved = cell.f !== undefined ? { ...cell, f: rewrite(cell.f, sheet.name) } : cell;
    next[rows ? cellAddress(place, at.column) : cellAddress(at.row, place)] = moved;
  }
  // Inserted cells take the formatting of the line before them, as both suites do.
  if (shift.count > 0 && shift.at > 0 && !shift.bare) {
    for (const [address, cell] of Object.entries(sheet.cells)) {
      const at = parseAddress(address);
      if (!at || !cell.s || (rows ? at.row : at.column) !== shift.at - 1) continue;
      const across = rows ? at.column : at.row;
      if (!inBand(across, across, shift.band)) continue;
      for (let index = shift.at; index < shift.at + shift.count; index++) next[rows ? cellAddress(index, at.column) : cellAddress(at.row, index)] = { s: cell.s };
    }
  }

  const cells: CellChange[] = [];
  for (const address of new Set([...Object.keys(sheet.cells), ...Object.keys(next)])) {
    const before = sheet.cells[address], after = next[address];
    if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) cells.push({ sheet: sheet.id, address, before, after });
  }
  // Formulas on other sheets that point at the moved cells.
  for (const other of doc.sheets) {
    if (other.id === sheet.id) continue;
    for (const [address, cell] of Object.entries(other.cells)) {
      if (cell.f === undefined) continue;
      const f = rewrite(cell.f, other.name);
      if (f !== cell.f) cells.push({ sheet: other.id, address, before: cell, after: { ...cell, f } });
    }
  }

  const fields: { before: Partial<SheetData>; after: Partial<SheetData> } = { before: {}, after: {} };
  const set = <K extends keyof SheetData>(key: K, value: SheetData[K] | undefined) => {
    if (JSON.stringify(sheet[key] ?? null) === JSON.stringify(value ?? null)) return;
    fields.before[key] = sheet[key];
    fields.after[key] = value;
  };
  // Merged areas, the filter area and tables.
  if (sheet.merges?.length) {
    const merges = sheet.merges.flatMap(text => {
      const moved = shiftAreaText(text, shift);
      if (moved === 'unchanged') return [text];
      return moved && moved.includes(':') ? [moved] : [];
    });
    set('merges', merges.length ? merges : undefined);
  }
  if (sheet.filter) {
    const moved = shiftAreaText(sheet.filter, shift);
    set('filter', moved === 'unchanged' ? sheet.filter : moved ?? undefined);
    // The filter's rules follow their columns; a deleted column's rule goes, and all go with the filter area.
    if (sheet.filterRules && moved !== 'unchanged') {
      const area = parseArea(sheet.filter);
      const rules: NonNullable<SheetData['filterRules']> = {};
      if (moved && area) {
        for (const [key, rule] of Object.entries(sheet.filterRules)) {
          const column = Number(key);
          const span = !rows && inBand(area.top, area.bottom, shift.band) ? shiftSpan(column, column, plain) : [column, column];
          if (span) rules[String(span[0])] = rule;
        }
      }
      set('filterRules', Object.keys(rules).length ? rules : undefined);
    }
  }
  if (sheet.tables?.length) {
    const tables = sheet.tables.flatMap(table => shiftTable(table, shift));
    set('tables', tables.length ? tables : undefined);
  }
  // Cell rules follow their cells, and their formulas the cells they read.
  if (sheet.validations?.length) {
    const rules = sheet.validations.flatMap(rule => shiftRule(rule, shift, sheet.name));
    set('validations', rules.length ? rules : undefined);
  }
  if (sheet.formatRules?.length) {
    const rules = sheet.formatRules.flatMap(rule => shiftFormatRule(rule, shift, sheet.name));
    set('formatRules', rules.length ? rules : undefined);
  }
  // A chart draws the cells it was made for, and stays beside them.
  if (sheet.charts?.length) set('charts', shiftCharts(sheet.charts, sheet.name, sheet.name, plain));
  // Rules and charts on other sheets that read the moved cells.
  const others: NonNullable<SheetPatch['sheets']> = [];
  for (const other of doc.sheets) {
    if (other.id === sheet.id) continue;
    const rules = rewriteRules(other.validations, text => shiftFormula(text, other.name, sheet.name, plain));
    const formats = rewriteFormatRules(other.formatRules, text => shiftFormula(text, other.name, sheet.name, plain));
    const charts = shiftCharts(other.charts, other.name, sheet.name, plain);
    if (rules === other.validations && formats === other.formatRules && charts === other.charts) continue;
    others.push({
      sheet: other.id,
      before: { ...(rules !== other.validations ? { validations: other.validations } : {}), ...(formats !== other.formatRules ? { formatRules: other.formatRules } : {}), ...(charts !== other.charts ? { charts: other.charts } : {}) },
      after: { ...(rules !== other.validations ? { validations: rules } : {}), ...(formats !== other.formatRules ? { formatRules: formats } : {}), ...(charts !== other.charts ? { charts } : {}) },
    });
  }
  // Whole lines carry their size, hidden state and style; frozen panes keep the same cells frozen.
  if (!shift.band) {
    set(shift.axis, shiftLines(sheet[shift.axis], shift));
    if (sheet.freeze) {
      const frozen = rows ? sheet.freeze.rows : sheet.freeze.columns;
      const span = frozen > 0 ? shiftSpan(0, frozen - 1, plain) : null;
      const count = span ? span[1] + 1 : 0;
      const freeze = rows ? { ...sheet.freeze, rows: count } : { ...sheet.freeze, columns: count };
      set('freeze', freeze.rows || freeze.columns ? freeze : undefined);
    }
  }

  const names: DefinedName[] = doc.names.map(item => ({ ...item, formula: shiftFormula(item.formula, item.sheet ?? null, sheet.name, plain) }));
  const namesChanged = names.some((item, index) => item.formula !== doc.names[index].formula);
  const word = rows ? 'rows' : 'columns';
  const label = shift.band ? (shift.count > 0 ? 'Insert cells' : 'Delete cells') : `${shift.count > 0 ? 'Insert' : 'Delete'} ${Math.abs(shift.count) === 1 ? word.slice(0, -1) : word}`;
  const patch: SheetPatch = {
    label,
    cells,
    ...(Object.keys(fields.after).length || Object.keys(fields.before).length || others.length
      ? { sheets: [...(Object.keys(fields.after).length || Object.keys(fields.before).length ? [{ sheet: sheet.id, before: fields.before, after: fields.after }] : []), ...others] } : {}),
    ...(namesChanged ? { doc: { before: { names: doc.names }, after: { names } } } : {}),
    ...(shift.band ? {} : { moved: [{ sheet: shift.sheet, axis: shift.axis, at: shift.at, count: shift.count }] }),
    reload: true,
  };
  if (!patch.cells.length && !patch.sheets && !patch.doc) return null;
  // Applied in one pass: every change names its final cell, so the order does not matter.
  for (const change of cells) {
    const target = sheetById(doc, change.sheet);
    if (change.after) target.cells[change.address] = change.after; else delete target.cells[change.address];
  }
  for (const [key, value] of Object.entries(fields.after)) {
    if (value === undefined) delete (sheet as Record<string, unknown>)[key]; else (sheet as Record<string, unknown>)[key] = value;
  }
  for (const change of others) {
    const target = sheetById(doc, change.sheet);
    if ('validations' in change.after) target.validations = change.after.validations;
    if ('formatRules' in change.after) target.formatRules = change.after.formatRules;
    if ('charts' in change.after) target.charts = change.after.charts;
  }
  if (namesChanged) doc.names = names;
  return patch;
}

/** Charts after a shift: the block each draws, and on the moved sheet the place it stands. The same list when none changes. */
function shiftCharts(charts: SheetData['charts'], onSheet: string, sheetName: string, shift: Omit<Shift, 'sheet'>): SheetData['charts'] {
  let changed = false;
  const next = charts?.map(chart => {
    const source = shiftFormula(chart.source, onSheet, sheetName, shift), axis = shift.axis === 'rows' ? 'row' : 'column', at = chart.anchor?.[axis];
    const place = at === undefined || shift.band || onSheet !== sheetName || at < shift.at ? at : shift.count > 0 ? Math.min(limitOf(shift.axis) - 1, at + shift.count) : Math.max(shift.at, at + shift.count);
    if (source === chart.source && place === at) return chart;
    changed = true;
    return { ...chart, source, ...(chart.anchor ? { anchor: { ...chart.anchor, [axis]: place } } : {}) };
  });
  return changed ? next : charts;
}

function shiftLines(lines: Record<string, SheetLine> | undefined, shift: Shift): Record<string, SheetLine> | undefined {
  const out: Record<string, SheetLine> = {};
  for (const [key, line] of Object.entries(lines ?? {})) {
    const span = shiftSpan(Number(key), Number(key), shift);
    if (span) out[String(span[0])] = line;
  }
  // New lines take the style of the line before them (not its size or hidden state).
  const before = shift.count > 0 && shift.at > 0 && !shift.bare ? lines?.[String(shift.at - 1)]?.style : undefined;
  if (before) for (let index = shift.at; index < shift.at + shift.count; index++) out[String(index)] = { ...out[String(index)], style: before };
  return Object.keys(out).length ? out : undefined;
}

/** A cell rule after a shift: its areas move (a deleted area leaves it); its formulas keep reading the same cells
 * from each covered cell. When the rule's first cell is deleted, its formulas are first moved to the first cell kept. */
function shiftRule(rule: SheetValidation, shift: Shift, sheetName: string): SheetValidation[] {
  const moved = shiftAreas(ruleAreas(rule), shift);
  if (!moved) return [];
  const anchor = ruleAnchor(rule);
  const plain = { axis: shift.axis, at: shift.at, count: shift.count, band: shift.band };
  const out: SheetValidation = { ...rule, areas: moved.kept.map(areaText) };
  for (const key of ['source', 'first', 'second'] as const) {
    const text = out[key];
    if (text !== undefined) out[key] = shiftFormula(moveFormula(text, moved.from.row - anchor.row, moved.from.column - anchor.column), sheetName, sheetName, plain);
  }
  return [out];
}
/** A format rule after a shift, as a cell rule (F-407 C1d-4b). */
function shiftFormatRule(rule: SheetFormatRule, shift: Shift, sheetName: string): SheetFormatRule[] {
  const moved = shiftAreas(formatRuleAreas(rule), shift);
  if (!moved) return [];
  const anchor = formatRuleAnchor(rule);
  const plain = { axis: shift.axis, at: shift.at, count: shift.count, band: shift.band };
  return [mapRuleFormulas({ ...rule, areas: moved.kept.map(areaText) }, text => shiftFormula(moveFormula(text, moved.from.row - anchor.row, moved.from.column - anchor.column), sheetName, sheetName, plain))];
}
/** A rule's areas after a shift, and the cell its formulas are then written for (the first cell kept), or null when
 * every area was deleted. */
function shiftAreas(areas: Area[], shift: Shift): { kept: Area[]; from: { row: number; column: number } } | null {
  const rows = shift.axis === 'rows';
  const kept: Area[] = [];
  let from: { row: number; column: number } | null = null;
  for (const area of areas) {
    const moved = shiftAreaText(areaText(area), shift);
    if (moved === null) continue;
    if (!from) {
      let row = area.top, column = area.left;
      if (moved !== 'unchanged' && shift.count < 0) {
        const end = shift.at - shift.count - 1;
        if (rows && row >= shift.at && row <= end) row = end + 1;
        if (!rows && column >= shift.at && column <= end) column = end + 1;
      }
      from = { row, column };
    }
    kept.push(moved === 'unchanged' ? area : parseArea(moved)!);
  }
  return kept.length && from ? { kept, from } : null;
}

function shiftTable(table: SheetTable, shift: Shift): SheetTable[] {
  const area = parseArea(table.ref);
  const moved = shiftAreaText(table.ref, shift);
  if (!area || moved === 'unchanged') return [table];
  if (moved === null) return [];
  const next = parseArea(moved)!;
  if (table.header && shift.axis === 'rows' && shift.count < 0 && area.top >= shift.at && area.top < shift.at - shift.count) return [];
  if (shift.axis === 'rows') return [{ ...table, ref: moved }];
  // Columns inside a table: a deleted column leaves the list; an inserted one is named as both suites name it.
  const columns: string[] = [];
  for (let column = area.left; column <= area.right; column++) {
    const span = shiftSpan(column, column, shift);
    if (span) columns[span[0] - next.left] = table.columns[column - area.left] ?? `Column${column - area.left + 1}`;
  }
  const used = new Set(columns.filter(Boolean).map(name => name.toLowerCase()));
  for (let index = 0; index <= next.right - next.left; index++) {
    if (columns[index]) continue;
    let n = 1;
    while (used.has(`column${n}`)) n++;
    columns[index] = `Column${n}`;
    used.add(`column${n}`);
  }
  // Fields stay with their columns by name; a deleted column's field goes with it.
  const kept = Object.entries(table.fields ?? {}).filter(([key]) => columns.some(name => name.toLowerCase() === key));
  const { fields: _fields, ...rest } = table;
  return [{ ...rest, ref: moved, columns, ...(kept.length ? { fields: Object.fromEntries(kept) } : {}) }];
}
