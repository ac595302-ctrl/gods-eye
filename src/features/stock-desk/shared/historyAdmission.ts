import type { MarketBars, MarketBarsRequest, MarketHistory, MarketHistoryRequest } from '../contracts/researchHistory';
import { marketHistorySchema } from '../contracts/researchHistory';
import { priceCalendar } from './priceComparison';
import { isTradingDay } from './marketCalendar';
import { sessionClose } from './chartIndicators';

const DAY = 86_400_000;
type Period = MarketHistoryRequest & Pick<MarketHistory,'sessionBasis'|'exchangeTimezone'>;

function utcDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const ms = Date.parse(day);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? ms : NaN;
}

/** A daily provider timestamp can mark the open. Only the supported NY
 * equity calendar can qualify a close while its local day is still in progress. */
export function pricePeriods(scope: Period, cutoff: number) {
  const ny = scope.sessionBasis === 'ny_equity';
  if (!Number.isFinite(cutoff) || cutoff <= 0 || ny && scope.exchangeTimezone !== 'America/New_York') {
    throw Error('Cannot establish the exchange clock for this series.');
  }
  const day = priceCalendar(scope.exchangeTimezone || 'UTC');
  const through = day(cutoff / 1000);
  const throughMs = utcDay(through);
  const closed = (date: string) => {
    const ms = utcDay(date);
    if (!Number.isFinite(ms) || date < scope.from || date >= scope.to) return false;
    if (scope.interval === '1wk') return throughMs - ms >= 7 * DAY;
    if (ny && !isTradingDay(date)) return false;
    return date < through || (ny && date === through &&
      sessionClose((ms + DAY / 2) / 1000, scope.symbol) * 1000 <= cutoff);
  };
  return { day, closed };
}

function cutoffAt(capturedAt: number, until: number) {
  if (!Number.isFinite(capturedAt) || !Number.isFinite(new Date(capturedAt).getTime()) ||
      capturedAt <= 0 || capturedAt > Date.now() + 60_000) throw Error('Invalid observation time.');
  return Math.min(capturedAt, until);
}

function scopeMatches(value: MarketHistoryRequest, request: MarketHistoryRequest) {
  return value.symbol === request.symbol && value.interval === request.interval &&
    value.from === request.from && value.to === request.to;
}

/** Shared by restored charts and live research. Input may come from a
 * different history provider than the one that normally builds this response. */
export function checkedHistory(history: MarketHistory, request: MarketHistoryRequest, until = Infinity) {
  const data = marketHistorySchema.parse(history);
  if (!scopeMatches(data, request) || !data.source.trim() || !data.currency.trim()) throw Error('History scope changed.');
  const cutoff = cutoffAt(data.capturedAt, until);
  const {day, closed} = pricePeriods(data, cutoff);
  const dates: string[] = [];
  for (const point of data.points) {
    const date = day(point.time);
    if (point.time * 1000 >= cutoff || !closed(date) || (dates.length && date <= dates[dates.length - 1])) {
      throw Error('History contains a repeated, incomplete or out-of-range observation.');
    }
    dates.push(date);
  }
  return { data, dates };
}

const decimal = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
function numberOf(field:string, allowZero = false) {
  if (field.length > 40 || !decimal.test(field)) throw Error('Invalid number in price table.');
  const value = Number(field);
  if (!Number.isFinite(value) || (allowZero ? value < 0 : value <= 0)) throw Error('Invalid value in price table.');
  return value;
}

/** Check the exact serialized data before using it as evidence or making a
 * program table. No permissive CSV parser, inference or provider substitution. */
export function checkedBars(bars: MarketBars, request: MarketBarsRequest, until = Infinity) {
  const wide = request.fields !== 'close', volume = request.fields === 'ohlcv';
  const columns = ['date', ...(wide ? ['open','high','low'] : []), 'close', ...(volume ? ['volume'] : [])];
  if (!scopeMatches(bars,request) || bars.fields !== request.fields ||
      !['local_day','ny_equity'].includes(bars.sessionBasis) || !['provider_close','unadjusted_close'].includes(bars.basis) ||
      ![bars.source,bars.currency,bars.exchangeTimezone].every(v => typeof v === 'string' && v.trim() && v.length <= 200) ||
      bars.exchangeTimezone.length > 80 || bars.currency.length > 12 || typeof bars.note !== 'string' || bars.note.length > 600 ||
      !Array.isArray(bars.columns) || bars.columns.length !== columns.length ||
      columns.some((name, i) => bars.columns[i] !== name) ||
      !Number.isSafeInteger(bars.count) || bars.count < 1 || bars.count > 5000 ||
      !Number.isSafeInteger(bars.missing) || bars.missing < 0 || bars.missing + bars.count > 5000 ||
      typeof bars.rows !== 'string' || bars.rows.length > 1_200_000 ||
      !Array.isArray(bars.splits) || bars.splits.length > 256) throw Error('Invalid price table or provenance.');
  const cutoff = cutoffAt(bars.capturedAt,until);
  const {closed,day} = pricePeriods(bars,cutoff);
  const lines = bars.rows.split('\n',5001);
  if (lines.length !== bars.count) throw Error('Incomplete price table.');
  let previous = '';
  for (const [index,line] of lines.entries()) {
    if (line.length > 216) throw Error('Invalid price row.');
    const [date,...cells] = line.split(',');
    if (cells.length + 1 !== columns.length || date <= previous || !closed(date) ||
        (!index && bars.first !== date) || (index === lines.length - 1 && bars.last !== date)) {
      throw Error('Missing, repeated or incomplete session in price table.');
    }
    previous = date;
    if (volume) {
      const amount = cells.pop()!;
      if (amount !== '') numberOf(amount,true);
    }
    const [open,high,low,close] = cells.map(value => numberOf(value));
    if (wide && (high < Math.max(open,close) || low > Math.min(open,close))) throw Error('Invalid price range.');
  }
  const splitDates = new Set<string>();
  const lastPossible = day(cutoff/1000);
  for (const split of bars.splits) {
    if (!split || typeof split.date !== 'string' || !Number.isFinite(utcDay(split.date)) ||
        split.date < request.from || split.date >= request.to || split.date > lastPossible || splitDates.has(split.date) ||
        typeof split.ratio !== 'string' || split.ratio.length > 81) throw Error('Invalid split history.');
    const ratio = split.ratio.split(':');
    if (ratio.length !== 2) throw Error('Invalid split ratio.');
    ratio.forEach(value => numberOf(value));
    splitDates.add(split.date);
  }
  return lines;
}
