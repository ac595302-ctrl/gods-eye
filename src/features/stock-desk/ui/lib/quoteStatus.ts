/** Quotes are real-time or absent (owner, 24 Nov 2026). Stale means the last real-time retrieval is too old. */
export type QuoteSourceQuality = 'live' | 'final' | 'stale' | 'unavailable';

export type QuoteStatusInput = {
  provider?: string;
  source?: string;
  sourceQuality?: QuoteSourceQuality;
  stale?: boolean;
  marketTimestamp?: number;
  receivedAt?: number;
  marketState?: string;
  attribution?: string;
  caveat?: string;
} | null | undefined;

export type QuoteDisplayStatus = {
  quality: QuoteSourceQuality;
  label: 'Real-time' | 'Close' | 'Stale' | 'Unavailable' | 'Loading';
  provider: string;
  detail: string;
  marketTimestamp?: number;
  receivedAt?: number;
  session?: string;
};

// Three missed one-minute refreshes age a retained snapshot. Provider delay,
// an old market-session timestamp, and retrieval freshness are separate facts.
/** Mirrors the server: US stocks/ETFs (exchange last sale) and crypto pairs (exchange ticker) have free real-time
 * sources. Indexes, futures, FX and yields do not; their official daily values are in the macro cards. */
export function hasRealtimeQuote(symbol:string){
  const value=String(symbol||'').trim().toUpperCase();
  return /^[A-Z]{1,5}(?:\.[A-Z]{1,2})?$/.test(value)||/^[A-Z0-9]{2,10}-USD$/.test(value);
}
export const NO_REALTIME_SOURCE_DETAIL='No free real-time source exists for this symbol. Its official daily value, where published, is in the macro cards.';
import { QUOTE_RETRIEVAL_FRESHNESS_MS, usMarketMayHaveTraded, sessionReopened } from '../../shared/quoteTiming';
export { QUOTE_RETRIEVAL_FRESHNESS_MS, usMarketMayHaveTraded };
/** A retained quote is stale once it is three minutes old without a fresh read, except a closing value while the market
 * stays shut: the session's final value is still the latest one until trading could have resumed. */
export function ageRetainedQuote<T extends NonNullable<QuoteStatusInput>>(quote:T,now=Date.now()):T{
  if(quote.stale||quote.sourceQuality==='unavailable'||!Number.isFinite(quote.receivedAt))return quote;
  const receipt=quote.receivedAt as number;
  if(receipt>now || (quote.sourceQuality==='final' && sessionReopened(receipt,now)))return {...quote,stale:true};
  if(now-receipt<=QUOTE_RETRIEVAL_FRESHNESS_MS)return quote;
  if(quote.sourceQuality==='final'&&!usMarketMayHaveTraded(quote.receivedAt as number,now))return quote;
  return {...quote,stale:true};
}
export function quoteSessionLabel(state?:string){
  return ({CLOSED:'Market closed',PRE:'Pre-market',PREPRE:'Pre-market',POST:'After-hours',POSTPOST:'After-hours',REGULAR:'Regular session',CONTINUOUS:'24-hour market'} as Record<string,string>)[String(state||'').toUpperCase()];
}

export type QuoteMoveTone = 'up' | 'down' | 'neutral';

export type QuoteMoveDisplay = {
  label: string;
  tone: QuoteMoveTone;
  value: number | null;
};

export const QUOTE_MOVE_TONE_CLASS: Record<QuoteMoveTone, string> = {
  up: 'text-emerald-300',
  down: 'text-rose-300',
  neutral: 'text-slate-400',
};

export function formatQuoteMove(
  dp: number | null | undefined,
  options?: { signed?: boolean; digits?: number },
): QuoteMoveDisplay {
  if (!Number.isFinite(dp)) {
    return { label: '—', tone: 'neutral', value: null };
  }

  const numeric = dp as number;
  const digits = options?.digits ?? 2;
  const signed = options?.signed ?? true;
  const prefix = signed && numeric > 0 ? '+' : '';
  return {
    label: `${prefix}${numeric.toFixed(digits)}%`,
    tone: numeric > 0 ? 'up' : numeric < 0 ? 'down' : 'neutral',
    value: numeric,
  };
}

export function getQuoteDisplayStatus(quote: QuoteStatusInput,now=Date.now(),options:{pending?:boolean;symbol?:string}={}): QuoteDisplayStatus {
  if (!quote && options.symbol && !hasRealtimeQuote(options.symbol)) {
    return { quality: 'unavailable', label: 'Unavailable', provider: 'No free real-time source', detail: NO_REALTIME_SOURCE_DETAIL };
  }
  // Before the first answer arrives a quote is pending, not unavailable: saying "No quote source" while the request
  // is still running was a false state (seen natively on 23 Nov while sources answered in 15 s).
  if (!quote && options.pending) {
    return {
      quality: 'unavailable',
      label: 'Loading',
      provider: 'Asking quote sources',
      detail: 'No quote has arrived yet. Unavailable is shown only when every source has answered without one.',
    };
  }
  if (!quote) {
    return {
      quality: 'unavailable',
      label: 'Unavailable',
      provider: 'No quote source',
      detail: 'No current quote source returned data.',
    };
  }

  quote=ageRetainedQuote(quote,now);
  const session=quoteSessionLabel(quote.marketState);
  const quality: QuoteSourceQuality = quote.stale ? 'stale' : quote.sourceQuality === 'live' || quote.sourceQuality === 'final' ? quote.sourceQuality : 'unavailable';
  const provider = quote.attribution || quote.source || quote.provider || 'Market data source';

  if (quality === 'live') {
    return {
      quality,
      label: 'Real-time',
      session,
      provider,
      detail: quote.caveat || 'Current quote from a real-time source.',
      marketTimestamp: quote.marketTimestamp,
      receivedAt: quote.receivedAt,
    };
  }

  if (quality === 'final') {
    return {
      quality,
      label: 'Close',
      session,
      provider,
      detail: quote.caveat || 'The market is closed: the last session’s final values.',
      marketTimestamp: quote.marketTimestamp,
      receivedAt: quote.receivedAt,
    };
  }

  if (quality === 'stale') {
    return {
      quality,
      label: 'Stale',
      session,
      provider,
      detail: (quote.receivedAt && now-quote.receivedAt>QUOTE_RETRIEVAL_FRESHNESS_MS
        ? 'The last retrieval is more than three minutes old. '
        : 'A current price could not be confirmed. ') + 'Showing the last observation.',
      marketTimestamp: quote.marketTimestamp,
      receivedAt: quote.receivedAt,
    };
  }

  return {
    quality: 'unavailable',
    label: 'Unavailable',
    provider,
    detail: quote.caveat || 'No current quote source returned usable data.',
    marketTimestamp: quote.marketTimestamp,
    receivedAt: quote.receivedAt,
  };
}
