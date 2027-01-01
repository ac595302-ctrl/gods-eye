import { readTyped } from './input';
import { dropSheetReferences, moveFormula, relocateReferences, renameSheetReferences, sheetPrefix, transposeFormula } from './formula/references';
import { columnName, MAX_COLUMNS, MAX_ROWS } from './formula/values';
import { rewriteRules } from './sheetValidation';
import { rewriteFormatRules } from './sheetFormatRules';
import { copiedRules, placeRules, type RuleKinds, type RulePiece } from './sheetRuleCopy';
import { cellAddress, freeTableId, parseAddress, parseArea, scalarToStored, styleIndex, styleKey, type CellStyle, type DefinedName, type SheetCell, type SheetData, type SheetDocument, type SheetTable, type StoredScalar } from './sheetDocument';
import { DEFAULT_COLUMN_CHARACTERS, type Area } from './sheetGeometry';

/** Edits to a Sheet document (F-407 C1c), each made as a patch that says what it changed and can be undone. The grid,
 * the clipboard and (later) the AI's typed operations all edit through these, so every change can be previewed,
 * undone and sent to the engine the same way. Patches hold the cells before and after; styles only grow (a style left
 * unused by an undo is harmless and keeps redo valid). */

export type CellChange = { sheet: string; address: string; before?: SheetCell; after?: SheetCell };
type SheetFields = Partial<Omit<SheetData, 'id' | 'cells'>>;
type DocFields = Partial<Pick<SheetDocument, 'title' | 'names' | 'sheets' | 'active' | 'styles' | 'font'>>;
export type SheetPatch = {
  label: string;
  cells: CellChange[];
  sheets?: Array<{ sheet: string; before: SheetFields; after: SheetFields }>;
  doc?: { before: DocFields; after: DocFields };
  /** Whole lines that were put in or taken out, in order: what editing together tells the others (a cell's new place
   * alone would not say that its row moved). */
  moved?: Array<{ sheet: string; axis: 'rows' | 'columns'; at: number; count: number }>;
  /** The engine must load the whole document again (sheets, names or the shape of a sheet changed). */
  reload?: boolean;
};

/** Replaces the document's workbook contents as one reversible patch (keeping its document ID intact), used when
 * restoring an earlier version or accepting changes from a returning file. */
export function replaceDocument(current: SheetDocument, next: SheetDocument, label: string): SheetPatch {
  return {
    label,
    cells: [],
    doc: {
      before: {
        title: current.title,
        names: structuredClone(current.names),
        sheets: structuredClone(current.sheets),
        active: current.active,
        styles: structuredClone(current.styles),
        font: current.font ? structuredClone(current.font) : undefined,
      },
      after: {
        title: next.title,
        names: structuredClone(next.names),
        sheets: structuredClone(next.sheets),
        active: next.active,
        styles: structuredClone(next.styles),
        font: next.font ? structuredClone(next.font) : undefined,
      },
    },
    reload: true,
  };
}

/** Cells that cover more than this many places are styled through their column or row instead. */
export const STYLE_CELL_LIMIT = 200_000;

const styleCaches = new WeakMap<CellStyle[], Map<string, number>>();
/** A style's place in the document's styles table (added when new). */
export function styleAt(doc: SheetDocument, style: CellStyle): number {
  let cache = styleCaches.get(doc.styles);
  if (!cache) { cache = new Map(doc.styles.map((item, index) => [styleKey(item), index])); styleCaches.set(doc.styles, cache); }
  return styleIndex(doc.styles, style, cache);
}
export const sheetById = (doc: SheetDocument, id: string): SheetData => {
  const sheet = doc.sheets.find(item => item.id === id);
  if (!sheet) throw new Error('That sheet is no longer in the workbook.');
  return sheet;
};
const sameCell = (a: SheetCell | undefined, b: SheetCell | undefined) =>
  a == null || b == null ? a == null && b == null : JSON.stringify(a) === JSON.stringify(b);
const clean = (cell: SheetCell): SheetCell | undefined => {
  const out: SheetCell = {};
  if (cell.v !== undefined && cell.v !== null && cell.v !== '') out.v = cell.v;
  if (cell.f !== undefined) out.f = cell.f;
  if (cell.legacy && cell.f !== undefined) out.legacy = true;
  if (cell.kept !== undefined && cell.f !== undefined) out.kept = cell.kept;
  if (cell.s) out.s = cell.s;
  if (cell.link) out.link = cell.link;
  if (cell.note?.text) out.note = cell.note.author ? { text: cell.note.text, author: cell.note.author } : { text: cell.note.text };
  return Object.keys(out).length ? out : undefined;
};

// ---------- applying ----------
/** Applies a patch forward (or back, for undo). */
export function applyPatch(doc: SheetDocument, patch: SheetPatch, back = false) {
  if (patch.doc) {
    for (const [key, value] of Object.entries(back ? patch.doc.before : patch.doc.after)) {
      if (value === undefined) delete (doc as Record<string, unknown>)[key]; else (doc as Record<string, unknown>)[key] = value;
    }
  }
  for (const change of patch.sheets ?? []) {
    const sheet = sheetById(doc, change.sheet);
    for (const [key, value] of Object.entries(back ? change.before : change.after)) {
      if (value === undefined) delete (sheet as Record<string, unknown>)[key]; else (sheet as Record<string, unknown>)[key] = value;
    }
  }
  for (const change of patch.cells) {
    const sheet = sheetById(doc, change.sheet);
    const cell = back ? change.before : change.after;
    if (cell) sheet.cells[change.address] = cell; else delete sheet.cells[change.address];
  }
}

/** Builds and applies a patch of cell writes (unchanged cells are left out). Null when nothing changes. */
export function writeCells(doc: SheetDocument, sheetId: string, writes: Array<{ row: number; column: number; cell: SheetCell | undefined }>, label: string): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const cells: CellChange[] = [];
  const seen = new Set<string>();
  for (const write of writes) {
    if (write.row < 0 || write.column < 0 || write.row >= MAX_ROWS || write.column >= MAX_COLUMNS) continue;
    const address = cellAddress(write.row, write.column);
    if (seen.has(address)) continue;
    seen.add(address);
    const before = sheet.cells[address];
    const after = write.cell ? clean(write.cell) : undefined;
    if (!sameCell(before, after)) cells.push({ sheet: sheetId, address, before, after });
  }
  if (!cells.length) return null;
  const patch: SheetPatch = { label, cells };
  applyPatch(doc, patch);
  return patch;
}

// ---------- typing ----------
/** The style an empty cell takes from its row, then its column (as both suites do when a person types into it). */
export function lineStyle(sheet: SheetData, row: number, column: number): number | undefined {
  return sheet.rows?.[String(row)]?.style ?? sheet.columns?.[String(column)]?.style;
}
/** What typed text makes of a cell: a formula, or a value with a number format that shows it as typed (12% stays a
 * percent) when the cell has no format of its own. The cell keeps its style and link; a formula from an older file
 * that is typed again computes as now (it is no longer marked legacy). */
export function typedCell(doc: SheetDocument, sheet: SheetData, row: number, column: number, raw: string, options: { dayFirst?: boolean; /** False keeps "=…" as text (a split part is data, not a formula). */ formulas?: boolean } = {}): SheetCell | undefined {
  const current = sheet.cells[cellAddress(row, column)];
  const base: SheetCell = {};
  const s = current?.s ?? lineStyle(sheet, row, column);
  if (s) base.s = s;
  if (current?.link) base.link = current.link;
  // A note stays with its cell when something is typed in it (both suites).
  if (current?.note) base.note = current.note;
  if (raw === '') return clean(base);
  const typed = readTyped(raw, { formulas: options.formulas ?? true, dayFirst: options.dayFirst });
  if (typed.formula !== undefined) return clean({ ...base, f: typed.formula });
  const cell: SheetCell = { ...base, v: scalarToStored(typed.value) };
  if (typed.format) {
    const style = doc.styles[cell.s ?? 0] ?? {};
    if (!style.numFmt || style.numFmt === 'General') cell.s = styleAt(doc, { ...style, numFmt: typed.format, numFmtId: undefined });
  }
  return clean(cell);
}
export function enterText(doc: SheetDocument, sheetId: string, entries: Array<{ row: number; column: number; raw: string }>, options: { dayFirst?: boolean } = {}): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  return writeCells(doc, sheetId, entries.map(entry => ({ row: entry.row, column: entry.column, cell: typedCell(doc, sheet, entry.row, entry.column, entry.raw, options) })), entries.length === 1 ? `Type in ${cellAddress(entries[0].row, entries[0].column)}` : 'Type');
}

// ---------- clearing and styling ----------
/** The places of an area that hold something (a cell, or for "formats" a styled cell), so whole columns cost what they hold. */
function filledIn(sheet: SheetData, area: Area): Array<{ row: number; column: number }> {
  const out: Array<{ row: number; column: number }> = [];
  for (const address of Object.keys(sheet.cells)) {
    const at = parseAddress(address);
    if (at && at.row >= area.top && at.row <= area.bottom && at.column >= area.left && at.column <= area.right) out.push(at);
  }
  return out;
}
/** Clears contents, formatting or both. A cell's note stays (Clear > Notes removes notes; see sheetNotes). */
export function clearAreas(doc: SheetDocument, sheetId: string, areas: Area[], what: 'contents' | 'formats' | 'all'): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const writes = areas.flatMap(area => filledIn(sheet, area)).map(({ row, column }) => {
    const cell = sheet.cells[cellAddress(row, column)];
    if (what === 'all') return { row, column, cell: cell.note ? { note: cell.note } : undefined };
    if (what === 'contents') return { row, column, cell: { s: cell.s, link: cell.link, note: cell.note } };
    return { row, column, cell: { ...cell, s: undefined } };
  });
  return writeCells(doc, sheetId, writes, what === 'contents' ? 'Clear contents' : what === 'formats' ? 'Clear formats' : 'Clear');
}

/** Changes the style of every cell in the areas. An area of more than STYLE_CELL_LIMIT places (whole columns or rows)
 * styles its columns or rows and the cells they hold, so it never writes a million empty cells. */
export function styleAreas(doc: SheetDocument, sheetId: string, areas: Area[], change: (style: CellStyle) => CellStyle, label: string): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const writes: Array<{ row: number; column: number; cell: SheetCell | undefined }> = [];
  const lineChanges: SheetFields = {};
  const restyle = (index: number | undefined) => { const next = styleAt(doc, change(doc.styles[index ?? 0] ?? {})); return next || undefined; };
  for (const area of areas) {
    const size = (area.bottom - area.top + 1) * (area.right - area.left + 1);
    if (size <= STYLE_CELL_LIMIT) {
      for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
        const cell = sheet.cells[cellAddress(row, column)];
        writes.push({ row, column, cell: { ...cell, s: restyle(cell?.s ?? lineStyle(sheet, row, column)) } });
      }
      continue;
    }
    const wholeColumns = area.top === 0 && area.bottom === MAX_ROWS - 1;
    const axis = wholeColumns ? 'columns' : 'rows';
    const lines = { ...(lineChanges[axis] ?? sheet[axis] ?? {}) };
    const [from, to] = wholeColumns ? [area.left, area.right] : [area.top, area.bottom];
    for (let index = from; index <= to; index++) {
      const line = { ...lines[String(index)] };
      const style = restyle(line.style);
      if (style) line.style = style; else delete line.style;
      if (Object.keys(line).length) lines[String(index)] = line; else delete lines[String(index)];
    }
    lineChanges[axis] = lines;
    for (const { row, column } of filledIn(sheet, area)) writes.push({ row, column, cell: { ...sheet.cells[cellAddress(row, column)], s: restyle(sheet.cells[cellAddress(row, column)].s) } });
  }
  const patch = writeCells(doc, sheetId, writes, label) ?? { label, cells: [] };
  if (Object.keys(lineChanges).length) {
    const before: SheetFields = Object.fromEntries(Object.keys(lineChanges).map(key => [key, sheet[key as 'rows' | 'columns']]));
    const extra: SheetPatch = { label, cells: [], sheets: [{ sheet: sheetId, before, after: lineChanges }] };
    applyPatch(doc, extra);
    patch.sheets = extra.sheets;
  }
  return patch.cells.length || patch.sheets ? patch : null;
}

// ---------- sheet settings ----------
export function setSheetFields(doc: SheetDocument, sheetId: string, after: SheetFields, label: string): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const before: SheetFields = Object.fromEntries(Object.keys(after).map(key => [key, (sheet as Record<string, unknown>)[key]]));
  // JSON leaves out undefined fields, so "absent" and "undefined" compare equal.
  if (JSON.stringify(before) === JSON.stringify(after)) return null;
  const patch: SheetPatch = { label, cells: [], sheets: [{ sheet: sheetId, before, after }] };
  applyPatch(doc, patch);
  return patch;
}
/** Sets the size of columns (in characters) or rows (in points); undefined returns them to the default. */
export function setLineSizes(doc: SheetDocument, sheetId: string, axis: 'columns' | 'rows', indices: number[], size: number | undefined): SheetPatch | null {
  return setEachLineSize(doc, sheetId, axis, new Map(indices.map(index => [index, size])));
}
/** Sets each line to its own size in one change (autofit of several columns is one step to undo). */
export function setEachLineSize(doc: SheetDocument, sheetId: string, axis: 'columns' | 'rows', sizes: ReadonlyMap<number, number | undefined>): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const lines = { ...(sheet[axis] ?? {}) };
  for (const [index, size] of sizes) {
    const line = { ...lines[String(index)] };
    if (size === undefined) delete line.size; else line.size = Math.round(size * 100) / 100;
    // A size set by hand stays; no size lets the row follow its text again (it is fitted after the change).
    delete line.fit;
    if (size !== undefined && size > 0) delete line.hidden;
    if (Object.keys(line).length) lines[String(index)] = line; else delete lines[String(index)];
  }
  return setSheetFields(doc, sheetId, { [axis]: Object.keys(lines).length ? lines : undefined }, axis === 'columns' ? 'Column width' : 'Row height');
}
export function setLinesHidden(doc: SheetDocument, sheetId: string, axis: 'columns' | 'rows', indices: number[], hidden: boolean): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const lines = { ...(sheet[axis] ?? {}) };
  for (const index of indices) {
    const line = { ...lines[String(index)] };
    if (hidden) line.hidden = true; else delete line.hidden;
    if (Object.keys(line).length) lines[String(index)] = line; else delete lines[String(index)];
  }
  const patch = setSheetFields(doc, sheetId, { [axis]: Object.keys(lines).length ? lines : undefined }, hidden ? `Hide ${axis}` : `Show ${axis}`);
  // Hidden rows change what SUBTOTAL and AGGREGATE count.
  if (patch && axis === 'rows') patch.reload = true;
  return patch;
}
/** Shows or hides a sheet's gridlines (both suites keep the choice with the sheet, in its file). */
export function setGridlines(doc: SheetDocument, sheetId: string, shown: boolean): SheetPatch | null {
  return setSheetFields(doc, sheetId, { gridlines: shown ? undefined : false }, shown ? 'Show gridlines' : 'Hide gridlines');
}
export function setFreeze(doc: SheetDocument, sheetId: string, rows: number, columns: number): SheetPatch | null {
  return setSheetFields(doc, sheetId, { freeze: rows || columns ? { rows: Math.max(0, rows), columns: Math.max(0, columns) } : undefined }, rows || columns ? 'Freeze panes' : 'Unfreeze panes');
}

// ---------- merging ----------
const overlaps = (a: Area, b: Area) => a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left;
/** Merges an area: the top-left cell keeps its content, the others are emptied (they keep their style). Merged areas it
 * crosses are replaced by it. */
export function mergeArea(doc: SheetDocument, sheetId: string, area: Area): SheetPatch | null {
  if (area.top === area.bottom && area.left === area.right) return null;
  const sheet = sheetById(doc, sheetId);
  const writes = filledIn(sheet, area).filter(at => at.row !== area.top || at.column !== area.left)
    .map(({ row, column }) => ({ row, column, cell: { s: sheet.cells[cellAddress(row, column)].s } }));
  const patch = writeCells(doc, sheetId, writes, 'Merge cells') ?? { label: 'Merge cells', cells: [] };
  const merges = (sheet.merges ?? []).filter(text => { const other = parseArea(text); return !other || !overlaps(other, area); });
  const fieldsPatch = setSheetFields(doc, sheetId, { merges: [...merges, `${cellAddress(area.top, area.left)}:${cellAddress(area.bottom, area.right)}`] }, 'Merge cells');
  patch.sheets = fieldsPatch?.sheets;
  return patch;
}
/** How many cells other than the top-left would lose their content when an area is merged (to warn first). */
export function mergeLoses(sheet: SheetData, area: Area): number {
  return filledIn(sheet, area).filter(at => (at.row !== area.top || at.column !== area.left) && (sheet.cells[cellAddress(at.row, at.column)].v !== undefined || sheet.cells[cellAddress(at.row, at.column)].f !== undefined)).length;
}
export function unmergeAreas(doc: SheetDocument, sheetId: string, areas: Area[]): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const merges = (sheet.merges ?? []).filter(text => { const other = parseArea(text); return !other || !areas.some(area => overlaps(other, area)); });
  if (merges.length === (sheet.merges ?? []).length) return null;
  return setSheetFields(doc, sheetId, { merges: merges.length ? merges : undefined }, 'Unmerge cells');
}

// ---------- copy and paste ----------
/** A copied block: each cell's content and style (as a style, so it can go into another workbook), and for a copy
 * from a sheet the place it came from, so formulas move by the distance pasted. */
export type ClipCell = { cell?: SheetCell; style?: CellStyle; value?: StoredScalar };
/** rowsFrom: the sheet row each copied row came from, when rows were left out (those the filter hides); formulas move
 * from their own row. columns: each copied column's width in characters (a copy from a sheet). typed: text from
 * another app read as if typed, which keeps each target cell's own look (a typed number format applies where the
 * target has none). rules: the cell rules (data validation, conditional formatting) on the copied cells. */
export type Clip = { rows: ClipCell[][]; origin?: { doc: string; sheet: string; row: number; column: number }; cut?: boolean; rowsFrom?: number[]; columns?: number[]; typed?: true; rules?: RulePiece[] };
export type PasteMode = 'all' | 'values' | 'formulas' | 'formats';
/** What a paste writes (both suites' paste special): everything, the formulas, the values, the formats, formulas or
 * values with their number formats, everything but borders, only column widths, or only notes. */
export type PasteWhat = PasteMode | 'formulasAndNumbers' | 'valuesAndNumbers' | 'allButBorders' | 'columnWidths' | 'notes';
/** A sum the paste makes with the cells already there (target + copy, target − copy, target × copy, target ÷ copy). */
export type PasteOperation = 'add' | 'subtract' | 'multiply' | 'divide';
export type PasteOptions = { what: PasteWhat; operation?: PasteOperation; skipBlanks?: boolean; transpose?: boolean };
export type PasteResult = { patch: SheetPatch | null; area: Area; leftText?: number };

export function copyArea(doc: SheetDocument, sheetId: string, area: Area, valueAt: (row: number, column: number) => StoredScalar | undefined): Clip {
  const sheet = sheetById(doc, sheetId);
  const rows: ClipCell[][] = [];
  for (let row = area.top; row <= area.bottom; row++) {
    const line: ClipCell[] = [];
    for (let column = area.left; column <= area.right; column++) {
      const cell = sheet.cells[cellAddress(row, column)];
      const s = cell?.s ?? lineStyle(sheet, row, column);
      line.push({ cell, style: s ? doc.styles[s] : undefined, value: valueAt(row, column) });
    }
    rows.push(line);
  }
  const columns: number[] = [];
  for (let column = area.left; column <= Math.min(area.right, area.left + 16_383); column++) {
    columns.push(sheet.columns?.[String(column)]?.size ?? sheet.defaultColumnWidth ?? DEFAULT_COLUMN_CHARACTERS);
  }
  const rules = copiedRules(sheet, area, -area.top, -area.left);
  return { rows, origin: { doc: doc.id, sheet: sheetId, row: area.top, column: area.left }, columns, ...(rules ? { rules: [rules] } : {}) };
}

/** The area a block of rows × columns is pasted into from a target: the target itself when it is a whole multiple of
 * the block (filled with copies, both suites), else the block's size from the target's top-left. Transposed, the block
 * turns first. A cut is pasted once. */
export function pasteArea(target: Area, rows: number, columns: number, options: { transpose?: boolean; cut?: boolean } = {}): Area {
  const height = options.transpose ? columns : rows, width = options.transpose ? rows : columns;
  const targetHeight = target.bottom - target.top + 1, targetWidth = target.right - target.left + 1;
  const tile = !options.cut && targetHeight % height === 0 && targetWidth % width === 0 && (targetHeight > height || targetWidth > width);
  return tile ? target : { top: target.top, left: target.left, bottom: Math.min(MAX_ROWS - 1, target.top + height - 1), right: Math.min(MAX_COLUMNS - 1, target.left + width - 1) };
}

const PASTE_LABELS: Record<PasteWhat, string> = {
  all: 'Paste', formulas: 'Paste formulas', values: 'Paste values', formats: 'Paste formats', formulasAndNumbers: 'Paste formulas and number formats',
  valuesAndNumbers: 'Paste values and number formats', allButBorders: 'Paste all except borders', columnWidths: 'Paste column widths',
  notes: 'Paste notes',
};
const OPERATION_LABELS: Record<PasteOperation, string> = { add: 'Paste and add', subtract: 'Paste and subtract', multiply: 'Paste and multiply', divide: 'Paste and divide' };
const OPERATION_SIGNS: Record<PasteOperation, string> = { add: '+', subtract: '-', multiply: '*', divide: '/' };
/** The name a paste goes by for undo. */
export function pasteLabel(options: PasteOptions, cut?: boolean): string {
  if (cut) return 'Move cells';
  if (options.operation && options.what !== 'formats' && options.what !== 'columnWidths' && options.what !== 'notes') return OPERATION_LABELS[options.operation];
  if (options.transpose && options.what === 'all') return 'Paste transposed';
  return PASTE_LABELS[options.what];
}
const blankScalar = (value: StoredScalar | undefined) => value === undefined || value === null || value === '';
/** A number as a formula writes it (negative numbers in brackets so the sum reads as meant). */
const numberText = (value: number) => (value < 0 ? `(${value})` : String(value));

/** Pastes a block at an area. A target that is a whole multiple of the block's size is filled with copies, as in both
 * suites; otherwise the block is pasted once from the area's top-left. A formula copied from a sheet moves by the
 * distance pasted (its $ parts stay); a cut keeps its formulas as written, and formulas anywhere that pointed into the
 * cut area follow the cells. Paste special options (a copy only): what to write; a sum with the cells there (numbers
 * are worked out, formulas are joined into one formula, text is left as it is and counted); skipping the copy's empty
 * cells; and turning rows into columns. Returns the patch, the area written and how many text cells a sum left. */
export function pasteClip(doc: SheetDocument, sheetId: string, target: Area, clip: Clip, mode: PasteWhat | PasteOptions = 'all'): PasteResult {
  const options: PasteOptions = typeof mode === 'string' ? { what: mode } : mode;
  const sheet = sheetById(doc, sheetId);
  const height = clip.rows.length, width = Math.max(0, ...clip.rows.map(line => line.length));
  if (!height || !width) return { patch: null, area: target };
  const label = pasteLabel(options, clip.cut);
  // A cut always moves the cells whole; the options apply to a copy (as in Excel). Typed text has no look to paste.
  if (clip.typed && (options.what === 'formats' || options.what === 'columnWidths' || options.what === 'notes')) return { patch: null, area: target };
  const what: PasteWhat = clip.cut ? 'all' : clip.typed ? (options.what === 'values' || options.what === 'valuesAndNumbers' ? 'values' : 'formulas') : options.what;
  const transpose = !clip.cut && Boolean(options.transpose) && what !== 'columnWidths';
  const operation = clip.cut || what === 'formats' || what === 'columnWidths' || what === 'notes' ? undefined : options.operation;
  const skipBlanks = !clip.cut && Boolean(options.skipBlanks);
  const blockHeight = transpose ? width : height, blockWidth = transpose ? height : width;
  const targetWidth = target.right - target.left + 1;
  const area = pasteArea(target, height, width, { transpose, cut: clip.cut });
  const tile = area === target;

  if (what === 'columnWidths') {
    // Only the columns' widths change (both suites), repeated across a wider target.
    const sizes = new Map<number, number | undefined>();
    const fallback = sheet.defaultColumnWidth ?? DEFAULT_COLUMN_CHARACTERS;
    const widthsAcross = tile ? targetWidth : width;
    for (let j = 0; j < widthsAcross && target.left + j < MAX_COLUMNS; j++) {
      const size = clip.columns?.[j % width];
      if (size === undefined) continue;
      sizes.set(target.left + j, Math.abs(size - fallback) < 0.005 ? undefined : size);
    }
    const patch = sizes.size ? setEachLineSize(doc, sheetId, 'columns', sizes) : null;
    return { patch: patch ? { ...patch, label } : null, area: { ...area, top: target.top, bottom: target.bottom, right: target.left + widthsAcross - 1 } };
  }

  const fromHere = clip.origin?.doc === doc.id;
  const takesFormulas = what === 'all' || what === 'formulas' || what === 'formulasAndNumbers' || what === 'allButBorders';
  const writes: Array<{ row: number; column: number; cell: SheetCell | undefined }> = [];
  const cells: CellChange[] = [];
  // The rectangle visits each destination once, so a copy can stage its undo patch directly.
  // Cuts still need deferred writes: formula rewrites and source clears can overlap the destination.
  const stage = (row: number, column: number, address: string, before: SheetCell | undefined, cell: SheetCell) => {
    if (clip.cut) { writes.push({ row, column, cell }); return; }
    if (row < 0 || column < 0 || row >= MAX_ROWS || column >= MAX_COLUMNS) return;
    const after = clean(cell);
    if (!sameCell(before, after)) cells.push({ sheet: sheetId, address, before, after });
  };
  let leftText = 0;
  for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
    const ti = (row - area.top) % blockHeight, tj = (column - area.left) % blockWidth;
    const i = transpose ? tj : ti, j = transpose ? ti : tj;
    const source = clip.rows[i]?.[j] ?? {};
    const formula = source.cell?.f;
    const value = formula !== undefined ? source.value : source.cell?.v ?? source.value;
    const address = cellAddress(row, column);
    const current = sheet.cells[address];
    // Notes only: each copied note is written over the cell's own; a cell copied without a note leaves the one there.
    if (what === 'notes') { if (source.cell?.note) stage(row, column, address, current, { ...current, note: source.cell.note }); continue; }
    if (skipBlanks && formula === undefined && blankScalar(value)) continue;
    const currentStyle = doc.styles[current?.s ?? 0] ?? {};
    let style: CellStyle | undefined;
    switch (what) {
      case 'values': case 'formulas': style = undefined; break;
      case 'formulasAndNumbers': case 'valuesAndNumbers': {
        const next: CellStyle = { ...currentStyle };
        delete next.numFmt; delete next.numFmtId;
        if (source.style?.numFmt !== undefined) next.numFmt = source.style.numFmt;
        if (source.style?.numFmtId !== undefined) next.numFmtId = source.style.numFmtId;
        style = next; break;
      }
      case 'allButBorders': {
        const next: CellStyle = { ...(source.style ?? {}), border: currentStyle.border };
        if (!next.border) delete next.border;
        style = next; break;
      }
      default: style = source.style;
    }
    let s = style === undefined ? (what === 'values' || what === 'formulas' ? current?.s : undefined) : styleAt(doc, style) || undefined;
    if (clip.typed) {
      const own = current?.s ?? lineStyle(sheet, row, column);
      const typedFormat = source.style?.numFmt;
      const ownStyle = doc.styles[own ?? 0] ?? {};
      if (typedFormat && (!ownStyle.numFmt || ownStyle.numFmt === 'General')) {
        const next: CellStyle = { ...ownStyle, numFmt: typedFormat };
        delete next.numFmtId;
        s = styleAt(doc, next) || undefined;
      } else s = own;
    }
    if (what === 'formats') { stage(row, column, address, current, { ...current, s }); continue; }
    const keepsLink = what === 'all' || what === 'allButBorders';
    // A pasted note replaces the cell's own; a copy without a note leaves the cell's note (Excel's notes).
    let cell: SheetCell = { s, link: keepsLink ? source.cell?.link : current?.link, note: (keepsLink ? source.cell?.note : undefined) ?? current?.note };
    // The copy's content as written here: its formula moved (or turned), or its value.
    let pastedFormula: string | undefined;
    if (formula !== undefined && takesFormulas) {
      const sourceRow = clip.rowsFrom?.[i] ?? (clip.origin ? clip.origin.row + i : 0), sourceColumn = clip.origin ? clip.origin.column + j : 0;
      pastedFormula = clip.cut || !clip.origin ? formula
        : transpose ? transposeFormula(formula, { row: sourceRow, column: sourceColumn }, { row, column })
          : moveFormula(formula, row - sourceRow, column - sourceColumn);
    }
    if (operation) {
      const combined = combineCell(current, pastedFormula, value, operation);
      if (combined === null) { leftText++; stage(row, column, address, current, { ...current, s, link: cell.link }); continue; }
      cell = { ...cell, ...combined };
    } else if (pastedFormula !== undefined) {
      cell = { ...cell, f: pastedFormula, legacy: source.cell?.legacy };
    } else if (value !== undefined) cell.v = value;
    stage(row, column, address, current, cell);
  }
  // A cut clears its source (apart from the cells it is pasted over) and points formulas at the cells' new place.
  const cutWrites: typeof writes = [];
  const formulaWrites: CellChange[] = [];
  if (clip.cut && clip.origin && fromHere) {
    const sourceSheet = sheetById(doc, clip.origin.sheet);
    const source: Area = { top: clip.origin.row, left: clip.origin.column, bottom: clip.origin.row + height - 1, right: clip.origin.column + width - 1 };
    for (let row = source.top; row <= source.bottom; row++) for (let column = source.left; column <= source.right; column++) {
      const inTarget = clip.origin.sheet === sheetId && row >= area.top && row <= area.bottom && column >= area.left && column <= area.right;
      if (!inTarget && sourceSheet.cells[cellAddress(row, column)]) cutWrites.push({ row, column, cell: undefined });
    }
    const rowsMoved = area.top - source.top, columnsMoved = area.left - source.left;
    for (const other of doc.sheets) for (const [address, cell] of Object.entries(other.cells)) {
      if (cell.f === undefined) continue;
      const next = relocateReferences(cell.f, other.name, { sheet: sourceSheet.name, ...source }, rowsMoved, columnsMoved, sheet.name);
      if (next !== cell.f) formulaWrites.push({ sheet: other.id, address, before: cell, after: { ...cell, f: next } });
    }
    // Pasted formulas are moved too when they pointed into the cut area.
    for (const write of writes) if (write.cell?.f !== undefined) write.cell.f = relocateReferences(write.cell.f, sheet.name, { sheet: sourceSheet.name, ...source }, rowsMoved, columnsMoved, sheet.name);
  }
  // Formula rewrites first, so the writes below see (and keep) them.
  for (const change of formulaWrites) { sheetById(doc, change.sheet).cells[change.address] = change.after!; cells.push(change); }
  if (clip.cut && clip.origin && fromHere) {
    const cleared = writeCells(doc, clip.origin.sheet, cutWrites, label);
    // One by one: a spread of a paste's cells (it can be millions) would overflow the call stack.
    if (cleared) for (const change of cleared.cells) cells.push(change);
  }
  if (clip.cut) {
    const written = writeCells(doc, sheetId, writes, label);
    if (written) for (const change of written.cells) cells.push(change);
  } else if (cells.length) applyPatch(doc, { label, cells });
  // The copied cells' rules come too, in place of the written cells' own: everything carries data validation and
  // format rules, formats carry format rules (both suites). A turned (transposed) paste leaves rules as they are.
  const kinds: RuleKinds = clip.typed || transpose ? { validations: false, formats: false }
    : { validations: what === 'all' || what === 'allButBorders', formats: what === 'all' || what === 'allButBorders' || what === 'formats' };
  const ruled = clip.origin ? placeRules(doc, sheetId, clip.rules ?? [],
    { top: area.top, left: area.left, rowStep: height, columnStep: width, rowCount: Math.max(1, Math.floor((area.bottom - area.top + 1) / height)), columnCount: Math.max(1, Math.floor((area.right - area.left + 1) / width)) },
    [area], { height, width }, kinds, label,
    clip.cut && fromHere ? { sheetId: clip.origin.sheet, area: { top: clip.origin.row, left: clip.origin.column, bottom: clip.origin.row + height - 1, right: clip.origin.column + width - 1 }, rows: area.top - clip.origin.row, columns: area.left - clip.origin.column } : undefined) : null;
  if (!cells.length && !ruled) return { patch: null, area, ...(leftText ? { leftText } : {}) };
  return { patch: { label, cells: clip.cut ? mergeChanges(cells) : cells, ...(ruled?.sheets ? { sheets: ruled.sheets } : {}) }, area, ...(leftText ? { leftText } : {}) };
}

/** A cell's content after a paste that adds, subtracts, multiplies or divides (Excel's Operation). An empty cell counts
 * as zero on either side; two numbers give a number (÷ 0 gives #DIV/0!); a formula on either side gives one formula
 * that does the sum. Null when either side holds text, TRUE/FALSE or an error: that cell is left as it is. */
function combineCell(current: SheetCell | undefined, pastedFormula: string | undefined, pastedValue: StoredScalar | undefined, operation: PasteOperation): Pick<SheetCell, 'v' | 'f'> | null {
  const side = (formula: string | undefined, value: StoredScalar | undefined): { formula: string } | { number: number } | null => {
    if (formula !== undefined) return { formula };
    if (blankScalar(value)) return { number: 0 };
    return typeof value === 'number' ? { number: value } : null;
  };
  const before = side(current?.f, current?.v), pasted = side(pastedFormula, pastedValue);
  if (!before || !pasted) return null;
  if ('number' in before && 'number' in pasted) {
    const a = before.number, b = pasted.number;
    if (operation === 'divide' && b === 0) return { v: { e: '#DIV/0!' } };
    const result = operation === 'add' ? a + b : operation === 'subtract' ? a - b : operation === 'multiply' ? a * b : a / b;
    // Sums of decimals are kept at 15 significant digits, as both suites keep numbers.
    return { v: Number(result.toPrecision(15)) };
  }
  const text = (part: { formula: string } | { number: number }) => ('formula' in part ? `(${part.formula})` : numberText(part.number));
  return { f: `${text(before)}${OPERATION_SIGNS[operation]}${text(pasted)}` };
}

/** Text from another app as a block to paste with options: each piece read as typed (a formula unless only values are
 * pasted), with the number format typing would give. */
export function typedClip(grid: string[][], valuesOnly: boolean, options: { dayFirst?: boolean } = {}): Clip {
  return {
    typed: true,
    rows: grid.map(line => line.map((raw): ClipCell => {
      if (raw === '') return {};
      const typed = readTyped(raw, { formulas: !valuesOnly, dayFirst: options.dayFirst });
      const style = typed.format ? { numFmt: typed.format } : undefined;
      return typed.formula !== undefined ? { cell: { f: typed.formula }, style } : { cell: { v: scalarToStored(typed.value) }, style };
    })),
  };
}

/** Formulas that show the copied cells (Excel's Paste Link): one cell is linked with an absolute reference ($A$1), a
 * block with relative ones, so each pasted cell shows the cell it came from. The copy's sheet is named when it is not
 * the target's. */
export function pasteLinks(doc: SheetDocument, sheetId: string, target: Area, clip: Clip): PasteResult | { problem: string } {
  if (clip.cut) return { problem: 'A cut moves its cells: copy them to paste links to them.' };
  if (!clip.origin || clip.origin.doc !== doc.id) return { problem: 'Links can be pasted only to cells copied from this workbook.' };
  const sourceSheet = doc.sheets.find(item => item.id === clip.origin!.sheet);
  if (!sourceSheet) return { problem: 'The sheet the cells were copied from is no longer in this workbook.' };
  const height = clip.rows.length, width = Math.max(0, ...clip.rows.map(line => line.length));
  if (!height || !width) return { patch: null, area: target };
  const single = height === 1 && width === 1;
  const prefix = sourceSheet.id === sheetId ? '' : sheetPrefix(sourceSheet.name);
  const area: Area = { top: target.top, left: target.left, bottom: Math.min(MAX_ROWS - 1, target.top + height - 1), right: Math.min(MAX_COLUMNS - 1, target.left + width - 1) };
  const sheet = sheetById(doc, sheetId);
  const writes: Array<{ row: number; column: number; cell: SheetCell | undefined }> = [];
  for (let row = area.top; row <= area.bottom; row++) for (let column = area.left; column <= area.right; column++) {
    const i = row - area.top, j = column - area.left;
    const sourceRow = clip.rowsFrom?.[i] ?? clip.origin.row + i, sourceColumn = clip.origin.column + j;
    const reference = single ? `$${columnName(sourceColumn)}$${sourceRow + 1}` : `${columnName(sourceColumn)}${sourceRow + 1}`;
    const current = sheet.cells[cellAddress(row, column)];
    writes.push({ row, column, cell: { s: current?.s, f: `${prefix}${reference}` } });
  }
  return { patch: writeCells(doc, sheetId, writes, 'Paste links'), area };
}
/** Changes made one after another, as one change to undo: each cell, sheet field and document field keeps its first
 * before and its last after. Each patch must already be applied, in order. Null when there is none. */
export function combinePatches(label: string, patches: Array<SheetPatch | null>): SheetPatch | null {
  const list = patches.filter((patch): patch is SheetPatch => Boolean(patch));
  if (!list.length) return null;
  if (list.length === 1) return { ...list[0], label };
  const sheets = new Map<string, NonNullable<SheetPatch['sheets']>[number]>();
  for (const patch of list) for (const change of patch.sheets ?? []) {
    const known = sheets.get(change.sheet);
    sheets.set(change.sheet, known ? { sheet: change.sheet, before: { ...change.before, ...known.before }, after: { ...known.after, ...change.after } } : change);
  }
  let doc: SheetPatch['doc'];
  for (const patch of list) if (patch.doc) doc = doc ? { before: { ...patch.doc.before, ...doc.before }, after: { ...doc.after, ...patch.doc.after } } : patch.doc;
  return {
    label,
    cells: mergeChanges(list.flatMap(patch => patch.cells)),
    ...(sheets.size ? { sheets: [...sheets.values()] } : {}),
    ...(doc ? { doc } : {}),
    ...(list.some(patch => patch.moved) ? { moved: list.flatMap(patch => patch.moved ?? []) } : {}),
    ...(list.some(patch => patch.reload) ? { reload: true } : {}),
  };
}
/** One change per cell (its first before and last after), so undo restores what was there at the start. */
function mergeChanges(changes: CellChange[]): CellChange[] {
  const byCell = new Map<string, CellChange>();
  for (const change of changes) {
    const key = `${change.sheet}\u0000${change.address}`;
    const known = byCell.get(key);
    byCell.set(key, known ? { ...known, after: change.after } : change);
  }
  return [...byCell.values()].filter(change => !sameCell(change.before, change.after));
}

// ---------- sheets ----------
export const SHEET_NAME_RULE = 'A sheet name has 1 to 31 characters and none of \\ / ? * [ ] :';
export function sheetNameProblem(doc: SheetDocument, name: string, except?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 31 || /[\\/?*[\]:]/.test(trimmed) || trimmed.startsWith("'") || trimmed.endsWith("'")) return SHEET_NAME_RULE + ', and does not start or end with an apostrophe.';
  if (doc.sheets.some(sheet => sheet.id !== except && sheet.name.toLowerCase() === trimmed.toLowerCase())) return `There is already a sheet called “${trimmed}”.`;
  return null;
}
export function addSheet(doc: SheetDocument, id: string, at = doc.sheets.length): SheetPatch {
  let n = doc.sheets.length + 1;
  while (doc.sheets.some(sheet => sheet.name.toLowerCase() === `sheet${n}`)) n++;
  const sheets = [...doc.sheets];
  sheets.splice(at, 0, { id, name: `Sheet${n}`, cells: {} });
  const patch: SheetPatch = { label: 'Add sheet', cells: [], doc: { before: { sheets: doc.sheets, active: doc.active }, after: { sheets, active: at } }, reload: true };
  applyPatch(doc, patch);
  return patch;
}
/** Renames a sheet and every formula, name and link that points at it. */
export function renameSheet(doc: SheetDocument, sheetId: string, name: string): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  const next = name.trim();
  const problem = sheetNameProblem(doc, next, sheetId);
  if (problem) throw new Error(problem);
  if (next === sheet.name) return null;
  const old = sheet.name;
  const cells: CellChange[] = [];
  for (const other of doc.sheets) for (const [address, cell] of Object.entries(other.cells)) {
    const f = cell.f !== undefined ? renameSheetReferences(cell.f, old, next) : undefined;
    const link = cell.link?.startsWith('#') ? renameLink(cell.link, old, next) : cell.link;
    if (f !== cell.f || link !== cell.link) cells.push({ sheet: other.id, address, before: cell, after: clean({ ...cell, f, link })! });
  }
  const names = doc.names.map(item => ({ ...item, formula: renameSheetReferences(item.formula, old, next), ...(item.sheet ? { sheet: item.sheet.toLowerCase() === old.toLowerCase() ? next : item.sheet } : {}) }));
  // Cell rules that read the sheet name it anew (each sheet with a changed rule is a new object, as the renamed one is).
  const sheets = doc.sheets.map(item => {
    const validations = rewriteRules(item.validations, text => renameSheetReferences(text, old, next));
    const formatRules = rewriteFormatRules(item.formatRules, text => renameSheetReferences(text, old, next));
    const charts = renameCharts(item.charts, old, next);
    return item.id === sheetId || validations !== item.validations || formatRules !== item.formatRules || charts !== item.charts ? { ...item, ...(item.id === sheetId ? { name: next } : {}), validations, formatRules, ...(charts ? { charts } : {}) } : item;
  });
  const patch: SheetPatch = { label: 'Rename sheet', cells, doc: { before: { sheets: doc.sheets, names: doc.names }, after: { sheets, names } }, reload: true };
  // The renamed sheet object is new: the cell changes address it by id, applied after the doc fields.
  applyPatch(doc, patch);
  return patch;
}
/** Charts that draw cells of the renamed sheet; the same list when none does. */
function renameCharts(charts: SheetData['charts'], from: string, to: string): SheetData['charts'] {
  const next = charts?.map(chart => { const source = renameSheetReferences(chart.source, from, to); return source === chart.source ? chart : { ...chart, source }; });
  return next?.some((chart, at) => chart !== charts![at]) ? next : charts;
}
function renameLink(link: string, from: string, to: string): string {
  const match = /^#(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(link);
  const sheet = match ? (match[1]?.replace(/''/g, "'") ?? match[2]) : null;
  return match && sheet!.toLowerCase() === from.toLowerCase() ? `#${sheetPrefix(to)}${match[3]}` : link;
}
/** Removes a sheet: formulas and names that pointed at it show #REF!, as both suites do. The last shown sheet stays. */
export function removeSheet(doc: SheetDocument, sheetId: string): SheetPatch {
  const sheet = sheetById(doc, sheetId);
  if (doc.sheets.filter(item => !item.state && item.id !== sheetId).length === 0) throw new Error('A workbook keeps at least one shown sheet.');
  const cells: CellChange[] = [];
  for (const other of doc.sheets) {
    if (other.id === sheetId) continue;
    for (const [address, cell] of Object.entries(other.cells)) {
      if (cell.f === undefined) continue;
      const f = dropSheetReferences(cell.f, sheet.name);
      if (f !== cell.f) cells.push({ sheet: other.id, address, before: cell, after: { ...cell, f } });
    }
  }
  const names: DefinedName[] = doc.names.filter(item => item.sheet?.toLowerCase() !== sheet.name.toLowerCase()).map(item => ({ ...item, formula: dropSheetReferences(item.formula, sheet.name) }));
  const index = doc.sheets.indexOf(sheet);
  // Cell rules that read the removed sheet show #REF! where they named it.
  const sheets = doc.sheets.filter(item => item.id !== sheetId).map(item => {
    const validations = rewriteRules(item.validations, text => dropSheetReferences(text, sheet.name));
    const formatRules = rewriteFormatRules(item.formatRules, text => dropSheetReferences(text, sheet.name));
    return validations !== item.validations || formatRules !== item.formatRules ? { ...item, validations, formatRules } : item;
  });
  const active = Math.min(Math.max(0, (doc.active ?? 0) > index ? (doc.active ?? 0) - 1 : (doc.active ?? 0)), sheets.length - 1);
  const patch: SheetPatch = { label: 'Remove sheet', cells, doc: { before: { sheets: doc.sheets, names: doc.names, active: doc.active }, after: { sheets, names, active } }, reload: true };
  // Cell rewrites address sheets that stay; apply them before the sheet leaves so undo restores both.
  for (const change of cells) sheetById(doc, change.sheet).cells[change.address] = change.after!;
  Object.assign(doc, { sheets, names, active });
  return patch;
}
// ---------- sheet tabs: move, duplicate, colour, hide (F-407 C1c-3f) ----------
/** Moves a sheet to another place among the tabs. Formulas name sheets, so none change; the shown sheet stays shown. */
export function moveSheet(doc: SheetDocument, sheetId: string, to: number): SheetPatch | null {
  const from = doc.sheets.findIndex(sheet => sheet.id === sheetId);
  if (from < 0) throw new Error('That sheet is no longer in the workbook.');
  const target = Math.min(Math.max(0, Math.round(to)), doc.sheets.length - 1);
  if (target === from) return null;
  const shownId = doc.sheets[Math.min(Math.max(0, doc.active ?? 0), doc.sheets.length - 1)].id;
  const sheets = [...doc.sheets];
  const [moved] = sheets.splice(from, 1);
  sheets.splice(target, 0, moved);
  const active = sheets.findIndex(sheet => sheet.id === shownId);
  const patch: SheetPatch = { label: 'Move sheet', cells: [], doc: { before: { sheets: doc.sheets, active: doc.active }, after: { sheets, active } }, reload: true };
  applyPatch(doc, patch);
  return patch;
}

/** A copy's name as Excel makes it: the name with the next free number ("Sales (2)"), within 31 characters. */
export function copyName(doc: SheetDocument, name: string): string {
  const base = name.replace(/ \(\d+\)$/, '');
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    if (!doc.sheets.some(sheet => sheet.name.toLowerCase() === candidate.toLowerCase())) return candidate;
  }
}
/** A table name not used by a table or a defined name: the name with the next number ("Orders2"). */
function freeTableName(doc: SheetDocument, name: string, taken: Set<string>): string {
  const base = name.replace(/\d+$/, '') || 'Table';
  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate.toLowerCase())) { taken.add(candidate.toLowerCase()); return candidate; }
  }
}
/** Copies a sheet after itself and shows the copy: its cells, sizes, frozen panes, filter, colour and tables (each table
 * with a name of its own), and the names that belong to the sheet. References the sheet makes to itself by name follow
 * the copy, as Excel does; references to other sheets stay. */
export function duplicateSheet(doc: SheetDocument, sheetId: string, newId: string): SheetPatch {
  const sheet = sheetById(doc, sheetId);
  if(sheet.graphReference)throw Error('Protected graph worksheets cannot be duplicated.');
  if (doc.sheets.some(item => item.id === newId)) throw new Error('That sheet id is taken.');
  const name = copyName(doc, sheet.name);
  const copy: SheetData = { ...structuredClone(sheet), id: newId, name };
  delete copy.state;
  for (const [address, cell] of Object.entries(copy.cells)) {
    const f = cell.f !== undefined ? renameSheetReferences(cell.f, sheet.name, name) : undefined;
    const link = cell.link?.startsWith('#') ? renameLink(cell.link, sheet.name, name) : cell.link;
    if (f !== cell.f || link !== cell.link) copy.cells[address] = clean({ ...cell, f, link })!;
  }
  copy.validations = rewriteRules(copy.validations, text => renameSheetReferences(text, sheet.name, name));
  if (!copy.validations) delete copy.validations;
  copy.formatRules = rewriteFormatRules(copy.formatRules, text => renameSheetReferences(text, sheet.name, name));
  if (!copy.formatRules) delete copy.formatRules;
  if (copy.charts) copy.charts = renameCharts(copy.charts, sheet.name, name);
  if (copy.tables?.length) {
    const taken = new Set([...doc.sheets.flatMap(item => (item.tables ?? []).map(table => table.name.toLowerCase())), ...doc.names.map(item => item.name.toLowerCase())]);
    // Each copy is a table of its own: a name of its own, and an identity of its own (not the original's).
    const ids: { sheets: Array<{ tables?: readonly SheetTable[] }> } = { sheets: [...doc.sheets] };
    copy.tables = copy.tables.map(({ id: _id, ...table }) => {
      const name = freeTableName(doc, table.name, taken);
      const id = freeTableId(ids, name);
      const next = { ...(id ? { id } : {}), ...table, name };
      ids.sheets.push({ tables: [next] });
      return next;
    });
  }
  const own = doc.names.filter(item => item.sheet?.toLowerCase() === sheet.name.toLowerCase())
    .map(item => ({ ...item, formula: renameSheetReferences(item.formula, sheet.name, name), sheet: name }));
  const at = doc.sheets.indexOf(sheet) + 1;
  const sheets = [...doc.sheets];
  sheets.splice(at, 0, copy);
  const patch: SheetPatch = {
    label: 'Duplicate sheet', cells: [],
    doc: { before: { sheets: doc.sheets, names: doc.names, active: doc.active }, after: { sheets, names: own.length ? [...doc.names, ...own] : doc.names, active: at } },
    reload: true,
  };
  applyPatch(doc, patch);
  return patch;
}

/** Gives a tab a colour (#rrggbb), or none. */
export function setTabColor(doc: SheetDocument, sheetId: string, color: string | undefined): SheetPatch | null {
  return setSheetFields(doc, sheetId, { tabColor: color ? color.toLowerCase() : undefined }, 'Tab colour');
}

/** Hides or shows a sheet. The last shown sheet stays shown; hiding the shown sheet shows the next one; showing a sheet
 * shows it. A sheet the file hid by its own code (very hidden) stays hidden, as in Excel. */
export function setSheetHidden(doc: SheetDocument, sheetId: string, hidden: boolean): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  if (!hidden && sheet.state === 'veryHidden') throw new Error('This sheet was hidden by the workbook\'s own code and stays hidden.');
  if (hidden === Boolean(sheet.state)) return null;
  if (hidden && !doc.sheets.some(item => !item.state && item.id !== sheetId)) throw new Error('A workbook keeps at least one shown sheet.');
  const index = doc.sheets.indexOf(sheet);
  const shown = Math.min(Math.max(0, doc.active ?? 0), doc.sheets.length - 1);
  let active = shown;
  if (!hidden) active = index;
  else if (index === shown) {
    const right = doc.sheets.findIndex((item, at) => at > index && !item.state);
    active = right >= 0 ? right : doc.sheets.map((item, at) => (at < index && !item.state ? at : -1)).filter(at => at >= 0).at(-1)!;
  }
  const patch: SheetPatch = {
    label: hidden ? 'Hide sheet' : 'Show sheet', cells: [],
    sheets: [{ sheet: sheetId, before: { state: sheet.state }, after: { state: hidden ? 'hidden' : undefined } }],
    ...(active !== shown ? { doc: { before: { active: doc.active }, after: { active } } } : {}),
  };
  applyPatch(doc, patch);
  return patch;
}

export function setTitle(doc: SheetDocument, title: string): SheetPatch | null {
  const next = title.trim().slice(0, 200);
  if (!next || next === doc.title) return null;
  const patch: SheetPatch = { label: 'Rename workbook', cells: [], doc: { before: { title: doc.title }, after: { title: next } } };
  applyPatch(doc, patch);
  return patch;
}
