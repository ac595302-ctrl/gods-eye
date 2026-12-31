import { readTyped } from './input';
import { formatValue, hasCalendarDate, isDateFormat } from './format';
import { generalNumber } from './formula/coerce';
import { isError, serialToMs, type Scalar } from './formula/values';
import type { CellStyle, SheetCell } from './sheetDocument';

/** What a cell shows (F-407 C1c): its text in its number format, its colour, and where it sits, as both suites show
 * it. Also the text the formula bar shows for editing, and colours made readable on the app's dark grid. */

export type Horizontal = 'left' | 'center' | 'right';
export type CellShown = { text: string; color?: string; align: Horizontal; numeric: boolean };

/** A cell's text: General shows a number in as many digits as the column has room for (width in characters). */
export function shownCell(value: Scalar, style: CellStyle | undefined, widthCharacters: number): CellShown {
  const code = style?.numFmt || 'General';
  const formatted = formatValue(value, code, { width: Math.max(1, Math.floor(widthCharacters)) });
  const numeric = typeof value === 'number';
  return { text: formatted.text, color: formatted.color, align: horizontalOf(value, style), numeric };
}

/** Where text sits: as set, or by kind (numbers right, TRUE/FALSE and errors centred, text left). */
export function horizontalOf(value: Scalar, style: CellStyle | undefined): Horizontal {
  const set = style?.align?.horizontal;
  if (set === 'left' || set === 'right') return set;
  if (set === 'center' || set === 'centerContinuous' || set === 'distributed') return 'center';
  if (typeof value === 'number') return 'right';
  if (typeof value === 'boolean' || isError(value)) return 'center';
  return 'left';
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
/** The text the formula bar shows for a cell, which typed again gives the same cell: "=" and the formula; a date in
 * year-month-day form; a percent with its sign; text that would read as something else after an apostrophe. */
export function editText(cell: SheetCell | undefined, style: CellStyle | undefined): string {
  if (!cell) return '';
  if (cell.f !== undefined) return `=${cell.f}`;
  const value = cell.v;
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'object') return value.e;
  if (typeof value === 'string') {
    const typed = readTyped(value, { formulas: true });
    return typed.formula !== undefined || typed.value !== value ? `'${value}` : value;
  }
  const code = style?.numFmt || 'General';
  if (isDateFormat(code) && value >= 0 && value < 2_958_466) {
    const whole = Math.floor(value);
    const fraction = value - whole;
    const at = new Date(serialToMs(whole));
    const date = `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
    const seconds = Math.round(fraction * 86_400);
    const time = `${pad(Math.floor(seconds / 3600) % 24)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
    if (!hasCalendarDate(code) && value < 1) return time;
    return seconds ? `${date} ${time}` : date;
  }
  if (/%/.test(code.replace(/"[^"]*"|\\./g, ''))) return `${generalNumber(Number((value * 100).toPrecision(15)))}%`;
  return generalNumber(value);
}

// ---------- colours on the dark grid ----------
type Rgb = [number, number, number];
export function parseColor(text: string | undefined): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(text ?? '');
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const hex = ([r, g, b]: Rgb) => `#${[r, g, b].map(part => Math.round(Math.max(0, Math.min(255, part))).toString(16).padStart(2, '0')).join('')}`;
const channel = (value: number) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
export function contrast(a: Rgb, b: Rgb) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

export type GridTheme = { surface: string; text: string; darkText: string };
/** The text colour that is readable on a cell. Automatic text is light on the dark grid and dark on a light fill. A
 * colour the file set is kept when it reads (contrast at least 3:1, the large-text minimum); otherwise it is moved
 * toward light or dark, keeping its hue, until it does. Only the screen changes: the document keeps its colours. */
export function readableText(color: string | undefined, fill: string | undefined, theme: GridTheme): string {
  const background = parseColor(fill) ?? parseColor(theme.surface)!;
  const backgroundIsLight = luminance(background) > 0.35;
  const set = parseColor(color);
  if (!set) return backgroundIsLight ? theme.darkText : theme.text;
  if (contrast(set, background) >= 3) return hex(set);
  const target: Rgb = backgroundIsLight ? [0, 0, 0] : [255, 255, 255];
  for (let step = 1; step <= 10; step++) {
    const t = step / 10;
    const mixed: Rgb = [set[0] + (target[0] - set[0]) * t, set[1] + (target[1] - set[1]) * t, set[2] + (target[2] - set[2]) * t];
    if (contrast(mixed, background) >= 3) return hex(mixed);
  }
  return backgroundIsLight ? theme.darkText : theme.text;
}
