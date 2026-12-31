/** Which indicators this desk draws, how many charts it shows and the range they share (20 Dec 2026). A choice of this
 * device, like the desk's last place; nothing here is research. */
export interface ChartSetup {
  simple: number[]; exponential: number[]; bollinger: boolean; vwap: boolean; rsi: boolean; macd: boolean;
  events: boolean; charts: 1 | 2 | 4; range: ChartRange;
}
export const CHART_RANGES = ['1D', '1M', '6M', 'YTD', '1Y', '5Y'] as const;
export type ChartRange = typeof CHART_RANGES[number];
export const RSI_PERIOD = 14, BOLLINGER_PERIOD = 20, BOLLINGER_WIDTH = 2, MACD_PERIODS = [12, 26, 9] as const;
export const AVERAGE_CHOICES = [10, 20, 50, 100, 200] as const;
export const DEFAULT_SETUP: ChartSetup = { simple: [20, 50], exponential: [], bollinger: false, vwap: false, rsi: true, macd: false, events: true, charts: 1, range: '6M' };
const KEY = 'alco_chart_setup';

export const validPeriod = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 2 && (value as number) <= 400;
const periods = (value: unknown, fallback: number[]) => Array.isArray(value) ? [...new Set(value.filter(validPeriod))].slice(0, 5).sort((a, b) => a - b) : fallback;
export function readChartSetup(storage: Pick<Storage, 'getItem'> = window.localStorage): ChartSetup {
  try {
    const kept = JSON.parse(storage.getItem(KEY) || 'null') as Partial<ChartSetup> | null;
    if (!kept || typeof kept !== 'object') return DEFAULT_SETUP;
    const flag = (name: 'bollinger' | 'vwap' | 'rsi' | 'macd' | 'events') => typeof kept[name] === 'boolean' ? kept[name] as boolean : DEFAULT_SETUP[name];
    return { simple: periods(kept.simple, DEFAULT_SETUP.simple), exponential: periods(kept.exponential, []), bollinger: flag('bollinger'), vwap: flag('vwap'), rsi: flag('rsi'), macd: flag('macd'), events: flag('events'),
      charts: kept.charts === 2 || kept.charts === 4 ? kept.charts : 1, range: CHART_RANGES.includes(kept.range as ChartRange) ? kept.range as ChartRange : '6M' };
  } catch { return DEFAULT_SETUP; }
}
export function writeChartSetup(setup: ChartSetup, storage: Pick<Storage, 'setItem'> = window.localStorage) { try { storage.setItem(KEY, JSON.stringify(setup)); } catch { /* the choice lasts for this view */ } }
export const indicatorCount = (setup: ChartSetup) => setup.simple.length + setup.exponential.length + [setup.bollinger, setup.vwap, setup.rsi, setup.macd].filter(Boolean).length;
/** The calendar days of daily bars before the chart that its indicators need, so a long average starts at the left edge. */
export function warmUpDays(setup: ChartSetup) {
  const needed = [...setup.simple, ...setup.exponential.map((period) => period * 4), ...(setup.bollinger ? [BOLLINGER_PERIOD] : []), ...(setup.rsi ? [RSI_PERIOD * 8] : []), ...(setup.macd ? [MACD_PERIODS[1] * 4] : [])];
  return needed.length ? Math.min(1200, Math.ceil(Math.max(...needed) * 1.5) + 12) : 0;
}
