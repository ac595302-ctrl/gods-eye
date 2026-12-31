import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { CandleData } from './api';
import type { ChartRange } from './chartSetup';
import type { PriceEvidence } from '../../shared/priceComparison';
import type { IndicatorBar } from '../../shared/chartIndicators';

/** What an open price chart hands to the parts drawn on it (indicators, drawings, a comparison). */
export type ChartState = {
  symbol: string; requestKey: string; evidence: PriceEvidence; measurementIssue?: string;
  sourceRead?: { endpoint:string; data:CandleData; window:{symbol:string;resolution:"D"|"5";from:number;to:number} };
  library: typeof import('lightweight-charts'); chart: IChartApi; candles: ISeriesApi<'Candlestick'>;
  times: UTCTimestamp[]; closes: number[]; rows: IndicatorBar[]; from: number; to: number; daily: boolean; source: string;
};
// Named daily presets include the first UTC date from midnight. An investigation
// supplies exact instants instead. Keep only whole-second bars inside its bounds.
export function chartWindow(range: ChartRange, fixed?: {start: string; end: string}, now = Date.now()) {
  const to = fixed ? Math.floor(Date.parse(fixed.end) / 1000) : Math.floor(now / 60_000) * 60;
  const end = new Date(to * 1000);
  let from: number;
  if (fixed) from = Math.ceil(Date.parse(fixed.start) / 1000);
  else if (range === '1D') from = to - 86_400;
  else if (range === 'YTD') from = Date.UTC(end.getUTCFullYear(), 0, 1) / 1000;
  else {
    const months = { '1M': 1, '6M': 6, '1Y': 12, '5Y': 60 }[range];
    const year = end.getUTCFullYear(), month = end.getUTCMonth() - months;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    from = Date.UTC(year, month, Math.min(last, end.getUTCDate())) / 1000;
  }
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || to <= from) return null;
  const intraday = fixed ? to - from <= 2 * 86_400 : range === '1D';
  return { from, to, resolution: intraday ? '5' as const : 'D' as const };
}

/** Lightweight Charts uses a 1e-14 tick tolerance. Give the scale an exact decimal
 * base and use scientific labels for small values. Pointer values retain all digits. */
export function priceLabels(rows: readonly IndicatorBar[]) {
  const last = rows.at(-1)?.close;
  if (last == null) throw Error('No prices for this scale.');
  let digits = 2, low = Infinity, high = -Infinity;
  for (const {open, high: top, low: bottom, close} of rows) {
    for (const value of [open ?? close, top, bottom, close]) {
      if (!Number.isFinite(value)) throw Error('A chart price is unavailable.');
      low = Math.min(low, value);
      high = Math.max(high, value);
      // The shortest decimal representation includes scientific notation for small prices.
      const [mantissa, exponent] = Math.abs(value).toExponential().split('e');
      const decimals = Math.max(0, mantissa.length - 2) - Number(exponent);
      digits = Math.min(14, Math.max(digits, decimals));
    }
  }
  const size = Math.max(Math.abs(low), Math.abs(high));
  if ((size && size < 1e-14) || size > 1e13 || (high > low && high - low < 0.99e-14)) {
    throw Error('These prices are outside the chart’s supported scale. Choose another range.');
  }
  // Keep additions at this magnitude representable while the axis steps over ticks.
  digits = Math.min(digits, Math.max(2, Math.floor(Math.log10(Number.MAX_SAFE_INTEGER / Math.max(1, size)))));
  const base = 10 ** digits;
  // A provider may send a binary float with many trailing digits. Limit only
  // the visual label, preserving finer differences when the range is narrow.
  const places = Math.min(digits, Math.max(2,
    size ? 7 - Math.floor(Math.log10(size)) : 2,
    high > low ? 3 - Math.floor(Math.log10(high - low)) : 2));
  const decimal = new Intl.NumberFormat('en-US', {
    useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: places,
  });
  const formatter = (value: number) => {
    if (!Number.isFinite(value)) return '—';
    if (value !== 0 && Math.abs(value) < 0.000001) return String(Number(value.toFixed(digits)) || Number(value.toPrecision(8)));
    // Mixed magnitudes may include a tiny positive price beside a large one.
    if (value !== 0 && Math.abs(value) < 10 ** -places) return String(Number(value.toPrecision(8)));
    return decimal.format(value);
  };
  return { type: 'custom' as const, base, minMove: 1 / base, formatter, tickmarksFormatter(values: number[]) {
    const step = values.length > 1 ? Math.abs(values[1] - values[0]) : 0;
    const tickPlaces = step ? Math.min(digits, Math.max(2, Math.ceil(-Math.log10(step)) + 1)) : digits;
    return values.map(value => Math.abs(value - last) < step * 0.5 ? '' : formatter(Number(value.toFixed(tickPlaces))));
  } };
}

/** Small percentage moves should never read as a flat session. */
export function chartPercent(value: number, digits = 1, plusZero = true) {
  if (!Number.isFinite(value)) return '—';
  const amount = value !== 0 && Math.abs(value) < 10 ** -digits ? String(Number(value.toPrecision(3))) : value.toFixed(digits);
  return (value > 0 || (plusZero && value === 0) ? '+' : '') + amount + '%';
}

export const priceWindowKey = (symbol:string,range:string,window?:{start:string;end:string}) =>
  [symbol,range,window?.start,window?.end].join('|');
export const comparisonKey = (symbol:string, values:readonly string[]) =>
  [...new Set(values)].filter(value=>value!==symbol).slice(0,3).join(' ');

export function firstSession(days:string[],date:string) {
  let lo=0, hi=days.length;
  while(lo<hi) {const mid=(lo+hi)>>>1; if(days[mid]<date) lo=mid+1;else hi=mid;}
  return lo === days.length ? -1 : lo;
}
/** Charts already taken down. Touching one later makes the library fail on its next frame, so every late cleanup asks first. */
const retired = new WeakSet<IChartApi>();
export const retireChart = (chart: IChartApi) => { retired.add(chart); chart.remove(); };
export const isRetired = (chart: IChartApi) => retired.has(chart);

/** A plain up-or-down wheel over a chart scrolls the page. Pinch (the wheel with Ctrl) and sideways panning still reach
 * the chart. The event is only kept from the chart library; its default, the page scroll, is left alone. */
export function keepPageScrolling(container: HTMLElement, signal: AbortSignal) {
  container.addEventListener('wheel', (event) => { if (!event.ctrlKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX)) event.stopPropagation(); }, { capture: true, passive: true, signal });
}
/** Intraday bars carry true instants, which the library would print in UTC; the desk shows local time. */
export const localTime = (time: unknown) => new Date(Number(time) * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const localDateTime = (time: unknown) => new Date(Number(time) * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
/** The first day to ask filing records for: the timeline route answers at most 400 days. */
export const timelineStart = (from: number, to: number) => Math.max(from, to - 399 * 86_400);
