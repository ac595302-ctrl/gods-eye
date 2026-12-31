import { paperActivity, paperWindowChange, type LiveQuote } from '../../shared/paperLedger';
import { currentTrade, plausibleClose, marketClock } from '../../shared/quoteTiming';
import { getQuoteDisplayStatus } from './quoteStatus';
import type { Quote } from './api';

type Position = { symbol: string; quantity: number; averageCost?: number };
export type MarkedPosition = Position & { quote?: Quote; value: number | null; day: number | null; unrealized?: number; weight: number | null };
export type PaperActivity = ReturnType<typeof paperActivity>;
export const MAX_CLOSED_MARKS = 50;

/** A mark must be qualified by the symbol, currency, session, receipt and
 * provider observation. Legacy seconds are not interchangeable with ms. */
export function usableMark(symbol: string, quote: Quote | undefined, now: number): quote is Quote {
  if (!quote || quote.symbol !== symbol || quote.currency !== 'USD' ||
      !Number.isFinite(quote.c) || quote.c <= 0 || !Number.isSafeInteger(quote.receivedAt) || quote.receivedAt! <= 0 ||
      !Number.isSafeInteger(quote.marketTimestamp) || quote.marketTimestamp! > quote.receivedAt! || quote.receivedAt! > now) return false;
  const quality = getQuoteDisplayStatus(quote, now).quality;
  if (quality === 'live') return currentTrade(quote.marketTimestamp, now, quote.session);
  return quality === 'final' && ['pre', 'post', 'closed'].includes(quote.session || '') &&
    plausibleClose(quote.marketTimestamp, now, quote.session);
}

/** Orders require an exchange observation from a current, freshly read
 * regular or continuous session. Kept launch previews cannot execute. */
export function executionPrice(symbol: string, quote?: Quote, now = Date.now()): LiveQuote | undefined {
  if (!usableMark(symbol, quote, now) || quote.sourceQuality !== 'live' ||
      now - quote.receivedAt! > 30_000 || !quote.source) return;
  return { price: quote.c, live: true, at: now, receivedAt: quote.receivedAt,
    source: quote.source, marketTimestamp: quote.marketTimestamp,
    ...(Number.isFinite(quote.pc) && quote.pc! > 0 ? { basis: quote.pc } : {}) };
}

/** Keep marked subtotals separate. Only complete values can produce weights,
 * portfolio risk, a full valuation or a complete return. */
export function markPortfolio(positions: Position[], quotes: Record<string, Quote>, paper?: PaperActivity, now = Date.now()) {
  const pending = new Set<string>(), missingDay = new Set<string>(), dates = new Set<number>();
  const open = new Set(positions.map(row => row.symbol));
  let marked = 0, changes = 0, equity = false, rolling = false;
  function daily(symbol: string, quantity: number, quote?: Quote) {
    if (!quote) { missingDay.add(symbol); return null; }
    const continuous = quote.session === 'continuous';
    if (continuous) rolling = true;
    else { equity = true; dates.add(marketClock(quote.marketTimestamp!).day); }
    const basis = quote.pc, price = quote.c;
    let value: number | undefined;
    if (paper) {
      const fills = paper.bySymbol.get(symbol) || [];
      if (Number.isFinite(basis) && basis! > 0 && !fills.some(trade =>
          (trade.fill!.marketTimestamp ?? trade.fill!.at) > quote.marketTimestamp!)) {
        value = paperWindowChange(fills, { price, basis: basis!, continuous, at: quote.marketTimestamp! });
      }
    } else if (Number.isFinite(quote.d)) value = quote.d! * quantity;
    else if (Number.isFinite(basis) && basis! > 0) value = (price - basis!) * quantity;
    if (!Number.isFinite(value)) { missingDay.add(symbol); return null; }
    changes += value!;
    return value!;
  }
  const rows: MarkedPosition[] = positions.map(position => {
    const {symbol, quantity, averageCost} = position;
    const raw = quotes[symbol];
    const quote = usableMark(symbol, raw, now) && Number.isFinite(raw.c * quantity) ? raw : undefined;
    const value = quote ? quote.c * quantity : null;
    if (value == null) pending.add(symbol); else marked += value;
    return { ...position, quote, value, day: daily(symbol, quantity, quote), weight: null,
      ...(quote && averageCost ? { unrealized: (quote.c - averageCost) * quantity } : {}) };
  });
  const closedToday = paper?.needed.filter(symbol => !open.has(symbol)) || [];
  for (const [index, symbol] of closedToday.entries()) {
    const quote = quotes[symbol];
    daily(symbol, 0, index < MAX_CLOSED_MARKS && usableMark(symbol, quote, now) ? quote : undefined);
  }
  const total = pending.size ? null : marked;
  if (total) for (const row of rows) row.weight = row.value! / total;
  rows.sort((a,b) => (b.value ?? -1) - (a.value ?? -1));
  const mixed = dates.size > 1 || (equity && rolling);
  return { rows, marked, total, unpriced: [...pending], closedToday, missingDay: [...missingDay],
    dayChange: missingDay.size || mixed || !(rows.length + closedToday.length) ? null : changes,
    mixed, rolling, sessionDay: dates.size === 1 ? [...dates][0] : null };
}
