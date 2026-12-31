import type { ReactNode } from 'react';
import { sessionDay } from '../../../shared/chartIndicators';
import type { Quote } from '../../lib/api';
import type { DailyClose } from '../../lib/dailyCloses';
import { priceText } from '../../lib/marketNumbers';
import { formatQuoteMove, getQuoteDisplayStatus, quoteSessionLabel } from '../../lib/quoteStatus';
import AssetIdentity from '../AssetIdentity';

const monthDay = (seconds: number) => new Date(`${sessionDay(seconds)}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
/** The price to show and where it is from: the quote, else the last daily close with its day, else nothing. */
export function shownPrice(symbol: string, quote: Quote | undefined, closes: readonly DailyClose[] | undefined, pending = false): { price: string; move: ReturnType<typeof formatQuoteMove>; place: string } {
  const status = getQuoteDisplayStatus(quote, Date.now(), { pending, symbol }), last = closes?.[closes.length - 1], before = closes?.[closes.length - 2];
  if (quote && Number.isFinite(quote.c) && quote.c > 0 && status.quality !== 'unavailable') {
    const at = status.marketTimestamp ? new Date(status.marketTimestamp).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) : '';
    const session = quoteSessionLabel(quote.marketState);
    return { price: priceText(quote.c), move: formatQuoteMove(quote.dp), place: status.quality === 'final' ? 'at the close' : status.quality === 'stale' ? `last price${at ? ` at ${at} in New York` : ''}` : session && session !== 'Regular session' && session !== '24-hour market' ? `${session.toLowerCase()}, real-time` : 'real-time' };
  }
  if (last) return { price: priceText(last.close), move: formatQuoteMove(before?.close ? (last.close / before.close - 1) * 100 : null), place: `close of ${monthDay(last.time)}` };
  return { price: '—', move: formatQuoteMove(null), place: pending ? 'Reading the price' : 'No price from a free source' };
}

/** Who this is and what it costs: the instrument's mark, its name, the price and the day's move. */
export function InstrumentHead({ symbol, name, website, logo, quote, closes, pending, level = 2, children }: { symbol: string; name?: string; website?: string; logo?: string; quote?: Quote; closes?: readonly DailyClose[]; pending?: boolean; level?: 1 | 2; children?: ReactNode }) {
  const Title = level === 1 ? 'h1' : 'h2', { price, move, place } = shownPrice(symbol, quote, closes, pending), title = name || quote?.name;
  return <header className="desk-head">
    <AssetIdentity symbol={symbol} website={website} logo={logo} />
    <div className="desk-head-name"><Title>{symbol}</Title>{title && title !== symbol && <p>{title}</p>}{children}</div>
    <div className="desk-head-price"><strong>{price}</strong>{move.value !== null && <span className={`desk-${move.tone}`}>{formatQuoteMove(move.value).label}</span>}<small>{place}</small></div>
  </header>;
}
