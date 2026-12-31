import { DIP_PCT, DIP_SESSIONS, type DailyBar, type SimulationResult, type StrategyRules } from './strategySimulation';

/** What the Strategies page draws from a measured run, and the day-by-day replay of it. Everything that a replayed day
 * shows comes from that day and earlier ones; the engine itself decides on the close before. */
export type DeskRule = { id: string; name: string; short: string; rule: Pick<StrategyRules, 'rule' | 'fast' | 'slow'> & Partial<StrategyRules> };
export const DESK_RULES: DeskRule[] = [
  { id: 'trend', name: 'Follow the trend', short: 'Hold while the 20-day average is above the 50-day average.', rule: { rule: 'trend', fast: 20, slow: 50, guard: 'none' } },
  { id: 'momentum', name: 'Momentum', short: 'Hold after a month of gains.', rule: { rule: 'momentum', fast: 21, slow: 50, guard: 'none' } },
  { id: 'above', name: 'Above the average', short: 'Hold while the 2-day average is above the 20-day average.', rule: { rule: 'trend', fast: 2, slow: 20, guard: 'none' } },
  { id: 'dip', name: 'Buy the dip', short: `Buy after a fall of ${DIP_PCT}% in a week, sell when it is back at its 10-day average.`, rule: { rule: 'dip', fast: 10, slow: 50, guard: 'none' } },
  { id: 'trailing', name: 'Trailing stop', short: 'Buy once, and sell after a fall of 8% from the top.', rule: { rule: 'hold', fast: 20, slow: 50, guard: 'none', trailingStopPct: 8 } },
];
/** One or two plain sentences for a rule, with the company's name in them. */
export function ruleSentence(rule: DeskRule['rule'], name: string): string {
  const exits = [rule.stopLossPct ? `${rule.stopLossPct}% under the price paid` : '', rule.trailingStopPct ? `${rule.trailingStopPct}% under its top` : '', rule.takeProfitPct ? `${rule.takeProfitPct}% over the price paid` : ''].filter(Boolean);
  const guard = rule.guard === 'aboveSlow' ? ` and the price is above its ${rule.slow}-day average` : rule.guard === 'positiveMomentum' ? ` and the last ${rule.fast} days gained` : '';
  const main = rule.rule === 'hold' ? `Buy ${name} once and hold it.` : rule.rule === 'dip' ? `Buy ${name} after a fall of ${DIP_PCT}% in ${DIP_SESSIONS} days. Sell when it is back at its ${rule.fast}-day average.`
    : `Hold ${name} while ${rule.rule === 'trend' ? `its ${rule.fast}-day average is above its ${rule.slow}-day average` : `it has gained over the last ${rule.fast} days`}${guard}. Wait in cash at other times.`;
  return exits.length ? `${main} Sell ${exits.join(', or ')}.` : main;
}
export interface RunMark { index: number; kind: 'buy' | 'sell'; price: number }
export interface RunPicture { dates: string[]; rule: number[]; hold: number[]; price: number[]; marks: RunMark[]; worstRule: number; worstHold: number }
const day = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);
/** The deepest fall from an earlier high, as a negative percent. */
export function worstFall(levels: number[]): number { let top = -Infinity, worst = 0; for (const level of levels) { top = Math.max(top, level); worst = Math.min(worst, (level / top - 1) * 100); } return worst; }
/** The lines and the trades of a run on one stock. `bars` are the source bars that the run used. */
export function runPicture(result: SimulationResult, bars: DailyBar[]): RunPicture {
  const at = new Map(result.curve.map((point, index) => [point.time, index])), closes = new Map(bars.map((bar) => [bar.time, bar.close]));
  const marks = [...result.trades.flatMap((trade) => [{ time: trade.entryTime, kind: 'buy' as const, price: trade.entryPrice }, { time: trade.exitTime, kind: 'sell' as const, price: trade.exitPrice }]), ...(result.openEntries || []).map((entry) => ({ time: entry.entryTime, kind: 'buy' as const, price: entry.entryPrice }))]
    .filter((mark) => at.has(mark.time)).map(({ time, ...mark }) => ({ index: at.get(time)!, ...mark })).sort((a, b) => a.index - b.index);
  return { dates: result.curve.map((point) => day(point.time)), rule: result.curve.map((point) => (point.equity / result.initialCapital - 1) * 100), hold: result.curve.map((point) => (point.benchmark / result.initialCapital - 1) * 100), price: result.curve.map((point) => closes.get(point.time)!), marks,
    worstRule: worstFall([result.initialCapital, ...result.curve.map((point) => point.equity)]), worstHold: worstFall([result.initialCapital, ...result.curve.map((point) => point.benchmark)]) };
}
/** One replayed day: what the rule could know before the open, what it did, and how it stood at the close. */
export function replayDay(picture: RunPicture, bars: DailyBar[], rule: DeskRule['rule'], index: number) {
  const date=picture.dates[index], midnight=Date.parse(date)/1000;
  let low=0, high=bars.length;
  while(low<high){
    const middle=(low+high)>>>1;
    if(bars[middle].time<midnight)low=middle+1;else high=middle;
  }
  const at=low;
  if(!date||!bars[at]||day(bars[at].time)!==date)throw Error('This replay has no matching source session.');
  const mean=(period:number)=>at<period?undefined:bars.slice(at-period,at).reduce((sum,bar)=>sum+bar.close,0)/period;
  const done = picture.marks.filter((mark) => mark.index <= index), today = done.filter((mark) => mark.index === index), bought = done.filter((mark) => mark.kind === 'buy').length, sold = done.length - bought, last = bars[at-1]?.close, back = (days: number) => bars[at-1-days]?.close;
  const before = rule.rule === 'hold' || last === undefined ? [] : rule.rule === 'trend' ? [{ label: `${rule.fast}-day average`, value: mean(rule.fast) }, { label: `${rule.slow}-day average`, value: mean(rule.slow) }]
    : rule.rule === 'dip' ? [{ label: 'Close before', value: last }, { label: `${DIP_SESSIONS} days earlier`, value: back(DIP_SESSIONS) }, { label: `${rule.fast}-day average`, value: mean(rule.fast) }] : [{ label: 'Close before', value: last }, { label: `${rule.fast} days earlier`, value: back(rule.fast) }];
  return { date, holding: bought > sold, today, rule: picture.rule[index], hold: picture.hold[index], price: picture.price[index], before, trades: done.length };
}
