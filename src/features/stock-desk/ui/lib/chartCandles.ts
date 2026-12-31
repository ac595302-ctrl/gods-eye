import type { UTCTimestamp } from 'lightweight-charts';
import { readPriceBars, type PriceBar } from '../../shared/candleEvidence';
import { priceCalendar, type PriceEvidence } from '../../shared/priceComparison';
import { isTradingDay, onOrBeforeTradingDay } from '../../shared/marketCalendar';
import type { CandleData } from './api';

export function chartData(raw:CandleData,from:number,to:number) {
  const check=readPriceBars({...raw,requestedFrom:from,requestedTo:to});
  return {...check,rows:check.rows as Array<PriceBar & {time:UTCTimestamp}>};
}

export function normalizedCandles(raw: CandleData) {
  return readPriceBars(raw).rows as Array<PriceBar & {time: UTCTimestamp}>;
}

/** Descriptive plots may show the remaining valid bars. Calculations cannot
 * bridge a known hole or count one local session twice. Check the specific
 * exchange calendar only when the source identifies a supported instrument. */
export function measurementIssue(rows: readonly {time: number}[], evidence: PriceEvidence, daily: boolean, instrumentType?: string) {
  if (evidence.rejected || evidence.conflicts) return 'Incomplete price history';
  if (!daily) return;
  const day = priceCalendar(evidence.zone);
  const us = !evidence.inferredZone && evidence.zone === 'America/New_York' &&
    (instrumentType === 'EQUITY' || instrumentType === 'ETF');
  let previous = '';
  for (const row of rows) {
    const date = day(row.time);
    if (previous && date <= previous) return 'Repeated local date';
    if (us) {
      if (!isTradingDay(date)) return 'Unrecognized trading date';
      if (previous) {
        const yesterday = new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
        if (onOrBeforeTradingDay(yesterday) !== previous) return 'Missing trading session';
      }
    }
    previous = date;
  }
}
