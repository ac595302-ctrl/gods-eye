import { csvField } from './provenanceCsv';
import { NUMBER_FIELDS, NUMBER_FIELD_IDS, shortCount, type NumberField, type ScreenNumbers } from './screenRules';

/** The columns of a screen's table and its CSV file. One table of names, used by the Screener, its saved screens and the
 * server request, so a column never means two things. A value that the source did not give is an empty cell. */
export type ColumnId = NumberField | 'sector' | 'industry' | 'exchange' | 'score';
interface ColumnSpec { label: string; /** The short head of the table. */ head: string; group: string; help?: string; text?: true }
const HEADS: Partial<Record<NumberField, string>> = { dividendYield: 'Yield', marketCap: 'Value', belowHigh: 'Below high', aboveLow: 'Above low', vs50: '50-day', vs200: '200-day', avg50vs200: '50 / 200-day',
  avgVolume: 'Usual volume', relativeVolume: 'Against usual', analystRating: 'Analysts', targetUpside: 'Target', institutions: 'Institutions', insiders: 'Insiders', priceToBook: 'P/B' };
export const SCREEN_COLUMNS: Record<ColumnId, ColumnSpec> = {
  ...Object.fromEntries(NUMBER_FIELD_IDS.map((id) => { const { label, group, help } = NUMBER_FIELDS[id]; return [id, { label, head: HEADS[id] || label, group, help }]; })) as Record<NumberField, ColumnSpec>,
  sector: { label: 'Sector', head: 'Sector', group: 'Business', text: true }, industry: { label: 'Industry', head: 'Industry', group: 'Business', text: true }, exchange: { label: 'Exchange', head: 'Exchange', group: 'Business', text: true },
  score: { label: 'Rules score', head: 'Score', group: 'Business', help: 'The app’s own order of fit with the rules. It is not a probability or a rating.' },
};
export const COLUMN_IDS = Object.keys(SCREEN_COLUMNS) as ColumnId[];
export const START_COLUMNS: ColumnId[] = ['price', 'change', 'pe', 'dividendYield', 'range'];
export const MAX_COLUMNS = 10;
/** Reads columns that came from a saved screen. Unknown ones are left out; with none left, the usual ones show. */
export function readColumns(value: unknown): ColumnId[] {
  const known = Array.isArray(value) ? [...new Set(value)].filter((id): id is ColumnId => typeof id === 'string' && Object.hasOwn(SCREEN_COLUMNS, id)).slice(0, MAX_COLUMNS) : [];
  return known.length ? known : [...START_COLUMNS];
}

/** A column's number as the table writes it: "14.7", "3.6%", "+1.95%", "$2.1T". */
export function columnText(id: ColumnId, value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (id === 'score') return value.toFixed(0);
  if (!Object.hasOwn(NUMBER_FIELDS, id)) return '—';
  const field = id as NumberField, { unit } = NUMBER_FIELDS[field], signed = ['change', 'vs50', 'vs200', 'avg50vs200', 'targetUpside'].includes(field);
  const minus = value < 0 ? '−' : signed && value > 0 ? '+' : '', size = Math.abs(value);
  if (unit === 'money') return `${minus}$${field === 'marketCap' ? shortCount(size) : size.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: size < 1 ? 4 : 2 })}`;
  if (unit === 'percent') return `${minus}${size.toFixed(field === 'change' ? 2 : 1)}%`;
  if (unit === 'count') return shortCount(value);
  if (field === 'relativeVolume') return `${value.toFixed(1)}×`;
  return value.toFixed(1);
}

export interface ScreenTableRow { symbol: string; name: string; numbers: ScreenNumbers; sector?: string; industry?: string; exchange?: string; score?: number }
/** The shown rows with their chosen columns, in the order on view. Every line says where its values came from, that they
 * are for personal use, and when the app read them. Numbers are written whole, without units or rounding for display. */
export function screenCsv(rows: ScreenTableRow[], columns: ColumnId[], read: { source: string; readAt: string; rules: string }): string {
  const unit = (id: ColumnId) => !Object.hasOwn(NUMBER_FIELDS, id) ? '' : ({ money: '_usd', percent: '_percent', times: '', count: '', rating: '_1_to_5' })[NUMBER_FIELDS[id as NumberField].unit];
  const name = (id: ColumnId) => SCREEN_COLUMNS[id].label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') + unit(id);
  const value = (row: ScreenTableRow, id: ColumnId) => id === 'sector' || id === 'industry' || id === 'exchange' ? row[id] : id === 'score' ? row.score : row.numbers[id];
  return [['symbol', 'name', ...columns.map(name), 'rules', 'source', 'licence', 'read_at'].join(','),
    ...rows.map((row) => [row.symbol, row.name, ...columns.map((id) => value(row, id)), read.rules, read.source, 'Personal use only; not for redistribution', read.readAt].map(csvField).join(','))].join('\r\n') + '\r\n';
}

// ---- The picture --------------------------------------------------------------------------------------------------
export interface AxisRange { min: number; max: number; log: boolean; ticks: number[] }
const nice = (span: number, count: number) => { const raw = span / count, power = 10 ** Math.floor(Math.log10(raw)), part = raw / power; return (part <= 1 ? 1 : part <= 2 ? 2 : part <= 2.5 ? 2.5 : part <= 5 ? 5 : 10) * power; };
/** The range of one axis. The matches set it: one extreme value does not press all the others into a corner, and beyond a
 * rule's own limit the picture goes on for about as much as the allowed part is wide. What lies outside is counted, or drawn at
 * the edge with its number, by the picture. `bounds` are the limits of the rules, always in view. */
/** The values without the few that lie far from the rest; a short list is kept whole. */
function near(sorted: number[]) {
  if (sorted.length < 8) return sorted;
  const at = (share: number) => sorted[Math.round((sorted.length - 1) * share)], low = at(0.08), high = at(0.9), reach = (high - low) * 2.5;
  return sorted.filter((value) => value >= low - reach && value <= high + reach);
}
export function axisRange(field: NumberField, values: number[], matches: number[], bounds: { min?: number; max?: number } = {}): AxisRange {
  const { unit } = NUMBER_FIELDS[field], log = unit === 'money' || unit === 'count', clean = (list: number[]) => list.filter((value) => Number.isFinite(value) && (!log || value > 0)).sort((a, b) => a - b);
  const all = clean(values), kept = clean([...near(clean(matches)), ...(bounds.min === undefined ? [] : [bounds.min]), ...(bounds.max === undefined ? [] : [bounds.max])]);
  if (!all.length && !kept.length) return { min: log ? 1 : 0, max: log ? 10 : 1, log, ticks: [] };
  const at = (share: number) => all[Math.min(all.length - 1, Math.max(0, Math.round((all.length - 1) * share)))] ?? kept[0];
  // Only a value that is far from the rest is left outside.
  const low = at(0.04), high = at(0.9), reach = (high - low) * 0.5 || Math.abs(high) || 1;
  let min = Math.min(log ? at(0) : all.find((value) => value >= low - reach) ?? low, kept[0] ?? Infinity), max = Math.max(log ? at(1) : all.filter((value) => value <= high + reach).at(-1) ?? high, kept.at(-1) ?? -Infinity);
  if (!log && kept.length) {
    if (bounds.max !== undefined && bounds.max > kept[0]) max = Math.min(max, Math.max(kept.at(-1)!, bounds.max + Math.max(bounds.max - kept[0], Math.abs(bounds.max) * 0.6)));
    if (bounds.min !== undefined && bounds.min < kept.at(-1)!) min = Math.max(min, Math.min(kept[0], bounds.min - Math.max(kept.at(-1)! - bounds.min, Math.abs(bounds.min) * 0.6)));
  }
  if (log) {
    min = Math.log10(min); max = Math.log10(max); const pad = Math.max(0.12, (max - min) * 0.07); min -= pad; max += pad;
    const ticks: number[] = [], step = max - min > 5 ? 2 : 1;
    for (let power = Math.ceil(min); power <= max; power += step) ticks.push(10 ** power);
    if (ticks.length < 3) { ticks.length = 0; for (let power = Math.floor(min); power <= max; power += 1) for (const part of [1, 2, 5]) { const tick = part * 10 ** power; if (Math.log10(tick) >= min && Math.log10(tick) <= max) ticks.push(tick); } }
    return { min: 10 ** min, max: 10 ** max, log, ticks };
  }
  const pad = (max - min || Math.abs(max) || 1) * 0.08, floor = ['pe', 'forwardPe', 'priceToBook', 'dividendYield', 'range', 'aboveLow', 'shortFloat', 'institutions', 'insiders', 'relativeVolume'].includes(field) && min >= 0;
  min -= pad; max += pad; if (floor) min = Math.max(0, min); if (floor && min < (max - min) * 0.2) min = 0; if (field === 'range') max = Math.min(100, max);
  const step = nice(max - min, 4), ticks: number[] = [];
  for (let tick = Math.ceil(min / step) * step; tick <= max + step * 1e-6; tick += step) ticks.push(Number(tick.toPrecision(10)));
  return { min, max, log, ticks };
}
export const axisPlace = (value: number, range: AxisRange) => range.log ? (Math.log10(value) - Math.log10(range.min)) / (Math.log10(range.max) - Math.log10(range.min)) : (value - range.min) / (range.max - range.min);

export interface Box { x: number; y: number; w: number; h: number }
/** Places the names of the circles: to the right, the left, above or below, first free place wins, and no name lies on a
 * circle or on another name. A name without a free place is left out; its company is still in the table and the tip. */
export function placeLabels(dots: Array<{ x: number; y: number; r: number; width: number }>, size: { width: number; height: number }, height = 14): Array<Box | null> {
  const taken: Box[] = dots.map((dot) => ({ x: dot.x - dot.r, y: dot.y - dot.r, w: dot.r * 2, h: dot.r * 2 }));
  const hits = (box: Box, skip: number) => taken.some((other, index) => index !== skip && box.x < other.x + other.w + 2 && box.x + box.w + 2 > other.x && box.y < other.y + other.h + 1 && box.y + box.h + 1 > other.y);
  return dots.map((dot, index) => {
    const { x, y, r, width } = dot, gap = 6, side = r * 0.72 + 3;
    const places: Array<[number, number]> = [[x + r + gap, y - height / 2], [x - r - gap - width, y - height / 2], [x + side, y - side - height], [x - side - width, y - side - height], [x - side - width, y + side], [x + side, y + side], [x - width / 2, y - r - gap - height + 2], [x - width / 2, y + r + gap - 2]];
    for (const [left, top] of places) {
      const box = { x: left, y: top, w: width, h: height };
      if (left < 0 || top < 0 || left + width > size.width || top + height > size.height || hits(box, index)) continue;
      taken.push(box); return box;
    }
    return null;
  });
}
