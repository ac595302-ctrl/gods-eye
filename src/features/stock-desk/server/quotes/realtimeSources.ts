/** Real-time quote sources that need no paid entitlement (owner, 24 Nov 2026: "no paid data", "no delayed quotes").
 * US stocks and ETFs: the exchange's public last-sale quote, which flags each price as real-time. Crypto: the
 * exchange's public ticker. Nothing here falls back to a delayed feed; a missing source is reported as missing. */

import { setTimeout as pause } from 'node:timers/promises';
import { ReadSlots } from './readSlots';
import { readBoundedResponseBody } from '../../../../platform/network/server/boundedResponseBody';

export type FetchJson = (url: string, headers: Record<string, string>, signal?: AbortSignal) => Promise<unknown>;
export type QuoteSession = 'pre' | 'regular' | 'post' | 'closed' | 'continuous';

export interface RealtimeQuote {
  symbol: string;
  name?: string;
  currency?: string;
  exchange?: string;
  assetClass?: 'stocks' | 'etf';
  /** Regular-session (or, for crypto, 24-hour) figures. Extended-hours trades never mix into these. */
  c: number; d?: number; dp?: number; pc?: number;
  h?: number; l?: number; o?: number; v?: number;
  bid?: number; ask?: number;
  marketTimestamp?: number;
  session?: QuoteSession;
  /** The latest pre-market or after-hours trade, kept apart from the regular session. */
  extended?: { session: 'pre' | 'post'; price: number; change: number; changePct: number; at?: number };
  provider: 'nasdaq-last-sale' | 'coinbase-exchange' | 'session-close';
  /** 'final' when the market is closed: the last session's settled values, not a live price. */
  quality: 'live' | 'final';
  source: string;
  attribution: string;
  licence: 'personal-use';
  caveat: string;
  fieldSources: Record<string, string>;
}

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';
export const EQUITY_SYMBOL = /^[A-Z]{1,5}(?:\.[A-Z]{1,2})?$/;
export const CRYPTO_SYMBOL = /^[A-Z0-9]{2,10}-USD$/;

const num = (value: unknown) => {
  const text = String(value ?? '').replace(/[$,%+\s]/g, '');
  if (!text || /^unch$/i.test(text)) return text ? 0 : undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const wallClock = new Intl.DateTimeFormat('en-US', { timeZone:'America/New_York',hourCycle:'h23',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit' });

/** A New York wall-clock time written as if it were UTC (how the exchange's chart stamps minutes) → the real instant. */
export function easternWallClockToUtc(naive: number): number {
  if (!Number.isSafeInteger(naive) || naive <= 0 || naive > 253402300799000) return NaN;
  const parts = wallClock
    .formatToParts(new Date(naive)).reduce<Record<string, string>>((all, part) => ({ ...all, [part.type]: part.value }), {});
  const asNewYork = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return naive + (naive - asNewYork);
}

const easternHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });
const checkSymbol = (observed: unknown, requested: string) => {
  if (observed != null && String(observed).trim().toUpperCase().replace(/[-/]/g, '.') !== requested.replace(/[-/]/g, '.'))
    throw Object.assign(Error('The quote belongs to a different instrument.'), { statusCode: 502 });
};

/** "Nov 23, 2026 7:59 PM ET" or "Closed at Nov 23, 2026 4:00 PM ET" → epoch ms, using New York's offset that day. */
export function parseEasternTimestamp(value: unknown): number | undefined {
  const match = /([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) (AM|PM) ET/.exec(String(value || ''));
  if (!match) return undefined;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(match[1]);
  const day = Number(match[2]), year = Number(match[3]), hour12 = Number(match[4]), minute = Number(match[5]);
  if (month < 0 || year < 1900 || day < 1 || day > new Date(Date.UTC(year, month + 1, 0)).getUTCDate() ||
      hour12 < 1 || hour12 > 12 || minute > 59) return undefined;
  const hour = (Number(match[4]) % 12) + (match[6] === 'PM' ? 12 : 0);
  const instant = easternWallClockToUtc(Date.UTC(year, month, day, hour, minute));
  const local = easternHour.format(instant);
  return Number(local) === hour ? instant : undefined;
}

// The exchange's wording varies ("Market Open" earlier, "Open" seen 24 Nov 2026); an unrecognised status claims no
// session rather than "closed", which had labelled live regular-session quotes as closed.
const SESSION: Record<string, QuoteSession> = { 'market open': 'regular', open: 'regular', 'pre-market': 'pre', 'pre market': 'pre', premarket: 'pre',
  'after-hours': 'post', 'after hours': 'post', 'post-market': 'post', closed: 'closed', 'market closed': 'closed' };

/** One exchange last-sale response → a quote. Exported for tests with recorded responses. */
export function projectLastSale(info: any, summary: any, symbol: string): RealtimeQuote {
  const data = info?.data;
  checkSymbol(data?.symbol, symbol);
  const primary = data?.primaryData, secondary = data?.secondaryData;
  const session: QuoteSession | undefined = SESSION[String(data?.marketStatus || '').trim().toLowerCase()];
  const primaryPrice = num(primary?.lastSalePrice);
  if (!data || !(primaryPrice! > 0)) throw Object.assign(Error(`The exchange returned no last sale for ${symbol}.`), { statusCode: 404 });
  // Between 8 PM and 4 AM ET the exchange's quote reverts to an older close (seen 24 Nov: a 20 Nov close, flagged not
  // real-time). Only real-time blocks are projected here; a closed market uses the session's final values instead.
  if (primary?.isRealTime !== true) throw Object.assign(Error(`The exchange did not mark ${symbol} as real-time.`), { statusCode: 409, closed: session === 'closed' });
  // During pre-market and after-hours the secondary block is the regular session; the primary block is the extended trade.
  const extendedSession = session === 'pre' || session === 'post' ? session : undefined;
  const overnight = /overnight/i.test(String(data.marketStatus)) ||
    (!session && /^\s*closed\b/i.test(String(secondary?.lastTradeTimestamp)));
  const secondaryIsClose = extendedSession || overnight || (session === 'closed' && /^\s*closed\b/i.test(String(secondary?.lastTradeTimestamp)));
  const regularBlock = secondaryIsClose ? secondary : primary;
  const c = num(regularBlock?.lastSalePrice), d = num(regularBlock?.netChange), dp = num(regularBlock?.percentageChange);
  if (!c || c <= 0) throw Object.assign(Error('The exchange returned only an extended-hours price.'), { statusCode: 409 });
  const pc = d !== undefined && c > d ? Number((c - d).toFixed(4)) : undefined;
  const extended = extendedSession ? {
    session: extendedSession, price: primaryPrice!, change: num(primary.netChange) ?? primaryPrice! - c,
    changePct: num(primary.percentageChange) ?? (primaryPrice! - c) / c * 100,
    at: parseEasternTimestamp(primary.lastTradeTimestamp),
  } : undefined;
  const final = regularBlock === secondary || session === 'closed';
  const summarySymbol = summary?.data?.symbol;
  const matching = !summarySymbol || String(summarySymbol).trim().toUpperCase() === symbol;
  const stats = matching && !overnight && session !== 'pre' ? summary?.data?.summaryData || {} : {};
  const range = String(stats.TodayHighLow?.value || '').split('/').map(num);
  // The summary counts the session that is trading. Before the open and overnight that is not the day this price belongs to
  // (21 Dec 2026, 10 PM ET: 14,129 shares for a day of 38.7 million), so no volume is given then.
  const volume = regularBlock === primary || session === 'regular' || session === 'post' ? num(stats.ShareVolume?.value) : null;
  return {
    // This endpoint is restricted to US-listed securities. An explicit
    // conflicting denomination remains visible and must never mark USD assets.
    symbol, currency: String(data.currency || primary.currency || 'USD').trim().toUpperCase(), name: String(data.companyName || symbol).slice(0, 160), exchange: String(data.exchange || '') || undefined,
    c, d, dp, pc,
    ...(range[0]! >= range[1]! && range[1]! > 0 ? { h: range[0], l: range[1] } : {}),
    ...(volume! > 0 ? { v: Math.round(volume!) } : {}),
    // Bid and ask always come from the latest real-time block (regular or extended session).
    ...(num(primary.bidPrice)! > 0 && num(primary.askPrice)! > 0 ? { bid: num(primary.bidPrice), ask: num(primary.askPrice) } : {}),
    marketTimestamp: parseEasternTimestamp(regularBlock.lastTradeTimestamp), session, ...(extended ? { extended } : {}),
    provider: 'nasdaq-last-sale', quality: final ? 'final' : 'live',
    source: final ? 'Nasdaq regular-session close' : 'Nasdaq Last Sale (real-time)', attribution: 'Nasdaq', licence: 'personal-use',
    caveat: final ? 'The regular-session close. Extended trading is shown separately when available.'
      : 'The Nasdaq last sale can differ from the consolidated tape. This source omits the opening price.',
    fieldSources: { c: 'nasdaq-last-sale', d: 'nasdaq-last-sale', dp: 'nasdaq-last-sale', pc: 'derived: close − change', h: 'nasdaq-summary', l: 'nasdaq-summary', v: 'nasdaq-summary' },
  };
}

/** A closed market: the last session's final consolidated values (close, change, range, volume) and any after-hours
 * trade, which no longer change until pre-market opens. Exported for tests with recorded responses. */
export function projectSessionClose(quote: any, symbol: string): RealtimeQuote {
  checkSymbol(quote?.symbol, symbol);
  const c = Number(quote?.regularMarketPrice), pc = Number(quote?.regularMarketPreviousClose);
  if (!Number.isFinite(c) || !Number.isFinite(pc) || !(c > 0) || !(pc > 0) || (quote?.marketState && !['CLOSED', 'POSTPOST', 'PREPRE'].includes(quote.marketState))) throw Object.assign(Error(`No final session values for ${symbol}.`), { statusCode: 404 });
  const at = (value: unknown) => { const time = value instanceof Date ? value.getTime() : Date.parse(String(value || '')); return Number.isFinite(time) ? time : undefined; };
  const closeAt = at(quote.regularMarketTime), postAt = at(quote.postMarketTime), post = Number(quote.postMarketPrice);
  const finite = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : undefined;
  return {
    symbol, currency: typeof quote.currency === 'string' ? quote.currency.trim().toUpperCase() : undefined, name: String(quote.longName || quote.shortName || symbol).slice(0, 160), exchange: String(quote.fullExchangeName || '') || undefined,
    c, d: Number((c - pc).toFixed(4)), dp: Number((((c - pc) / pc) * 100).toFixed(4)), pc,
    ...(finite(quote.regularMarketDayHigh) ? { h: finite(quote.regularMarketDayHigh) } : {}), ...(finite(quote.regularMarketDayLow) ? { l: finite(quote.regularMarketDayLow) } : {}),
    ...(finite(quote.regularMarketOpen) ? { o: finite(quote.regularMarketOpen) } : {}), ...(finite(quote.regularMarketVolume) ? { v: Math.round(finite(quote.regularMarketVolume)!) } : {}),
    ...(closeAt ? { marketTimestamp: closeAt } : {}), session: 'closed',
    ...(Number.isFinite(post) && post > 0 && postAt && closeAt && postAt > closeAt ? { extended: { session: 'post' as const, price: post, change: Number((post - c).toFixed(4)), changePct: Number((((post - c) / c) * 100).toFixed(4)), at: postAt } } : {}),
    provider: 'session-close', quality: 'final', source: 'Final session values (consolidated close)', attribution: 'Yahoo Finance', licence: 'personal-use',
    caveat: 'The market is closed. These are the last session’s final values and its last after-hours trade; they do not change until pre-market opens.',
    fieldSources: { c: 'consolidated close', pc: 'previous consolidated close', h: 'session high', l: 'session low', o: 'session open', v: 'session volume' },
  };
}

/** Coinbase Exchange ticker + 24-hour stats → a quote. Crypto trades continuously, so change is over 24 hours. */
export function projectCoinbase(ticker: any, stats: any, symbol: string): RealtimeQuote {
  const c = num(ticker?.price), value = num(stats?.open);
  const open = value && value > 0 ? value : undefined;
  if (!c || c <= 0) throw Object.assign(Error(`The exchange returned no trade for ${symbol}.`), { statusCode: 404 });
  const at = Date.parse(String(ticker?.time || ''));
  return {
    symbol, currency: symbol.endsWith('-USD') ? 'USD' : undefined, name: symbol.replace(/-USD$/, '') + ' / US dollar', exchange: 'Coinbase Exchange',
    c, ...(open ? { d: Number((c - open).toFixed(8)), dp: Number((((c - open) / open) * 100).toFixed(4)), pc: open, o: open } : {}),
    ...(num(stats?.high)! > 0 ? { h: num(stats.high) } : {}), ...(num(stats?.low)! > 0 ? { l: num(stats.low) } : {}),
    ...(num(stats?.volume)! > 0 ? { v: num(stats.volume) } : {}),
    ...(num(ticker?.bid)! > 0 ? { bid: num(ticker.bid), ask: num(ticker.ask) } : {}),
    ...(Number.isFinite(at) ? { marketTimestamp: at } : {}), session: 'continuous',
    provider: 'coinbase-exchange', quality: 'live', source: 'Coinbase Exchange ticker (real-time)', attribution: 'Coinbase', licence: 'personal-use',
    caveat: open ? 'Last trade on Coinbase Exchange. Changes use the previous 24 hours.'
      : 'Last trade on Coinbase Exchange. The 24-hour opening price was unavailable.',
    fieldSources: { c: 'coinbase-ticker', o: 'coinbase-24h-stats', h: 'coinbase-24h-stats', l: 'coinbase-24h-stats', v: 'coinbase-24h-stats', pc: 'coinbase-24h-open' },
  };
}

const assetClassBySymbol = new Map<string, 'stocks' | 'etf'>();
const nasdaqHeaders = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };

/** Every request to the exchange's public API passes one gate. Found natively 24 Nov 2026: after a screen asked for
 * real-time quotes on about 25 new symbols (four requests each, up to sixteen at once), the exchange's edge answered
 * HTTP 403 "Access Denied" to every request from this computer, the browser included. The edge publishes no limit, so
 * these bounds are conservative choices, not a measured threshold: at most three requests in flight, starts at least
 * 120 ms apart, and after a refusal (403 or 429) no request at all until a pause ends (2 minutes, doubling to 30), when
 * one request checks again. A successful answer ends the backoff. A dropped connection (HTTP/2 reset) pauses the same way. */
const EXCHANGE_GATE = { maxInFlight: 3, spacingMs: 120, firstPauseMs: 120_000, maxPauseMs: 1_800_000 };
type ExchangeGate = { slots: ReadSlots; nextStart: number; epoch: number; pauseMs: number; pausedUntil: number; refusedAt: number; refusedStatus: number; probing: boolean };
const openGate = (): ExchangeGate => ({ slots: new ReadSlots(EXCHANGE_GATE.maxInFlight), nextStart: 0, epoch: 0, pauseMs: 0, pausedUntil: 0, refusedAt: 0, refusedStatus: 0, probing: false });
let gate = openGate(), cryptoGate = openGate(), gateClock = () => Date.now(), gateSpacingMs = EXCHANGE_GATE.spacingMs;

/** Tests: a fresh gate, optionally on a fake clock and without spacing. */
export function resetExchangeGate(options: { now?: () => number; spacingMs?: number } = {}) {
  gate = openGate(); cryptoGate = openGate(); gateClock = options.now || (() => Date.now()); gateSpacingMs = options.spacingMs ?? EXCHANGE_GATE.spacingMs;
}

const easternClock = (at: number) => `${new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET`;
// A refused or dropped request (status 0: the connection was cut without an answer).
const refusedError = (state: ExchangeGate, venue: string) => Object.assign(Error(`${venue} ${state.refusedStatus ? `refused requests from this computer (HTTP ${state.refusedStatus})` : 'did not answer'} at ${easternClock(state.refusedAt)}. `
  + `Real-time quotes pause until ${easternClock(state.pausedUntil)}, then one request checks again.`), { statusCode: 503, sourcePaused: true });

// Network error codes are for logs; the screen gets a sentence.
const unanswered = (source: string) => Object.assign(Error(`${source} did not answer. Prices are read again shortly.`), { statusCode: 503 });
const DROPPED = /ERR_HTTP2|ERR_CONNECTION_(RESET|CLOSED)|ERR_EMPTY_RESPONSE|ECONNRESET|socket hang up|other side closed/i;
const dropped = (error: any) => DROPPED.test(`${error?.message} ${error?.code} ${error?.cause?.code} ${error?.cause?.message}`);

async function gatedJson(state: ExchangeGate, venue: string, fetchJson: FetchJson, url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<any> {
  signal?.throwIfAborted();
  if (state.pauseMs > 0 && (gateClock() < state.pausedUntil || state.probing)) throw refusedError(state, venue);
  const probe = state.pauseMs > 0, epoch = state.epoch;
  if (probe) state.probing = true;
  let acquired = false;
  try {
    await state.slots.acquire(signal);
    acquired = true;
    signal?.throwIfAborted();
    // Recheck after every wait. A concurrent rejection retires all older reservations.
    for (;;) {
      if (epoch !== state.epoch) throw refusedError(state, venue);
      const delay = state.nextStart - performance.now();
      if (delay <= 0) break;
      await pause(Math.ceil(delay), undefined, { signal });
    }
    state.nextStart = performance.now() + gateSpacingMs;
    try {
      const value = await fetchJson(url, headers, signal);
      signal?.throwIfAborted();
      if (probe && epoch === state.epoch) state.pauseMs = 0;
      return value;
    } catch (error: any) {
      signal?.throwIfAborted();
      const refused = error?.httpStatus === 403 || error?.httpStatus === 429;
      if (!refused && !dropped(error)) {
        if (venue === 'Coinbase' && error?.httpStatus === 404)
          throw Object.assign(Error('No Coinbase market was found for this pair.'), { statusCode: 404 });
        throw unanswered(venue);
      }
      if (epoch === state.epoch) {
        state.epoch++;
        state.pauseMs = Math.min(EXCHANGE_GATE.maxPauseMs, state.pauseMs ? state.pauseMs * 2 : EXCHANGE_GATE.firstPauseMs);
        state.refusedAt = gateClock(); state.refusedStatus = refused ? error.httpStatus : 0; state.pausedUntil = state.refusedAt + state.pauseMs;
      }
      throw refusedError(state, venue);
    }
  } finally {
    if (probe) state.probing = false;
    if (acquired) state.slots.release();
  }
}

function exchangeJson(fetchJson: FetchJson, url: string, signal?: AbortSignal) {
  return gatedJson(gate, 'Nasdaq', fetchJson, url, nasdaqHeaders, signal);
}

async function nasdaq(fetchJson: FetchJson, symbol: string, path: 'info' | 'summary', assetClass: 'stocks' | 'etf', signal?: AbortSignal) {
  return exchangeJson(fetchJson, `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/${path}?assetclass=${assetClass}`, signal);
}

/** A symbol already seen as a stock or ETF is listed, so an empty answer is the source's failure, not the symbol's. */
const noAnswer = (symbol: string, known: unknown) => known
  ? Object.assign(Error(`Nasdaq did not answer for ${symbol}. Retry in a moment.`), { statusCode: 503 })
  : Object.assign(Error(`${symbol} is not a US-listed stock or ETF with a public last sale.`), { statusCode: 404 });

export async function fetchLastSale(fetchJson: FetchJson, symbol: string, signal?: AbortSignal, sessionClose?: (symbol: string) => Promise<unknown>): Promise<RealtimeQuote> {
  const known = assetClassBySymbol.get(symbol);
  // Stocks first, then ETFs. The summary runs beside the last sale, so a stock costs two requests in one round trip
  // (it was four, both classes at once); an ETF costs two more, once, and its class is then remembered.
  let hit: { assetClass: 'stocks' | 'etf'; info: any; summary: any } | undefined;
  // A known symbol that comes back empty is asked once more: the source sometimes answers with no data.
  for (const assetClass of known ? [known, known] : (['stocks', 'etf'] as const)) {
    const pair = new AbortController();
    const owner = signal ? AbortSignal.any([signal, pair.signal]) : pair.signal;
    const [info, summary] = await Promise.all([
      nasdaq(fetchJson, symbol, 'info', assetClass, owner),
      nasdaq(fetchJson, symbol, 'summary', assetClass, owner).catch(() => null),
    ]).finally(() => pair.abort());
    signal?.throwIfAborted();
    if (info?.data) { hit = { assetClass, info, summary }; break; }
  }
  if (!hit) throw noAnswer(symbol, known);
  assetClassBySymbol.set(symbol, hit.assetClass);
  if (assetClassBySymbol.size > 2000) assetClassBySymbol.delete(assetClassBySymbol.keys().next().value!);
  try {
    const quote = projectLastSale(hit.info, hit.summary, symbol);
    quote.assetClass = hit.assetClass;
    // A closed regular session under a status that names no session: the exchange's overnight trading. The day's final
    // values are the answer, as for any closed market; without them the exchange's own close stands.
    const overnight = !quote.session && quote.quality === 'final';
    return overnight && sessionClose ? await sessionClose(symbol).then((value) => projectSessionClose(value, symbol)).catch(() => quote) : quote;
  } catch (error: any) {
    if (!error?.closed || !sessionClose) throw error;
    return projectSessionClose(await sessionClose(symbol), symbol);
  }
}

function coinbaseJson(fetchJson: FetchJson, url: string, headers: Record<string, string>, signal?: AbortSignal) {
  return gatedJson(cryptoGate, 'Coinbase', fetchJson, url, headers, signal);
}

export async function fetchCoinbase(fetchJson: FetchJson, symbol: string, signal?: AbortSignal): Promise<RealtimeQuote> {
  const base = `https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}`;
  const headers = { 'User-Agent': 'GodsEye/1.0 market desk', Accept: 'application/json' };
  const pair = new AbortController();
  const owner = signal ? AbortSignal.any([signal, pair.signal]) : pair.signal;
  const [ticker, stats] = await Promise.all([
    coinbaseJson(fetchJson, base + '/ticker', headers, owner),
    coinbaseJson(fetchJson, base + '/stats', headers, owner).catch(() => undefined),
  ]).finally(() => pair.abort());
  signal?.throwIfAborted();
  return projectCoinbase(ticker, stats, symbol);
}

/** In the desktop app the backend is an Electron utility process: requests go through Chromium's network stack, which
 * the exchange's edge answers in ~0.2 s (its own TLS client was held to 2–3 s per request, measured 24 Nov 2026). The
 * desktop bundle keeps `electron` external; plain Node (tests, the dev server) uses the standard fetch. */
function chromiumFetch(): typeof fetch | null {
  if (!process.versions.electron) return null;
  try {
    const electron = typeof require === 'function' ? require('electron') : null;
    return electron?.net?.fetch ? electron.net.fetch.bind(electron.net) as typeof fetch : null;
  } catch { return null; }
}
const transport = chromiumFetch() || fetch;

/** JSON fetch with a timeout and a size cap; both sources answer in a few kilobytes. */
export const defaultFetchJson: FetchJson = async (url, headers, signal) => {
  const lifetime = signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000);
  const response = await transport(url, { headers, signal: lifetime });
  if (!response.ok && response.status !== 400) {
    void response.body?.cancel().catch(() => undefined);
    throw Object.assign(Error(`${new URL(url).host} answered ${response.status}`), { statusCode: 502, httpStatus: response.status });
  }
  const text = new TextDecoder().decode(await readBoundedResponseBody(response, 400_000, { signal: lifetime, timeoutMs: 6000 }));
  return JSON.parse(text);
};

export interface IntradayBars { exchange?: string; exchangeTimezone?: string; currency?: string; adjustment?: string; omittedBySource?: number; t: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[]; s: 'ok' | 'no_data'; source: string; retrievedAt: string; note: string; volumeAvailable: boolean }

/** Minute last sales (x = epoch ms, y = price) grouped into bars of `minutes`. The source publishes price only, so
 * volume is reported as unavailable rather than invented. Exported for tests. */
export function barsFromMinutePoints(points: Array<{ x: number; y: number }>, minutes: number, from: number, to: number): Omit<IntradayBars, 'source' | 'retrievedAt' | 'note'> {
  const width = minutes * 60, bars = new Map<number, { o: number; h: number; l: number; c: number }>();
  const sorted = [...points].filter(point => Number.isFinite(point.x) && Number.isFinite(point.y) && point.y > 0)
    .sort((a,b)=>a.x-b.x);
  const conflicts = new Set<number>();
  for (const [index,point] of sorted.entries()) {
    const seconds = Math.floor(point.x / 1000);
    if (!Number.isSafeInteger(seconds) || !Number.isFinite(point.y) || point.y <= 0 || seconds < from || seconds > to) continue;
    const start = seconds - (seconds % width), bar = bars.get(start);
    if (start < from || conflicts.has(start)) continue;
    if (sorted[index-1]?.x === point.x) {
      if (sorted[index-1].y !== point.y) { bars.delete(start); conflicts.add(start); }
      continue;
    }
    if (!bar) bars.set(start, { o: point.y, h: point.y, l: point.y, c: point.y });
    else { bar.h = Math.max(bar.h, point.y); bar.l = Math.min(bar.l, point.y); bar.c = point.y; }
  }
  const times = [...bars.keys()].sort((a, b) => a - b);
  return { omittedBySource:conflicts.size+(points.length-sorted.length), t: times, o: times.map((time) => bars.get(time)!.o), h: times.map((time) => bars.get(time)!.h), l: times.map((time) => bars.get(time)!.l), c: times.map((time) => bars.get(time)!.c), v: times.map(() => 0), s: times.length ? 'ok' : 'no_data', volumeAvailable: false };
}

/** Real-time intraday bars: the exchange's minute last sales for US stocks/ETFs (latest session, including pre-market
 * and after-hours), or the crypto exchange's own 5-minute candles. */
export async function fetchIntradayBars(fetchJson: FetchJson, symbol: string, minutes: number, from: number, to: number, signal?: AbortSignal): Promise<IntradayBars> {
  if (CRYPTO_SYMBOL.test(symbol)) {
    // Coinbase defaults to the latest page when either bound is omitted. Use
    // both UTC bounds on every page and own each bucket once at the joins.
    const width = minutes * 60, granularity = minutes === 30 ? 900 : width;
    if (![60,300,900,3600].includes(granularity) || to - from > 3000 * granularity)
      throw Object.assign(Error('Select a shorter exchange history or daily bars.'), {statusCode:400});
    const headers = { 'User-Agent':'GodsEye/1.0 market desk', Accept:'application/json' };
    const candles: number[][] = [];
    let omittedBySource = 0;
    for (let start = Math.ceil(from / width) * width; start <= to; ) {
      signal?.throwIfAborted();
      const next = start + 299 * granularity;
      const query = new URLSearchParams({ granularity:String(granularity),
        start:new Date(start*1000).toISOString(), end:new Date(Math.min(to+1,next)*1000).toISOString() });
      const rows = await coinbaseJson(fetchJson, `https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}/candles?${query}`, headers, signal);
      if (!Array.isArray(rows) || rows.length > 300) throw Error('Exchange candle history is unavailable.');
      for (const row of rows) {
        if (!Array.isArray(row) || row.length < 6 || !row.slice(0,6).every(Number.isFinite) ||
            !Number.isSafeInteger(row[0]) || row[0] % granularity || row[1] > Math.min(row[3],row[4]) ||
            row[2] < Math.max(row[3],row[4]) || row[5] < 0) { omittedBySource++; continue; }
        if (row[0] >= start && row[0] < next && row[0] <= to) candles.push(row.slice(0,6));
      }
      start = next;
    }
    candles.sort((a,b)=>a[0]-b[0]);
    let bars = candles;
    if (minutes === 30) {
      // A requested half-hour needs both consecutive quarters. Do not silently
      // substitute the exchange's hourly price or join across a missing quarter.
      bars = [];
      for (let i=0;i<candles.length;) {
        const first = candles[i], second = candles[i+1];
        if (first[0]%width || second?.[0] !== first[0]+granularity || candles[i+2]?.[0] === second[0] ||
            candles[i-1]?.[0] === first[0]) { omittedBySource++; i++; continue; }
        bars.push([first[0],Math.min(first[1],second[1]),Math.max(first[2],second[2]),first[3],second[4],first[5]+second[5]]);
        i+=2;
      }
    }
    return { t:bars.map(row=>row[0]), l:bars.map(row=>row[1]), h:bars.map(row=>row[2]), o:bars.map(row=>row[3]), c:bars.map(row=>row[4]), v:bars.map(row=>row[5]),
      s:bars.length ? 'ok' : 'no_data', volumeAvailable:true, source:'Coinbase Exchange candles (real-time)', omittedBySource,
      retrievedAt:new Date().toISOString(), currency:'USD', exchange:'Coinbase Exchange', exchangeTimezone:'UTC', adjustment:'Exchange trades',
      note:'One exchange. Volume in the base currency. Missing buckets stay absent. Latest bucket may be incomplete.' };
  }
  if (!EQUITY_SYMBOL.test(symbol)) throw Object.assign(Error(`${symbol} has no free real-time intraday source.`), { statusCode: 404 });
  const known = assetClassBySymbol.get(symbol);
  for (const assetClass of known ? [known] : (['stocks', 'etf'] as const)) {
    const chart = await exchangeJson(fetchJson, `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/chart?assetclass=${assetClass}`, signal);
    const points = chart?.data?.chart;
    if (!Array.isArray(points)) continue;
    checkSymbol(chart.data.symbol,symbol);
    if (points.length > 5000) throw Error('Too many minute observations.');
    assetClassBySymbol.set(symbol, assetClass);
    if (assetClassBySymbol.size > 2000) assetClassBySymbol.delete(assetClassBySymbol.keys().next().value!);
    // Chart minutes are New York wall-clock times stamped as UTC; convert each to the real instant.
    const bars = barsFromMinutePoints(points.map((point: any) => ({ x: easternWallClockToUtc(Number(point?.x)), y: Number(point?.y) })), minutes, from, to);
    return { ...bars, exchangeTimezone:'America/New_York', adjustment:'Last sales', source: 'Nasdaq Last Sale minute prices (real-time)', retrievedAt:new Date().toISOString(), note: 'Latest session only, 4:00 AM to 8:00 PM ET, including pre-market and after-hours. The source publishes no intraday volume.' };
  }
  throw noAnswer(symbol, known);
}
