import {
  simulateStrategy,
  type StrategyRules,
  type SimulationResult,
  type DailyBar,
} from "./strategySimulation";
export type StrategyMeasurement = {
  returnPct: number;
  maxDrawdownPct: number;
  costs: number;
  observations: number;
  startTime: number;
  endTime: number;
};
export type StrategyDiagnostics = {
  splitTime: number | null;
  earlier: StrategyMeasurement | null;
  recent: StrategyMeasurement | null;
  costStress: StrategyMeasurement;
  perAsset: Array<StrategyMeasurement & { symbol: string }>;
  stressFeeBps: number;
  stressSlippageBps: number;
};
const measurement = (result: SimulationResult): StrategyMeasurement => ({
  returnPct: result.returnPct,
  maxDrawdownPct: result.maxDrawdownPct,
  costs: result.costs,
  observations: result.observations,
  startTime: result.startTime,
  endTime: result.endTime,
});
/** Same frozen bars, same rules; descriptive checks, never optimization or a claim of unseen performance. */
export function diagnoseStrategy(
  series: Record<string, DailyBar[]>,
  rules: StrategyRules,
  result: SimulationResult,
): StrategyDiagnostics {
  const stressFeeBps = Math.min(100, rules.feeBps + 10),
    stressSlippageBps = Math.min(100, rules.slippageBps + 10);
  const costStress = measurement(
    simulateStrategy(series, {
      ...rules,
      feeBps: stressFeeBps,
      slippageBps: stressSlippageBps,
    }),
  );
  const perAsset = Object.entries(series).map(([symbol, rows]) => {
    const item = measurement(
      simulateStrategy(
        { [symbol]: rows.filter((row) => row.time <= result.endTime) },
        { ...rules, startTime: result.startTime },
      ),
    );
    return { ...item, costs: item.costs / Object.keys(series).length, symbol };
  });
  if (result.curve.length < 30)
    return {
      splitTime: null,
      earlier: null,
      recent: null,
      costStress,
      perAsset,
      stressFeeBps,
      stressSlippageBps,
    };
  const splitTime = result.curve[Math.floor(result.curve.length * 0.7)].time;
  const earlierSeries = Object.fromEntries(
    Object.entries(series).map(([symbol, rows]) => [
      symbol,
      rows.filter((row) => row.time < splitTime),
    ]),
  );
  return {
    splitTime,
    earlier: measurement(
      simulateStrategy(earlierSeries, {
        ...rules,
        startTime: result.startTime,
      }),
    ),
    recent: measurement(
      simulateStrategy(series, { ...rules, startTime: splitTime }),
    ),
    costStress,
    perAsset,
    stressFeeBps,
    stressSlippageBps,
  };
}
