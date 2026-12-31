import assert from "node:assert/strict";
import {
  simulateStrategy,
  type DailyBar,
  type StrategyRules,
} from "../src/features/stock-desk/shared/strategySimulation";
import { diagnoseStrategy } from "../src/features/stock-desk/shared/strategyDiagnostics";
const epoch = 1700000000;
const rows: DailyBar[] = Array.from({ length: 65 }, (_, i) => ({
  time: epoch + i * 86400,
  open: 100 + i,
  close: 100 + i,
  high: 101 + i,
  low: 99 + i,
}));
const rules: StrategyRules = {
  rule: "hold",
  fast: 2,
  slow: 3,
  capital: 100,
  exposurePct: 100,
  feeBps: 0,
  slippageBps: 0,
  startTime: epoch + 3 * 86400,
};
const source = { A: rows, B: rows.slice(0, 60) };
const result = simulateStrategy(source, rules),
  report = diagnoseStrategy(source, rules, result);
assert.equal(report.perAsset.length, 2);
for (const sleeve of report.perAsset) {
  assert.equal(sleeve.startTime, result.startTime);
  assert.equal(
    sleeve.endTime,
    result.endTime,
    "each asset must use the common measured end, including uneven source tails",
  );
  assert.ok(
    Math.abs(sleeve.returnPct - result.returnPct) < 1e-9,
    "identical series have identical percentage returns regardless of sleeve capital",
  );
}
assert.equal(report.stressFeeBps, 10);
assert.equal(report.stressSlippageBps, 10);
assert.ok(report.costStress.returnPct < result.returnPct);
assert.ok(report.earlier && report.recent && report.splitTime);
assert.ok(report.earlier.endTime < report.splitTime!);
assert.equal(report.recent.startTime, report.splitTime);
assert.equal(report.recent.endTime, result.endTime);
assert.equal(
  report.earlier.observations + report.recent.observations,
  result.observations,
);
const shortSource = { A: rows.slice(0, 20) },
  short = simulateStrategy(shortSource, rules);
assert.equal(diagnoseStrategy(shortSource, rules, short).splitTime, null);
const cappedRules = { ...rules, feeBps: 100, slippageBps: 95 },
  capped = diagnoseStrategy(
    source,
    cappedRules,
    simulateStrategy(source, cappedRules),
  );
assert.equal(capped.stressFeeBps, 100);
assert.equal(capped.stressSlippageBps, 100);
console.log(
  "Strategy diagnostics preserve calendars, cost assumptions and chronological boundaries",
);
