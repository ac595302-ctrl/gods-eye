import { MAX_COLUMNS, MAX_ROWS } from './formula/values';
import { parseArea, type SheetData } from './sheetDocument';

/** Where columns and rows sit on screen (F-407 C1c): sizes in pixels at 100 % zoom, from a sheet's settings. Most
 * lines have the default size, so only the others are stored; a line's position and the line at a position are found
 * by binary search, so a sheet of a million rows costs no more than one of a hundred. */

/** A column width in characters of the default font as pixels: a character is 7 px and a column has 5 px of padding,
 * at 96 px to the inch (the rule the file translators use). */
export const columnPixels = (characters: number) => (characters > 0 ? Math.round(characters * 7 + 5) : 0);
export const pixelCharacters = (pixels: number) => Math.max(0, Math.round(((pixels - 5) / 7) * 100) / 100);
/** A row height in points as pixels (96 px to 72 pt). */
export const rowPixels = (points: number) => Math.max(0, Math.round((points * 96) / 72));
export const pixelPoints = (pixels: number) => Math.max(0, Math.round(((pixels * 72) / 96) * 100) / 100);

export const DEFAULT_COLUMN_CHARACTERS = 8.43;
export const DEFAULT_ROW_POINTS = 15;

/** The sizes of a run of lines (columns or rows): a default size, and the lines whose size differs (0 = hidden). */
export class LineSizes {
  private readonly at: Int32Array;
  private readonly sizes: Float64Array;
  /** prefix[j] = the sum of (size - base) over the first j lines that differ. */
  private readonly prefix: Float64Array;

  constructor(readonly count: number, readonly base: number, custom: ReadonlyMap<number, number>) {
    const lines = [...custom.entries()].filter(([index, size]) => index >= 0 && index < count && Number.isFinite(size) && size !== base).sort((a, b) => a[0] - b[0]);
    this.at = Int32Array.from(lines.map(([index]) => index));
    this.sizes = Float64Array.from(lines.map(([, size]) => Math.max(0, size)));
    this.prefix = new Float64Array(lines.length + 1);
    for (let j = 0; j < lines.length; j++) this.prefix[j + 1] = this.prefix[j] + this.sizes[j] - base;
  }
  /** How many of the differing lines come before line i. */
  private before(i: number) {
    let low = 0, high = this.at.length;
    while (low < high) { const mid = (low + high) >> 1; if (this.at[mid] < i) low = mid + 1; else high = mid; }
    return low;
  }
  size(i: number): number {
    const j = this.before(i);
    return j < this.at.length && this.at[j] === i ? this.sizes[j] : this.base;
  }
  /** Where line i starts (the total size of the lines before it). */
  start(i: number): number {
    const clamped = Math.max(0, Math.min(this.count, i));
    return clamped * this.base + this.prefix[this.before(clamped)];
  }
  end(i: number): number { return this.start(i) + this.size(i); }
  /** The line at an offset: the last line that starts at or before it, so a hidden line never answers. */
  indexAt(offset: number): number {
    if (offset <= 0) return this.firstShown(0);
    let low = 0, high = this.count - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (this.start(mid) <= offset) low = mid; else high = mid - 1; }
    return low;
  }
  hidden(i: number) { return this.size(i) <= 0; }
  /** The first shown line at or after i (or before it, when none is shown after). */
  firstShown(i: number): number {
    for (let line = Math.max(0, i); line < this.count; line++) if (!this.hidden(line)) return line;
    for (let line = Math.min(i, this.count) - 1; line >= 0; line--) if (!this.hidden(line)) return line;
    return 0;
  }
  /** The next shown line from i in a direction, or i when there is none. */
  step(i: number, direction: 1 | -1): number {
    for (let line = i + direction; line >= 0 && line < this.count; line += direction) if (!this.hidden(line)) return line;
    return i;
  }
}

export type SheetGeometryOptions = {
  /** Rows sized to their content (wrapped text, larger fonts) where the sheet gives no height, in pixels. */
  autoRows?: ReadonlyMap<number, number>;
  /** Zoom as a factor (1 = 100 %): each line's size is scaled and rounded to whole pixels, as both suites draw a zoomed
   * sheet, so lines and fills stay sharp. A shown line keeps at least one pixel; a hidden one stays hidden. */
  scale?: number;
};

/** A size in pixels at a zoom: whole pixels, at least one for a line that is shown. */
export const scaledPixels = (pixels: number, scale: number) => (pixels > 0 ? Math.max(1, Math.round(pixels * scale)) : 0);

/** The columns and rows of one sheet, in pixels at 100 % zoom (or at the zoom the options give). */
export class SheetGeometry {
  readonly columns: LineSizes;
  readonly rows: LineSizes;
  readonly merges: ReadonlyArray<Area>;
  readonly scale: number;
  constructor(sheet: SheetData, options: SheetGeometryOptions = {}) {
    const scale = options.scale && Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1;
    this.scale = scale;
    const at = (pixels: number) => (scale === 1 ? pixels : scaledPixels(pixels, scale));
    const columnSizes = new Map<number, number>();
    for (const [key, line] of Object.entries(sheet.columns ?? {})) {
      const index = Number(key);
      if (line.hidden) columnSizes.set(index, 0); else if (line.size !== undefined) columnSizes.set(index, at(columnPixels(line.size)));
    }
    const rowSizes = new Map<number, number>([...(options.autoRows ?? [])].map(([index, pixels]) => [index, at(pixels)]));
    for (const [key, line] of Object.entries(sheet.rows ?? {})) {
      const index = Number(key);
      if (line.hidden || line.filtered) rowSizes.set(index, 0); else if (line.size !== undefined) rowSizes.set(index, at(rowPixels(line.size)));
    }
    this.columns = new LineSizes(MAX_COLUMNS, at(columnPixels(sheet.defaultColumnWidth ?? DEFAULT_COLUMN_CHARACTERS)), columnSizes);
    this.rows = new LineSizes(MAX_ROWS, at(rowPixels(sheet.defaultRowHeight ?? DEFAULT_ROW_POINTS)), rowSizes);
    this.merges = (sheet.merges ?? []).map(text => parseArea(text)).filter((area): area is Area => !!area && (area.bottom > area.top || area.right > area.left));
  }
  /** The merged area a cell belongs to, or null. */
  mergeAt(row: number, column: number): Area | null {
    for (const area of this.merges) if (row >= area.top && row <= area.bottom && column >= area.left && column <= area.right) return area;
    return null;
  }
  /** An area grown until no merged area crosses its edge (a selection always takes whole merged cells). */
  expand(area: Area): Area {
    let out = { ...area }, grew = true;
    while (grew) {
      grew = false;
      for (const merge of this.merges) {
        const touches = merge.top <= out.bottom && merge.bottom >= out.top && merge.left <= out.right && merge.right >= out.left;
        if (!touches) continue;
        const next = { top: Math.min(out.top, merge.top), left: Math.min(out.left, merge.left), bottom: Math.max(out.bottom, merge.bottom), right: Math.max(out.right, merge.right) };
        if (next.top !== out.top || next.left !== out.left || next.bottom !== out.bottom || next.right !== out.right) { out = next; grew = true; }
      }
    }
    return out;
  }
}

export type Area = { top: number; left: number; bottom: number; right: number };
export const areaContains = (area: Area, row: number, column: number) => row >= area.top && row <= area.bottom && column >= area.left && column <= area.right;
export const normalArea = (a: { row: number; column: number }, b: { row: number; column: number }): Area =>
  ({ top: Math.min(a.row, b.row), left: Math.min(a.column, b.column), bottom: Math.max(a.row, b.row), right: Math.max(a.column, b.column) });
