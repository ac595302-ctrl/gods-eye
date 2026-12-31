import { createOwnedReadCache } from '../../shared/ownedReadCache';
import { assessHistory, closePassed, type HistoryPacket } from '../../shared/candleEvidence';
import {retainMarketRead,retainMarketReadNow} from './retainMarketReads';
import {screenRunSource} from '../../shared/marketSnapshotIdentity';
/// <reference types="vite/client" />

import { WindowCache } from '../../../../platform/windowCache';
import type { MarketFlowSnapshot } from './marketFlow';
import { isMarketAnalysisSnapshot, type MarketAnalysisSnapshot } from './marketAnalysis';
import {
  queryAlcoNeuralContext,
  type CanonicalAlcoRefs,
} from './canonicalMarket';
import type { QuoteSourceQuality } from './quoteStatus';
import type { ScreenNumbers, ScreenRules } from '../../shared/screenRules';
import type { IssuerNewsIdentity } from '../../shared/issuerNewsIdentity';
import type { IssuerNewsItem } from '../../server/market/issuerNews';

const BASE_URL = '/api';
const MARKET_NEWS_CACHE_TTL_MS = 90_000;
const MARKET_FLOW_CACHE_TTL_MS = 180_000;
const MARKET_ANALYSIS_CACHE_TTL_MS = 10 * 60_000;
export type MarketFlowDepth = 'fast' | 'full';

/** Quotes are real-time or absent; symbols without a free real-time source (indexes, futures, FX, yields) are
 * not quoted. Their official daily values come from /api/alt/macro as dated observations. */
export function resolveMarketSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export interface SearchResult {
  description: string;
  displaySymbol: string;
  symbol: string;
  type: string;
}

export interface Quote {
  symbol?: string;
  name?: string;
  currency?: string;
  c: number; // Current price
  d?: number; // Change, if reported
  dp?: number; // Percent change, if reported
  h?: number; // Regular-session high, when the source publishes it
  l?: number; // Regular-session low, when the source publishes it
  o?: number; // Opening price, when the source publishes it
  pc?: number; // Previous close price or rolling 24-hour open
  v?: number; // Volume
  bid?: number;
  ask?: number;
  exchange?: string;
  /** Regular trading, extended hours, closed, or continuous (crypto). */
  session?: 'pre' | 'regular' | 'post' | 'closed' | 'continuous';
  /** The latest pre-market or after-hours trade, never mixed into the regular-session fields. */
  extended?: { session: 'pre' | 'post'; price: number; change: number; changePct: number; at?: number };
  licence?: string;
  provider?: string;
  source?: string;
  sourceQuality?: QuoteSourceQuality;
  stale?: boolean;
  marketTimestamp?: number;
  receivedAt?: number;
  marketState?: string;
  attribution?: string;
  caveat?: string;
  fieldSources?: Record<string, string>;
  /** Durable blackboard lineage. Optional so every legacy consumer remains compatible. */
  canonical?: CanonicalAlcoRefs;
}

export interface CompanyProfile {
  /** Who published the profile and when the desk read it. */
  source?: string;
  retrievedAt?: string;
  country: string;
  currency: string;
  exchange: string;
  ipo: string;
  marketCapitalization: number;
  name: string;
  phone: string;
  shareOutstanding: number;
  ticker: string;
  weburl: string;
  logo: string;
  finnhubIndustry: string;
  instrumentType?: string;
}

import type { ValuationFacts } from '../../shared/valuationModel';

export interface CandleData extends HistoryPacket {
  c: number[]; // Close prices
  h: number[]; // High prices
  l: number[]; // Low prices
  o: number[]; // Open prices
  s: string;   // Status
  t: number[]; // Timestamps
  v: (number | null)[]; // Volume
  source?: string;
  retrievedAt?: string;
  note?: string;
  /** False for real-time minute last sales, which carry no volume. */
  volumeAvailable?: boolean;
}

export interface NewsArticle {
  category: string;
  datetime: number;
  headline: string;
  id: number;
  image: string;
  related: string;
  source: string;
  summary: string;
  url: string;
  /** Present when the article is a canonical Unified Memory record: how it relates to the instrument's issuer. */
  memory?: IssuerNewsIdentity & { match: 'recorded' | 'named'; basis: string; bias?: string; factuality?: string };
}

export interface MarketMover {
  rank: number;
  symbol: string;
  quote: Quote;
}

export type AlcoScreenerMode = 'normal' | 'prompt' | 'hybrid';

export interface AlcoScreenerFilters {
  universe?: string;
  marketCap?: string;
  sector?: string;
  industry?: string;
  exchange?: string;
  price?: string;
  priceMin?: number;
  priceMax?: number;
  volume?: string;
  volumeMin?: number;
  performance?: string;
  valuation?: string;
  dividend?: string;
  analyst?: string;
  ownership?: string;
  technical?: string;
  rules?: ScreenRules;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  limit?: number;
}

export interface AlcoScreenerCandidate {
  symbol: string;
  name: string;
  quote: Quote;
  sector?: string;
  industry?: string;
  exchange?: string;
  country?: string;
  marketCap?: number;
  pe?: number;
  forwardPe?: number;
  priceToBook?: number;
  dividendYield?: number;
  avgVolume?: number;
  fiftyDayAverage?: number;
  twoHundredDayAverage?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  analystRating?: number;
  analystLabel?: string;
  targetUpsidePct?: number;
  institutionalOwnershipPct?: number;
  insiderOwnershipPct?: number;
  shortFloatPct?: number;
  score: number;
  reason: string;
  matchedFilters: string[];
  sourceModules: string[];
  analysis?: MarketAnalysisSnapshot;
  /** The numbers that the rules tested, each with the unit that its field declares; absent in older saved screens. */
  numbers?: ScreenNumbers;
}

export interface AlcoScreenerResponse {
  ok: boolean;
  generatedAt: number;
  mode: AlcoScreenerMode;
  prompt: string;
  filters: AlcoScreenerFilters;
  results: AlcoScreenerCandidate[];
  /** Companies that were read and are not in `results`, for the picture of the screen. */
  points?: Array<{ symbol: string; name: string; match: boolean; numbers: ScreenNumbers }>;
  diagnostics: {
    provider: string;
    modules: string[];
    universeSize: number;
    prefilteredSize: number;
    enrichedSize: number;
    evaluatedSize?: number;
    matchedSize?: number;
    missingSize?: number;
    pricedAt?: string;
    marketOpen?: boolean;
    enrichmentAttemptedSize?: number;
    limited?: boolean;
    returnedSize: number;
    cacheTtlMs: number;
    guardrails: string[];
    caveats: string[];
  };
  /** Exact immutable packet/context identifiers for replay and audit. */
  canonical?: CanonicalAlcoRefs;
}

export interface Level2Status {
  provider: string;
  configured: boolean;
  proxyConfigured: boolean;
  ready: boolean;
  missingKeys: string[];
  httpHost: string;
  mqttHost: string;
  requiredEntitlements: string[];
  supportedLiveData: string[];
  docs: string[];
  setup: string[];
}

export interface Level2Snapshot {
  ok?: boolean;
  symbol: string;
  generatedAt: number;
  provider: string;
  sourceQuality: 'observed' | 'estimated' | 'entitlement-required' | 'fallback';
  depth: number;
  bestBid: number;
  bestAsk: number;
  midpoint: number;
  spread: number;
  spreadPct: number;
  totalBidSize: number;
  totalAskSize: number;
  imbalancePct: number;
  levels: Array<{
    level: number;
    bidPrice: number;
    bidSize: number;
    bidValueUsd: number;
    askPrice: number;
    askSize: number;
    askValueUsd: number;
    bidPct: number;
    askPct: number;
    bidOrders?: Array<{ mpid?: string; size: number }>;
    askOrders?: Array<{ mpid?: string; size: number }>;
  }>;
  caveat?: string;
  canonical?: CanonicalAlcoRefs;
}

export interface AnalysisStatus {
  provider: string;
  configured: boolean;
  ready: boolean;
  requiresKey: boolean;
  endpoints: {
    single: string;
    batch: string;
  };
  cacheTtlMs: number;
  batchLimit: number;
  modules: string[];
  fields: string[];
  packagedFor: string[];
  sourceQualityLevels: Record<string, string>;
  caveats: string[];
  docs: string[];
}

let marketNewsCache:
  | { timestamp: number; data: NewsArticle[]; promise?: Promise<NewsArticle[]> }
  | null = null;
const marketFlowCache = new WindowCache<{ timestamp: number; data: MarketFlowSnapshot; promise?: Promise<MarketFlowSnapshot> }>('market-flow', 60, 2 ** 20);
const marketFlowsCache = new WindowCache<{ timestamp: number; data: Record<string, MarketFlowSnapshot>; promise?: Promise<Record<string, MarketFlowSnapshot>> }>('market-flows', 12, 2 * 2 ** 20);
const marketAnalysisCache = new WindowCache<{ timestamp: number; data: MarketAnalysisSnapshot; promise?: Promise<MarketAnalysisSnapshot> }>('company', 60, 2 ** 20);
const marketAnalysesCache = new WindowCache<{ timestamp: number; data: Record<string, MarketAnalysisSnapshot>; promise?: Promise<Record<string, MarketAnalysisSnapshot>> }>('companies', 12, 2 * 2 ** 20);

export type AlcoApiErrorKind = 'network' | 'server' | 'parse' | 'auth' | 'rate_limit' | 'unknown';

export class AlcoApiError extends Error {
  readonly kind: AlcoApiErrorKind;
  readonly status?: number;

  constructor(kind: AlcoApiErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'AlcoApiError';
    this.kind = kind;
    this.status = status;
  }
}

function classifyHttpStatus(status: number): AlcoApiErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server';
  return 'server';
}

function classifyFetchFailure(error: unknown, response?: Response): AlcoApiError {
  if (error instanceof AlcoApiError) return error;
  if (response) {
    const kind = classifyHttpStatus(response.status);
    const message = error instanceof Error ? error.message : response.statusText || `HTTP ${response.status}`;
    return new AlcoApiError(kind, message, response.status);
  }
  if (error instanceof TypeError && error.message === 'Failed to fetch') {
    return new AlcoApiError('network', 'Network error: Could not connect to the server. It might be restarting.');
  }
  if (error instanceof SyntaxError) {
    return new AlcoApiError('parse', 'API error: Invalid JSON response');
  }
  const message = error instanceof Error ? error.message : 'Unknown API error';
  if (message.includes('Invalid JSON')) return new AlcoApiError('parse', message);
  if (message.startsWith('Network error:')) return new AlcoApiError('network', message);
  if (message.startsWith('API error:')) return new AlcoApiError('server', message);
  return new AlcoApiError('unknown', message);
}

export type MarketPurpose = 'research' | 'private-portfolio';
async function fetchLocal<T>(endpoint: string, signal?: AbortSignal, purpose:MarketPurpose='research'): Promise<T> {
  const url = `${BASE_URL}${endpoint}`;
  try {
    signal?.throwIfAborted();
    const response = await fetch(url, { signal });
    if (!response.ok) {
      let errorMessage = response.statusText;
      try {
        const text = await response.text();
        try {
          const errorData = JSON.parse(text);
          if (errorData.error) {
            errorMessage = errorData.error;
          }
        } catch (e) {
          // If it's HTML (like a 502 or Vite fallback), just use the status text
          if (text.includes('<!DOCTYPE') || text.includes('<!doctype')) {
            errorMessage = `Server error (${response.status})`;
          } else {
            errorMessage = text || errorMessage;
          }
        }
      } catch (e) {
        // Ignore text parse error
      }
      throw classifyFetchFailure(new Error(`API error: ${errorMessage}`), response);
    }
    
    const text = await response.text();
    try {
      const data=JSON.parse(text);
      signal?.throwIfAborted();
      // The quote service shares instrument transport. A portfolio's
      // particular grouping of symbols is itself personal information.
      if (purpose==='research' && !endpoint.startsWith('/chart?')) retainMarketRead(endpoint,data);
      return data;
    } catch (e) {
      if (text.includes('<!DOCTYPE') || text.includes('<!doctype')) {
        throw new AlcoApiError('server', 'API error: Server returned HTML instead of JSON. The endpoint might be missing or the server is restarting.');
      }
      throw new AlcoApiError('parse', 'API error: Invalid JSON response');
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw classifyFetchFailure(error);
  }
}

async function postLocal<T>(endpoint: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const url = `${BASE_URL}${endpoint}`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      let errorMessage = response.statusText;
      try {
        const text = await response.text();
        try {
          const errorData = JSON.parse(text);
          if (errorData.error) errorMessage = errorData.error;
        } catch {
          errorMessage = text || errorMessage;
        }
      } catch {
        // Keep the status text fallback.
      }
      throw classifyFetchFailure(new Error(`API error: ${errorMessage}`), response);
    }
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new AlcoApiError('parse', 'API error: Invalid JSON response');
    }
  } catch (error) {
    throw classifyFetchFailure(error);
  }
}

function compactNewsText(value: unknown, fallback = '') {
  const text = String(value ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return text || fallback;
}

function hashNewsId(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

/** The publication time in seconds. 0 means that the source gave none: an unknown date is shown as unknown. */
function parseNewsDatetime(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1_000_000_000_000 ? Math.floor(value / 1000) : Math.floor(value);
  }

  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

function normalizeNewsArticle(item: any, related = ''): NewsArticle | null {
  const headline = compactNewsText(item?.headline || item?.title || item?.name);
  const url = compactNewsText(item?.url || item?.link || item?.sourceUrl);
  if (!headline || !url) return null;

  const rawId = item?.id ?? item?.uuid ?? url ?? headline;
  const numericId = typeof rawId === 'number' && Number.isFinite(rawId) ? rawId : hashNewsId(String(rawId));
  const datetime = parseNewsDatetime(item?.datetime ?? item?.pubDate ?? item?.publishedAt ?? item?.providerPublishTime);

  return {
    category: compactNewsText(item?.category, 'finance'),
    datetime,
    headline,
    id: numericId,
    image: compactNewsText(item?.image || item?.thumbnail?.url),
    related: compactNewsText(item?.related, related),
    source: compactNewsText(item?.source || item?.publisher, 'Market News'),
    summary: compactNewsText(item?.summary || item?.contentSnippet || item?.description, headline),
    url,
  };
}

function coerceNewsArticles(payload: unknown, related = ''): NewsArticle[] {
  const records = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as any)?.articles)
      ? (payload as any).articles
      : [];
  const seen = new Set<string>();
  return records
    .map((item) => normalizeNewsArticle(item, related))
    .filter((article): article is NewsArticle => Boolean(article))
    .filter((article) => {
      const key = `${article.url || article.headline}`.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.datetime - a.datetime);
}

async function fetchNewsFallback(symbol?: string): Promise<NewsArticle[]> {
  if (symbol) {
    const query = `${symbol.trim().toUpperCase()} stock earnings analyst market catalyst`;
    const search = await fetchLocal<unknown>(`/news/feed?topic=${encodeURIComponent(query)}&page=0&pageSize=36`).catch(() => null);
    const searched = coerceNewsArticles(search, symbol);
    if (searched.length > 0) return searched;
  }

  const feed = await fetchLocal<unknown>('/news/feed?topic=FINANCE&page=0&pageSize=36').catch(() => null);
  const finance = coerceNewsArticles(feed, symbol || '');
  if (finance.length > 0) return finance;

  const query = 'stock market Wall Street Nasdaq S&P 500 earnings Federal Reserve equities';
  const search = await fetchLocal<unknown>(`/news/search?q=${encodeURIComponent(query)}&topic=FINANCE&limit=36`).catch(() => null);
  return coerceNewsArticles(search, symbol || '');
}

export async function searchAssets(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  if (!query) return [];
  const data = await fetchLocal<{ result: SearchResult[] }>(`/market/search?q=${encodeURIComponent(query)}`, signal);
  return data.result;
}

/** Whether the symbol search answered and lists no such ticker. A search that could not answer says nothing. */
export async function noListingFound(symbol: string, signal?: AbortSignal): Promise<boolean> {
  // The search writes a share class with a hyphen (BRK-B).
  for (const query of new Set([symbol, symbol.replace('.', '-')])) {
    const data = await fetchLocal<{ result?: SearchResult[]; degraded?: boolean }>(`/market/search?q=${encodeURIComponent(query)}`, signal).catch(() => null);
    if (!data?.result || data.degraded || data.result.some((item) => item.symbol === query)) return false;
  }
  return true;
}

export async function getQuote(symbol: string, signal?: AbortSignal,purpose:MarketPurpose='research'): Promise<Quote> {
  return fetchLocal<Quote>(`/alco/market/quote?symbol=${encodeURIComponent(resolveMarketSymbol(symbol))}`, signal,purpose);
}

// A rejected batch stays a single failure. Preserve other groups, with no
// automatic fan-out to individual requests during rate limits or outages.
export async function getQuotes(symbols: string[], signal?: AbortSignal, purpose:MarketPurpose='research'): Promise<Record<string, Quote>> {
  const unique = [...new Set(symbols.map(resolveMarketSymbol).filter(Boolean))];
  const result: Record<string, Quote> = {};
  let next = 0, answered = false, failure: unknown;
  async function worker() {
    while (next < unique.length) {
      signal?.throwIfAborted();
      const group = unique.slice(next, next + 32);
      next += 32;
      try {
        const data = await fetchLocal<Record<string, Quote>>(`/alco/market/quotes?symbols=${encodeURIComponent(group.join(','))}`, signal, purpose);
        for (const symbol of group) {
          const quote = data[symbol];
          if (!quote || !Number.isFinite(quote.c) || quote.c <= 0 ||
              (quote.symbol && resolveMarketSymbol(quote.symbol) !== symbol)) continue;
          result[symbol] = quote;
        }
        answered = true;
      } catch (error) {
        signal?.throwIfAborted();
        failure = error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, Math.ceil(unique.length / 32)) }, worker));
  signal?.throwIfAborted();
  if (failure && !answered) throw failure;
  return result;
}

export async function getMarketMovers(mode: 'gainers' | 'losers' | 'volume', watchlist: string[] = []): Promise<MarketMover[]> {
  const params = new URLSearchParams({
    mode,
    watchlist: watchlist.join(','),
  });
  return fetchLocal<MarketMover[]>(`/market-movers?${params.toString()}`);
}

/** One screen, from the server's own read. It answers as soon as the screen is there; `keepAlcoScreenerRun` writes the
 * run to Memory once the person has settled on it. */
export async function runAlcoScreener(request: {
  mode: AlcoScreenerMode;
  prompt?: string;
  filters?: AlcoScreenerFilters;
  symbols?: string[];
  columns?: string[];
}, signal?: AbortSignal): Promise<AlcoScreenerResponse> {
  const answer = await postLocal<AlcoScreenerResponse>('/alco/screener', request, signal);
  if (!Array.isArray(answer?.results)) throw new Error('The company list could not be read.');
  return answer;
}
/**
 * Keep the exact screen once. retain-read stores the original in Memory and
 * creates the market packet used by Neural context. No parallel packet write.
 * An unsuccessful admission can be retried from the same settled response.
 */
export async function keepAlcoScreenerRun(run:AlcoScreenerResponse, signal:AbortSignal):Promise<CanonicalAlcoRefs>{
  signal.throwIfAborted();
  const {points:_points,canonical:_canonical,prompt:_prompt,...response}=run;
  const data={...response,screenReadAt:new Date(run.generatedAt).toISOString()};
  const expected=await screenRunSource(data);
  signal.throwIfAborted();
  const receipt=await retainMarketReadNow('/alco/screener',data,signal);
  signal.throwIfAborted();
  if(receipt.sourceId!==expected)throw Error('The Memory receipt belongs to a different screen.');
  const marketPacketId=receipt.sourceId.slice('market-source:'.length);
  const refs:CanonicalAlcoRefs={marketPacketId,observationIds:[],createdObservationIds:[],reusedObservationIds:[],qualityBreakdown:{},warnings:[]};
  try {
    const context=await queryAlcoNeuralContext({packetIds:[marketPacketId],query:'Companies in this completed Stock Desk screen',signal});
    signal.throwIfAborted();
    if (!context?.id) throw Error('No context received.');
    refs.contextPacketId=context.id;
    refs.contextGraphRevision=context.graphRevision;
    refs.marketRevision=context.marketRevision;
  } catch {
    signal.throwIfAborted();
    refs.warnings.push('The screen was retained. Neural context is unavailable.');
  }
  return refs;
}

export async function getLevel2Snapshot(symbol: string, depth = 10, signal?: AbortSignal): Promise<Level2Snapshot> {
  const params = new URLSearchParams({
    symbol: symbol.trim().toUpperCase(),
    depth: String(depth),
  });
  return fetchLocal<Level2Snapshot>(`/alco/level2?${params.toString()}`, signal);
}

export async function getCompanyProfile(symbol: string, signal?: AbortSignal): Promise<CompanyProfile> {
  return fetchLocal<CompanyProfile>(`/profile?symbol=${encodeURIComponent(resolveMarketSymbol(symbol))}`, signal);
}

export async function getValuationInputs(symbol: string, signal?: AbortSignal): Promise<ValuationFacts> {
  return fetchLocal<ValuationFacts>(`/alco/valuation-inputs?symbol=${encodeURIComponent(resolveMarketSymbol(symbol))}`, signal);
}

/** The price history last read, for one minute: a chart that opens again draws it in its first frame. */
const candleCache = new WindowCache<{ at: number; data: CandleData }>('candles', 24, 4 * 2 ** 20), CANDLES_FRESH_MS = 60_000;
const candleKey = (symbol: string, resolution: string, from: number, to: number) => `${resolveMarketSymbol(symbol)}:${resolution}:${from}:${to}`;
const candleReads = createOwnedReadCache<CandleData>({ttlMs:0, maxEntries:0, maxInflight:48});
export function keptCandles(symbol: string, resolution: string, from: number, to: number): CandleData | undefined {
  const held = candleCache.get(candleKey(symbol, resolution, from, to));
  const age = held ? Date.now() - held.at : Infinity;
  if(held && resolution==='D' && closePassed(symbol,held.at)) return undefined;
  return held && age >= 0 && age < (/^\d+$/.test(resolution) ? 10_000 : CANDLES_FRESH_MS) ? held.data : undefined;
}
/** A chart paint may reuse the identical public window. Explicit reads and
 * private requests never use an earlier public view as evidence. */
export const chartCandles = async (symbol: string, resolution: string, from: number, to: number, signal?: AbortSignal) => {
  signal?.throwIfAborted();
  return keptCandles(symbol, resolution, from, to) ?? getCandles(symbol, resolution, from, to, signal);
};
export const marketChartEndpoint = (symbol:string,resolution:string,from:number,to:number) =>
  `/chart?symbol=${encodeURIComponent(resolveMarketSymbol(symbol))}&resolution=${encodeURIComponent(resolution)}&from=${from}&to=${to}`;
export async function getCandles(symbol: string, resolution: string, from: number, to: number, signal?: AbortSignal, purpose:MarketPurpose='research'): Promise<CandleData> {
  const key = candleKey(symbol, resolution, from, to);
  return candleReads.read(purpose+':'+key, signal ?? new AbortController().signal, async owner => {
    if (purpose==='research') candleCache.delete(key);
    const endpoint = marketChartEndpoint(symbol,resolution,from,to);
    const data = await fetchLocal<CandleData>(endpoint, owner, purpose);
    owner.throwIfAborted();
    const check=assessHistory(data, new URLSearchParams(endpoint.split('?')[1]));
    if (check.mismatch) throw Error('The provider returned a different chart window.');
    if (purpose==='research' && check.accepted) {
      retainMarketRead(endpoint,data);
      candleCache.set(key, { at: Math.min(Date.now(),Date.parse(data.retrievedAt || '') || Date.now()), data });
    }
    return data;
  }, () => false);
}

export async function getMarketFlow(symbol: string, lookback = 30, depth: MarketFlowDepth = 'full'): Promise<MarketFlowSnapshot> {
  const normalized = symbol.trim().toUpperCase();
  const key = `${normalized}:${lookback}:${depth}`;
  const cached = marketFlowCache.get(key);
  const now = Date.now();
  if (cached) {
    if (cached.promise) return cached.promise;
    if (now - cached.timestamp < MARKET_FLOW_CACHE_TTL_MS) return cached.data;
  }

  const promise = fetchLocal<MarketFlowSnapshot>(`/flow?symbol=${encodeURIComponent(resolveMarketSymbol(normalized))}&lookback=${encodeURIComponent(String(lookback))}&depth=${encodeURIComponent(depth)}`)
    .then(async (data) => {
      marketFlowCache.set(key, { timestamp: Date.now(), data });
      return data;
    })
    .catch((error) => {
      marketFlowCache.delete(key);
      throw error;
    });
  marketFlowCache.set(key, { timestamp: now, data: cached?.data as MarketFlowSnapshot, promise });
  return promise;
}

export async function getMarketFlows(symbols: string[], lookback = 30, depth: MarketFlowDepth = 'full'): Promise<Record<string, MarketFlowSnapshot>> {
  const uniqueSymbols = Array.from(new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))).slice(0, 16);
  if (uniqueSymbols.length === 0) return {};
  const key = `${uniqueSymbols.slice().sort().join('|')}:${lookback}:${depth}`;
  const cached = marketFlowsCache.get(key);
  const now = Date.now();
  if (cached) {
    if (cached.promise) return cached.promise;
    if (now - cached.timestamp < MARKET_FLOW_CACHE_TTL_MS) return cached.data;
  }

  const requestSymbols = uniqueSymbols.map(resolveMarketSymbol);
  const promise = fetchLocal<Record<string, MarketFlowSnapshot>>(`/flows?symbols=${encodeURIComponent(requestSymbols.join(','))}&lookback=${encodeURIComponent(String(lookback))}&depth=${encodeURIComponent(depth)}`)
    .then(async (data) => {
      const mapped = Object.fromEntries(
        uniqueSymbols
          .map((symbol, index) => {
            const requestSymbol = requestSymbols[index];
            const flow = data[symbol] || data[requestSymbol];
            return flow ? [symbol, flow] as const : null;
          })
          .filter((entry): entry is readonly [string, MarketFlowSnapshot] => Boolean(entry))
      );
      marketFlowsCache.set(key, { timestamp: Date.now(), data: mapped });
      Object.entries(mapped).forEach(([symbol, flow]) => {
        marketFlowCache.set(`${symbol}:${lookback}:${depth}`, { timestamp: Date.now(), data: flow });
      });
      return mapped;
    })
    .catch((error) => {
      marketFlowsCache.delete(key);
      throw error;
    });
  marketFlowsCache.set(key, { timestamp: now, data: cached?.data || {}, promise });
  return promise;
}

export async function getMarketAnalysis(symbol: string): Promise<MarketAnalysisSnapshot> {
  const normalized = symbol.trim().toUpperCase();
  const cached = marketAnalysisCache.get(normalized);
  const now = Date.now();
  if (cached) {
    if (cached.promise) return cached.promise;
    if (now - cached.timestamp < MARKET_ANALYSIS_CACHE_TTL_MS) return cached.data;
  }

  const promise = fetchLocal<MarketAnalysisSnapshot>(`/analysis?symbol=${encodeURIComponent(resolveMarketSymbol(normalized))}`)
    .then((data) => {
      if (!isMarketAnalysisSnapshot(data)) throw new Error('The analysis reply was not a complete snapshot.');
      marketAnalysisCache.set(normalized, { timestamp: Date.now(), data });
      return data;
    })
    .catch((error) => {
      marketAnalysisCache.delete(normalized);
      throw error;
    });
  marketAnalysisCache.set(normalized, { timestamp: now, data: cached?.data as MarketAnalysisSnapshot, promise });
  return promise;
}

export async function getMarketAnalyses(symbols: string[],signal?:AbortSignal): Promise<Record<string, MarketAnalysisSnapshot>> {
  const uniqueSymbols = Array.from(new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))).slice(0, 12);
  if (uniqueSymbols.length === 0) return {};
  const key = uniqueSymbols.slice().sort().join('|');
  const cached = marketAnalysesCache.get(key);
  const now = Date.now();
  if (cached) {
    if (cached.promise&&!signal) return cached.promise;
    if (!cached.promise&&now - cached.timestamp < MARKET_ANALYSIS_CACHE_TTL_MS) return cached.data;
  }

  const requestSymbols = uniqueSymbols.map(resolveMarketSymbol);
  const promise = fetchLocal<Record<string, MarketAnalysisSnapshot>>(`/analyses?symbols=${encodeURIComponent(requestSymbols.join(','))}`,signal)
    .then(async (data) => {
      const mapped = Object.fromEntries(
        uniqueSymbols
          .map((symbol, index) => {
            const requestSymbol = requestSymbols[index];
            const analysis = data?.[symbol] || data?.[requestSymbol];
            return isMarketAnalysisSnapshot(analysis) ? [symbol, analysis] as const : null;
          })
          .filter((entry): entry is readonly [string, MarketAnalysisSnapshot] => Boolean(entry))
      );
      marketAnalysesCache.set(key, { timestamp: Date.now(), data: mapped });
      Object.entries(mapped).forEach(([symbol, analysis]) => {
        marketAnalysisCache.set(symbol, { timestamp: Date.now(), data: analysis });
      });
      return mapped;
    })
    .catch((error) => {
      if(!signal)marketAnalysesCache.delete(key);
      throw error;
    });
  if(!signal)marketAnalysesCache.set(key, { timestamp: now, data: cached?.data || {}, promise });
  return promise;
}

export async function getCompanyNews(symbol: string, from: string, to: string, signal?: AbortSignal): Promise<NewsArticle[]> {
  void from;
  void to;
  const normalizedSymbol = symbol.trim().toUpperCase();
  let failed = false;
  const primary = await fetchLocal<unknown>(`/news?symbol=${encodeURIComponent(normalizedSymbol)}`, signal)
    .then((data) => coerceNewsArticles(data, normalizedSymbol))
    .catch(() => { failed = true; return []; });
  if (primary.length > 0) return primary;
  if (signal?.aborted) throw signal.reason || new Error('News request cancelled.');
  const fallback = await fetchNewsFallback(normalizedSymbol).catch(() => []);
  // The provider did not answer and nothing else was found: that is not "no news", so the caller can offer Try again.
  if (failed && !fallback.length) throw new Error('News could not be read.');
  return fallback;
}

/** Dated Memory records about the issuer for chart markers: earnings and 8-K events, periodic reports, Memory articles. */
export interface TimelineMarker { date: string; kind: 'earnings' | 'event' | 'report' | 'news'; label: string; detail?: string; objectId: string; url?: string; memory?: IssuerNewsIdentity }
export async function getIssuerTimeline(symbol: string, from: string, to: string, signal?: AbortSignal): Promise<TimelineMarker[]> {
  const data = await fetchLocal<{ markers?: TimelineMarker[] }>(`/market/issuer/timeline?symbol=${encodeURIComponent(symbol.trim().toUpperCase())}&from=${from}&to=${to}`, signal);
  return data.markers || [];
}

/** Reporting about the issuer from canonical Memory articles (recorded links, then labelled name matches). */
export async function getIssuerNews(symbol: string, name: string, signal?: AbortSignal): Promise<NewsArticle[]> {
  const data = await fetchLocal<{ items?: IssuerNewsItem[] }>(
    `/market/issuer/news?symbol=${encodeURIComponent(symbol.trim().toUpperCase())}&name=${encodeURIComponent(name.slice(0, 200))}`, signal);
  return (data.items || []).map((item) => ({
    category: 'memory', datetime: Math.floor((Date.parse(item.publishedAt) || 0) / 1000), headline: item.title, id: hashNewsId(item.objectId), image: item.image,
    related: symbol, source: item.publisher, summary: item.summary, url: item.url,
    memory: {
      objectId: item.objectId, canonicalArticleId: item.canonicalArticleId, canonicalRevisionId: item.canonicalRevisionId,
      sourceId: item.sourceId, sourceHash: item.sourceHash, recordRevision: item.recordRevision,
      match: item.match, basis: item.basis, ...(item.bias ? { bias: item.bias } : {}), ...(item.factuality ? { factuality: item.factuality } : {}),
    },
  }));
}
/** One list: canonical Memory articles first (newest first), then provider items not already present by URL or headline. */
export function mergeIssuerNews(memory: NewsArticle[], provider: NewsArticle[]) {
  const key = (item: NewsArticle) => [item.url.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase(), item.headline.trim().toLowerCase()];
  const seen = new Set(memory.flatMap(key));
  return [...memory, ...provider.filter((item) => !key(item).some((value) => value && seen.has(value)))];
}

export async function getMarketNews(): Promise<NewsArticle[]> {
  const now = Date.now();
  if (marketNewsCache) {
    if (marketNewsCache.promise) {
      return marketNewsCache.promise;
    }
    if (marketNewsCache.data.length > 0 && now - marketNewsCache.timestamp < MARKET_NEWS_CACHE_TTL_MS) {
      return marketNewsCache.data;
    }
  }

  const previous = marketNewsCache?.data?.length ? marketNewsCache.data : [];
  const promise = fetchLocal<unknown>('/news')
    .then(async (data) => {
      let clean = coerceNewsArticles(data);
      if (clean.length === 0) {
        clean = await fetchNewsFallback().catch(() => []);
      }
      marketNewsCache = { timestamp: Date.now(), data: clean };
      return clean;
    })
    .catch(async () => {
      const fallback = await fetchNewsFallback().catch(() => []);
      const clean = fallback.length > 0 ? fallback : previous;
      marketNewsCache = clean.length > 0 ? { timestamp: Date.now(), data: clean } : null;
      return clean;
    });

  marketNewsCache = { timestamp: now, data: previous, promise };
  return promise;
}

export interface TickerAltData {
  congress: any[];
  wsb: any[];
  apps: any[];
  wikipedia: any[];
  patents: any[];
  sec: any[];
  openSecrets: any | null;
  capturedAt: number;
}

export async function getTickerAltData(symbol: string, companyName?: string): Promise<TickerAltData> {
  const entity = (companyName || symbol).trim();
  try {
    const [congress, wsb, apps, wikipedia, patents, openSecrets] = await Promise.all([
      fetchLocal<any[]>(`/alt/usaspending?keyword=${symbol}`).catch(() => []),
      fetchLocal<any[]>(`/alt/reddit?symbol=${symbol}`).catch(() => []),
      fetchLocal<any[]>(`/alt/itunes?term=${encodeURIComponent(entity)}`).catch(() => []),
      fetchLocal<any[]>(`/alt/wikipedia?article=${encodeURIComponent(entity.replace(/\s+/g, '_'))}`).catch(() => []),
      fetchLocal<any[]>(`/alt/uspto?assignee=${encodeURIComponent(entity)}`).catch(() => []),
      fetchLocal<any>(`/opensecrets/entity?symbol=${encodeURIComponent(symbol)}&companyName=${encodeURIComponent(entity)}&limit=6`).catch(() => null),
    ]);
    return { congress, wsb, apps, wikipedia, patents, sec: [], openSecrets, capturedAt: Date.now() };
  } catch (e) {
    return { congress: [], wsb: [], apps: [], wikipedia: [], patents: [], sec: [], openSecrets: null, capturedAt: Date.now() };
  }
}
