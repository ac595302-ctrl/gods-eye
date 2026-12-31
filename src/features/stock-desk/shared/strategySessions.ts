import { sessionClose, sessionDay } from './chartIndicators';
import { isTradingDay } from './marketCalendar';

export interface StrategyCalendarMeta {
  symbol?: string;
  currency?: string;
  instrumentType?: string;
  exchangeTimezone?: string;
  resolution?: string;
}
export type StrategyWindow = { from: string; to: string };
const DAY = 86_400_000;
const dayStamp = (value: string) => {
  const at = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== value)
    throw Error('Use exact dates for strategy history.');
  return at;
};

/** Equal observed dates across assets cannot prove a close-to-next-open fill.
 * Check the exchange schedule independently, including the warm-up and both
 * ends of the requested period. Daily row times are seconds, now is ms. */
export function requireStrategySessions(
  rows: readonly { time: number }[],
  meta: StrategyCalendarMeta,
  symbol: string,
  now: number,
  window?: StrategyWindow,
): void {
  if (!symbol || meta.symbol !== symbol || meta.resolution !== 'D' || /-USD$/.test(symbol) ||
      meta.currency !== 'USD' || meta.exchangeTimezone !== 'America/New_York' ||
      !['EQUITY', 'ETF'].includes(meta.instrumentType || ''))
    throw Error('A matching US equity or ETF and its daily USD trading calendar are required.');
  if (!Number.isFinite(now) || now <= 0 || now > 253402300799999 || !Array.isArray(rows) ||
      rows.length === 0 || rows.length > 5000)
    throw Error('The strategy requires a bounded series of completed daily sessions.');
  const observed = rows.map(row => {
    if (!Number.isSafeInteger(row?.time) || row.time <= 0 || row.time > now / 1000 ||
        sessionClose(row.time, symbol) * 1000 > now)
      throw Error('A daily session has not completed.');
    const local = sessionDay(row.time);
    // Simulations, diagnostics and replay use the UTC date of each stored bar.
    if (local !== new Date(row.time * 1000).toISOString().slice(0,10))
      throw Error('The daily bars do not resolve to the same trading date.');
    return local;
  });
  const start = dayStamp(window?.from ?? observed[0]);
  const end = window ? dayStamp(window.to) : dayStamp(observed[observed.length - 1]) + DAY;
  if (start >= end || end - start > 12 * 366 * DAY || end > dayStamp(sessionDay(now / 1000)) + DAY)
    throw Error('Choose a bounded period of completed trading sessions.');
  let index = 0;
  for (let at = start; at < end; at += DAY) {
    const day = new Date(at).toISOString().slice(0,10);
    if (!isTradingDay(day)) continue;
    if (observed[index++] !== day)
      throw Error('Missing, repeated or out-of-order trading session for ' + symbol + ' on ' + day + '.');
  }
  if (observed.length !== index) throw Error('Unexpected strategy session outside the requested calendar.');
}
