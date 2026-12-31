export type DailyBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
};
export type StrategyRules = {
  /** `dip` buys after a close 5% or more under the close five sessions before, and holds until a close reaches the fast average. */
  rule: "trend" | "momentum" | "hold" | "dip";
  guard?: "none" | "aboveSlow" | "positiveMomentum";
  combine?: "all" | "any";
  fast: number;
  slow: number;
  capital: number;
  exposurePct: number;
  feeBps: number;
  slippageBps: number;
  startTime: number;
  /** Exit when price falls this far below entry. 0 or absent turns it off. */
  stopLossPct?: number;
  /** Exit when price falls this far below its highest level since entry. */
  trailingStopPct?: number;
  /** Exit when price rises this far above entry. */
  takeProfitPct?: number;
};
export type SimulationTrade = {
  symbol: string;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  netPnl: number;
};
export type SimulationResult = {
  curve: { time: number; equity: number; benchmark: number }[];
  trades: SimulationTrade[];
  returnPct: number;
  benchmarkPct: number;
  maxDrawdownPct: number;
  winRatePct: number | null;
  costs: number;
  openPositions: number;
  /** The entries that have no exit yet at the end of the window. */
  openEntries?: Array<{ symbol: string; entryTime: number; entryPrice: number }>;
  initialCapital: number;
  startTime: number;
  endTime: number;
  observations: number;
  assumptions: string[];
};
export const DIP_SESSIONS = 5, DIP_PCT = 5;
export const SIMULATION_ASSUMPTIONS = [
  "Long/cash, equal initial capital per asset, fractional shares; no leverage or options. Each entry deploys up to the initial sleeve allocation; realized gains remain cash until needed.",
  "Signals use the previous completed daily close; fills use the next source open.",
  "Fees and adverse slippage apply on every entry and exit. Open positions are marked at the last close.",
  "Price return only: dividends, tax, borrow costs and liquidity impact are excluded. Current constituent selection has survivorship bias.",
  "All assets must share the same observed daily calendar in the measured window. No future bars, interpolation or silent reweighting.",
];
export const EXIT_ASSUMPTIONS = [
  "Exits use daily bars, which can't show whether a stop or a target was reached first. When both fall inside one bar, the stop is assumed. A gap through a level fills at the open, not the level.",
  "A trailing stop follows highs through the previous bar. After a stop or target exit, a position re-enters only once the entry signal has turned off and back on.",
];
const exitPercent = (value: number | undefined) => value === undefined || (Number.isFinite(value) && value >= 0 && value < 100);
function validRules(r: StrategyRules) {
  return (
    (r.rule !== "dip" || r.slow > DIP_SESSIONS) &&
    (r.rule !== "hold" || !r.guard || r.guard === "none") &&
    ["trend", "momentum", "hold", "dip"].includes(r.rule) &&
    ["none", "aboveSlow", "positiveMomentum"].includes(r.guard || "none") &&
    ["all", "any"].includes(r.combine || "all") &&
    Number.isInteger(r.fast) &&
    Number.isInteger(r.slow) &&
    r.fast >= 2 &&
    r.slow > r.fast &&
    r.slow <= 200 &&
    Number.isFinite(r.capital) &&
    r.capital >= 100 &&
    r.capital <= 1e9 &&
    Number.isFinite(r.exposurePct) &&
    r.exposurePct > 0 &&
    r.exposurePct <= 100 &&
    [r.feeBps, r.slippageBps].every(
      (n) => Number.isFinite(n) && n >= 0 && n <= 100,
    ) &&
    Number.isFinite(r.startTime) &&
    [r.stopLossPct, r.trailingStopPct, r.takeProfitPct].every(exitPercent)
  );
}
/** Deterministic daily simulation. Refuse incomplete calendars instead of manufacturing returns. */
export function simulateStrategy(
  series: Record<string, DailyBar[]>,
  rules: StrategyRules,
): SimulationResult {
  if (!validRules(rules))
    throw Error("Check periods, capital, exposure and transaction costs.");
  const symbols = Object.keys(series).sort();
  if (!symbols.length || symbols.length > 8)
    throw Error("Choose between one and eight assets.");
  const data = symbols.map((symbol) => {
    const rows = series[symbol];
    if (
      !rows.length ||
      rows.length > 1500 ||
      rows.some(
        (row, i) =>
          ![row.time, row.open, row.high, row.low, row.close].every(
            Number.isFinite,
          ) ||
          row.open <= 0 ||
          row.close <= 0 ||
          row.low <= 0 ||
          row.high < Math.max(row.open, row.close) ||
          row.low > Math.min(row.open, row.close) ||
          (i > 0 && row.time <= rows[i - 1].time),
      )
    )
      throw Error(`${symbol}: invalid or unsorted source candles.`);
    return rows;
  });
  const start = Math.max(
    rules.startTime,
    ...data.map((rows) => rows[Math.min(rules.slow, rows.length - 1)].time),
  );
  const end = Math.min(...data.map((rows) => rows.at(-1)!.time));
  const windows = data.map((rows) =>
    rows.filter((row) => row.time >= start && row.time <= end),
  );
  const times = windows[0].map((row) => row.time);
  if (
    times.length < 5 ||
    data.some(
      (rows) => rows.filter((row) => row.time < start).length < rules.slow,
    )
  )
    throw Error(
      "Insufficient source history for this window and warm-up period.",
    );
  if (
    windows.some(
      (rows) =>
        rows.length !== times.length ||
        rows.some((row, i) => row.time !== times[i]),
    )
  )
    throw Error(
      "Source calendars do not align. Choose assets with matching sessions; this run cannot be scored safely.",
    );
  const budget = rules.capital / symbols.length,
    allocation = (budget * rules.exposurePct) / 100;
  const fee = rules.feeBps / 10000,
    slip = rules.slippageBps / 10000;
  let costs = 0;
  const hasExits = Boolean(rules.stopLossPct || rules.trailingStopPct || rules.takeProfitPct);
  const trades: SimulationTrade[] = [];
  const paths = data.map((rows, symbolIndex) => {
    let cash = budget,
      shares = 0,
      entryTime = 0,
      entryPrice = 0,
      entrySpend = 0,
      high = 0,
      // After a level exit, stay out until the signal has turned off.
      waitForReset = false;
    const closePosition = (time: number, rawPrice: number) => {
      const price = rawPrice * (1 - slip),
        proceeds = shares * price * (1 - fee);
      costs += shares * (rawPrice - price) + shares * price * fee;
      trades.push({
        symbol: symbols[symbolIndex],
        entryTime,
        exitTime: time,
        entryPrice,
        exitPrice: price,
        netPnl: proceeds - entrySpend,
      });
      cash += proceeds;
      shares = 0;
    };
    const first = rows.findIndex(
      (row) => row.time === start || row.time === times[0],
    );
    const benchmarkShares =
      allocation / (rows[first].open * (1 + slip) * (1 + fee));
    const prefix = [0];
    for (const row of rows) prefix.push(prefix.at(-1)! + row.close);
    const values = windows[symbolIndex].map((bar, index) => {
      const at = first + index,
        previous = at - 1;
      const mean = (period: number) =>
        (prefix[previous + 1] - prefix[previous - period + 1]) / period;
      const primary =
        rules.rule === "hold" ||
        (rules.rule === "trend"
          ? mean(rules.fast) > mean(rules.slow)
          : rules.rule === "dip"
            ? shares > 0 ? rows[previous].close < mean(rules.fast) : rows[previous].close <= rows[previous - DIP_SESSIONS].close * (1 - DIP_PCT / 100)
            : rows[previous].close > rows[previous - rules.fast].close);
      const secondary =
        rules.guard === "aboveSlow"
          ? rows[previous].close > mean(rules.slow)
          : rows[previous].close > rows[previous - rules.fast].close;
      const wantLong =
        !rules.guard || rules.guard === "none"
          ? primary
          : rules.combine === "any"
            ? primary || secondary
            : primary && secondary;
      if (!wantLong) waitForReset = false;
      if (wantLong && shares === 0 && !waitForReset) {
        const spend = Math.min(allocation, cash),
          price = bar.open * (1 + slip);
        shares = spend / (price * (1 + fee));
        entrySpend = spend;
        entryPrice = price;
        entryTime = bar.time;
        high = bar.open;
        costs += shares * (price - bar.open) + shares * price * fee;
        cash -= spend;
      } else if (!wantLong && shares > 0) {
        closePosition(bar.time, bar.open);
      }
      if (shares > 0 && hasExits) {
        const reference = entryPrice / (1 + slip),
          stops = [
            rules.stopLossPct ? reference * (1 - rules.stopLossPct / 100) : 0,
            rules.trailingStopPct ? high * (1 - rules.trailingStopPct / 100) : 0,
          ],
          stop = Math.max(...stops),
          target = rules.takeProfitPct ? reference * (1 + rules.takeProfitPct / 100) : Infinity;
        // The worse outcome first: a stop wins when both levels fall inside one bar.
        if (stop > 0 && bar.low <= stop) {
          closePosition(bar.time, Math.min(bar.open, stop));
          waitForReset = true;
        } else if (bar.high >= target) {
          closePosition(bar.time, Math.max(bar.open, target));
          waitForReset = true;
        } else high = Math.max(high, bar.high);
      }
      return {
        equity: cash + shares * bar.close,
        benchmark: budget - allocation + benchmarkShares * bar.close,
      };
    });
    return { values, open: shares > 0, entry: { symbol: symbols[symbolIndex], entryTime, entryPrice } };
  });
  const curve = times.map((time, i) => ({
    time,
    equity: paths.reduce((sum, path) => sum + path.values[i].equity, 0),
    benchmark: paths.reduce((sum, path) => sum + path.values[i].benchmark, 0),
  }));
  let peak = rules.capital,
    maxDrawdownPct = 0;
  for (const point of curve) {
    peak = Math.max(peak, point.equity);
    maxDrawdownPct = Math.max(
      maxDrawdownPct,
      ((peak - point.equity) / peak) * 100,
    );
  }
  return {
    curve,
    trades: trades.sort((a, b) => a.exitTime - b.exitTime),
    returnPct: (curve.at(-1)!.equity / rules.capital - 1) * 100,
    benchmarkPct: (curve.at(-1)!.benchmark / rules.capital - 1) * 100,
    maxDrawdownPct,
    winRatePct: trades.length
      ? (trades.filter((trade) => trade.netPnl > 0).length / trades.length) *
        100
      : null,
    costs,
    openPositions: paths.filter((path) => path.open).length,
    ...(paths.some((path) => path.open) ? { openEntries: paths.filter((path) => path.open).map((path) => path.entry) } : {}),
    initialCapital: rules.capital,
    startTime: times[0],
    endTime: times.at(-1)!,
    observations: times.length,
    assumptions: [...SIMULATION_ASSUMPTIONS, ...(hasExits ? EXIT_ASSUMPTIONS : [])],
  };
}
