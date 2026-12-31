/** Chart indicators and technical conditions (Stock Desk, 20 Dec 2026), computed from the candles a source published.
 * Each result has one entry per input bar: a number, or null while there is not enough history. No value uses a later
 * bar, and a bar without a close stays a gap: a window that holds it has no value, and a running average starts again
 * after it. The chart (client) and the technical market rules (server) use the same code. */
export type Maybe = number | null;
export interface IndicatorBar { time: number; open?: number; high: number; low: number; close: number; volume?: number | null }

const known = (value: Maybe | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
const whole = (period: number) => Math.max(1, Math.floor(period));

/** Simple average of the last `period` values. */
export function simpleAverage(values: readonly Maybe[], period: number): Maybe[] {
  const size = whole(period), out: Maybe[] = [];
  let sum = 0, count = 0;
  values.forEach((value, index) => {
    if (known(value)) { sum += value; count += 1; }
    const leaving = index >= size ? values[index - size] : null;
    if (known(leaving)) { sum -= leaving; count -= 1; }
    out.push(count === size ? sum / size : null);
  });
  return out;
}

/** Exponential average: the first value is the simple average of the first `period` values, then each new value has the
 * weight 2 / (period + 1). */
export function exponentialAverage(values: readonly Maybe[], period: number): Maybe[] {
  const size = whole(period), weight = 2 / (size + 1), out: Maybe[] = [];
  let seed: number[] = [], last: Maybe = null;
  for (const value of values) {
    if (!known(value)) { seed = []; last = null; out.push(null); continue; }
    if (last !== null) last = value * weight + last * (1 - weight);
    else { seed.push(value); if (seed.length === size) last = seed.reduce((sum, item) => sum + item, 0) / size; }
    out.push(last);
  }
  return out;
}

/** Bollinger bands: the simple average, and `width` standard deviations (of the same window, as a population) each side. */
export function bollingerBands(values: readonly Maybe[], period = 20, width = 2): { middle: Maybe[]; upper: Maybe[]; lower: Maybe[] } {
  const size = whole(period), middle = simpleAverage(values, size), upper: Maybe[] = [], lower: Maybe[] = [];
  middle.forEach((mean, index) => {
    if (mean === null) { upper.push(null); lower.push(null); return; }
    let squares = 0;
    for (let at = index - size + 1; at <= index; at += 1) squares += ((values[at] as number) - mean) ** 2;
    const spread = Math.sqrt(squares / size) * width;
    upper.push(mean + spread); lower.push(mean - spread);
  });
  return { middle, upper, lower };
}

/** Relative strength index with Wilder's smoothing: the first value needs `period` changes. Only rises give 100, only
 * falls give 0, and a price that did not move at all gives 50. */
export function relativeStrength(values: readonly Maybe[], period = 14): Maybe[] {
  const size = whole(period), out: Maybe[] = [];
  let previous: Maybe = null, changes = 0, gain = 0, loss = 0;
  for (const value of values) {
    if (!known(value)) { previous = null; changes = 0; gain = 0; loss = 0; out.push(null); continue; }
    if (previous === null) { previous = value; out.push(null); continue; }
    const change = value - previous, up = Math.max(0, change), down = Math.max(0, -change);
    previous = value; changes += 1;
    if (changes <= size) { gain += up / size; loss += down / size; }
    else { gain = (gain * (size - 1) + up) / size; loss = (loss * (size - 1) + down) / size; }
    out.push(changes < size ? null : loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  }
  return out;
}

/** MACD: the fast exponential average less the slow one, its own exponential average (the signal) and their difference. */
export function macd(values: readonly Maybe[], fast = 12, slow = 26, signal = 9): { line: Maybe[]; signal: Maybe[]; histogram: Maybe[] } {
  const quick = exponentialAverage(values, fast), long = exponentialAverage(values, slow);
  const line = quick.map((value, index) => value === null || long[index] === null ? null : value - long[index]!);
  const average = exponentialAverage(line, signal);
  return { line, signal: average, histogram: line.map((value, index) => value === null || average[index] === null ? null : value - average[index]!) };
}

const newYorkDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
/** The New York calendar day of a bar, as YYYY-MM-DD. */
export const sessionDay = (seconds: number) => newYorkDay.format(new Date(seconds * 1000));

/** Volume-weighted average price from the start of each session. A source that published no volume gives no value: a
 * volume is never assumed. */
export function volumeWeightedPrice(bars: readonly IndicatorBar[], dayOf: (seconds: number) => string = sessionDay): Maybe[] {
  let day = '', money = 0, volume = 0;
  return bars.map((bar) => {
    const at = dayOf(bar.time);
    if (at !== day) { day = at; money = 0; volume = 0; }
    if (known(bar.volume) && bar.volume > 0 && [bar.high, bar.low, bar.close].every(Number.isFinite)) { money += (bar.high + bar.low + bar.close) / 3 * bar.volume; volume += bar.volume; }
    return volume > 0 ? money / volume : null;
  });
}

/** The last known value of a series. */
export const lastKnown = (values: readonly Maybe[]): Maybe => { for (let index = values.length - 1; index >= 0; index -= 1) if (values[index] !== null) return values[index]; return null; };

/** A condition on completed daily bars: the relative strength index reaches a level, a short average crosses a long one,
 * or the price makes a new 52-week high or low. */
export type TechnicalCondition =
  | { signal: 'rsi'; period: number; comparator: 'above' | 'below'; value: number }
  | { signal: 'cross'; fast: number; slow: number; comparator: 'above' | 'below' }
  | { signal: 'extreme'; comparator: 'above' | 'below' };
export interface TechnicalEvent { index: number; time: number; value: number; reference: number }
export interface TechnicalReading { value: number; reference: number; time: number }

const YEAR = 365 * 86_400;
/** How many calendar days of daily bars a condition needs, with room for holidays and for a running average to settle. */
export function technicalLookbackDays(condition: TechnicalCondition) {
  return condition.signal === 'extreme' ? 430 : Math.ceil((condition.signal === 'cross' ? condition.slow : condition.period * 8) * 1.5) + 40;
}

/** Each bar where the condition starts to hold (it did not hold on the bar before), oldest first, and the latest bar's
 * own reading. Every value uses only that bar and earlier ones. */
export function technicalEvents(condition: TechnicalCondition, bars: readonly IndicatorBar[]): { events: TechnicalEvent[]; latest: TechnicalReading | null } {
  const up = condition.comparator === 'above';
  let series: Array<{ value: number; reference: number; holds: boolean } | null>;
  if (condition.signal === 'rsi') {
    series = relativeStrength(bars.map((bar) => bar.close), condition.period).map((value) => value === null ? null : { value, reference: condition.value, holds: up ? value >= condition.value : value <= condition.value });
  } else if (condition.signal === 'cross') {
    const closes = bars.map((bar) => bar.close), fast = simpleAverage(closes, condition.fast), slow = simpleAverage(closes, condition.slow);
    series = fast.map((value, index) => value === null || slow[index] === null ? null : { value, reference: slow[index]!, holds: up ? value > slow[index]! : value < slow[index]! });
  } else {
    let start = 0;
    series = bars.map((bar, index) => {
      while (bars[start].time < bar.time - YEAR) start += 1;
      // Without a year of earlier bars, no bar can be called a 52-week high or low (a week of slack for holidays).
      if (bars[0].time > bar.time - YEAR + 7 * 86_400 || start >= index) return null;
      let reference = up ? -Infinity : Infinity;
      for (let at = start; at < index; at += 1) reference = up ? Math.max(reference, bars[at].high) : Math.min(reference, bars[at].low);
      const value = up ? bar.high : bar.low;
      return { value, reference, holds: up ? value > reference : value < reference };
    });
  }
  const events = series.flatMap((item, index) => {
    const before = index ? series[index - 1] : null;
    return item?.holds && before && !before.holds ? [{ index, time: bars[index].time, value: item.value, reference: item.reference }] : [];
  });
  const last = series[series.length - 1];
  return { events, latest: last ? { value: last.value, reference: last.reference, time: bars[bars.length - 1].time } : null };
}

// Published equity exceptions, Nasdaq and NYSE holiday schedules 2026–29.
// For unlisted early closes use the regular cutoff so they are never called final early.
const shortDays = new Set(['2026-11-27','2026-12-24','2027-11-26','2028-07-03','2028-11-24',
  '2029-07-03','2029-11-23','2029-12-24']);
const easternHour = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',hour12:false});
/** Session completion for US exchange days and USD crypto trades. */
export function sessionClose(seconds: number, symbol: string): number {
  if (/-USD$/.test(symbol)) return (Math.floor(seconds / 86_400) + 1) * 86_400;
  const day = sessionDay(seconds), hour = shortDays.has(day) ? 13 : 16;
  const at = Date.parse(day+'T00:00:00Z') / 1000 + (hour + 4)*3600;
  return Number(easternHour.format(at * 1000))===hour ? at : at + 3600;
}
/** Daily bars whose session has closed. Today's unfinished bar is never tested. */
export const completedSessions = <T extends { time: number }>(bars: readonly T[], symbol: string, now = Date.now()): T[] => bars.filter((bar) => (bar.time+2*86400)*1000 <= now || sessionClose(bar.time, symbol) * 1000 <= now);

export { rebasedSeries } from './priceComparison';
