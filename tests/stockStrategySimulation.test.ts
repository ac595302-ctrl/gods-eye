import assert from "node:assert/strict";
import {
  simulateStrategy,
  type DailyBar,
  type StrategyRules,
} from "../src/features/stock-desk/shared/strategySimulation";
const time = 1700000000;
const bars = (closes: number[], opens = closes): DailyBar[] =>
  closes.map((close, i) => ({
    time: time + i * 86400,
    open: opens[i],
    close,
    high: Math.max(close, opens[i]) + 1,
    low: Math.min(close, opens[i]) - 1,
  }));
const rules: StrategyRules = {
  rule: "hold",
  fast: 2,
  slow: 3,
  capital: 1000,
  exposurePct: 100,
  feeBps: 0,
  slippageBps: 0,
  startTime: time + 3 * 86400,
};
const path = bars([100, 100, 100, 100, 110, 99, 120, 110, 121]);
const result = simulateStrategy({ A: path }, rules);
assert.ok(
  Math.abs(result.returnPct - 21) < 1e-9,
  "returns compound through share accounting, not sum of daily percentages",
);
assert.equal(result.maxDrawdownPct, 10);
assert.equal(
  result.winRatePct,
  null,
  "no closed trades is unavailable, not a 0% win rate",
);
assert.equal(result.openPositions, 1);
const costed = simulateStrategy(
  { A: path },
  { ...rules, feeBps: 10, slippageBps: 20 },
);
assert.ok(costed.returnPct < result.returnPct);
assert.ok(costed.costs > 0);
const half = simulateStrategy({ A: path }, { ...rules, exposurePct: 50 });
assert.ok(Math.abs(half.returnPct - 10.5) < 1e-9);
const gap = path.filter((_, i) => i !== 5);
assert.throws(
  () => simulateStrategy({ A: path, B: gap }, rules),
  /calendars do not align/,
  "never borrow a future bar or silently renormalize a missing asset",
);
assert.throws(
  () => simulateStrategy({ A: bars([10, 20, 30, 40]) }, rules),
  /Insufficient/,
);
assert.throws(
  () => simulateStrategy({ A: path }, { ...rules, rule: "call" as any }),
  /Check/,
  "unsupported options cannot use stock prices",
);
assert.throws(
  () => simulateStrategy({ A: path }, { ...rules, feeBps: -1 }),
  /Check/,
);
assert.throws(
  () => simulateStrategy({ A: [...path].reverse() }, rules),
  /unsorted/,
);
const spike = bars(
  [100, 100, 100, 100, 200, 200, 200, 200, 200],
  [100, 100, 100, 100, 100, 300, 300, 300, 300],
);
const momentum = simulateStrategy({ A: spike }, { ...rules, rule: "momentum" });
assert.equal(
  momentum.curve[1].equity,
  1000,
  "the bar creating a signal cannot fill at its own close",
);
assert.ok(
  momentum.curve[2].equity < 700,
  "first signal fills at next open 300, then marks at close 200",
);
const shocked = simulateStrategy(
  {
    A: bars(
      [100, 100, 100, 50, 50, 50, 50, 50, 50],
      [100, 100, 100, 100, 50, 50, 50, 50, 50],
    ),
  },
  rules,
);
assert.equal(shocked.maxDrawdownPct, 50, "drawdown includes initial capital");
const paired = simulateStrategy({ A: path, B: path }, rules);
assert.deepEqual(paired.curve, result.curve);
console.log("Stock strategy simulation correctness passed");
// At the first eligible signal: the short average is above the long average,
// but the price is below the long average. ALL must stay cash; ANY can enter.
const disagree = bars([100, 130, 110, 110, 110, 110, 110, 110, 110]);
const guarded = {
  ...rules,
  rule: "trend" as const,
  guard: "aboveSlow" as const,
};
const all = simulateStrategy({ A: disagree }, { ...guarded, combine: "all" });
const any = simulateStrategy({ A: disagree }, { ...guarded, combine: "any" });
assert.equal(all.openPositions, 0);
assert.equal(any.trades[0]?.entryTime, time + 3 * 86400);
assert.equal(any.trades[0]?.exitTime, time + 4 * 86400);
assert.throws(
  () => simulateStrategy({ A: path }, { ...rules, guard: "aboveSlow" }),
  /Check/,
  "a guarded hold rule must not masquerade as buy and hold",
);

// Exits on daily bars, hand worked. Hold enters at the first open of 100 with 10 shares.
{
 const bar=(i:number,open:number,high:number,low:number,close:number):DailyBar=>({time:time+i*86400,open,high,low,close});
 const lead=[bar(0,100,100,100,100),bar(1,100,100,100,100),bar(2,100,100,100,100)];
 const run=(rows:DailyBar[],extra:Partial<StrategyRules>)=>simulateStrategy({A:[...lead,...rows]},{...rules,...extra});

 // A 5% stop fills at 95 when the bar trades through it.
 let out=run([bar(3,100,101,99,100),bar(4,100,100,94,96),bar(5,96,120,96,120),bar(6,120,120,120,120),bar(7,120,120,120,120)],{stopLossPct:5});
 assert.equal(out.trades.length,1);
 assert.equal(out.trades[0].exitPrice,95);
 assert.equal(out.curve.at(-1)!.equity,950,'stays out afterwards: hold never turns off, so it does not re-enter');
 assert.equal(out.assumptions.some(line=>line.includes('the stop is assumed')),true,'the limit is disclosed');

 // A gap below the stop fills at the open, not the stop.
 out=run([bar(3,100,101,99,100),bar(4,90,91,88,90),bar(5,90,90,90,90),bar(6,90,90,90,90),bar(7,90,90,90,90)],{stopLossPct:5});
 assert.equal(out.trades[0].exitPrice,90,'no fill at a price that never traded');

 // When a stop and target fall inside one bar, the worse outcome is assumed.
 out=run([bar(3,100,110,90,100),bar(4,100,100,100,100),bar(5,100,100,100,100),bar(6,100,100,100,100),bar(7,100,100,100,100)],{stopLossPct:5,takeProfitPct:6});
 assert.equal(out.trades[0].exitPrice,95);
 // A target alone fills at its level, and a gap above it fills at the better open.
 out=run([bar(3,100,106,99,105),bar(4,105,105,105,105),bar(5,105,105,105,105),bar(6,105,105,105,105),bar(7,105,105,105,105)],{takeProfitPct:6});
 assert.equal(out.trades[0].exitPrice,106);
 out=run([bar(3,100,101,99,100),bar(4,110,111,109,110),bar(5,110,110,110,110),bar(6,110,110,110,110),bar(7,110,110,110,110)],{takeProfitPct:6});
 assert.equal(out.trades[0].exitPrice,110);

 // A trailing stop follows highs from earlier bars, not the bar it is testing.
 out=run([bar(3,100,120,99,119),bar(4,119,119,107,110),bar(5,110,110,110,110),bar(6,110,110,110,110),bar(7,110,110,110,110)],{trailingStopPct:10});
 assert.equal(out.trades[0].exitPrice,108,'10% below the prior high of 120');
 out=run([bar(3,100,120,100,119),bar(4,119,119,119,119),bar(5,119,119,119,119),bar(6,119,119,119,119),bar(7,119,119,119,119)],{trailingStopPct:10});
 assert.equal(out.trades.length,0,'the same bar’s high cannot trigger its own low');

 // Costs apply to the exit, and turning exits off changes nothing.
 out=run([bar(3,100,101,99,100),bar(4,100,100,94,96),bar(5,96,96,96,96),bar(6,96,96,96,96),bar(7,96,96,96,96)],{stopLossPct:5,feeBps:100,slippageBps:0});
 const shares=1000/(100*1.01);
 assert.ok(Math.abs(out.curve.at(-1)!.equity-shares*95*.99)<1e-9);
 const plain=run([bar(3,100,101,99,100),bar(4,100,100,94,96),bar(5,96,96,96,96),bar(6,96,96,96,96),bar(7,96,96,96,96)],{});
 assert.deepEqual(run([bar(3,100,101,99,100),bar(4,100,100,94,96),bar(5,96,96,96,96),bar(6,96,96,96,96),bar(7,96,96,96,96)],{stopLossPct:0,trailingStopPct:0,takeProfitPct:0}).curve,plain.curve);
 assert.equal(plain.assumptions.some(line=>line.includes('the stop is assumed')),false);
 assert.throws(()=>run(lead,{stopLossPct:100}),/Check periods/);
}
