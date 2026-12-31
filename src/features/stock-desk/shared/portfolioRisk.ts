/** Portfolio risk from holdings (adaptation plan, "portfolio risk from holdings", 24 Nov 2026). Deterministic measures
 * from the positions' current values and their source daily closes: weights and concentration, then today's weights
 * applied to past daily returns for volatility, historical value at risk, expected shortfall, drawdown, correlation and
 * beta. These describe the past with today's weights; they are not forecasts, and nothing here is a probability. */
export type ClosePoint = { time: number; close: number };
export type RiskPosition = { symbol: string; value: number };
export type PortfolioRiskReport = {
  total: number;
  weights: Array<{ symbol: string; value: number; weight: number }>;
  largestWeight: number;
  /** Herfindahl index of the weights (1 = one position) and its reciprocal, the effective number of positions. */
  hhi: number;
  effectivePositions: number;
  history: null | {
    days: number;
    from: string;
    to: string;
    annualVolatility: number;
    /** One-day 95% historical value at risk and expected shortfall, as fractions of value and in money. */
    var95: number; var95Value: number;
    es95: number; es95Value: number;
    maxDrawdown: number;
    beta?: { value: number; benchmark: string; days: number };
    correlation: { symbols: string[]; matrix: number[][] };
    excluded: string[];
  };
  /** Why the history-based measures are missing, when they are. */
  historyGap?: string;
};

export const MIN_SHARED_DAYS = 60;
const MAX_DAYS = 252;
const TRADING_DAYS = 252;
const day = (time: number) => new Date((time < 10_000_000_000 ? time * 1000 : time)).toISOString().slice(0, 10);
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
function stdev(values: number[]) { const average = mean(values); return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1)); }
function covariance(a: number[], b: number[]) { const ma = mean(a), mb = mean(b); return a.reduce((sum, value, index) => sum + (value - ma) * (b[index] - mb), 0) / (a.length - 1); }
const correlationOf = (a: number[], b: number[]) => { const sa = stdev(a), sb = stdev(b); return sa && sb ? covariance(a, b) / (sa * sb) : 0; };

/** Closes on the dates every series shares (the last MAX_DAYS + 1 of them), as simple daily returns. A date one source
 * lacks is dropped for all, never filled in. */
export function sharedReturns(series: Record<string, ClosePoint[]>, symbols: string[]) {
  const byDay = symbols.map((symbol) => new Map((series[symbol] || []).filter((point) => Number.isFinite(point.close) && point.close > 0).map((point) => [day(point.time), point.close])));
  const dates = [...(byDay[0]?.keys() || [])].filter((date) => byDay.every((closes) => closes.has(date))).sort().slice(-(MAX_DAYS + 1));
  const returns = symbols.map((_, column) => dates.slice(1).map((date, index) => byDay[column].get(date)! / byDay[column].get(dates[index])! - 1));
  return { dates, returns };
}

export function portfolioRisk(positions: RiskPosition[], series: Record<string, ClosePoint[]>, benchmark?: { symbol: string; closes: ClosePoint[] }): PortfolioRiskReport {
  const held = positions.filter((position) => Number.isFinite(position.value) && position.value > 0);
  const total = held.reduce((sum, position) => sum + position.value, 0);
  const weights = held.map((position) => ({ symbol: position.symbol, value: position.value, weight: total ? position.value / total : 0 })).sort((a, b) => b.weight - a.weight);
  const hhi = weights.reduce((sum, item) => sum + item.weight ** 2, 0);
  const base = { total, weights, largestWeight: weights[0]?.weight || 0, hhi, effectivePositions: hhi ? 1 / hhi : 0 };
  if (!weights.length) return { ...base, history: null, historyGap: 'No priced positions.' };
  // Positions without enough history are named and left out of the history measures, which then cover the rest.
  const withHistory = weights.filter((item) => (series[item.symbol] || []).length > MIN_SHARED_DAYS);
  const excluded = weights.filter((item) => !withHistory.includes(item)).map((item) => item.symbol);
  if (!withHistory.length) return { ...base, history: null, historyGap: `No position has ${MIN_SHARED_DAYS} daily closes from the source.` };
  const symbols = withHistory.map((item) => item.symbol);
  const { dates, returns } = sharedReturns(series, symbols);
  if (dates.length - 1 < MIN_SHARED_DAYS) return { ...base, history: null, historyGap: `The positions share ${Math.max(0, dates.length - 1)} daily returns; at least ${MIN_SHARED_DAYS} are needed.` };
  const covered = withHistory.reduce((sum, item) => sum + item.weight, 0);
  const scaled = withHistory.map((item) => item.weight / covered);
  const path = returns[0].map((_, index) => scaled.reduce((sum, weight, column) => sum + weight * returns[column][index], 0));
  const sorted = [...path].sort((a, b) => a - b), tail = Math.max(1, Math.floor(0.05 * sorted.length));
  const var95 = Math.max(0, -sorted[tail - 1]), es95 = Math.max(0, -mean(sorted.slice(0, tail)));
  let peak = 1, level = 1, maxDrawdown = 0;
  for (const value of path) { level *= 1 + value; peak = Math.max(peak, level); maxDrawdown = Math.max(maxDrawdown, 1 - level / peak); }
  let beta: { value: number; benchmark: string; days: number } | undefined;
  if (benchmark) {
    const bench = new Map(benchmark.closes.map((point) => [day(point.time), point.close]));
    const pairs = dates.slice(1).map((date, index) => [path[index], bench.get(date), bench.get(dates[index])] as const)
      .filter(([, now, before]) => Number.isFinite(now) && Number.isFinite(before) && before! > 0).map(([value, now, before]) => [value, now! / before! - 1] as const);
    if (pairs.length >= MIN_SHARED_DAYS) {
      const own = pairs.map((pair) => pair[0]), market = pairs.map((pair) => pair[1]), variance = stdev(market) ** 2;
      if (variance > 0) beta = { value: covariance(own, market) / variance, benchmark: benchmark.symbol, days: pairs.length };
    }
  }
  const shown = symbols.slice(0, 12);
  return { ...base, history: {
    days: path.length, from: dates[0], to: dates.at(-1)!,
    annualVolatility: stdev(path) * Math.sqrt(TRADING_DAYS),
    var95, var95Value: var95 * total * covered, es95, es95Value: es95 * total * covered,
    maxDrawdown, ...(beta ? { beta } : {}),
    correlation: { symbols: shown, matrix: shown.map((_, row) => shown.map((__, column) => row === column ? 1 : correlationOf(returns[row], returns[column]))) },
    excluded,
  } };
}
