/** The operator's own lines and notes on a price chart (Stock Desk, 20 Dec 2026). A drawing belongs to an instrument and
 * keeps the market time and price of its points, so it stays on the same bars at every range. Drawings are annotations
 * by the operator, never an observation or a forecast. */
export type DrawingKind = 'trend' | 'level' | 'fib' | 'box' | 'note';
export interface DrawingPoint { /** Seconds. */ time: number; price: number }
export interface ChartDrawing { id: string; symbol: string; kind: DrawingKind; points: DrawingPoint[]; text?: string; createdAt: string; updatedAt?: string }

export const DRAWING_LABEL: Record<DrawingKind, string> = { trend: 'Trend line', level: 'Level', fib: 'Fibonacci', box: 'Box', note: 'Note' };
export const pointsNeeded = (kind: DrawingKind) => kind === 'level' || kind === 'note' ? 1 : 2;
export const MAX_DRAWINGS = 400;
export const MAX_NOTE = 240;
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const day = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));

/** Exact, bounded drawings, or null when any of them is not one. Nothing is repaired. */
export function validChartDrawings(value: unknown): ChartDrawing[] | null {
  if (!Array.isArray(value) || value.length > MAX_DRAWINGS) return null;
  const ids = new Set<string>();
  for (const item of value) {
    const row = record(item), points = row.points;
    if (typeof row.id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(row.id) || ids.has(row.id)) return null;
    ids.add(row.id);
    if (typeof row.symbol !== 'string' || !SYMBOL.test(row.symbol) || !(String(row.kind) in DRAWING_LABEL) || !day(row.createdAt) || (row.updatedAt !== undefined && !day(row.updatedAt))) return null;
    if (!Array.isArray(points) || points.length !== pointsNeeded(row.kind as DrawingKind)) return null;
    if (!points.every((point) => Number.isSafeInteger(record(point).time) && (record(point).time as number) > 0 && Number.isFinite(record(point).price as number))) return null;
    if (row.text !== undefined && (typeof row.text !== 'string' || row.text.length > MAX_NOTE)) return null;
    if (row.kind === 'note' && !(typeof row.text === 'string' && row.text.trim())) return null;
  }
  return value as ChartDrawing[];
}

/** Retracement levels of a move: 0% at its end, 100% back at its start. */
export const FIBONACCI = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;
export const fibonacciPrices = (from: DrawingPoint, to: DrawingPoint) => FIBONACCI.map((level) => ({ level, price: to.price + (from.price - to.price) * level }));

/** The price of a trend line at a moment, also past its second point; null for a vertical line. */
export function trendPriceAt(from: DrawingPoint, to: DrawingPoint, time: number): number | null {
  return from.time === to.time ? null : from.price + (to.price - from.price) * (time - from.time) / (to.time - from.time);
}

/** Preserve an operator's actual level, even below a cent. Scientific notation
 * keeps very small marks readable in the list and in the matching Ask receipt. */
export const drawingPrice = (value: number) => {
  if (!Number.isFinite(value)) return '—';
  if (value !== 0 && Math.abs(value) < 1e-6) return String(value);
  const amount = value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 14 });
  return Number(amount.replaceAll(',', '')) === value ? amount : String(value);
};
const date = (seconds: number) => new Date(seconds * 1000).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
/** One drawing in words, for the list beside the chart, for Memory and for Ask AI. */
export function describeDrawing(drawing: ChartDrawing): string {
  const [from, to] = drawing.points, label = DRAWING_LABEL[drawing.kind], note = drawing.text?.trim();
  if (drawing.kind === 'note') return `Note on ${date(from.time)} at ${drawingPrice(from.price)}: ${note}`;
  const words = drawing.kind === 'level' ? `${label} at ${drawingPrice(from.price)}`
    : `${label}, ${drawingPrice(from.price)} on ${date(from.time)} to ${drawingPrice(to.price)} on ${date(to.time)}`;
  return note ? `${words}: ${note}` : words;
}
/** The readable text of the whole list in Memory: each instrument's annotations with the day they were drawn. */
export const drawingsSummary = (drawings: readonly ChartDrawing[]) => drawings.length
  ? `Chart annotations by the operator. ${drawings.map((item) => `${item.symbol}, drawn ${date(Date.parse(item.createdAt) / 1000)}: ${describeDrawing(item)}.`).join(' ')}`
  : 'No chart annotations.';

/** Where a moment sits on a bar axis: the bar's index, a share between two bars, or past either end at the axis' own
 * spacing. Drawings made on daily bars so keep their place on five-minute bars, and the other way round. */
export function barPosition(times: readonly number[], at: number): number | null {
  const last = times.length - 1;
  if (last < 0) return null;
  if (last === 0) return 0;
  const step = (times[last] - times[0]) / last;
  if (at <= times[0]) return (at - times[0]) / step;
  if (at >= times[last]) return last + (at - times[last]) / step;
  let low = 0, high = last;
  while (high - low > 1) { const middle = (low + high) >> 1; if (times[middle] <= at) low = middle; else high = middle; }
  return low + (at - times[low]) / (times[high] - times[low]);
}
/** The moment at a position on a bar axis (the opposite of barPosition), to whole seconds. */
export function timeAtPosition(times: readonly number[], position: number): number | null {
  const last = times.length - 1;
  if (last < 1) return last === 0 ? times[0] : null;
  const step = (times[last] - times[0]) / last, low = Math.floor(position);
  if (position <= 0) return Math.round(times[0] + position * step);
  if (position >= last) return Math.round(times[last] + (position - last) * step);
  return Math.round(times[low] + (position - low) * (times[low + 1] - times[low]));
}

type Spot = { x: number; y: number };
const segment = (point: Spot, a: Spot, b: Spot) => {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  const share = length ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
  return Math.hypot(point.x - a.x - share * dx, point.y - a.y - share * dy);
};
/** How far, in pixels, the pointer is from a drawing that shows at these spots. Boxes and Fibonacci answer to their edges
 * and lines only, so the candles inside them stay free to pan. */
export function drawingDistance(kind: DrawingKind, spots: readonly Spot[], pointer: Spot, width: number): number {
  const [a, b] = spots;
  if (kind === 'level') return Math.abs(pointer.y - a.y);
  if (kind === 'note') return pointer.x >= a.x - 6 && pointer.x <= a.x + width && pointer.y >= a.y - 12 && pointer.y <= a.y + 12 ? 0 : Math.hypot(pointer.x - a.x, pointer.y - a.y);
  if (kind === 'trend') return segment(pointer, a, b);
  if (kind === 'box') {
    const corners = [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }];
    return Math.min(...corners.map((corner, index) => segment(pointer, corner, corners[(index + 1) % 4])));
  }
  const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
  return Math.min(...FIBONACCI.map((level) => { const y = b.y + (a.y - b.y) * level; return segment(pointer, { x: left, y }, { x: right, y }); }));
}
