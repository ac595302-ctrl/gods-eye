import { getIntelRuntimeStore,type IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { getAlcoMarketStore,type AlcoMarketStore } from "../market/store";
import { retainMarketReadEvidence } from "../market/workspaceMemory";
import YahooFinance from "yahoo-finance2";
import {dailyPacket} from "../quotes/historyOwner";
import {technicalHistory} from "../../shared/candleEvidence";
import {sessionClose,sessionDay} from "../../shared/chartIndicators";
import {requireStrategySessions,type StrategyWindow} from "../../shared/strategySessions";
import { createHash } from "node:crypto";
import { z } from "zod";
import { researchMarketSymbol } from "../../../../shared/researchMarket";
import {
  simulateStrategy,
  type DailyBar,
} from "../../shared/strategySimulation";
import { diagnoseStrategy } from "../../shared/strategyDiagnostics";
import { simulatePortfolio, warmupBars, type PortfolioRules } from "../../shared/portfolioSimulation";
import { diagnosePortfolio, walkForwardPortfolio } from "../../shared/strategyRecipes";
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
  );
export const strategyResearchRequest = z
  .object({
    symbols: z.array(researchMarketSymbol).min(1).max(8),
    from: day,
    to: day,
    rule: z.enum(["trend", "momentum", "hold"]),
    fast: z.number().int().min(2).max(199).default(20),
    slow: z.number().int().min(3).max(200).default(50),
    capital: z.number().min(100).max(1e9).default(10000),
    exposurePct: z.number().positive().max(100).default(100),
    feeBps: z.number().min(0).max(100).default(5),
    slippageBps: z.number().min(0).max(100).default(5),
    guard: z.enum(["none", "aboveSlow", "positiveMomentum"]).default("none"),
    combine: z.enum(["all", "any"]).default("all"),
    stopLossPct: z.number().min(0).max(99).optional(),
    trailingStopPct: z.number().min(0).max(99).optional(),
    takeProfitPct: z.number().min(0).max(99).optional(),
    /** Measures target weights instead of the long/cash rule. Capital and costs still apply. */
    portfolio: z
      .object({
        method: z.enum(["equal", "trend", "dual-momentum", "inverse-vol"]),
        rebalance: z.enum(["daily", "weekly", "monthly", "quarterly"]).default("monthly"),
        lookback: z.number().int().min(2).max(300).default(63),
        topN: z.number().int().min(1).max(8).default(2),
        driftBandPct: z.number().min(0).max(100).default(0),
        targetVolPct: z.number().min(0).max(100).default(0),
        circuitBreakerPct: z.number().min(0).max(100).default(0),
        cooldownBars: z.number().int().min(0).max(300).default(21),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (input) =>
      input.slow > input.fast &&
      Date.parse(input.to) > Date.parse(input.from) &&
      Date.parse(input.to) - Date.parse(input.from) <= 366 * 86400000 &&
      new Set(input.symbols).size === input.symbols.length,
    {
      message:
        "Use unique assets, slow > fast, and a positive measured window up to one year.",
    },
  );
export type StrategyResearchRequest = z.infer<typeof strategyResearchRequest>;
type Provider = {
  meta?: { currency?: string; symbol?: string; dataGranularity?: string; exchangeTimezoneName?: string; instrumentType?: string; exchangeName?: string };
  quotes?: Array<{
    date: Date;
    open?: number | null;
    high?: number | null;
    low?: number | null;
    close?: number | null;
    volume?: number | null;
  }>;
};
export function qualifiedStrategyBars(
  raw: Provider,
  now = Date.now(),
  symbol = raw.meta?.symbol ?? '',
  window?: StrategyWindow,
): DailyBar[] {
  if (raw.meta?.currency !== "USD")
    throw Error(
      "This experiment requires confirmed USD source history for every asset. Currency conversion is not inferred.",
    );
  if (!Array.isArray(raw.quotes) || raw.quotes.length > 1501)
    throw Error("The provider history exceeds the strategy input limit. Narrow the range.");
  if (!symbol || raw.meta.symbol?.toUpperCase()!==symbol || raw.meta.dataGranularity!=='1d')
    throw Error("The instrument and daily interval must match the provider metadata.");
  const quotes = raw.quotes.filter(value => {
    if (!(value?.date instanceof Date) || !Number.isFinite(value.date.getTime()) || value.date.getTime()<=0 ||
        value.date.getTime()>253402300799999)
      throw Error("The provider returned an undated strategy observation.");
    const time=value.date.getTime()/1000,day=sessionDay(time);
    if(window&&(day<window.from||day>=window.to))return false;
    if(time>now/1000)throw Error("Unexpected future session.");
    return sessionClose(time,symbol)*1000<=now;
  }).map(({date,open,high,low,close,volume})=>({
    date,open:open??undefined,high:high??undefined,low:low??undefined,close:close??undefined,volume
  }));
  const packet=dailyPacket({meta:raw.meta,quotes},symbol,'1d');
  const rows=technicalHistory(packet);
  if (rows.length > 1500)throw Error("The strategy needs at most 1,500 daily observations.");
  requireStrategySessions(rows,{...packet,symbol:packet.providerSymbol,resolution:'D'},symbol,now,window);
  return rows;
}
type StrategyOwner = {
  read(symbol:string,window:StrategyWindow,signal:AbortSignal):Promise<Provider>;
  market: AlcoMarketStore;
  memory: IntelRuntimeStore;
};
export async function evaluateMarketStrategy(
  value: StrategyResearchRequest,
  signal: AbortSignal,
  local?: StrategyOwner,
) {
  const input = strategyResearchRequest.parse(value);
  signal.throwIfAborted();
  const siblings = new AbortController();
  const owner = AbortSignal.any([signal, siblings.signal, AbortSignal.timeout(30000)]);
  const yahoo = local ? undefined : new YahooFinance({ suppressNotices: ["yahooSurvey"] });
  const portfolioRules: PortfolioRules | undefined = input.portfolio && {
    ...input.portfolio,
    fast: input.fast,
    slow: input.slow,
    capital: input.capital,
    feeBps: input.feeBps,
    slippageBps: input.slippageBps,
    startTime: Date.parse(input.from) / 1000,
  };
  const warmup = new Date(
    Date.parse(input.from) -
      Math.ceil((portfolioRules ? warmupBars(portfolioRules) : input.slow) * 1.8 + 15) * 86400000,
  )
    .toISOString()
    .slice(0, 10);
  const series: Record<string, DailyBar[]> = {};
  const readings = new Map<string,{retrievedAt:string;exchangeTimezone:string;instrumentType:string;adjustment:string;calendar:string;
    providerSymbol:string;providerInterval:string}>();
  if (input.to > new Date(Date.parse(sessionDay(Date.now()/1000))+86400000).toISOString().slice(0,10))
    throw Error("Choose a historical period of completed trading sessions.");
  for (let index = 0; index < input.symbols.length; index += 2) {
    await Promise.all(
      input.symbols.slice(index, index + 2).map(async (symbol) => {
        const raw = local ? await local.read(symbol,{from:warmup,to:input.to},owner) : await yahoo!.chart(
          symbol,
          { period1: warmup, period2: input.to, interval: "1d" },
          { fetchOptions: { signal: owner } },
        );
        owner.throwIfAborted();
        const acquired = Date.now();
        series[symbol] = qualifiedStrategyBars(raw, acquired, symbol, { from: warmup, to: input.to });
        readings.set(symbol, {retrievedAt:new Date(acquired).toISOString(),exchangeTimezone:raw.meta.exchangeTimezoneName!,
          providerSymbol:raw.meta.symbol!,providerInterval:raw.meta.dataGranularity!,instrumentType:raw.meta.instrumentType!,adjustment:'Provider close · adjustment unconfirmed',calendar:'us-equity'});
      }),
    ).catch(error=>{siblings.abort();throw error;});
  }
  owner.throwIfAborted();
  const { symbols, from, to, portfolio: _portfolio, ...config } = input,
    rules = portfolioRules ?? { ...config, startTime: Date.parse(from) / 1000 };
  let result, diagnostics, outOfSample;
  if (portfolioRules) {
    const measured = simulatePortfolio(series, portfolioRules);
    result = measured;
    diagnostics = diagnosePortfolio(series, portfolioRules, measured);
    // A window too short for one training and test period reports that instead of a result.
    try {
      outOfSample = walkForwardPortfolio(series, portfolioRules);
    } catch (reason) {
      outOfSample = { unavailable: reason instanceof Error ? reason.message : "Not enough history." };
    }
  } else {
    const strategyRules = { ...config, startTime: Date.parse(from) / 1000 };
    result = simulateStrategy(series, strategyRules);
    diagnostics = diagnoseStrategy(series, strategyRules, result);
  }
  const report = {
    symbols,
    from,
    to,
    rules,
    currency: "USD",
    source: "Yahoo Finance daily OHLC",
    capturedAt: Date.now(),
    dataHash: createHash("sha256")
      .update(
        JSON.stringify(
          Object.entries(series).sort(([a], [b]) => a.localeCompare(b)),
        ),
      )
      .digest("hex"),
    result,
    diagnostics,
    ...(outOfSample ? { outOfSample } : {}),
    note: "Measured historical price-only experiment, not a forecast or recommendation. Previous completed close to next scheduled US equity open. New York sessions, inclusive start and exclusive end. Provider corporate-action adjustment may apply; dividends, tax, liquidity impact and survivorship correction are not included. Identical observed calendars required; no interpolation or hidden optimization. Costs and assumptions are explicit. Earlier/recent slices are retrospective, not unseen validation.",
  };
  owner.throwIfAborted();
  // Keep the exact same daily rows as regular chart receipts. The report
  // carries references only. A failed member must not leave a partial graph.
  const market = local?.market ?? getAlcoMarketStore();
  const memory = local?.memory ?? getIntelRuntimeStore();
  return memory.inWorldMemoryTransaction(() => {
    const sourceHistoryPackets = symbols.map(symbol => {
      owner.throwIfAborted();
      const rows = series[symbol], read = readings.get(symbol)!;
      const fromS = Date.parse(warmup)/1000, toS = Date.parse(to)/1000;
      const daily = retainMarketReadEvidence({
        endpoint: '/chart?' + new URLSearchParams({symbol, resolution:'D', from:String(fromS), to:String(toS)}),
        data: {
          s:'ok',symbol,currency:'USD',resolution:'D',requestedFrom:fromS,requestedTo:toS,
          source:report.source,retrievedAt:read.retrievedAt,exchangeTimezone:read.exchangeTimezone,
          instrumentType:read.instrumentType,adjustment:read.adjustment,
          providerSymbol:read.providerSymbol,providerInterval:read.providerInterval,
          t:rows.map(row=>row.time),o:rows.map(row=>row.open),h:rows.map(row=>row.high),
          l:rows.map(row=>row.low),c:rows.map(row=>row.close),v:rows.map(row=>row.volume??null),
        },
      },market,memory);
      if(!daily.complete || !daily.current || daily.coverage.returned.length!==1 ||
         daily.coverage.returned[0]!==symbol || !daily.sourceId.startsWith('market-source:'))
        throw Error('Unable to confirm the complete strategy history for '+symbol+'.');
      return {symbol,...read,sourceId:daily.sourceId,sourceVersion:daily.sourceVersion,
        packetId:daily.sourceId.slice('market-source:'.length)};
    });
    owner.throwIfAborted();
    const retention = retainMarketReadEvidence({
      endpoint: "/alco/strategy-experiment?symbols=" + symbols.join(","),
      data: { ...report, sourceHistoryPackets },
    },market,memory);
    if(!retention.complete || !retention.current || retention.coverage.missing.length)
      throw Error('The measured experiment could not be confirmed in Memory.');
    return { ...report, sourceHistoryPackets, memory: retention };
  });
}
export const MARKET_STRATEGY_TOOL = {
  name: "market_strategy",
  description:
    "Measure an explicit long/cash strategy against equal-weight buy & hold using complete New York daily USD equity or ETF OHLC, costs, drawdown and chronological/cost checks. Up to 8 assets and one year. No orders, optimization, option pricing, leverage, invented bars or currency conversion. Confirm/describe assumptions before treating a result as a valid experiment. from inclusive; to exclusive. Results are historical, not forecasts. Completed measured runs and source bars are retained automatically in local Stock Desk Memory.",
  inputSchema: {
    type: "object",
    properties: {
      symbols: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        maxItems: 8,
      },
      from: { type: "string", format: "date" },
      to: { type: "string", format: "date" },
      rule: { type: "string", enum: ["trend", "momentum", "hold"] },
      fast: { type: "integer", minimum: 2, maximum: 199 },
      slow: { type: "integer", minimum: 3, maximum: 200 },
      capital: { type: "number", minimum: 100, maximum: 1e9 },
      exposurePct: { type: "number", exclusiveMinimum: 0, maximum: 100 },
      feeBps: { type: "number", minimum: 0, maximum: 100 },
      slippageBps: { type: "number", minimum: 0, maximum: 100 },
      guard: {
        type: "string",
        enum: ["none", "aboveSlow", "positiveMomentum"],
      },
      combine: { type: "string", enum: ["all", "any"] },
      stopLossPct: { type: "number", minimum: 0, maximum: 99 },
      trailingStopPct: { type: "number", minimum: 0, maximum: 99 },
      takeProfitPct: { type: "number", minimum: 0, maximum: 99 },
      portfolio: {
        type: "object",
        description: "Measure target weights instead of the long/cash rule. Trend uses fast and slow. The report adds outOfSample, which lists how many parameter sets were tried.",
        properties: {
          method: { type: "string", enum: ["equal", "trend", "dual-momentum", "inverse-vol"] },
          rebalance: { type: "string", enum: ["daily", "weekly", "monthly", "quarterly"] },
          lookback: { type: "integer", minimum: 2, maximum: 300 },
          topN: { type: "integer", minimum: 1, maximum: 8 },
          driftBandPct: { type: "number", minimum: 0, maximum: 100 },
          targetVolPct: { type: "number", minimum: 0, maximum: 100 },
          circuitBreakerPct: { type: "number", minimum: 0, maximum: 100 },
          cooldownBars: { type: "integer", minimum: 0, maximum: 300 },
        },
        required: ["method"],
        additionalProperties: false,
      },
    },
    required: ["symbols", "from", "to", "rule"],
    additionalProperties: false,
  },
};
