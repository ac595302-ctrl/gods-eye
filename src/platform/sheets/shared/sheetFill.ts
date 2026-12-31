import { moveFormula } from './formula/references';
import { dateSerial, MAX_COLUMNS, MAX_ROWS, serialParts } from './formula/values';
import { hasCalendarDate, isDateFormat } from './format';
import { areaText, cellAddress, parseArea, type SheetCell, type SheetDocument } from './sheetDocument';
import type { Area } from './sheetGeometry';
import { lineStyle, sheetById, writeCells, type SheetPatch } from './sheetOps';
import { copiedRules, placeRules } from './sheetRuleCopy';

/** Filling (F-407 C1c-2): the fill handle, Fill down (Ctrl/Cmd+D), Fill right (Ctrl/Cmd+R), up, left and Series.
 * Dragging the handle continues a series where the cells make one — numbers (a straight-line trend, so 1, 2 gives 3, 4
 * and 1, 2, 4 gives the line's next values), dates by day, month or year, times by the hour, text that ends in a number
 * ("Item 1"), and month and day names — and otherwise repeats the cells, moving formulas by the distance filled. One
 * number or one plain text is copied. 'toggle' is the drag with the toggle key held: each line that would continue as
 * a series is copied, and each line that would be copied continues as a series where it can (one number counts up by 1).
 * 'series' (the Series command) continues every line that can, one number counting up by 1; 'copy' never continues. */

export type FillDirection = 'down' | 'up' | 'right' | 'left';
export type FillMode = 'auto' | 'toggle' | 'series' | 'copy';
/** A fill that would write more cells than this is refused with a reason (a whole column holds 1,048,576). */
export const FILL_CELL_LIMIT = 200_000;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LISTS = [MONTHS, DAYS];

/** The direction an area grows from its source, or null when it is not the source grown on one side. */
export function fillDirection(source: Area, target: Area): FillDirection | null {
  const sameColumns = source.left === target.left && source.right === target.right;
  const sameRows = source.top === target.top && source.bottom === target.bottom;
  if (sameColumns && target.top === source.top && target.bottom > source.bottom) return 'down';
  if (sameColumns && target.bottom === source.bottom && target.top < source.top) return 'up';
  if (sameRows && target.left === source.left && target.right > source.right) return 'right';
  if (sameRows && target.right === source.right && target.left < source.left) return 'left';
  return null;
}

type Kind =
  | { kind: 'number'; value: number; date?: 'day' | 'time' }
  | { kind: 'numbered'; prefix: string; number: number; width: number; suffix: string }
  | { kind: 'named'; list: number; index: number; form: 'long' | 'short'; case: 'title' | 'upper' | 'lower' }
  | { kind: 'other' };

function kindOf(doc: SheetDocument, cell: SheetCell | undefined, style: number | undefined): Kind {
  if (!cell || cell.f !== undefined) return { kind: 'other' };
  if (typeof cell.v === 'number') {
    const code = doc.styles[style ?? 0]?.numFmt;
    if (code && isDateFormat(code)) return { kind: 'number', value: cell.v, date: hasCalendarDate(code) ? 'day' : 'time' };
    return { kind: 'number', value: cell.v };
  }
  if (typeof cell.v !== 'string') return { kind: 'other' };
  for (let list = 0; list < LISTS.length; list++) {
    const names = LISTS[list];
    const index = names.findIndex(name => name.toLowerCase() === cell.v!.toString().toLowerCase() || name.slice(0, 3).toLowerCase() === cell.v!.toString().toLowerCase());
    if (index >= 0) {
      const text = cell.v as string;
      return { kind: 'named', list, index, form: text.length > 3 ? 'long' : 'short', case: text === text.toUpperCase() ? 'upper' : text === text.toLowerCase() ? 'lower' : 'title' };
    }
  }
  // Text that ends in a number continues it ("Item 1", "Q3", "2026-Q1" counts the 1).
  const match = /^(.*?)(\d+)$/.exec(cell.v);
  if (match && match[2].length <= 15) return { kind: 'numbered', prefix: match[1], number: Number(match[2]), width: match[2].length, suffix: '' };
  return { kind: 'other' };
}

/** A whole line of source cells as a series, or null when it is copied. The series gives the cell k places past the
 * source's first cell (negative for up or left), without its style. */
type Series = (k: number) => SheetCell;

/** `counting`: one plain number counts up by 1 (the toggled drag) instead of being copied. */
function seriesOf(kinds: Kind[], counting: boolean): Series | null {
  if (!kinds.length || kinds.some(item => item.kind === 'other')) return null;
  const first = kinds[0];
  if (!kinds.every(item => item.kind === first.kind)) return null;
  const n = kinds.length;
  if (first.kind === 'number') {
    const numbers = kinds as Array<Extract<Kind, { kind: 'number' }>>;
    if (n === 1) {
      // One date continues by day and one time by the hour; one plain number is copied unless the drag is toggled.
      const step = first.date === 'day' ? 1 : first.date === 'time' ? 1 / 24 : counting ? 1 : null;
      return step === null ? null : k => ({ v: round(first.value + step * k) });
    }
    if (numbers.every(item => item.date === 'day')) {
      const parts = numbers.map(item => serialParts(item.value));
      const whole = numbers.every(item => Number.isInteger(item.value));
      const months = parts.map(part => part.year * 12 + part.month - 1);
      const monthStep = months[1] - months[0];
      // The same day of the month each time, a whole number of months apart: a month (or year) series.
      if (whole && monthStep !== 0 && parts.every(part => part.day === parts[0].day) && months.every((month, index) => month - months[0] === monthStep * index)) {
        return k => ({ v: monthsLater(parts[0], monthStep * k) });
      }
    }
    const values = numbers.map(item => item.value);
    const { slope, intercept } = linear(values);
    return k => ({ v: round(intercept + slope * k) });
  }
  if (first.kind === 'numbered') {
    const items = kinds as Array<Extract<Kind, { kind: 'numbered' }>>;
    // One shape of text (the same words around the number) makes one series; mixed words are copied.
    if (!items.every(item => item.prefix === first.prefix && item.suffix === first.suffix)) return null;
    const step = n === 1 ? 1 : linear(items.map(item => item.number)).slope;
    if (!Number.isInteger(step)) return null;
    const last = items[n - 1];
    return k => {
      // Forward from the last source cell, backward (up or left) from the first.
      const number = k >= n ? last.number + step * (k - n + 1) : first.number + step * k;
      // Text has no minus sign: a count that runs below zero shows its size (Item 1, Item 0, Item 1, Item 2).
      return { v: `${first.prefix}${String(Math.abs(number)).padStart(first.width, '0')}${first.suffix}` };
    };
  }
  if (first.kind === 'named') {
    const items = kinds as Array<Extract<Kind, { kind: 'named' }>>;
    if (!items.every(item => item.list === first.list)) return null;
    const names = LISTS[first.list];
    const step = n === 1 ? 1 : ((items[1].index - items[0].index) % names.length + names.length) % names.length;
    if (!items.every((item, index) => ((item.index - first.index - step * index) % names.length + names.length) % names.length === 0)) return null;
    return k => {
      const name = names[((first.index + step * k) % names.length + names.length) % names.length];
      const text = first.form === 'short' ? name.slice(0, 3) : name;
      return { v: first.case === 'upper' ? text.toUpperCase() : first.case === 'lower' ? text.toLowerCase() : text };
    };
  }
  return null;
}

/** The least-squares straight line through values at places 0..n-1 (both suites' trend for a dragged series). */
function linear(values: number[]): { slope: number; intercept: number } {
  const n = values.length;
  const meanX = (n - 1) / 2, meanY = values.reduce((sum, value) => sum + value, 0) / n;
  let sxy = 0, sxx = 0;
  values.forEach((value, index) => { sxy += (index - meanX) * (value - meanY); sxx += (index - meanX) ** 2; });
  const slope = sxx ? sxy / sxx : 0;
  return { slope, intercept: meanY - slope * meanX };
}
/** Fifteen significant digits, as both suites keep, so 0.1 steps do not show 0.30000000000000004. */
const round = (value: number) => Number(value.toPrecision(15));
function monthsLater(start: { year: number; month: number; day: number }, months: number): number {
  const total = start.year * 12 + start.month - 1 + months;
  const year = Math.floor(total / 12), month = total - year * 12 + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return dateSerial(year, month, Math.min(start.day, last));
}

/** Why a fill cannot be made, in words for the person, or null when it can. */
export function fillProblem(doc: SheetDocument, sheetId: string, source: Area, target: Area): string | null {
  if (!fillDirection(source, target)) return 'Fill extends the selection down, up, right or left from its own edge.';
  const added = (target.bottom - target.top + 1) * (target.right - target.left + 1) - (source.bottom - source.top + 1) * (source.right - source.left + 1);
  if (added > FILL_CELL_LIMIT) return `That fills ${added.toLocaleString('en-US')} cells; the most at once is ${FILL_CELL_LIMIT.toLocaleString('en-US')}. Select a smaller area.`;
  for (const text of sheetById(doc, sheetId).merges ?? []) {
    const merge = parseArea(text);
    if (!merge) continue;
    const meets = merge.top <= target.bottom && merge.bottom >= target.top && merge.left <= target.right && merge.right >= target.left;
    const inside = merge.top >= target.top && merge.bottom <= target.bottom && merge.left >= target.left && merge.right <= target.right;
    if (meets && !inside) return `Part of the merged area ${areaText(merge)} would be filled. Unmerge it first, or include all of it.`;
  }
  return null;
}

/** Fills `target` from `source` (target is the source grown on one side). Null when nothing changes or the areas do not
 * fit; fillProblem says why. */
export function fillArea(doc: SheetDocument, sheetId: string, source: Area, target: Area, mode: FillMode = 'auto', options: { skipRow?(row: number): boolean } = {}): SheetPatch | null {
  const direction = fillDirection(source, target);
  if (!direction || fillProblem(doc, sheetId, source, target)) return null;
  const sheet = sheetById(doc, sheetId);
  const vertical = direction === 'down' || direction === 'up';
  const length = vertical ? source.bottom - source.top + 1 : source.right - source.left + 1;
  const [acrossFrom, acrossTo] = vertical ? [source.left, source.right] : [source.top, source.bottom];
  const writes: Array<{ row: number; column: number; cell: SheetCell | undefined }> = [];
  for (let across = acrossFrom; across <= acrossTo; across++) {
    const place = (i: number) => (vertical ? { row: source.top + i, column: across } : { row: across, column: source.left + i });
    const cells: Array<{ cell: SheetCell | undefined; style: number | undefined }> = [];
    for (let i = 0; i < length; i++) {
      const { row, column } = place(i);
      const cell = sheet.cells[cellAddress(row, column)];
      cells.push({ cell, style: cell?.s ?? lineStyle(sheet, row, column) });
    }
    const kinds = cells.map(item => kindOf(doc, item.cell, item.style));
    const series = mode === 'copy' ? null : mode === 'series' ? seriesOf(kinds, true)
      : mode === 'toggle' ? (seriesOf(kinds, false) ? null : seriesOf(kinds, true)) : seriesOf(kinds, false);
    const [from, to] = direction === 'down' ? [source.bottom + 1 - source.top, target.bottom - source.top]
      : direction === 'right' ? [source.right + 1 - source.left, target.right - source.left]
      : direction === 'up' ? [target.top - source.top, -1] : [target.left - source.left, -1];
    for (let k = from; k <= to; k++) {
      const cycle = ((k % length) + length) % length;
      const origin = cells[cycle];
      const { row, column } = place(k);
      // Rows the filter hides are left as they are: only the rows shown are filled, as in Excel.
      if (options.skipRow?.(row)) continue;
      let cell: SheetCell | undefined;
      // A filled cell takes the first cells' note too, as it takes their look.
      if (series) cell = { ...series(k), s: origin.style, note: origin.cell?.note };
      else if (origin.cell?.f !== undefined) {
        const moved = moveFormula(origin.cell.f, vertical ? k - cycle : 0, vertical ? 0 : k - cycle);
        cell = { ...origin.cell, f: moved, kept: undefined, v: undefined, s: origin.style };
      } else cell = origin.cell || origin.style ? { ...origin.cell, s: origin.style } : undefined;
      writes.push({ row, column, cell });
    }
  }
  const label = direction === 'down' ? 'Fill down' : direction === 'up' ? 'Fill up' : direction === 'right' ? 'Fill right' : 'Fill left';
  const written = writeCells(doc, sheetId, writes, label);
  // The first cells' rules (data validation, conditional formatting) reach the filled cells, as their look does.
  const piece = copiedRules(sheet, source, -source.top, -source.left);
  const ruled = piece ? fillRules(doc, sheetId, piece, source, target, direction, label, options.skipRow) : null;
  if (!ruled) return written;
  return { label, cells: written?.cells ?? [], ...(written?.reload ? { reload: true } : {}), sheets: ruled.sheets };
}

/** The filled cells as copies of the first cells, for their rules (rows the filter hides left out). */
function fillRules(doc: SheetDocument, sheetId: string, piece: NonNullable<ReturnType<typeof copiedRules>>, source: Area, target: Area, direction: FillDirection, label: string, skipRow?: (row: number) => boolean): SheetPatch | null {
  const height = source.bottom - source.top + 1, width = source.right - source.left + 1;
  const filled: Area = direction === 'down' ? { ...target, top: source.bottom + 1 } : direction === 'up' ? { ...target, bottom: source.top - 1 }
    : direction === 'right' ? { ...target, left: source.right + 1 } : { ...target, right: source.left - 1 };
  const vertical = direction === 'down' || direction === 'up';
  const span = vertical ? filled.bottom - filled.top + 1 : filled.right - filled.left + 1;
  const count = Math.ceil(span / (vertical ? height : width));
  const tiles = vertical
    ? { top: direction === 'down' ? source.bottom + 1 : source.top - count * height, left: source.left, rowStep: height, columnStep: width, rowCount: count, columnCount: 1 }
    : { top: source.top, left: direction === 'right' ? source.right + 1 : source.left - count * width, rowStep: height, columnStep: width, rowCount: 1, columnCount: count };
  let within: Area[] = [filled];
  if (skipRow) {
    within = [];
    let start = -1;
    for (let row = filled.top; row <= filled.bottom + 1; row++) {
      const shown = row <= filled.bottom && !skipRow(row);
      if (shown && start < 0) start = row;
      if (!shown && start >= 0) { within.push({ ...filled, top: start, bottom: row - 1 }); start = -1; }
    }
  }
  return placeRules(doc, sheetId, [piece], tiles, within, { height, width }, { validations: true, formats: true }, label);
}

export type FillAreas = { source: Area; target: Area };

/** Fill down (Ctrl/Cmd+D), right (Ctrl/Cmd+R), up or left: the first row (column) of the area in that direction is
 * copied into the rest. With one row (column) selected, the row above (the column to the left, the row below, the column
 * to the right) is copied into it. Null when there is no such line. Copies, never a series (both suites). */
export function edgeFill(area: Area, direction: FillDirection): FillAreas | null {
  const lastRow = MAX_ROWS - 1, lastColumn = MAX_COLUMNS - 1;
  if (direction === 'down') return area.top === area.bottom
    ? (area.top === 0 ? null : { source: { ...area, top: area.top - 1, bottom: area.top - 1 }, target: { ...area, top: area.top - 1 } })
    : { source: { ...area, bottom: area.top }, target: area };
  if (direction === 'up') return area.top === area.bottom
    ? (area.bottom === lastRow ? null : { source: { ...area, top: area.bottom + 1, bottom: area.bottom + 1 }, target: { ...area, bottom: area.bottom + 1 } })
    : { source: { ...area, top: area.bottom }, target: area };
  if (direction === 'right') return area.left === area.right
    ? (area.left === 0 ? null : { source: { ...area, left: area.left - 1, right: area.left - 1 }, target: { ...area, left: area.left - 1 } })
    : { source: { ...area, right: area.left }, target: area };
  return area.left === area.right
    ? (area.right === lastColumn ? null : { source: { ...area, left: area.right + 1, right: area.right + 1 }, target: { ...area, right: area.right + 1 } })
    : { source: { ...area, left: area.right }, target: area };
}

/** The Series command: the filled lines at the start of the area (down a tall area, across a wide one) are the source,
 * and the rest of the area continues them. Null when the area does not start with filled lines followed by room. */
export function seriesFill(doc: SheetDocument, sheetId: string, area: Area): FillAreas | null {
  const sheet = sheetById(doc, sheetId);
  const down = area.bottom - area.top >= area.right - area.left;
  const [start, end] = down ? [area.top, area.bottom] : [area.left, area.right];
  const [acrossFrom, acrossTo] = down ? [area.left, area.right] : [area.top, area.bottom];
  if (acrossTo - acrossFrom >= 16_384) return null;
  const filled = (line: number) => {
    for (let across = acrossFrom; across <= acrossTo; across++) {
      const cell = sheet.cells[down ? cellAddress(line, across) : cellAddress(across, line)];
      if (cell && (cell.f !== undefined || (cell.v !== undefined && cell.v !== null && cell.v !== ''))) return true;
    }
    return false;
  };
  let last = start - 1;
  while (last < end && filled(last + 1)) last++;
  if (last < start || last === end) return null;
  return { source: down ? { ...area, bottom: last } : { ...area, right: last }, target: area };
}

/** Fill down, right, up or left as one change (null when there is nothing to copy from, or nothing changes). */
export function fillFromEdge(doc: SheetDocument, sheetId: string, area: Area, direction: FillDirection): SheetPatch | null {
  const areas = edgeFill(area, direction);
  return areas ? fillArea(doc, sheetId, areas.source, areas.target, 'copy') : null;
}
