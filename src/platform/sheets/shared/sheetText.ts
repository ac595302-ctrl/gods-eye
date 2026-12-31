import { MAX_COLUMNS } from './formula/values';
import { shownCell } from './sheetDisplay';
import { cellAddress, parseAddress, parseArea, storedToScalar, type CellStyle, type SheetCell, type SheetData, type SheetDocument, type SheetLine, type StoredScalar } from './sheetDocument';
import { columnPixels, DEFAULT_COLUMN_CHARACTERS, DEFAULT_ROW_POINTS, pixelCharacters } from './sheetGeometry';
import { lineStyle, sheetById, type SheetPatch } from './sheetOps';

/** Text in cells (F-407 C1c-3): the font a cell is drawn in, how its text wraps, and how tall a row must be for its
 * text. Shared by the grid's painter and the session, which fits rows to their text after each change as both suites
 * do: a row grows for a larger font or wrapped text and shrinks back when that goes, unless its height was set by hand. */

/** Display font size: file points as pixels, a little smaller because the files' usual narrow fonts are not on every
 * computer and the stand-in is wider (keeps the columns' text as the file laid it out). */
export const FONT_SCALE = 0.88;
export const FALLBACK_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
/** Space between a cell's text and its edges, in pixels. */
export const CELL_PAD = 3;
/** An indent step, in pixels. */
export const INDENT_PIXELS = 9;
export const DEFAULT_FONT = { name: 'Calibri', size: 11 } as const;

export type Measure = (font: string, text: string) => number;

/** The font a cell is drawn in; scale is the zoom factor (px is then the zoomed size, as the zoomed grid draws it). */
export function cellFont(doc: SheetDocument, style: CellStyle | undefined, scale = 1): { css: string; px: number } {
  const base = doc.font ?? DEFAULT_FONT;
  const size = style?.font?.size ?? base.size;
  const unzoomed = Math.max(6, Math.round(size * (96 / 72) * FONT_SCALE * 10) / 10);
  const px = scale === 1 ? unzoomed : Math.max(1, Math.round(unzoomed * scale * 10) / 10);
  const name = (style?.font?.name ?? base.name).replace(/["\\]/g, '');
  return { css: `${style?.font?.italic ? 'italic ' : ''}${style?.font?.bold ? '700' : '400'} ${px}px "${name}", ${FALLBACK_FAMILY}`, px };
}
/** The distance between lines of a cell's text, in pixels. */
export const lineHeightPixels = (px: number) => Math.round(px * 1.25);

/** Lines of wrapped text that fit a width (words kept whole where they fit; a long word is broken). */
export function wrapLines(text: string, width: number, measure: (text: string) => number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(\s+)/)) {
      const next = line + word;
      if (!line || measure(next) <= width) { line = next; continue; }
      out.push(line.trimEnd());
      line = word.trimStart();
      while (line && measure(line) > width && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut)) > width) cut--;
        out.push(line.slice(0, cut)); line = line.slice(cut);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** The height of one line of text in a font size, in points, as a fitted row is measured: 15 for 11 point text (the
 * usual default row), in whole pixels (0.75 point steps) as both suites keep row heights. */
export function linePoints(size: number): number {
  return Math.ceil(((size * 1.3 + 0.7) / 0.75) - 1e-9) * 0.75;
}
/** The same line height in screen pixels: lines of text are spaced by it, so a fitted row holds its lines exactly. */
export const linePixels = (size: number) => linePoints(size) * (96 / 72);

/** The font sizes the size steps go through (⌘⇧. and ⌘⇧,), as the desktop suite's Grow Font list. */
export const FONT_SIZE_STEPS = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
export const MIN_FONT_SIZE = 1;
export const MAX_FONT_SIZE = 409;
/** The next size up or down the list; past 72 the sizes go in tens, below 6 in ones. */
export function stepFontSize(size: number, direction: 1 | -1): number {
  if (direction > 0) {
    const next = FONT_SIZE_STEPS.find(step => step > size);
    return Math.min(MAX_FONT_SIZE, next ?? Math.floor(size / 10) * 10 + 10);
  }
  const last = FONT_SIZE_STEPS[FONT_SIZE_STEPS.length - 1];
  if (size > last) return Math.max(last, Math.ceil(size / 10) * 10 - 10);
  const before = [...FONT_SIZE_STEPS].reverse().find(step => step < size);
  return before ?? Math.max(MIN_FONT_SIZE, Math.ceil(size) - 1);
}

const growCache = new WeakMap<CellStyle[], { length: number; base: number; grows: Set<number> }>();
/** The places in the styles table whose text can need a taller row: wrapped, or a font larger than the default. */
function growingStyles(doc: SheetDocument): Set<number> {
  const base = (doc.font ?? DEFAULT_FONT).size;
  const known = growCache.get(doc.styles);
  if (known && known.length === doc.styles.length && known.base === base) return known.grows;
  const grows = new Set<number>();
  doc.styles.forEach((style, index) => { if (style?.align?.wrap || (style?.font?.size !== undefined && style.font.size > base)) grows.add(index); });
  growCache.set(doc.styles, { length: doc.styles.length, base, grows });
  return grows;
}

/** A row whose height follows its text: no height, or one fitted earlier (a height set by hand stays). */
export const rowFollowsText = (line: SheetLine | undefined) => !line || line.size === undefined || line.fit === true;

/** The points a row needs for its text, or undefined when the default height holds it. Cells in merged areas are left
 * out, as both suites leave them out of fitting. maxColumn bounds the cells looked at. */
export function fittedRowPoints(
  doc: SheetDocument, sheet: SheetData, row: number, valueAt: (row: number, column: number) => StoredScalar | undefined,
  measure: Measure, maxColumn: number, merged: (row: number, column: number) => boolean,
): number | undefined {
  const base = doc.font ?? DEFAULT_FONT;
  const fallback = sheet.defaultRowHeight ?? DEFAULT_ROW_POINTS;
  let need = 0;
  for (let column = 0; column <= Math.min(maxColumn, MAX_COLUMNS - 1); column++) {
    const cell = sheet.cells[cellAddress(row, column)];
    if (!cell) continue;
    const value = valueAt(row, column);
    if (value === undefined || value === null || value === '') continue;
    if (merged(row, column)) continue;
    const s = cell.s ?? lineStyle(sheet, row, column);
    const style = s ? doc.styles[s] : undefined;
    const size = style?.font?.size ?? base.size;
    const width = columnWidthPixels(sheet, column);
    const shown = shownCell(storedToScalar(value), style, pixelCharacters(width));
    let lines = shown.text.split('\n').length;
    if (style?.align?.wrap && !shown.numeric) {
      const font = cellFont(doc, style).css;
      const inner = Math.max(4, width - CELL_PAD * 2 - (style.align.indent ?? 0) * INDENT_PIXELS);
      lines = wrapLines(shown.text, inner, text => measure(font, text)).length;
    }
    need = Math.max(need, lines * linePoints(size));
  }
  return need > fallback + 1e-9 ? need : undefined;
}

/** Columns that keep the default width and are too narrow for the numbers and dates just written into them: the
 * pixels each one needs (as a double-click on the column's edge fits it). A column whose width was set by hand keeps it,
 * a hidden column stays hidden, and text does not widen a column (it runs over empty cells next to it). Used after a
 * change that writes many new values at once, such as splitting text into columns. */
export function widthsForNumbers(
  doc: SheetDocument, sheet: SheetData, written: ReadonlyArray<{ row: number; column: number; cell: SheetCell | null | undefined }>, measure: Measure,
): Map<number, number> {
  const need = new Map<number, number>();
  for (const { row, column, cell } of written) {
    if (!cell || typeof cell.v !== 'number' || cell.f !== undefined) continue;
    const line = sheet.columns?.[String(column)];
    if (line?.size !== undefined || line?.hidden) continue;
    const s = cell.s ?? lineStyle(sheet, row, column);
    const style = s ? doc.styles[s] : undefined;
    const font = cellFont(doc, style).css;
    const pixels = Math.ceil(Math.max(...shownCell(cell.v, style, 255).text.split('\n').map(part => measure(font, part))) + CELL_PAD * 2 + 4);
    if (pixels > columnWidthPixels(sheet, column)) need.set(column, Math.max(need.get(column) ?? 0, pixels));
  }
  return need;
}

/** Columns that keep the default width where text just written is cut by a filled cell on its right: the pixels each
 * one needs, up to `most`. A column whose width was set by hand keeps it, a hidden column stays hidden, and text with an
 * empty cell beside it does not widen its column (it runs over that cell). Used when AI Assist writes a table, so its
 * labels show whole. */
export function widthsForCutText(
  doc: SheetDocument, sheet: SheetData, written: ReadonlyArray<{ row: number; column: number; cell: SheetCell | null | undefined }>, measure: Measure, most = 360,
): Map<number, number> {
  const need = new Map<number, number>();
  for (const { row, column, cell } of written) {
    if (!cell || typeof cell.v !== 'string' || !cell.v || cell.f !== undefined) continue;
    const line = sheet.columns?.[String(column)];
    if (line?.size !== undefined || line?.hidden) continue;
    const right = sheet.cells[cellAddress(row, column + 1)];
    if (!right || (right.f === undefined && (right.v === undefined || right.v === null || right.v === ''))) continue;
    const s = cell.s ?? lineStyle(sheet, row, column);
    const style = s ? doc.styles[s] : undefined;
    const font = cellFont(doc, style).css;
    const pixels = Math.min(most, Math.ceil(Math.max(...shownCell(cell.v, style, 255).text.split('\n').map(part => measure(font, part))) + CELL_PAD * 2 + 4));
    if (pixels > columnWidthPixels(sheet, column)) need.set(column, Math.max(need.get(column) ?? 0, pixels));
  }
  return need;
}

export function columnWidthPixels(sheet: SheetData, column: number): number {
  const line = sheet.columns?.[String(column)];
  if (line?.hidden) return 0;
  return columnPixels(line?.size ?? sheet.defaultColumnWidth ?? DEFAULT_COLUMN_CHARACTERS);
}

const sameLine = (a: SheetLine | undefined, b: SheetLine | undefined) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
/** Lines whose settings differ between two line tables. */
function changedLines(before: Record<string, SheetLine> | undefined, after: Record<string, SheetLine> | undefined): number[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].filter(key => !sameLine(before?.[key], after?.[key])).map(Number);
}

/** The rows of each sheet a change can have made taller or shorter. scanLimit bounds the cells read when column widths
 * or styles change (each column's wrapped and large text is looked for). */
export function rowsToFit(doc: SheetDocument, patch: SheetPatch, scanLimit = 400_000): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  const add = (sheetId: string, row: number) => { let rows = out.get(sheetId); if (!rows) { rows = new Set(); out.set(sheetId, rows); } rows.add(row); };
  for (const change of patch.cells) {
    const at = parseAddress(change.address);
    if (at) add(change.sheet, at.row);
  }
  for (const change of patch.sheets ?? []) {
    if ('rows' in change.after || 'rows' in change.before) for (const row of changedLines(change.before.rows, change.after.rows)) add(change.sheet, row);
    if ('merges' in change.after || 'merges' in change.before) {
      for (const text of [...(change.before.merges ?? []), ...(change.after.merges ?? [])]) {
        const area = parseArea(text);
        if (area) for (let row = area.top; row <= Math.min(area.bottom, area.top + 999); row++) add(change.sheet, row);
      }
    }
    if ('columns' in change.after || 'columns' in change.before) {
      const columns = new Set(changedLines(change.before.columns, change.after.columns));
      if (!columns.size) continue;
      const sheet = sheetById(doc, change.sheet);
      const grows = growingStyles(doc);
      let scanned = 0;
      for (const [address, cell] of Object.entries(sheet.cells)) {
        if (++scanned > scanLimit) break;
        const at = parseAddress(address);
        if (!at || !columns.has(at.column)) continue;
        const s = cell.s ?? lineStyle(sheet, at.row, at.column);
        if ((s !== undefined && grows.has(s)) || sheet.rows?.[String(at.row)]?.fit) add(change.sheet, at.row);
      }
    }
  }
  return out;
}

/** Whether fitting can change anything for these rows: some style can grow, or one of the rows was fitted before. */
export function fittingMatters(doc: SheetDocument, sheet: SheetData, rows: Iterable<number>): boolean {
  if (growingStyles(doc).size) return true;
  for (const row of rows) if (sheet.rows?.[String(row)]?.fit) return true;
  return false;
}

/** The rows' new heights as one change of the sheet's row settings, or null when none changes. A row that fits in the
 * default height loses its fitted height; a height set by hand is kept. */
export function fitRows(
  doc: SheetDocument, sheetId: string, rows: Iterable<number>, valueAt: (row: number, column: number) => StoredScalar | undefined,
  measure: Measure, maxColumn: number, merged: (row: number, column: number) => boolean,
): SheetPatch | null {
  const sheet = sheetById(doc, sheetId);
  let lines: Record<string, SheetLine> | null = null;
  for (const row of rows) {
    const key = String(row);
    const line = (lines ?? sheet.rows)?.[key];
    if (!rowFollowsText(line)) continue;
    const points = fittedRowPoints(doc, sheet, row, valueAt, measure, maxColumn, merged);
    const next: SheetLine = { ...line };
    if (points === undefined) { delete next.size; delete next.fit; } else { next.size = points; next.fit = true; }
    if (sameLine(line, Object.keys(next).length ? next : undefined)) continue;
    lines ??= { ...(sheet.rows ?? {}) };
    if (Object.keys(next).length) lines[key] = next; else delete lines[key];
  }
  if (!lines) return null;
  return { label: 'Row height', cells: [], sheets: [{ sheet: sheetId, before: { rows: sheet.rows }, after: { rows: Object.keys(lines).length ? lines : undefined } }] };
}
