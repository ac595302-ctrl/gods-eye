import { createOwnedReadCache } from '../alternative-data/ownedReadCache';
import { ReadSlots } from './readSlots';
import { currentTrade, plausibleClose, sessionReopened } from '../../shared/quoteTiming';
import YahooFinance from 'yahoo-finance2';
import { CRYPTO_SYMBOL, EQUITY_SYMBOL, defaultFetchJson, fetchCoinbase, fetchLastSale, resetExchangeGate, type FetchJson, type QuoteSession, type RealtimeQuote } from './realtimeSources';

/** Quotes are real-time, or the closed market's final session values, or absent (owner, 24 Nov 2026: "no delayed
 * quotes", "no paid data"). Stale and unavailable are client-side states; the server never returns a delayed price. */
export type AlcoQuoteSourceQuality = 'live' | 'final' | 'stale' | 'unavailable';

export type AlcoQuotePayload = RealtimeQuote & {
  sourceQuality: 'live' | 'final';
  stale: false;
  receivedAt: number;
  marketState?: 'REGULAR' | 'PRE' | 'POST' | 'CLOSED' | 'CONTINUOUS';
};

const MAX_BATCH_SIZE = 32;
const BATCH_CONCURRENCY = 4;
const slots = new ReadSlots(BATCH_CONCURRENCY);
const MARKET_STATE: Record<QuoteSession, AlcoQuotePayload['marketState']> = { regular: 'REGULAR', pre: 'PRE', post: 'POST', closed: 'CLOSED', continuous: 'CONTINUOUS' };
const quoteCache = createOwnedReadCache<AlcoQuotePayload>({
  ttlMs: 300_000, maxEntries: 400, maxInflight: 64,
  isFresh(quote, storedAt, now) {
    const at = clock();
    if (quote.receivedAt > at || (quote.sourceQuality === 'final' && sessionReopened(quote.receivedAt, at))) return false;
    if (quote.session === 'closed') return plausibleClose(quote.marketTimestamp, at, quote.session);
    return now - storedAt < 10_000 && (quote.sourceQuality === 'final' || currentTrade(quote.marketTimestamp, at, quote.session));
  },
});

const yahoo = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
const closingValue = (symbol: string, signal: AbortSignal): Promise<unknown> =>
  yahoo.quote(symbol, {}, { fetchOptions: { signal } });
let fetchJson: FetchJson = defaultFetchJson, sessionClose = closingValue, clock = () => Date.now();
/** Tests supply a recorded transport and its corresponding market time. */
export function setQuoteFetchForTests(next: FetchJson | null, close?: typeof closingValue, now?: () => number) {
  quoteCache.clear();
  fetchJson = next || defaultFetchJson;
  sessionClose = close || closingValue;
  clock = now || (() => Date.now());
  resetExchangeGate();
}

function normalizeSymbol(value: unknown) {
  const symbol = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!symbol || !/^[A-Z0-9.\-^=]{1,24}$/.test(symbol)) throw Object.assign(new Error('Invalid market symbol.'), { statusCode: 400 });
  return symbol;
}

/** Index, futures, FX and yield symbols have no free real-time source. Their official daily values are in the
 * Macro panel (/api/alt/macro) as dated observations, never as quotes. */
export function hasRealtimeSource(symbol: string) { return EQUITY_SYMBOL.test(symbol) || CRYPTO_SYMBOL.test(symbol); }

async function fetchQuoteUncached(symbol: string, owner: AbortSignal): Promise<AlcoQuotePayload> {
  const signal = AbortSignal.any([owner, AbortSignal.timeout(25_000)]);
  await slots.acquire(signal);
  try {
    signal.throwIfAborted();
    const quote = CRYPTO_SYMBOL.test(symbol) ? await fetchCoinbase(fetchJson, symbol, signal)
      : await fetchLastSale(fetchJson, symbol, signal, (ticker) => sessionClose(ticker, signal));
    signal.throwIfAborted();
    const receivedAt = clock();
    const session = quote.session || (quote.quality === 'final' ? 'closed' : undefined);
    if (!(quote.quality === 'live' ? currentTrade(quote.marketTimestamp, receivedAt, session)
                                  : plausibleClose(quote.marketTimestamp, receivedAt, session))) {
      throw Object.assign(Error(`No current, dated trade or confirmed close for ${symbol}.`), { statusCode: 409 });
    }
    const extended = quote.extended;
    if (extended && (!extended.at || extended.at > receivedAt || extended.at < quote.marketTimestamp! ||
      (session !== 'closed' && receivedAt - extended.at > 180_000))) {
      delete quote.extended;
      delete quote.bid;
      delete quote.ask;
      quote.caveat = 'The regular-session close. A current extended-hours trade could not be confirmed.';
    }
    return { ...quote, session, sourceQuality: quote.quality, stale: false, receivedAt, marketState: session ? MARKET_STATE[session] : undefined };
  } finally {
    slots.release();
  }
}

export async function getAlcoQuote(symbolInput: unknown, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const symbol = normalizeSymbol(symbolInput);
  if (!hasRealtimeSource(symbol)) throw Object.assign(new Error(`${symbol} has no free real-time source. Its official daily value, where one exists, is in Macro.`), { statusCode: 404 });
  try {
    return await quoteCache.read(symbol, signal || new AbortController().signal, owner => fetchQuoteUncached(symbol, owner));
  } catch (error: any) {
    signal?.throwIfAborted();
    if (error?.statusCode) throw error;
    throw Object.assign(Error('The market source did not return a current quote. Retry shortly.'), { statusCode: 503 });
  }
}

export type QuoteIssue = { symbol: string; reason: string; statusCode: number };
export async function getAlcoQuotes(symbolsInput: unknown, signal?: AbortSignal, issue?: (item: QuoteIssue) => void) {
  signal?.throwIfAborted();
  const raw = Array.isArray(symbolsInput) ? symbolsInput
    : typeof symbolsInput === 'string' && symbolsInput.length <= 1024 ? symbolsInput.split(',', MAX_BATCH_SIZE + 1) : null;
  if (!raw || raw.length > MAX_BATCH_SIZE)
    throw Object.assign(Error('Request at most 32 market symbols at a time.'), { statusCode: 400 });
  const symbols = Array.from(new Set(raw.map(normalizeSymbol)));
  const result: Record<string, AlcoQuotePayload> = {};
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < symbols.length) {
      signal?.throwIfAborted();
      const symbol = symbols[nextIndex++];
      try {
        result[symbol] = await getAlcoQuote(symbol, signal);
      } catch (error: any) {
        signal?.throwIfAborted();
        issue?.({ symbol, statusCode: error.statusCode || 503, reason: error.message });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, symbols.length) }, () => worker()));
  signal?.throwIfAborted();
  return result;
}
