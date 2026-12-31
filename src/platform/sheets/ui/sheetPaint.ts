import { horizontalOf, parseColor, readableText, shownCell, type GridTheme } from '../shared/sheetDisplay';
import { pixelCharacters, type Area, type SheetGeometry } from '../shared/sheetGeometry';
import { cellAddress, parseArea, storedToScalar, type CellStyle, type SheetCell, type SheetData, type SheetDocument, type StoredScalar } from '../shared/sheetDocument';
import { filterViews, ruleIsEmpty } from '../shared/sheetData';
import { lineStyle } from '../shared/sheetOps';
import { columnName } from '../shared/formula/values';
import { CELL_PAD, cellFont, DEFAULT_FONT, FALLBACK_FAMILY, INDENT_PIXELS, lineHeightPixels, linePixels, wrapLines } from '../shared/sheetText';

export { cellFont, wrapLines };
import type { CellResult } from '../client/sheetEngineProtocol';
import type { Selection } from '../client/sheetController';
import type { BarLook, RuleLook } from '../shared/sheetFormatRules';
import { drawIcon } from './sheetIcons';
import { lookColour, shownLook } from '../../theme/appLook';
import { themedColour, type ThemeName } from '../../theme/themeColour';

/** Draws a sheet on a canvas (F-407 C1c): only the cells in view, in four parts when rows or columns are frozen, with
 * their fills, gridlines, borders, merged cells, text in its number format and alignment (spilling into empty
 * neighbours as both suites do), headers, the selection and the copied area. Pure: everything it needs is passed in. */

export type SheetTheme = GridTheme & {
  grid: string; header: string; headerText: string; headerLine: string; headerActive: string; headerActiveText: string; headerSelected: string;
  selection: string; selectionFill: string; frozenLine: string; marker: string; border: string;
  /** Row numbers of the rows a filter shows (both suites mark them), and the filter buttons in the header row. */
  filterText: string; filterButton: string; filterButtonLine: string; filterGlyph: string; filterActive: string;
  /** Cells that match the open search: a soft amber, apart from the selection's blue. */
  findMark: string; findMarkLine: string;
  /** Tables: the header row's fill and text, every other data row's fill, and the line over the totals row. Solid
   * colours (not see-through) so the text colour is chosen against the colour drawn. */
  tableHeader: string; tableHeaderText: string; tableBand: string; tableTotalLine: string;
  /** The thin line under a table column's name once what the column means is confirmed (plan section 12). */
  meaningLine: string;
  /** The small triangle in the top-right corner of a cell with a note (both suites mark notes there). */
  noteMarker: string;
  /** The outline of a cell whose value its rule does not take (Excel circles such values; Google Sheets marks them). */
  invalidMark: string;
};
export const DARK_THEME: SheetTheme = {
  surface: '#050f1c', text: '#dce8f3', darkText: '#0b1622',
  grid: 'rgba(139,168,196,0.14)', header: '#0a1828', headerText: '#8fa6bb', headerLine: 'rgba(139,168,196,0.22)',
  headerActive: '#10304a', headerActiveText: '#d7eef9', headerSelected: '#1b4d6e',
  selection: '#6cc7ec', selectionFill: 'rgba(108,199,236,0.13)', frozenLine: 'rgba(160,190,215,0.5)', marker: '#e0b45c', border: '#9fb4c7',
  filterText: '#6cc7ec', filterButton: '#0c1e31', filterButtonLine: 'rgba(145,181,211,0.34)', filterGlyph: '#b4c5d6', filterActive: '#6cc7ec',
  findMark: 'rgba(224,180,92,0.16)', findMarkLine: 'rgba(224,180,92,0.62)',
  // The surface with 15 % of the selection's cyan, and with 7 % of the header's grey-blue.
  tableHeader: '#142b3b', tableHeaderText: '#e6f4fb', tableBand: '#0e1a28', tableTotalLine: 'rgba(108,199,236,0.55)',
  meaningLine: 'rgba(108,199,236,0.8)',
  // A quiet light grey-blue: apart from the engine's amber mark (top left) and the selection's cyan.
  noteMarker: '#b8c9d9',
  // A muted rose: apart from the selection's cyan, the search's amber and the engine's amber corner.
  invalidMark: 'rgba(236,128,134,0.85)',
};
/** View > Light cells: the cells in the colours their file gives them (headers stay in the app's colours). */
export const LIGHT_THEME: SheetTheme = {
  ...DARK_THEME, surface: '#ffffff', text: '#000000', darkText: '#000000', grid: '#dadcdf', border: '#000000', selectionFill: 'rgba(26,115,232,0.12)', selection: '#1a73e8', frozenLine: '#9aa0a6',
  filterButton: '#f1f3f4', filterButtonLine: '#c4c7c5', filterGlyph: '#3c4043', filterActive: '#1a73e8',
  findMark: 'rgba(251,188,4,0.28)', findMarkLine: 'rgba(204,140,0,0.7)',
  // The default table look of the desktop suite's files (a blue header with white text, light blue bands).
  tableHeader: '#4472c4', tableHeaderText: '#ffffff', tableBand: '#d9e1f2', tableTotalLine: '#4472c4',
  meaningLine: '#ffffff', noteMarker: '#3c4043', invalidMark: '#d93025',
};
const FILLS = new Set<keyof SheetTheme>(['surface', 'darkText', 'header', 'headerActive', 'headerSelected', 'selectionFill', 'tableHeader', 'tableBand', 'filterButton', 'findMark']);
/** The grid's colours in the app's look. Dark takes the blue out by the app's one rule; the colours a person gave cells
 * are not part of this. On Light cells the accents stay mid grey (white would not show on white) and a table keeps its
 * file's look. */
export function sheetTheme(light: boolean, look: ThemeName): SheetTheme {
  const base = light ? LIGHT_THEME : DARK_THEME;
  if (look === 'blue') return base;
  const out = { ...base };
  for (const key of Object.keys(out) as Array<keyof SheetTheme>) {
    if (light && key.startsWith('table')) continue;
    const onWhite = light && LIGHT_THEME[key] !== DARK_THEME[key];
    out[key] = themedColour(base[key], look, onWhite || FILLS.has(key) ? 'surface' : 'ink');
  }
  return out;
}
/** Colours for the references of a formula being written, in the order they appear (each its own colour). */
export const REFERENCE_COLORS = ['#6cc7ec', '#e8a33d', '#9b8cf0', '#5fcf8f', '#e7739b', '#d8d36a'];

export const HEADER_HEIGHT = 24;
/** Headers follow the zoom as in both suites, kept between 60 % and 200 % of their size so they stay readable and do not
 * take the cells' room. */
export const headerScale = (zoom = 1) => Math.min(2, Math.max(0.6, zoom));
export const headerHeight = (zoom = 1) => (zoom === 1 ? HEADER_HEIGHT : Math.round(HEADER_HEIGHT * headerScale(zoom)));
export const headerWidth = (lastRow: number, zoom = 1) => Math.round(Math.max(40, 14 + String(lastRow + 1).length * 8) * headerScale(zoom));
/** The fill handle's size in pixels. */
export const HANDLE = 6;

/** The filter button in a header cell of a filter: on the cell's right, centred in its height; null when the cell is
 * too small to hold one. Screen coordinates. */
export function filterButtonBox(view: SheetViewport, headerRow: number, column: number): { x: number; y: number; w: number; h: number } | null {
  const w = view.geometry.columns.size(column), h = view.geometry.rows.size(headerRow);
  const zoom = view.geometry.scale;
  const size = Math.min(zoom === 1 ? 16 : Math.round(16 * headerScale(zoom)), h - 4, w - 4);
  if (size < (zoom < 1 ? 7 : 9)) return null;
  const x = view.x(column) + w - size - 3, y = view.y(headerRow) + Math.round((h - size) / 2);
  return { x, y, w: size, h: size };
}

export type PaintState = {
  ctx: CanvasRenderingContext2D; width: number; height: number;
  doc: SheetDocument; sheet: SheetData; geometry: SheetGeometry;
  scroll: { x: number; y: number }; headerWidth: number;
  value(row: number, column: number): StoredScalar | undefined;
  result(row: number, column: number): CellResult | undefined;
  selection: Selection | null;
  /** The cell being written (its text is drawn by the editor, not here). */
  editing?: { row: number; column: number } | null;
  marquee?: { area: Area; offset: number } | null;
  /** The fill handle's area: its small square sits on the area's lower-right corner. */
  handle?: Area | null;
  /** While the fill handle is dragged: the area the fill will cover. */
  fillPreview?: Area | null;
  references?: Array<{ area: Area; color: string }>;
  /** The matches of the open search on this sheet. */
  marks?: ReadonlyArray<{ row: number; column: number }> | null;
  /** Proposed AI Assist cell changes rendered inline on the grid in muted cyan. */
  proposed?: {
    cells: ReadonlyArray<{ row: number; column: number; text: string }>;
    areas: ReadonlyArray<Area>;
  } | null;
  /** Active formula audit trace (precedents or dependents) drawn on this sheet. */
  trace?: { mode: 'precedents' | 'dependents'; circular?: boolean; links: ReadonlyArray<{ from: Area; to: Area; step: number }> } | null;
  /** Whether a cell's value is one its rule does not take (outlined). */
  invalid?(row: number, column: number): boolean;
  /** The cell whose list button shows (the active cell, when its rule is a list). */
  listButton?: { row: number; column: number } | null;
  /** What the sheet's format rules lay over a cell (conditional formatting). */
  ruleLook?(row: number, column: number): RuleLook | undefined;
  theme: SheetTheme; gridlines: boolean;
  measure(font: string, text: string): number;
  /** The zoom as a factor (1 = 100 %); the geometry passed in is already at this zoom. */
  zoom?: number;
};

type Quadrant = { rows: [number, number]; columns: [number, number]; clip: [number, number, number, number]; ox: number; oy: number };

/** Where things are on screen. Content x of column c is geometry.columns.start(c); frozen lines do not scroll. */
export class SheetViewport {
  constructor(readonly geometry: SheetGeometry, readonly freeze: { rows: number; columns: number }, readonly scroll: { x: number; y: number }, readonly width: number, readonly height: number, readonly headerWidth: number, readonly headerHeight = HEADER_HEIGHT) {}
  get frozenWidth() { return this.geometry.columns.start(this.freeze.columns); }
  get frozenHeight() { return this.geometry.rows.start(this.freeze.rows); }
  x(column: number) { return this.headerWidth + this.geometry.columns.start(column) - (column >= this.freeze.columns ? this.scroll.x : 0); }
  y(row: number) { return this.headerHeight + this.geometry.rows.start(row) - (row >= this.freeze.rows ? this.scroll.y : 0); }
  quadrants(): Quadrant[] {
    const { geometry, freeze } = this;
    const fw = this.frozenWidth, fh = this.frozenHeight, hw = this.headerWidth;
    const mainLeft = hw + fw, mainTop = this.headerHeight + fh;
    const firstColumn = Math.max(freeze.columns, geometry.columns.indexAt(fw + this.scroll.x));
    const lastColumn = geometry.columns.indexAt(fw + this.scroll.x + Math.max(0, this.width - mainLeft));
    const firstRow = Math.max(freeze.rows, geometry.rows.indexAt(fh + this.scroll.y));
    const lastRow = geometry.rows.indexAt(fh + this.scroll.y + Math.max(0, this.height - mainTop));
    const out: Quadrant[] = [{ rows: [firstRow, lastRow], columns: [firstColumn, lastColumn], clip: [mainLeft, mainTop, this.width - mainLeft, this.height - mainTop], ox: this.scroll.x, oy: this.scroll.y }];
    if (freeze.rows) out.push({ rows: [0, freeze.rows - 1], columns: [firstColumn, lastColumn], clip: [mainLeft, this.headerHeight, this.width - mainLeft, fh], ox: this.scroll.x, oy: 0 });
    if (freeze.columns) out.push({ rows: [firstRow, lastRow], columns: [0, freeze.columns - 1], clip: [hw, mainTop, fw, this.height - mainTop], ox: 0, oy: this.scroll.y });
    if (freeze.rows && freeze.columns) out.push({ rows: [0, freeze.rows - 1], columns: [0, freeze.columns - 1], clip: [hw, this.headerHeight, fw, fh], ox: 0, oy: 0 });
    return out;
  }
  /** The cell under a point of the grid, or a header (-1 for the header itself). */
  hit(px: number, py: number): { row: number; column: number } {
    const { geometry, freeze } = this;
    const fw = this.frozenWidth, fh = this.frozenHeight;
    const cx = px - this.headerWidth, cy = py - this.headerHeight;
    const column = cx < 0 ? -1 : cx < fw ? geometry.columns.indexAt(cx) : geometry.columns.indexAt(cx + this.scroll.x);
    const row = cy < 0 ? -1 : cy < fh ? geometry.rows.indexAt(cy) : geometry.rows.indexAt(cy + this.scroll.y);
    return { row: row >= 0 && freeze.rows && cy >= fh && row < freeze.rows ? freeze.rows : row, column: column >= 0 && freeze.columns && cx >= fw && column < freeze.columns ? freeze.columns : column };
  }
  /** The screen rectangle of an area (clipped to nothing when it is out of view). */
  rect(area: Area): { x: number; y: number; w: number; h: number } {
    const x = this.x(area.left), y = this.y(area.top);
    const right = this.x(area.right) + this.geometry.columns.size(area.right), bottom = this.y(area.bottom) + this.geometry.rows.size(area.bottom);
    return { x, y, w: right - x, h: bottom - y };
  }
}

const styleOf = (doc: SheetDocument, sheet: SheetData, cell: SheetCell | undefined, row: number, column: number): CellStyle | undefined => {
  const s = cell?.s ?? lineStyle(sheet, row, column);
  return s ? doc.styles[s] : undefined;
};
/** The look a table gives its cells: the header row filled and bold, every other data row banded, the totals row bold
 * under a line. A cell's own fill, bold and text colour win, as in both suites. */
type TableLook = { area: Area; header: boolean; totals: boolean };
function tablesIn(sheet: SheetData, rows: [number, number], columns: [number, number]): TableLook[] {
  const out: TableLook[] = [];
  for (const table of sheet.tables ?? []) {
    const area = parseArea(table.ref);
    if (area && area.top <= rows[1] && area.bottom >= rows[0] && area.left <= columns[1] && area.right >= columns[0]) out.push({ area, header: table.header, totals: Boolean(table.totals) });
  }
  return out;
}
type CellLook = { fill?: string; bold?: true; text?: string; totals?: true };
function lookAt(tables: readonly TableLook[], theme: SheetTheme, row: number, column: number): CellLook | null {
  for (const { area, header, totals } of tables) {
    if (row < area.top || row > area.bottom || column < area.left || column > area.right) continue;
    if (header && row === area.top) return { fill: theme.tableHeader, bold: true, text: theme.tableHeaderText };
    if (totals && row === area.bottom) return { bold: true, totals: true };
    const first = area.top + (header ? 1 : 0);
    return (row - first) % 2 === 0 ? { fill: theme.tableBand } : null;
  }
  return null;
}
/** A cell's style with its table's look under it. */
function withLook(style: CellStyle | undefined, look: CellLook | null): CellStyle | undefined {
  if (!look) return style;
  const ownFill = style?.fill?.color;
  const font = { ...style?.font, ...(look.bold && style?.font?.bold === undefined ? { bold: true as const } : {}), ...(look.text && !ownFill && !style?.font?.color ? { color: look.text } : {}) };
  return { ...style, ...(look.fill && !ownFill ? { fill: { color: look.fill } } : {}), font };
}
/** A cell's style with its format rules' look over it: a rule's text style, colours, number format and border win over
 * the cell's own (F-407 C1d-4b). */
function withRule(style: CellStyle | undefined, look: RuleLook | undefined): CellStyle | undefined {
  if (!look?.style && !look?.fill) return style;
  const rule = look.style ?? {};
  const fill = rule.fill ?? look.fill;
  const font = { ...style?.font, ...(rule.bold ? { bold: true as const } : {}), ...(rule.italic ? { italic: true as const } : {}), ...(rule.underline ? { underline: 'single' as const } : {}), ...(rule.strike ? { strike: true as const } : {}), ...(rule.color ? { color: rule.color } : {}) };
  const line = rule.border ? { style: 'thin', color: rule.border } : undefined;
  return {
    ...style, font,
    ...(fill ? { fill: { color: fill } } : {}),
    ...(rule.numFmt ? { numFmt: rule.numFmt } : {}),
    ...(line ? { border: { top: line, right: line, bottom: line, left: line } } : {}),
  };
}
/** A data bar in a cell's box: solid, or fading from its colour; negative bars grow left from the axis. */
function paintBar(ctx: CanvasRenderingContext2D, theme: SheetTheme, bar: BarLook, left: number, top: number, w: number, h: number) {
  const inset = Math.min(2, Math.max(1, Math.floor(h / 8)));
  const x = left + inset, width = w - inset * 2 - 1, y = top + inset, height = h - inset * 2 - 1;
  if (width <= 0 || height <= 0) return;
  const from = x + width * bar.from, to = x + width * bar.to;
  if (to - from >= 0.5) {
    ctx.save();
    if (bar.gradient) {
      const fade = ctx.createLinearGradient(bar.negative ? to : from, 0, bar.negative ? from : to, 0);
      fade.addColorStop(0, withAlpha(bar.color, 0.9));
      fade.addColorStop(1, withAlpha(bar.color, 0.15));
      ctx.fillStyle = fade;
      ctx.fillRect(from, y, to - from, height);
      ctx.strokeStyle = withAlpha(bar.color, 0.9);
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(from) + 0.5, Math.round(y) + 0.5, Math.max(0, Math.round(to - from) - 1), Math.max(0, Math.round(height) - 1));
    } else {
      ctx.fillStyle = withAlpha(bar.color, 0.78);
      ctx.fillRect(from, y, to - from, height);
    }
    ctx.restore();
  }
  if (bar.axis !== undefined) {
    ctx.fillStyle = theme.border;
    const ax = Math.round(x + width * bar.axis);
    for (let dy = y; dy < y + height; dy += 3) ctx.fillRect(ax, dy, 1, Math.min(2, y + height - dy));
  }
}
const withAlpha = (color: string, alpha: number) => {
  const parsed = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  return parsed ? `rgba(${parseInt(parsed[1], 16)}, ${parseInt(parsed[2], 16)}, ${parseInt(parsed[3], 16)}, ${alpha})` : color;
};
/** An icon's size and the room it takes at the left of a cell. */
const iconBox = (h: number, zoom: number) => { const size = Math.max(8, Math.min(Math.round(16 * zoom), h - 4)); return { size, room: size + Math.round(4 * zoom) }; };
const empty = (value: StoredScalar | undefined, cell: SheetCell | undefined) => (value === undefined || value === null || value === '') && cell?.f === undefined;

export function paintSheet(state: PaintState) {
  const { ctx, width, height, doc, sheet, geometry, theme } = state;
  const freeze = sheet.freeze ?? { rows: 0, columns: 0 };
  const view = new SheetViewport(geometry, freeze, state.scroll, width, height, state.headerWidth, headerHeight(state.zoom));
  ctx.save();
  ctx.fillStyle = theme.surface;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'alphabetic';

  for (const quadrant of view.quadrants()) {
    const [cx, cy, cw, ch] = quadrant.clip;
    if (cw <= 0 || ch <= 0) continue;
    ctx.save();
    ctx.beginPath(); ctx.rect(cx, cy, cw, ch); ctx.clip();
    paintCells(state, view, quadrant);
    paintMeaningLines(state, quadrant);
    paintFilterButtons(state, quadrant);
    paintMarks(state, quadrant);
    paintProposed(state, quadrant);
    paintInvalid(state, quadrant);
    paintSelection(state, quadrant);
    paintTrace(state, view, quadrant);
    paintListButton(state, view, quadrant);
    ctx.restore();
  }
  paintHeaders(state, view);
  // Frozen lines.
  ctx.fillStyle = theme.frozenLine;
  if (freeze.columns) ctx.fillRect(state.headerWidth + view.frozenWidth - 1, 0, 1.5, height);
  if (freeze.rows) ctx.fillRect(0, view.headerHeight + view.frozenHeight - 1, width, 1.5);
  ctx.restore();
}

function paintCells(state: PaintState, view: SheetViewport, quadrant: Quadrant) {
  const { ctx, doc, sheet, geometry, theme } = state;
  const [firstRow, lastRow] = quadrant.rows, [firstColumn, lastColumn] = quadrant.columns;
  const x = (column: number) => state.headerWidth + geometry.columns.start(column) - quadrant.ox;
  const y = (row: number) => view.headerHeight + geometry.rows.start(row) - quadrant.oy;
  const merges = geometry.merges.filter(area => area.top <= lastRow && area.bottom >= firstRow && area.left <= lastColumn && area.right >= firstColumn);
  const inMerge = (row: number, column: number) => merges.find(area => row >= area.top && row <= area.bottom && column >= area.left && column <= area.right);
  const tables = tablesIn(sheet, quadrant.rows, [Math.max(0, quadrant.columns[0] - 30), lastColumn]);
  const look = (row: number, column: number) => (tables.length ? lookAt(tables, theme, row, column) : null);
  const ruled = state.ruleLook ? (row: number, column: number) => state.ruleLook!(row, column) : () => undefined;
  const styled = (cell: SheetCell | undefined, row: number, column: number) => withRule(withLook(styleOf(doc, sheet, cell, row, column), look(row, column)), ruled(row, column));

  const filters = filterViews(sheet);
  // Gridlines.
  if (state.gridlines !== false && sheet.gridlines !== false) {
    ctx.fillStyle = theme.grid;
    for (let column = firstColumn; column <= lastColumn; column++) { const size = geometry.columns.size(column); if (size > 0) ctx.fillRect(Math.round(x(column) + size) - 1, quadrant.clip[1], 1, quadrant.clip[3]); }
    for (let row = firstRow; row <= lastRow; row++) { const size = geometry.rows.size(row); if (size > 0) ctx.fillRect(quadrant.clip[0], Math.round(y(row) + size) - 1, quadrant.clip[2], 1); }
  }
  // Fills, then merged cells drawn whole over their inner gridlines.
  for (let row = firstRow; row <= lastRow; row++) {
    const h = geometry.rows.size(row);
    if (h <= 0) continue;
    for (let column = firstColumn; column <= lastColumn; column++) {
      const w = geometry.columns.size(column);
      if (w <= 0 || inMerge(row, column)) continue;
      const cell = sheet.cells[cellAddress(row, column)];
      const fill = styled(cell, row, column)?.fill?.color;
      if (fill && parseColor(fill)) { ctx.fillStyle = fill; ctx.fillRect(x(column), y(row), w, h); }
      const bar = ruled(row, column)?.bar;
      if (bar) paintBar(ctx, theme, bar, x(column), y(row), w, h);
    }
  }
  for (const area of merges) {
    const cell = sheet.cells[cellAddress(area.top, area.left)];
    const fill = withRule(styleOf(doc, sheet, cell, area.top, area.left), ruled(area.top, area.left))?.fill?.color;
    const left = x(area.left), top = y(area.top);
    const w = geometry.columns.start(area.right + 1) - geometry.columns.start(area.left), h = geometry.rows.start(area.bottom + 1) - geometry.rows.start(area.top);
    ctx.fillStyle = fill && parseColor(fill) ? fill : theme.surface;
    ctx.fillRect(left, top, w - 1, h - 1);
    const bar = ruled(area.top, area.left)?.bar;
    if (bar) paintBar(ctx, theme, bar, left, top, w, h);
  }
  // Text: each row, with spill into empty neighbours; cells a little left of the view are read for their spill.
  // (Frozen columns' text stays in its pane, as in both suites.)
  const paneStart = quadrant.columns[0] < (sheet.freeze?.columns ?? 0) ? 0 : (sheet.freeze?.columns ?? 0);
  const scanFrom = Math.max(paneStart, quadrant.columns[0] - 30);
  for (let row = firstRow; row <= lastRow; row++) {
    const h = geometry.rows.size(row);
    if (h <= 0) continue;
    for (let column = scanFrom; column <= lastColumn; column++) {
      const w = geometry.columns.size(column);
      if (w <= 0) continue;
      const merge = inMerge(row, column);
      if (merge && (merge.top !== row || merge.left !== column)) continue;
      if (state.editing && state.editing.row === row && state.editing.column === column) continue;
      const cell = sheet.cells[cellAddress(row, column)];
      const value = state.value(row, column);
      if (empty(value, cell)) continue;
      const style = styled(cell, row, column);
      const area = merge ?? { top: row, left: column, bottom: row, right: column };
      const rule = ruled(row, column);
      let lead = 0;
      if (rule?.icon) {
        // An icon sits at the left of its cell (merged: of the whole area); text written from the left moves past it.
        const height = geometry.rows.start(area.bottom + 1) - geometry.rows.start(area.top);
        const box = iconBox(height, state.zoom ?? 1);
        if (x(area.left) >= quadrant.clip[0] - geometry.columns.size(area.left)) drawIcon(ctx, rule.icon.set, rule.icon.index, x(area.left) + 2, y(area.top) + Math.round((height - box.size) / 2), box.size);
        lead = box.room;
      }
      if (rule?.hideText) continue;
      // A filter button stands on the right of its header cell: the cell's content ends before it.
      const button = area.right === column && filters.some(item => item.area.top === row && column >= item.area.left && column <= item.area.right) ? filterButtonBox(view, row, column) : null;
      paintText(state, quadrant, x, y, area, value ?? '', style, cell, state.result(row, column), lastColumn, firstColumn, lead, (r, c) => styled(sheet.cells[cellAddress(r, c)], r, c)?.fill?.color, button ? button.w + 3 : 0);
    }
  }
  // A table's totals row sits under a line (drawn before the cells' own borders, which win).
  for (const table of tables) {
    if (!table.totals || table.area.bottom < firstRow || table.area.bottom > lastRow) continue;
    const left = x(Math.max(table.area.left, firstColumn)), right = x(Math.min(table.area.right, lastColumn)) + geometry.columns.size(Math.min(table.area.right, lastColumn));
    ctx.fillStyle = theme.tableTotalLine;
    ctx.fillRect(left, Math.round(y(table.area.bottom)) - 1, right - left, 1);
  }
  // Borders last, over fills and text.
  for (let row = firstRow; row <= lastRow; row++) {
    if (geometry.rows.size(row) <= 0) continue;
    for (let column = firstColumn; column <= lastColumn; column++) {
      if (geometry.columns.size(column) <= 0) continue;
      const cell = sheet.cells[cellAddress(row, column)];
      const style = withRule(styleOf(doc, sheet, cell, row, column), ruled(row, column));
      if (!style?.border) continue;
      const merge = inMerge(row, column);
      const area = merge ?? { top: row, left: column, bottom: row, right: column };
      const left = x(area.left), top = y(area.top);
      const right = x(area.right) + geometry.columns.size(area.right), bottom = y(area.bottom) + geometry.rows.size(area.bottom);
      const fill = style.fill?.color;
      const line = (side: 'top' | 'right' | 'bottom' | 'left') => {
        const border = style.border?.[side];
        if (!border || border.style === 'none') return;
        const color = readableText(border.color, fill, { surface: theme.surface, text: theme.border, darkText: '#000000' });
        const weight = /thick/.test(border.style) ? 3 : /medium/.test(border.style) ? 2 : 1;
        ctx.save();
        ctx.strokeStyle = color; ctx.lineWidth = weight;
        ctx.setLineDash(/dot/i.test(border.style) ? [1, 2] : /dash/i.test(border.style) ? [4, 2] : []);
        const offset = weight % 2 ? 0.5 : 0;
        ctx.beginPath();
        if (side === 'top') { ctx.moveTo(left, Math.round(top) - offset); ctx.lineTo(right, Math.round(top) - offset); }
        if (side === 'bottom') { ctx.moveTo(left, Math.round(bottom) - offset); ctx.lineTo(right, Math.round(bottom) - offset); }
        if (side === 'left') { ctx.moveTo(Math.round(left) - offset, top); ctx.lineTo(Math.round(left) - offset, bottom); }
        if (side === 'right') { ctx.moveTo(Math.round(right) - offset, top); ctx.lineTo(Math.round(right) - offset, bottom); }
        ctx.stroke();
        if (border.style === 'double') {
          ctx.beginPath();
          if (side === 'bottom') { ctx.moveTo(left, Math.round(bottom) - 3.5); ctx.lineTo(right, Math.round(bottom) - 3.5); }
          if (side === 'top') { ctx.moveTo(left, Math.round(top) + 2.5); ctx.lineTo(right, Math.round(top) + 2.5); }
          if (side === 'left') { ctx.moveTo(Math.round(left) + 2.5, top); ctx.lineTo(Math.round(left) + 2.5, bottom); }
          if (side === 'right') { ctx.moveTo(Math.round(right) - 3.5, top); ctx.lineTo(Math.round(right) - 3.5, bottom); }
          ctx.stroke();
        }
        ctx.restore();
      };
      line('top'); line('right'); line('bottom'); line('left');
    }
  }
  // Notes: a small triangle in the cell's top-right corner, over its borders; a merged area's note marks the area.
  const noteMark = (area: Area) => {
    const right = Math.round(x(area.right) + geometry.columns.size(area.right)) - 1, top = Math.round(y(area.top));
    const size = Math.max(5, Math.round(6 * headerScale(state.zoom)));
    ctx.fillStyle = theme.noteMarker;
    ctx.beginPath(); ctx.moveTo(right - size, top); ctx.lineTo(right, top); ctx.lineTo(right, top + size); ctx.closePath(); ctx.fill();
  };
  for (const area of merges) if (sheet.cells[cellAddress(area.top, area.left)]?.note) noteMark(area);
  for (let row = firstRow; row <= lastRow; row++) {
    if (geometry.rows.size(row) <= 0) continue;
    for (let column = firstColumn; column <= lastColumn; column++) {
      if (geometry.columns.size(column) <= 0 || !sheet.cells[cellAddress(row, column)]?.note || inMerge(row, column)) continue;
      noteMark({ top: row, left: column, bottom: row, right: column });
    }
  }
}

function paintText(state: PaintState, quadrant: Quadrant, x: (column: number) => number, y: (row: number) => number, area: Area, value: StoredScalar, style: CellStyle | undefined, cell: SheetCell | undefined, result: CellResult | undefined, lastColumn: number, firstColumn: number, lead = 0, fillAt?: (row: number, column: number) => string | undefined, trail = 0) {
  const { ctx, doc, sheet, geometry, theme } = state;
  const left = x(area.left), top = y(area.top);
  const width = geometry.columns.start(area.right + 1) - geometry.columns.start(area.left);
  const height = geometry.rows.start(area.bottom + 1) - geometry.rows.start(area.top);
  const scalar = storedToScalar(value);
  const zoom = state.zoom ?? 1;
  // General numbers take as many digits as the column holds at 100 %: zooming never changes what a cell shows.
  const shown = shownCell(scalar, style, pixelCharacters(width / zoom));
  const font = cellFont(doc, style, zoom);
  ctx.font = font.css;
  const measure = (text: string) => state.measure(font.css, text);
  const fill = style?.fill?.color;
  const ink = readableText(shown.color ?? style?.font?.color, fill, theme);
  ctx.fillStyle = ink;
  const wrap = style?.align?.wrap === true && !shown.numeric;
  const align = shown.align;
  const pad = zoom === 1 ? CELL_PAD : Math.max(1, Math.round(CELL_PAD * zoom));
  const indent = (style?.align?.indent ?? 0) * INDENT_PIXELS * zoom;
  const vertical = style?.align?.vertical ?? 'bottom';
  // An icon's room (lead) comes off the left of the text's space; text written from the right keeps its place.
  const inner = width - pad * 2 - indent - lead - trail;
  let text = shown.text;
  // A General number in a wider font (bold, larger) shows fewer decimals until it fits, as both suites do.
  if (shown.numeric && width > 0 && (!style?.numFmt || style.numFmt === 'General') && measure(text) > inner) {
    for (let characters = Math.floor(pixelCharacters(width / zoom)) - 1; characters >= 1 && measure(text) > inner; characters--) text = shownCell(scalar, style, characters).text;
  }
  // A number that does not fit shows #### (both suites); text never shortens: it spills or is clipped by its neighbour.
  if (shown.numeric && measure(text) > inner && width > 0) {
    const hash = Math.max(1, Math.floor(inner / Math.max(1, measure('#'))));
    text = '#'.repeat(hash);
  }
  const lines = wrap ? wrapLines(text, Math.max(4, inner), measure) : text.split('\n');
  // Lines are spaced as rows are fitted (both suites' line height for the font size), so wrapped text fills its row.
  const glyph = lineHeightPixels(font.px);
  const lineHeight = Math.max(glyph, linePixels(style?.font?.size ?? (doc.font ?? DEFAULT_FONT).size) * zoom);
  const block = lines.length * lineHeight;
  const baseline = (index: number) => {
    const first = vertical === 'top' ? top + pad + font.px : vertical === 'center' ? top + (height - block) / 2 + (lineHeight - glyph) / 2 + font.px : top + height - pad - (block - lineHeight) - Math.max(1, Math.round(font.px * 0.22));
    return first + index * lineHeight;
  };
  // The space the text may use: its cell, or the empty neighbours it spills into (not when wrapped or merged).
  let clipLeft = left, clipRight = left + width;
  const widest = wrap ? 0 : Math.max(...lines.map(line => measure(line)));
  const spills = !wrap && area.left === area.right && area.top === area.bottom && !shown.numeric && widest > inner;
  if (spills) {
    const row = area.top;
    const free = (column: number) => {
      const neighbour = sheet.cells[cellAddress(row, column)];
      return empty(state.value(row, column), neighbour) && !geometry.mergeAt(row, column);
    };
    let from = area.left, to = area.right;
    if (align === 'left' || align === 'center') {
      let column = area.right + 1, reach = left + width;
      const need = align === 'left' ? left + pad + indent + lead + widest + pad : left + lead + (width - lead - trail) / 2 + widest / 2 + pad;
      while (reach < need && column <= Math.max(lastColumn + 1, area.right + 1) + 60 && free(column)) { reach += geometry.columns.size(column); column++; }
      clipRight = reach; to = column - 1;
    }
    if (align === 'right' || align === 'center') {
      let column = area.left - 1, reach = left;
      const need = align === 'right' ? left + width - trail - pad - widest - pad : left + lead + (width - lead - trail) / 2 - widest / 2 - pad;
      while (reach > need && column >= 0 && column >= firstColumn - 60 && free(column)) { reach -= geometry.columns.size(column); column--; }
      clipLeft = reach; from = column + 1;
    }
    // Text that spills hides the gridlines it passes over, as both suites do: each line between the cells it covers
    // takes the colour of the cell it belongs to (13 Dec 2026: the lines ran through a long headline).
    if (state.gridlines !== false && sheet.gridlines !== false) {
      for (let column = from; column < to; column++) {
        const size = geometry.columns.size(column);
        if (size <= 0) continue;
        const fill = fillAt?.(row, column);
        ctx.fillStyle = fill && parseColor(fill) ? fill : theme.surface;
        ctx.fillRect(Math.round(x(column) + size) - 1, top, 1, height - 1);
      }
      ctx.fillStyle = ink;
    }
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(clipLeft, top, clipRight - clipLeft, height); ctx.clip();
  lines.forEach((line, index) => {
    const w = measure(line);
    const tx = align === 'right' ? left + width - trail - pad - indent - w : align === 'center' ? left + lead + (width - lead - trail) / 2 - w / 2 : left + pad + indent + lead;
    const ty = baseline(index);
    ctx.fillText(line, tx, ty);
    if (style?.font?.underline) ctx.fillRect(tx, ty + Math.max(1, font.px * 0.12), w, style.font.underline === 'double' ? 1 : 1);
    if (style?.font?.underline === 'double') ctx.fillRect(tx, ty + Math.max(1, font.px * 0.12) + 2, w, 1);
    if (style?.font?.strike) ctx.fillRect(tx, ty - font.px * 0.32, w, 1);
  });
  ctx.restore();
  // A mark in the corner where the engine has something to say about the cell (an error's reason, a note).
  if (result?.reason || result?.note) {
    ctx.fillStyle = theme.marker;
    ctx.beginPath(); ctx.moveTo(left + 1, top + 1); ctx.lineTo(left + 7, top + 1); ctx.lineTo(left + 1, top + 7); ctx.closePath(); ctx.fill();
  }
}

function paintSelection(state: PaintState, quadrant: Quadrant) {
  const { ctx, theme, selection, geometry } = state;
  // Rectangles in this part's own coordinates (frozen parts do not scroll).
  const rect = (area: Area) => {
    const x = state.headerWidth + geometry.columns.start(area.left) - quadrant.ox, y = headerHeight(state.zoom) + geometry.rows.start(area.top) - quadrant.oy;
    return { x, y, w: geometry.columns.start(area.right + 1) - geometry.columns.start(area.left), h: geometry.rows.start(area.bottom + 1) - geometry.rows.start(area.top) };
  };
  if (selection) {
    const activeArea = geometry.mergeAt(selection.active.row, selection.active.column) ?? { top: selection.active.row, left: selection.active.column, bottom: selection.active.row, right: selection.active.column };
    const active = rect(activeArea);
    const several = selection.ranges.length > 1 || selection.ranges.some(area => area.bottom > area.top || area.right > area.left);
    if (several) {
      selection.ranges.forEach((area, index) => {
        const box = rect(area);
        // The tint covers the area but not the active cell, which stays clear (both suites).
        ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.rect(active.x, active.y, active.w, active.h);
        ctx.fillStyle = theme.selectionFill; ctx.fill('evenodd');
        if (index === selection.index) { ctx.strokeStyle = theme.selection; ctx.lineWidth = 1; ctx.strokeRect(box.x - 0.5, box.y - 0.5, box.w, box.h); }
      });
    }
    ctx.strokeStyle = theme.selection; ctx.lineWidth = 2;
    ctx.strokeRect(active.x, active.y, active.w - 1, active.h - 1);
  }
  if (state.fillPreview) {
    const box = rect(state.fillPreview);
    ctx.save();
    ctx.strokeStyle = theme.selection; ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
    ctx.restore();
  }
  if (state.handle) {
    // A small square on the corner, ringed in the surface colour so it reads over any fill (both suites draw one).
    // Smaller when zoomed out, so it does not cover a short cell's text; the place to grab it stays the same size.
    const box = rect(state.handle);
    const x = box.x + box.w - 1, y = box.y + box.h - 1;
    const size = (state.zoom ?? 1) < 1 ? Math.max(4, Math.round(HANDLE * headerScale(state.zoom))) : HANDLE;
    ctx.fillStyle = theme.surface; ctx.fillRect(x - size / 2 - 1, y - size / 2 - 1, size + 2, size + 2);
    ctx.fillStyle = theme.selection; ctx.fillRect(x - size / 2, y - size / 2, size, size);
  }
  for (const reference of state.references ?? []) {
    const box = rect(reference.area);
    ctx.strokeStyle = reference.color; ctx.lineWidth = 1.5;
    ctx.strokeRect(box.x + 0.75, box.y + 0.75, box.w - 1.5, box.h - 1.5);
    ctx.globalAlpha = 0.1; ctx.fillStyle = reference.color; ctx.fillRect(box.x, box.y, box.w, box.h); ctx.globalAlpha = 1;
  }
  if (state.marquee) {
    const box = rect(state.marquee.area);
    ctx.save();
    ctx.strokeStyle = theme.selection; ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]); ctx.lineDashOffset = -state.marquee.offset;
    ctx.strokeRect(box.x + 1, box.y + 1, box.w - 3, box.h - 3);
    ctx.restore();
  }
}

/** The matches of the open search that are in this part of the screen (a merged match covers its merge). */
function paintMarks(state: PaintState, quadrant: Quadrant) {
  const { ctx, geometry, theme, marks } = state;
  if (!marks?.length) return;
  const [r0, r1] = quadrant.rows, [c0, c1] = quadrant.columns;
  ctx.fillStyle = theme.findMark; ctx.strokeStyle = theme.findMarkLine; ctx.lineWidth = 1;
  for (const mark of marks) {
    if (mark.row < r0 || mark.row > r1 || mark.column < c0 || mark.column > c1) continue;
    const area = geometry.mergeAt(mark.row, mark.column) ?? { top: mark.row, left: mark.column, bottom: mark.row, right: mark.column };
    const x = state.headerWidth + geometry.columns.start(area.left) - quadrant.ox, y = headerHeight(state.zoom) + geometry.rows.start(area.top) - quadrant.oy;
    const w = geometry.columns.start(area.right + 1) - geometry.columns.start(area.left), h = geometry.rows.start(area.bottom + 1) - geometry.rows.start(area.top);
    if (w <= 1 || h <= 1) continue;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }
}

/** Cells whose values their rules do not take: a thin rounded outline inside the cell. */
function paintInvalid(state: PaintState, quadrant: Quadrant) {
  const { ctx, geometry, theme, sheet } = state;
  if (!state.invalid || !sheet.validations?.length) return;
  const [r0, r1] = quadrant.rows, [c0, c1] = quadrant.columns;
  ctx.strokeStyle = theme.invalidMark; ctx.lineWidth = 1.5;
  const drawn = new Set<string>();
  for (let row = r0; row <= r1; row++) {
    if (geometry.rows.size(row) <= 0) continue;
    for (let column = c0; column <= c1; column++) {
      if (geometry.columns.size(column) <= 0) continue;
      const area = geometry.mergeAt(row, column) ?? { top: row, left: column, bottom: row, right: column };
      const key = `${area.top}:${area.left}`;
      if (drawn.has(key) || !state.invalid(area.top, area.left)) continue;
      drawn.add(key);
      const x = state.headerWidth + geometry.columns.start(area.left) - quadrant.ox, y = headerHeight(state.zoom) + geometry.rows.start(area.top) - quadrant.oy;
      const w = geometry.columns.start(area.right + 1) - geometry.columns.start(area.left), h = geometry.rows.start(area.bottom + 1) - geometry.rows.start(area.top);
      if (w <= 6 || h <= 6) continue;
      ctx.beginPath(); ctx.roundRect(x + 2, y + 2, w - 5, h - 5, Math.min(6, h / 2 - 2)); ctx.stroke();
    }
  }
}

/** Proposed AI Assist values rendered inline on the grid in a muted cyan fill with a thin outline. */
function paintProposed(state: PaintState, quadrant: Quadrant) {
  const proposed = state.proposed;
  if (!proposed || (proposed.cells.length === 0 && proposed.areas.length === 0)) return;
  const { ctx, geometry, theme } = state;
  const zoom = state.zoom ?? 1;
  const light = theme.surface === '#ffffff';
  // In Dark these lose their blue; on white cells they keep their depth so they still show.
  const role = light ? 'surface' : 'ink';
  const fill = lookColour(light ? 'rgba(14, 116, 144, 0.10)' : 'rgba(108, 199, 236, 0.13)', 'surface');
  const cellLine = lookColour(light ? 'rgba(14, 116, 144, 0.35)' : 'rgba(108, 199, 236, 0.36)', role);
  const areaLine = lookColour(light ? 'rgba(14, 116, 144, 0.72)' : 'rgba(108, 199, 236, 0.72)', role);
  const textColor = lookColour(light ? '#0c4a6e' : '#bfe9fb', role);
  const [firstRow, lastRow] = quadrant.rows;
  const [firstCol, lastCol] = quadrant.columns;
  const px = Math.max(9, Math.round(11.5 * zoom));
  const pad = Math.max(2, Math.round(CELL_PAD * zoom));

  ctx.save();
  ctx.font = `500 ${px}px ${DEFAULT_FONT.name}, ${FALLBACK_FAMILY}`;
  const taken = new Set(proposed.cells.filter(cell => cell.text).map(cell => `${cell.row}:${cell.column}`));
  const empty = (row: number, column: number) => {
    if (taken.has(`${row}:${column}`)) return false;
    const value = state.value(row, column);
    return value === undefined || value === null || value === '';
  };
  for (const item of proposed.cells) {
    if (item.row < firstRow || item.row > lastRow || item.column < firstCol || item.column > lastCol) continue;
    const w = geometry.columns.size(item.column);
    const h = geometry.rows.size(item.row);
    if (w <= 0 || h <= 0) continue;
    const x = state.headerWidth + geometry.columns.start(item.column) - quadrant.ox;
    const y = headerHeight(zoom) + geometry.rows.start(item.row) - quadrant.oy;
    // Cover existing cell value cleanly so proposed value reads clearly without overlap.
    ctx.fillStyle = theme.surface;
    ctx.fillRect(x, y, w - 1, h - 1);
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w - 1, h - 1);
    ctx.strokeStyle = cellLine;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 2, h - 2);
    if (item.text) {
      ctx.save();
      const numeric = /^-?[$€£]?\d[\d,.]*%?$/.test(item.text);
      // Text runs on into empty cells to its right, as a typed value does; it is never cut while there is room.
      let room = w;
      const needed = ctx.measureText(item.text).width + pad * 2;
      for (let column = item.column + 1; !numeric && room < needed && column <= lastCol && empty(item.row, column); column++) room += geometry.columns.size(column);
      ctx.beginPath();
      ctx.rect(x + pad, y, Math.max(0, room - pad * 2), h);
      ctx.clip();
      ctx.fillStyle = textColor;
      const baseline = y + Math.round((h + px * 0.72) / 2);
      if (numeric) {
        const tw = ctx.measureText(item.text).width;
        ctx.fillText(item.text, Math.max(x + pad, x + w - pad - tw), baseline);
      } else {
        ctx.fillText(item.text, x + pad, baseline);
      }
      ctx.restore();
    }
  }

  ctx.strokeStyle = areaLine;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
  for (const area of proposed.areas) {
    if (area.bottom < firstRow || area.top > lastRow || area.right < firstCol || area.left > lastCol) continue;
    const x = state.headerWidth + geometry.columns.start(area.left) - quadrant.ox;
    const y = headerHeight(zoom) + geometry.rows.start(area.top) - quadrant.oy;
    const w = geometry.columns.start(area.right + 1) - geometry.columns.start(area.left);
    const h = geometry.rows.start(area.bottom + 1) - geometry.rows.start(area.top);
    if (w <= 1 || h <= 1) continue;
    ctx.strokeRect(x + 0.75, y + 0.75, w - 2.5, h - 2.5);
  }
  ctx.restore();
}

/** The button that opens a cell's list: on the right of the cell, centred in its height, as a filter button is; null
 * when the cell is too small to hold one. Screen coordinates. */
export function listButtonBox(view: SheetViewport, area: Area): { x: number; y: number; w: number; h: number } | null {
  const box = view.rect(area);
  const zoom = view.geometry.scale;
  const size = Math.min(zoom === 1 ? 16 : Math.round(16 * headerScale(zoom)), box.h - 4, box.w - 4);
  if (size < (zoom < 1 ? 7 : 9)) return null;
  return { x: box.x + box.w - size - 3, y: box.y + Math.round((box.h - size) / 2), w: size, h: size };
}
function paintListButton(state: PaintState, view: SheetViewport, quadrant: Quadrant) {
  const { ctx, geometry, theme } = state;
  const cell = state.listButton;
  if (!cell) return;
  const area = geometry.mergeAt(cell.row, cell.column) ?? { top: cell.row, left: cell.column, bottom: cell.row, right: cell.column };
  if (area.bottom < quadrant.rows[0] || area.top > quadrant.rows[1] || area.right < quadrant.columns[0] || area.left > quadrant.columns[1]) return;
  const box = listButtonBox(view, area);
  if (!box) return;
  const glyph = (state.zoom ?? 1) === 1 ? 1 : headerScale(state.zoom);
  ctx.fillStyle = theme.filterButton; ctx.strokeStyle = theme.filterButtonLine; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 3); ctx.fill(); ctx.stroke();
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const at = (dx: number, dy: number): [number, number] => [cx + dx * glyph, cy + dy * glyph];
  ctx.strokeStyle = theme.filterGlyph; ctx.lineWidth = 1.4 * glyph; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(...at(-3, -1.5)); ctx.lineTo(...at(0, 1.5)); ctx.lineTo(...at(3, -1.5)); ctx.stroke();
  ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
}

/** The filter buttons, one in each header cell of the sheet's filter and of each table's: a chevron, or a funnel where
 * the column has a rule. */
function paintFilterButtons(state: PaintState, quadrant: Quadrant) {
  const { ctx, sheet, geometry, theme } = state;
  const views = filterViews(sheet).filter(item => item.area.top >= quadrant.rows[0] && item.area.top <= quadrant.rows[1]);
  if (!views.length) return;
  const view = new SheetViewport(geometry, { rows: 0, columns: 0 }, { x: quadrant.ox, y: quadrant.oy }, state.width, state.height, state.headerWidth, headerHeight(state.zoom));
  const glyph = (state.zoom ?? 1) === 1 ? 1 : headerScale(state.zoom);
  for (const { area, rules } of views) for (let column = Math.max(area.left, quadrant.columns[0]); column <= Math.min(area.right, quadrant.columns[1]); column++) {
    const box = filterButtonBox(view, area.top, column);
    if (!box) continue;
    const active = !ruleIsEmpty(rules[String(column)]);
    ctx.fillStyle = theme.filterButton;
    ctx.strokeStyle = active ? theme.filterActive : theme.filterButtonLine;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 3); ctx.fill(); ctx.stroke();
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    // The glyph is drawn about the button's centre, at the headers' zoom.
    const at = (dx: number, dy: number): [number, number] => [cx + dx * glyph, cy + dy * glyph];
    if (active) {
      // A funnel.
      ctx.fillStyle = theme.filterActive;
      ctx.beginPath(); ctx.moveTo(...at(-4.5, -3.5)); ctx.lineTo(...at(4.5, -3.5)); ctx.lineTo(...at(1, 0.5)); ctx.lineTo(...at(1, 4)); ctx.lineTo(...at(-1, 3)); ctx.lineTo(...at(-1, 0.5)); ctx.closePath(); ctx.fill();
    } else {
      ctx.strokeStyle = theme.filterGlyph; ctx.lineWidth = 1.4 * glyph; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(...at(-3, -1.5)); ctx.lineTo(...at(0, 1.5)); ctx.lineTo(...at(3, -1.5)); ctx.stroke();
      ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    }
  }
}

/** A thin line along the foot of each table column name whose meaning is confirmed, so a person sees which columns the
 * other features read without opening anything; a suggested meaning draws none. */
function paintMeaningLines(state: PaintState, quadrant: Quadrant) {
  const { ctx, sheet, geometry, theme } = state;
  const view = new SheetViewport(geometry, { rows: 0, columns: 0 }, { x: quadrant.ox, y: quadrant.oy }, state.width, state.height, state.headerWidth, headerHeight(state.zoom));
  for (const table of sheet.tables ?? []) {
    if (!table.header || !table.fields) continue;
    const area = parseArea(table.ref);
    if (!area || area.top < quadrant.rows[0] || area.top > quadrant.rows[1] || geometry.rows.size(area.top) <= 0) continue;
    const y = headerHeight(state.zoom) + geometry.rows.start(area.top + 1) - quadrant.oy;
    const thickness = Math.max(1, Math.round(2 * (state.zoom ?? 1)));
    const buttons = table.buttons !== false;
    ctx.fillStyle = theme.meaningLine;
    table.columns.forEach((name, offset) => {
      const column = area.left + offset;
      if (column < quadrant.columns[0] || column > quadrant.columns[1] || !table.fields![name.toLowerCase()]?.meaning) return;
      const w = geometry.columns.size(column);
      const x = state.headerWidth + geometry.columns.start(column) - quadrant.ox;
      // Under the column's name only: it stops short of the filter button.
      const button = buttons ? filterButtonBox(view, area.top, column) : null;
      const right = button ? button.x - 4 : x + w - 4;
      if (right - (x + 4) < 4) return;
      ctx.fillRect(Math.round(x + 4), Math.round(y) - thickness - 2, Math.round(right - x - 4), thickness);
    });
  }
}

/** Whether a row hidden by hand sits just before this one (rows the filter hides are not marked: their row numbers say
 * so instead). The look back stops after a few hundred hidden rows. */
function hiddenByHandBefore(sheet: SheetData, geometry: SheetGeometry, row: number): boolean {
  for (let index = row - 1, steps = 0; index >= 0 && steps < 300 && geometry.rows.hidden(index); index--, steps++) if (sheet.rows?.[String(index)]?.hidden) return true;
  return false;
}

function hiddenMark(ctx: CanvasRenderingContext2D, theme: SheetTheme, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = theme.headerActiveText; ctx.globalAlpha = 0.7; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
}

/** Draws formula precedent/dependent range outlines and directional tracer arrows inside one grid quadrant. */
function paintTrace(state: PaintState, view: SheetViewport, quadrant: Quadrant) {
  const trace = state.trace;
  if (!trace || !trace.links.length) return;
  const { ctx, geometry } = state;
  const band = view.headerHeight;
  const xOf = (column: number) => state.headerWidth + geometry.columns.start(column) - quadrant.ox;
  const yOf = (row: number) => band + geometry.rows.start(row) - quadrant.oy;
  const boxOf = (area: Area) => {
    const left = xOf(area.left), top = yOf(area.top);
    const right = xOf(area.right) + Math.max(0, geometry.columns.size(area.right));
    const bottom = yOf(area.bottom) + Math.max(0, geometry.rows.size(area.bottom));
    return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
  };
  const baseColor = lookColour(trace.circular ? '#ec8086' : trace.mode === 'precedents' ? '#6cc7ec' : '#5fcf8f', state.theme.surface === '#ffffff' && shownLook() === 'dark' ? 'surface' : 'ink');
  const outlined = new Set<string>();
  const outlineArea = (area: Area, step: number) => {
    const key = `${area.top},${area.left},${area.bottom},${area.right}`;
    if (outlined.has(key)) return;
    outlined.add(key);
    const box = boxOf(area);
    if (box.w <= 0 || box.h <= 0) return;
    ctx.save();
    ctx.fillStyle = withAlpha(baseColor, step === 1 ? 0.1 : 0.06);
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.strokeStyle = withAlpha(baseColor, step === 1 ? 0.9 : 0.55);
    ctx.lineWidth = step === 1 ? 1.5 : 1;
    ctx.strokeRect(Math.round(box.x) + 0.5, Math.round(box.y) + 0.5, Math.max(0, Math.round(box.w) - 1), Math.max(0, Math.round(box.h) - 1));
    ctx.restore();
  };

  for (const link of trace.links) {
    outlineArea(trace.mode === 'precedents' ? link.from : link.to, link.step);
  }
  ctx.save();
  for (const link of trace.links) {
    const fromBox = boxOf(link.from);
    const toBox = boxOf(link.to);
    if (fromBox.w <= 0 || fromBox.h <= 0 || toBox.w <= 0 || toBox.h <= 0) continue;
    const x1 = fromBox.x + Math.min(10, fromBox.w * 0.5);
    const y1 = fromBox.y + fromBox.h * 0.5;
    const x2 = toBox.x + Math.min(10, toBox.w * 0.5);
    const y2 = toBox.y + toBox.h * 0.5;
    const dx = x2 - x1, dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 4) continue;
    const alpha = link.step === 1 ? 0.92 : 0.58;
    ctx.strokeStyle = withAlpha(baseColor, alpha);
    ctx.fillStyle = withAlpha(baseColor, alpha);
    ctx.lineWidth = link.step === 1 ? 1.5 : 1.1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    // Origin dot.
    ctx.beginPath();
    ctx.arc(x1, y1, 3, 0, Math.PI * 2);
    ctx.fill();
    // Arrowhead at destination.
    const angle = Math.atan2(dy, dx);
    const head = 7;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function paintHeaders(state: PaintState, view: SheetViewport) {
  const { ctx, theme, geometry, selection, width, height } = state;
  const hw = state.headerWidth;
  const ranges = selection?.ranges ?? [];
  const wholeColumn = (column: number) => ranges.some(area => area.top === 0 && area.bottom >= 1_048_575 && column >= area.left && column <= area.right);
  const wholeRow = (row: number) => ranges.some(area => area.left === 0 && area.right >= 16_383 && row >= area.top && row <= area.bottom);
  const touchesColumn = (column: number) => ranges.some(area => column >= area.left && column <= area.right);
  const touchesRow = (row: number) => ranges.some(area => row >= area.top && row <= area.bottom);
  // While a filter's rules hide rows, the row numbers of the rows it shows are in the accent colour (as in Excel).
  const filters = filterViews(state.sheet).filter(item => Object.keys(item.rules).length).map(item => item.area);
  const inFilter = (row: number) => filters.some(area => row > area.top && row <= area.bottom);
  const band = view.headerHeight;
  const k = (state.zoom ?? 1) === 1 ? 1 : headerScale(state.zoom);
  const inset = (pixels: number) => Math.round(pixels * k);
  ctx.font = `500 ${Math.round(11 * k * 10) / 10}px ${FALLBACK_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  // Column headers.
  ctx.fillStyle = theme.header; ctx.fillRect(0, 0, width, band);
  for (const quadrant of view.quadrants().filter((item, index, all) => all.findIndex(other => other.columns[0] === item.columns[0] && other.ox === item.ox) === index)) {
    const [cx, , cw] = quadrant.clip;
    ctx.save(); ctx.beginPath(); ctx.rect(cx, 0, cw, band); ctx.clip();
    for (let column = quadrant.columns[0]; column <= quadrant.columns[1]; column++) {
      const w = geometry.columns.size(column);
      if (w <= 0) continue;
      const left = hw + geometry.columns.start(column) - quadrant.ox;
      if (touchesColumn(column)) { ctx.fillStyle = wholeColumn(column) ? theme.headerSelected : theme.headerActive; ctx.fillRect(left, 0, w, band); }
      ctx.fillStyle = touchesColumn(column) ? theme.headerActiveText : theme.headerText;
      if (w > 10 * k) ctx.fillText(columnName(column), left + w / 2, band / 2 + 0.5);
      ctx.fillStyle = theme.headerLine; ctx.fillRect(Math.round(left + w) - 1, inset(4), 1, band - inset(8));
      // Hidden columns before this one: a firmer line on its edge, so a person can see where they are.
      if (column > 0 && geometry.columns.hidden(column - 1)) hiddenMark(ctx, theme, Math.round(left) - 1, inset(3), 2, band - inset(6));
    }
    ctx.restore();
  }
  // Row headers.
  ctx.fillStyle = theme.header; ctx.fillRect(0, band, hw, height - band);
  for (const quadrant of view.quadrants().filter((item, index, all) => all.findIndex(other => other.rows[0] === item.rows[0] && other.oy === item.oy) === index)) {
    const [, cy, , ch] = quadrant.clip;
    ctx.save(); ctx.beginPath(); ctx.rect(0, cy, hw, ch); ctx.clip();
    for (let row = quadrant.rows[0]; row <= quadrant.rows[1]; row++) {
      const h = geometry.rows.size(row);
      if (h <= 0) continue;
      const top = band + geometry.rows.start(row) - quadrant.oy;
      if (touchesRow(row)) { ctx.fillStyle = wholeRow(row) ? theme.headerSelected : theme.headerActive; ctx.fillRect(0, top, hw, h); }
      ctx.fillStyle = touchesRow(row) ? theme.headerActiveText : inFilter(row) ? theme.filterText : theme.headerText;
      if (h > 8 * k) ctx.fillText(String(row + 1), hw / 2, top + h / 2 + 0.5);
      ctx.fillStyle = theme.headerLine; ctx.fillRect(inset(6), Math.round(top + h) - 1, hw - inset(12), 1);
      if (row > 0 && hiddenByHandBefore(state.sheet, geometry, row)) hiddenMark(ctx, theme, inset(3), Math.round(top) - 1, hw - inset(6), 2);
    }
    ctx.restore();
  }
  // The corner (select all) and the header edges.
  ctx.fillStyle = theme.header; ctx.fillRect(0, 0, hw, band);
  ctx.fillStyle = theme.headerText;
  ctx.beginPath(); ctx.moveTo(hw - inset(5), band - inset(5)); ctx.lineTo(hw - inset(5), band - inset(12)); ctx.lineTo(hw - inset(12), band - inset(5)); ctx.closePath(); ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
  ctx.fillStyle = theme.headerLine;
  ctx.fillRect(0, band - 1, width, 1);
  ctx.fillRect(hw - 1, 0, 1, height);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}
