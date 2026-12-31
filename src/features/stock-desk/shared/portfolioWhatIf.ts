import { type ClosePoint } from './portfolioRisk';

/** What-if arithmetic for the Portfolio. Every figure comes from daily closes that the desk has read, or from a dividend
 * that the source states. A holding without enough closes, or without a stated dividend, is left out and named; nothing
 * is filled in. The market move is an estimate from the past: each holding's own beta, no model and no probability. */
export interface HeldValue { symbol: string; quantity: number; value: number }
export const HISTORY_DAYS = 126, LEAST_DAYS = 60;

const day = (time: number) => new Date(time < 10_000_000_000 ? time * 1000 : time).toISOString().slice(0, 10);
const byDay = (closes: ClosePoint[] = []) => new Map(closes.filter((point) => Number.isFinite(point.close) && point.close > 0).map((point) => [day(point.time), point.close]));

/** Today's quantities at each day's close: what these holdings were worth, not what the account did. Only days that all
 * the measured holdings share are used, so one missing close never looks like a fall. */
export function valueHistory(held: Array<{ symbol: string; quantity: number }>, series: Record<string, ClosePoint[]>, days = HISTORY_DAYS): { points: Array<{ date: string; value: number }>; left: string[] } {
  const kept = held.filter((item) => (series[item.symbol] || []).length > LEAST_DAYS), left = held.filter((item) => !kept.includes(item)).map((item) => item.symbol);
  if (!kept.length) return { points: [], left };
  const closes = kept.map((item) => byDay(series[item.symbol]));
  const dates = [...closes[0].keys()].filter((date) => closes.every((map) => map.has(date))).sort().slice(-days);
  return { points: dates.map((date) => ({ date, value: kept.reduce((sum, item, index) => sum + item.quantity * closes[index].get(date)!, 0) })), left };
}

export interface Beta { value: number; days: number; from: string; to: string }
/** How much a holding moved, on average, for each 1% of the market: covariance over variance of the daily returns on the
 * days that both have, over the last six months. Fewer than 60 shared returns give no beta. */
export function holdingBeta(closes: ClosePoint[] | undefined, market: ClosePoint[] | undefined, days = HISTORY_DAYS): Beta | null {
  const own = byDay(closes), bench = byDay(market), dates = [...own.keys()].filter((date) => bench.has(date)).sort().slice(-(days + 1));
  if (dates.length - 1 < LEAST_DAYS) return null;
  const pairs = dates.slice(1).map((date, index) => [own.get(date)! / own.get(dates[index])! - 1, bench.get(date)! / bench.get(dates[index])! - 1] as const);
  const meanOwn = pairs.reduce((sum, pair) => sum + pair[0], 0) / pairs.length, meanBench = pairs.reduce((sum, pair) => sum + pair[1], 0) / pairs.length;
  const spread = pairs.reduce((sum, pair) => sum + (pair[1] - meanBench) ** 2, 0); if (!(spread > 0)) return null;
  return { value: pairs.reduce((sum, pair) => sum + (pair[0] - meanOwn) * (pair[1] - meanBench), 0) / spread, days: pairs.length, from: dates[0], to: dates.at(-1)! };
}

export interface MoveEstimate { change: number; percent: number; measured: number; rows: Array<{ symbol: string; change: number; beta: number }>; left: string[] }
/** The holdings' values after a market move, each through its own beta. A price cannot fall below zero, so one holding
 * loses its whole value at most. The percent is of the measured holdings. */
export function marketMove(held: HeldValue[], betas: Record<string, Beta | null>, movePercent: number): MoveEstimate | null {
  const priced = held.filter((item) => item.value > 0), measured = priced.filter((item) => betas[item.symbol]); if (!measured.length) return null;
  const rows = measured.map((item) => { const beta = betas[item.symbol]!.value; return { symbol: item.symbol, beta, change: item.value * Math.max(-1, beta * movePercent / 100) }; });
  const value = measured.reduce((sum, item) => sum + item.value, 0), change = rows.reduce((sum, row) => sum + row.change, 0);
  return { change, percent: change / value * 100, measured: value, rows: rows.sort((a, b) => Math.abs(b.change) - Math.abs(a.change)), left: priced.filter((item) => !betas[item.symbol]).map((item) => item.symbol) };
}
/** The holdings with one position added at its price; a symbol that is held already grows. */
export function withPosition(held: HeldValue[], add: { symbol: string; quantity: number; price: number }): HeldValue[] {
  const value = add.quantity * add.price, own = held.find((item) => item.symbol === add.symbol);
  return own ? held.map((item) => item === own ? { ...item, quantity: item.quantity + add.quantity, value: item.value + value } : item) : [...held, { symbol: add.symbol, quantity: add.quantity, value }];
}

/** What the source states about a company's yearly dividend. `perShare` in US dollars, or `yieldPercent` (4 is 4%) when
 * the source has no amount. Zero means that the source says it pays none. */
export interface StatedDividend { perShare?: number; yieldPercent?: number; basis: 'forward' | 'last-year'; currency?: string }
export interface DividendIncome { year: number; rows: Array<{ symbol: string; year: number; basis: StatedDividend['basis'] }>; none: string[]; left: string[] }
export function dividendIncome(held: HeldValue[], stated: Record<string, StatedDividend | null | undefined>): DividendIncome {
  const result: DividendIncome = { year: 0, rows: [], none: [], left: [] };
  for (const item of held) {
    const dividend = stated[item.symbol];
    const year = !dividend || (dividend.currency && dividend.currency !== 'USD') ? undefined : dividend.perShare !== undefined ? dividend.perShare * item.quantity : dividend.yieldPercent !== undefined ? dividend.yieldPercent / 100 * item.value : undefined;
    if (year === undefined || !Number.isFinite(year)) result.left.push(item.symbol); else if (year === 0) result.none.push(item.symbol); else { result.rows.push({ symbol: item.symbol, year, basis: dividend!.basis }); result.year += year; }
  }
  result.rows.sort((a, b) => b.year - a.year); return result;
}
