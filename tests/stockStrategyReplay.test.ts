import assert from 'node:assert/strict';
import { DESK_RULES, replayDay, ruleSentence, runPicture, worstFall } from '../src/features/stock-desk/shared/strategyReplay';
import { simulateStrategy, type DailyBar, type StrategyRules } from '../src/features/stock-desk/shared/strategySimulation';

// The Strategies page's picture and replay (20 Dec 2026), with a dip that can be worked out by hand.
const day = 86400, start = Date.UTC(2026, 0, 1) / 1000;
const bars = (closes: number[]): DailyBar[] => closes.map((close, index) => { const open = index ? closes[index - 1] : close; return { time: start + index * day, open, close, high: Math.max(open, close), low: Math.min(open, close) }; });
const rules = (part: Partial<StrategyRules>): StrategyRules => ({ rule: 'trend', fast: 3, slow: 6, capital: 1000, exposurePct: 100, feeBps: 0, slippageBps: 0, startTime: start + 10 * day, ...part });

// 100 for 15 days, 94 on day 15 (a 6% fall), then 95, then 101: the close of 94 is known on day 16, so the buy is at day
// 16's open of 94. The 3-day average after day 17 is 96.67 and the close 101 is over it, so day 18 sells at its open, 101.
const dip = bars([...Array(15).fill(100), 94, 95, 101, 101, 101, 101]), result = simulateStrategy({ AAA: dip }, rules({ rule: 'dip' }));
assert.deepEqual(result.trades.map((trade) => [(trade.entryTime - start) / day, trade.entryPrice, (trade.exitTime - start) / day, trade.exitPrice]), [[16, 94, 18, 101]]);
assert.equal(result.returnPct.toFixed(6), ((101 / 94 - 1) * 100).toFixed(6));
const picture = runPicture(result, dip);
assert.deepEqual(picture.marks.map((mark) => [picture.dates[mark.index], mark.kind, mark.price]), [['2026-01-17', 'buy', 94], ['2026-01-19', 'sell', 101]]);
assert.equal(picture.worstHold.toFixed(6), '-6.000000'); assert.equal(worstFall([100, 120, 90, 130]).toFixed(6), '-25.000000');

// An entry that is still open at the end is drawn as well.
const open = simulateStrategy({ AAA: dip.slice(0, 18) }, rules({ rule: 'dip' }));
assert.deepEqual([open.openPositions, open.openEntries], [1, [{ symbol: 'AAA', entryTime: start + 16 * day, entryPrice: 94 }]]); assert.equal(runPicture(open, dip).marks.length, 1);

// No look-ahead: a run on the history cut after any day gives the same days as the whole run, for every rule on the page.
let seed = 11; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const walk = bars(Array.from({ length: 260 }, (() => { let value = 100; return () => (value *= 1 + (random() - 0.49) * 0.05); })()));
for (const item of DESK_RULES) {
  const settings = rules({ ...item.rule, startTime: start + 60 * day }), whole = simulateStrategy({ AAA: walk }, settings), full = runPicture(whole, walk);
  for (const last of [80, 131, 200, 240]) {
    const part = simulateStrategy({ AAA: walk.slice(0, last + 1) }, settings), index = part.curve.length - 1;
    assert.deepEqual(part.curve, whole.curve.slice(0, index + 1), `${item.name} on day ${last}`);
    assert.deepEqual(runPicture(part, walk).marks, full.marks.filter((mark) => mark.index <= index));
    assert.deepEqual(replayDay(full, walk, item.rule, index), replayDay(runPicture(part, walk), walk.slice(0, last + 1), item.rule, index), 'a replayed day uses nothing after it');
  }
}
const day20 = replayDay(picture, dip, { rule: 'dip', fast: 3, slow: 6 }, 6);
assert.deepEqual([day20.date, day20.holding, day20.today.map((mark) => mark.kind), day20.before.map((item) => item.value)], ['2026-01-17', true, ['buy'], [94, 100, 98]], 'before the open of day 16 the rule knew the close of 94, 100 five days earlier, and the average 98');
assert.equal(ruleSentence(DESK_RULES[0].rule, 'Apple'), 'Hold Apple while its 20-day average is above its 50-day average. Wait in cash at other times.');
console.log('Strategies: dip rule, trades on the picture, open entry and a replay without look-ahead.');
