import { marketProviderSymbol } from '../shared/candleEvidence';
import { dailyPacket, HistoryOwner, type HistoryRequest } from './quotes/historyOwner';
import {companyWikipediaPage} from "../shared/wikiCompanies";
import { instrumentFromQuote } from "../shared/instrumentKey";
import {createOwnedReadCache} from './alternative-data/ownedReadCache';
import {readBoundedResponseBody} from '../../../platform/network/server/boundedResponseBody';
import { fetchFredSeries, registerPublicMarketContext } from "./alternative-data/publicContext";
import { defaultFetchJson, fetchIntradayBars } from "./quotes/realtimeSources";
import { getAlcoQuote, getAlcoQuotes } from "./quotes/service";
import type express from 'express';
import type { RequestHandler } from 'express';
import type YahooFinance from 'yahoo-finance2';
import crypto from 'node:crypto';
import { compareScreenMetrics } from '../shared/screenQuality';
import { LATE_FIELDS, NUMBER_FIELD_IDS, groupWords, lateRule, readScreenRules, rulePlaces, screenNumbers, testScreen, usesLateFields, type NumberField, type ScreenNumbers, type ScreenRules, type Verdict } from '../shared/screenRules';
import { BoundedRetentionCache } from '../../../platform/cache/server/boundedRetentionCache';
import { createHttpRequestLifetime, withHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { mergeEarnings } from '../shared/earningsForecast';
import { earningsRow, WatchedEarningsReader, watchedSymbols, WATCHED_EARNINGS_LIMIT } from './watchedEarnings';
import { KeptCalendar, withGrace } from './keptCalendar';
import { CompanyPeersReader, addedPeers, peerSymbol } from './companyPeers';
import { DividendReader, registerDividendRoute } from './dividends';
import { buildMarketFlowSnapshot, mergeFinraShortVolume, type MarketFlowCandle, type MarketFlowFinraShortVolume, type MarketFlowOwnership, type MarketFlowSnapshot } from '../ui/lib/marketFlow';
import { FinraShortDay } from './finraShortVolume';
import { analysisNumber, buildMarketAnalysisSnapshot, type MarketAnalysisSnapshot } from '../ui/lib/marketAnalysis';
import type { safeExternalFetch as externalFetch } from '../../../platform/network/server/safeExternalFetch';
import { providerDisplayName } from '../shared/providerName';
import type { getMarketNewsFeed as marketNews, toLegacyMarketArticle as marketArticle } from '../../global-feed/server/ingestion/unifiedNewsService';

export interface StockDeskDependencies {
  getEnv(...names: string[]): string;
  yahooFinance: InstanceType<typeof YahooFinance>;
  requireSensitiveRead: RequestHandler;
  safeExternalFetch: typeof externalFetch;
  readLimitedJson(response: Response, maxBytes: number): Promise<any>;
  getMarketNewsFeed: typeof marketNews;
  toLegacyMarketArticle: typeof marketArticle;
  /** Where the last good market calendar is kept between runs (one small file). Absent: memory only. */
  calendarFile?: string;
}

/** One runtime per server. No import-time caches, transport or provider creation.
 * The composition root retains environment, authorization and transport owners. */
/** A company's consensus for its next report (amounts in the reporting currency, revenue in units, not billions). */
export type EarningsConsensus = { reportDate: string; epsAverage: number | null; epsLow: number | null; epsHigh: number | null;
  revenueAverage: number | null; revenueLow: number | null; revenueHigh: number | null; observedAt: string; source: string };
export function createStockDeskRuntime(deps: StockDeskDependencies) {
  const { getEnv, yahooFinance, requireSensitiveRead, safeExternalFetch, readLimitedJson, getMarketNewsFeed, toLegacyMarketArticle } = deps;
  // BEGIN PRESERVED STOCK DESK
  /** A provider screen row (membership and screening fields). Displayed prices come from the real-time quote
   * service (getAlcoQuote); this shape never fills a missing high, low or open from other fields. */
  type AlcoQuotePayload = {
    symbol?: string;
    name?: string;
    c: number;
    d?: number;
    dp?: number;
    h?: number;
    l?: number;
    o?: number;
    pc?: number;
    v?: number;
  };

  const screenerCache = new BoundedRetentionCache<{ timestamp: number; movers: Array<{ rank: number; symbol: string; quote: AlcoQuotePayload }> }>({ maxEntries: 64, maxBytes: 2 * 1024 * 1024 }, value => value.timestamp + SCREENER_CACHE_TTL_MS);
  const alcoStockScreenerCache = new BoundedRetentionCache<{ timestamp: number; data: AlcoStockScreenerResponse }>({ maxEntries: 64, maxBytes: 4 * 1024 * 1024 }, value => value.timestamp + ALCO_STOCK_SCREENER_CACHE_TTL_MS);
  const screenCandidateCache = new BoundedRetentionCache<{ timestamp: number; candidates: AlcoScreenerCandidate[] }>({ maxEntries: 8, maxBytes: 6 * 1024 * 1024 }, value => value.timestamp + ALCO_STOCK_SCREENER_CACHE_TTL_MS);
  const VALUATION_INPUTS_TTL_MS = 6 * 60 * 60 * 1000;
  const valuationInputsCache = new BoundedRetentionCache<{ timestamp: number; data: any }>({ maxEntries: 64, maxBytes: 2 * 1024 * 1024 }, value => value.timestamp + VALUATION_INPUTS_TTL_MS);
  const marketFlowCache = new BoundedRetentionCache<{ timestamp: number; data: MarketFlowSnapshot }>({ maxEntries: 128, maxBytes: 4 * 1024 * 1024 }, value => value.timestamp + MARKET_FLOW_CACHE_TTL_MS);
  const ownershipCache = new BoundedRetentionCache<{ timestamp: number; data: MarketFlowOwnership }>({ maxEntries: 256, maxBytes: 4 * 1024 * 1024 }, value => value.timestamp + OWNERSHIP_CACHE_TTL_MS);
  const marketAnalysisCache = new BoundedRetentionCache<{ timestamp: number; data: MarketAnalysisSnapshot }>({ maxEntries: 128, maxBytes: 4 * 1024 * 1024 }, value => value.timestamp + MARKET_ANALYSIS_CACHE_TTL_MS);
  const marketAnalysisInflight = new Map<string, Promise<MarketAnalysisSnapshot>>();
  const finraShortVolumeCache = new BoundedRetentionCache<{ timestamp: number; rows: FinraShortDay | null }>({ maxEntries: 16, maxBytes: 16 * 1024 * 1024 }, value => value.timestamp + FINRA_SHORT_VOLUME_CACHE_TTL_MS);
  const finraShortVolumeInflight = new Map<string, Promise<FinraShortDay | null>>();
  const SCREENER_CACHE_TTL_MS = 45_000;
  const ALCO_STOCK_SCREENER_CACHE_TTL_MS = 90_000;
  const MARKET_FLOW_CACHE_TTL_MS = 5 * 60_000;
  const MARKET_ANALYSIS_CACHE_TTL_MS = 10 * 60_000;
  const OWNERSHIP_CACHE_TTL_MS = 6 * 60 * 60_000;
  const FINRA_SHORT_VOLUME_CACHE_TTL_MS = 12 * 60 * 60_000;
  const MARKET_FLOW_FINRA_LOOKBACK = 8;
  const MARKET_MOVER_UNIVERSE = [
    "SPY", "QQQ", "DIA", "IWM", "NVDA", "AAPL", "MSFT", "AMZN", "META", "GOOGL",
    "TSLA", "AMD", "AVGO", "NFLX", "SNOW", "SMCI", "COIN", "MSTR", "ARM", "MU",
    "JPM", "BAC", "XOM", "CVX", "UNH", "LLY", "NVO", "WMT", "COST", "HD",
    "V", "MA", "ORCL", "CRM", "ADBE", "SHOP", "UBER", "RIVN", "SOFI", "ROKU",
    "ARKK", "TLT", "GLD", "SLV", "USO", "HYG", "XLF", "XLK", "XLE", "XBI"
  ];
  type AlcoScreenerMode = "normal" | "prompt" | "hybrid";

  type AlcoScreenerFilters = {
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
    /** Number and choice rules in and, or and not groups (shared/screenRules.ts); every group must hold. */
    rules?: ScreenRules;
    sortBy?: string;
    sortDir?: "asc" | "desc";
    limit?: number;
  };

  type AlcoStockScreenerRequest = {
    mode?: AlcoScreenerMode;
    prompt?: string;
    filters?: AlcoScreenerFilters;
    symbols?: string[];
    /** The columns that the caller shows. Given, the per-company analyst and owner reads run only when a rule, the sort
     * or a column needs them; absent (older callers), they run as before. */
    columns?: string[];
  };

  type AlcoScreenerCandidate = {
    symbol: string;
    name: string;
    quote: AlcoQuotePayload;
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
    /** The day's change and volume exactly as the source gave them; absent when it did not. */
    dayChangePct?: number;
    dayVolume?: number;
    /** The time of the source's price, and whether its market was open then. */
    pricedAt?: number;
    marketOpen?: boolean;
    numbers?: ScreenNumbers;
  };

  type AlcoStockScreenerResponse = {
    ok: boolean;
    generatedAt: number;
    mode: AlcoScreenerMode;
    prompt: string;
    filters: AlcoScreenerFilters;
    results: AlcoScreenerCandidate[];
    /** Companies that were read and are not in `results`, for the picture of the screen: matches past the row limit, and
     * the largest companies that did not pass. */
    points: Array<{ symbol: string; name: string; match: boolean; numbers: ScreenNumbers }>;
    diagnostics: {
      provider: string;
      modules: string[];
      universeSize: number;
      prefilteredSize: number;
      enrichedSize: number;
      evaluatedSize?: number;
      matchedSize?: number;
      /** Companies that broke no rule, but for which the source gave no value that a rule needs. They do not match. */
      missingSize?: number;
      /** The newest price among the companies that were read, and whether the market was open then. */
      pricedAt?: string;
      marketOpen?: boolean;
      enrichmentAttemptedSize?: number;
      limited?: boolean;
      returnedSize: number;
      cacheTtlMs: number;
      guardrails: string[];
      caveats: string[];
    };
  };

  const ALCO_SCREENER_MODULES = [
    "most_actives",
    "day_gainers",
    "day_losers",
    "growth_technology_stocks",
    "undervalued_large_caps",
    "undervalued_growth_stocks",
    "aggressive_small_caps",
    "small_cap_gainers",
    "most_shorted_stocks",
    "portfolio_anchors",
  ] as const;

  const ALCO_SCREENER_MODULE_LABELS: Record<string, string> = {
    most_actives: "Most active",
    day_gainers: "Day gainers",
    day_losers: "Day losers",
    growth_technology_stocks: "Growth technology",
    undervalued_large_caps: "Undervalued large caps",
    undervalued_growth_stocks: "Undervalued growth",
    aggressive_small_caps: "Aggressive small caps",
    small_cap_gainers: "Small-cap gainers",
    most_shorted_stocks: "Most shorted",
    portfolio_anchors: "Portfolio anchors",
  };

  const ALCO_SCREENER_DEFAULT_FILTERS: Required<Pick<AlcoScreenerFilters,
    "universe" | "marketCap" | "sector" | "industry" | "exchange" | "price" | "volume" | "performance" | "valuation" | "dividend" | "analyst" | "ownership" | "technical" | "sortBy" | "sortDir" | "limit"
  >> = {
    universe: "broad",
    marketCap: "any",
    sector: "any",
    industry: "any",
    exchange: "any",
    price: "any",
    volume: "any",
    performance: "any",
    valuation: "any",
    dividend: "any",
    analyst: "any",
    ownership: "any",
    technical: "any",
    sortBy: "score",
    sortDir: "desc",
    limit: 25,
  };

  const ALCO_SCREENER_ALLOWED_VALUES: Record<keyof Omit<AlcoScreenerFilters, "priceMin" | "priceMax" | "volumeMin" | "limit" | "rules">, Set<string>> = {
    universe: new Set(["broad", ...ALCO_SCREENER_MODULES]),
    marketCap: new Set(["any", "mega", "large", "mid", "small", "micro"]),
    sector: new Set(["any", "technology", "healthcare", "financial", "consumer-cyclical", "consumer-defensive", "energy", "industrials", "communication-services", "basic-materials", "real-estate", "utilities"]),
    industry: new Set(["any", "biotechnology", "semiconductors", "software", "banks", "oil-gas", "retail", "auto", "pharmaceuticals", "cybersecurity", "ai-infrastructure"]),
    exchange: new Set(["any", "nasdaq", "nyse", "amex"]),
    price: new Set(["any", "under5", "under10", "over20", "over50", "custom"]),
    volume: new Set(["any", "over100k", "over500k", "over1m", "relativeHigh"]),
    performance: new Set(["any", "gainers", "losers", "strongGainers", "nearHigh", "nearLow", "above50d", "below50d"]),
    valuation: new Set(["any", "lowPe", "lowPb", "profitable", "value"]),
    dividend: new Set(["any", "none", "positive", "over2", "over4"]),
    analyst: new Set(["any", "buyOrBetter", "strongBuy", "upside"]),
    ownership: new Set(["any", "highInstitutional", "lowInstitutional", "highShortFloat", "insiderAligned"]),
    technical: new Set(["any", "above50d", "below50d", "above200d", "below200d", "goldenCross", "oversold", "overbought"]),
    sortBy: new Set(["score", "marketCap", "volume", "changePct", "pe", "dividendYield", "analyst", "shortFloat", "upside", ...NUMBER_FIELD_IDS]),
    sortDir: new Set(["asc", "desc"]),
  };

  const ALCO_SCREENER_SECTOR_ALIASES: Record<string, string> = {
    tech: "technology",
    technology: "technology",
    software: "technology",
    semiconductor: "technology",
    semiconductors: "technology",
    chip: "technology",
    chips: "technology",
    healthcare: "healthcare",
    health: "healthcare",
    biotech: "healthcare",
    pharma: "healthcare",
    financial: "financial",
    financials: "financial",
    bank: "financial",
    banks: "financial",
    energy: "energy",
    oil: "energy",
    gas: "energy",
    industrial: "industrials",
    industrials: "industrials",
    utility: "utilities",
    utilities: "utilities",
    realestate: "real-estate",
    "real estate": "real-estate",
    consumer: "consumer-cyclical",
    retail: "consumer-cyclical",
    communication: "communication-services",
    media: "communication-services",
    materials: "basic-materials",
  };

  const ALCO_SCREENER_BASE_UNIVERSE = [
    ...MARKET_MOVER_UNIVERSE,
    "BRK-B", "BRK-A", "TSM", "ASML", "SAP", "NOW", "SNOW", "NET", "CRWD", "PANW", "ZS", "DDOG", "MDB", "TEAM",
    "INTC", "QCOM", "TXN", "AMAT", "LRCX", "KLAC", "ADI", "MRVL", "ON", "DELL", "HPE", "IBM",
    "PFE", "MRK", "ABBV", "TMO", "ABT", "DHR", "ISRG", "VRTX", "REGN", "GILD", "AMGN", "BIIB", "MRNA",
    "GS", "MS", "WFC", "C", "AXP", "BLK", "SCHW", "PYPL", "SQ", "HOOD",
    "CAT", "DE", "GE", "BA", "LMT", "RTX", "NOC", "HON", "UPS", "FDX",
    "DIS", "CMCSA", "TMUS", "VZ", "T", "EA", "TTWO", "RBLX",
    "MCD", "SBUX", "NKE", "LOW", "TGT", "DG", "DLTR", "TJX",
    "KO", "PEP", "PG", "CL", "KMB", "PM", "MO",
    "NEE", "DUK", "SO", "AEP", "ENPH", "FSLR",
    "O", "PLD", "AMT", "EQIX", "SPG",
    "BABA", "PDD", "JD", "MELI", "SE", "BIDU", "LI", "NIO", "XPEV",
    "SNAP", "PINS", "ETSY", "ABNB", "BKNG", "DAL", "UAL", "CCL", "RCL",
    "F", "GM", "LCID", "QS", "CHPT", "RIOT", "MARA", "WULF", "CLSK",
  ].filter((symbol, index, symbols) => symbols.indexOf(symbol) === index);

  const ALCO_SCREENER_SYMBOL_CLASSIFICATIONS: Record<string, { sector: string; industry: string }> = {
    NVDA: { sector: "Technology", industry: "Semiconductors" },
    AVGO: { sector: "Technology", industry: "Semiconductors" },
    AMD: { sector: "Technology", industry: "Semiconductors" },
    MU: { sector: "Technology", industry: "Semiconductors" },
    INTC: { sector: "Technology", industry: "Semiconductors" },
    QCOM: { sector: "Technology", industry: "Semiconductors" },
    ARM: { sector: "Technology", industry: "Semiconductors" },
    MRVL: { sector: "Technology", industry: "Semiconductors" },
    TSM: { sector: "Technology", industry: "Semiconductors" },
    ASML: { sector: "Technology", industry: "Semiconductor Equipment" },
    AMAT: { sector: "Technology", industry: "Semiconductor Equipment" },
    LRCX: { sector: "Technology", industry: "Semiconductor Equipment" },
    KLAC: { sector: "Technology", industry: "Semiconductor Equipment" },
    TXN: { sector: "Technology", industry: "Semiconductors" },
    ADI: { sector: "Technology", industry: "Semiconductors" },
    ON: { sector: "Technology", industry: "Semiconductors" },
    AAPL: { sector: "Technology", industry: "Consumer Electronics" },
    MSFT: { sector: "Technology", industry: "Software" },
    GOOGL: { sector: "Communication Services", industry: "Internet Content" },
    META: { sector: "Communication Services", industry: "Internet Content" },
    AMZN: { sector: "Consumer Cyclical", industry: "Internet Retail" },
    ORCL: { sector: "Technology", industry: "Software" },
    CRM: { sector: "Technology", industry: "Software" },
    ADBE: { sector: "Technology", industry: "Software" },
    NOW: { sector: "Technology", industry: "Software" },
    SNOW: { sector: "Technology", industry: "Software" },
    NET: { sector: "Technology", industry: "Software" },
    DDOG: { sector: "Technology", industry: "Software" },
    MDB: { sector: "Technology", industry: "Software" },
    TEAM: { sector: "Technology", industry: "Software" },
    CRWD: { sector: "Technology", industry: "Cybersecurity" },
    PANW: { sector: "Technology", industry: "Cybersecurity" },
    ZS: { sector: "Technology", industry: "Cybersecurity" },
    JPM: { sector: "Financial", industry: "Banks" },
    BAC: { sector: "Financial", industry: "Banks" },
    WFC: { sector: "Financial", industry: "Banks" },
    C: { sector: "Financial", industry: "Banks" },
    GS: { sector: "Financial", industry: "Capital Markets" },
    MS: { sector: "Financial", industry: "Capital Markets" },
    XOM: { sector: "Energy", industry: "Oil and Gas" },
    CVX: { sector: "Energy", industry: "Oil and Gas" },
    USO: { sector: "Energy", industry: "Oil and Gas ETF" },
    UNH: { sector: "Healthcare", industry: "Healthcare Plans" },
    LLY: { sector: "Healthcare", industry: "Pharmaceuticals" },
    NVO: { sector: "Healthcare", industry: "Pharmaceuticals" },
    PFE: { sector: "Healthcare", industry: "Pharmaceuticals" },
    MRK: { sector: "Healthcare", industry: "Pharmaceuticals" },
    ABBV: { sector: "Healthcare", industry: "Pharmaceuticals" },
    VRTX: { sector: "Healthcare", industry: "Biotechnology" },
    REGN: { sector: "Healthcare", industry: "Biotechnology" },
    GILD: { sector: "Healthcare", industry: "Biotechnology" },
    AMGN: { sector: "Healthcare", industry: "Biotechnology" },
    BIIB: { sector: "Healthcare", industry: "Biotechnology" },
    MRNA: { sector: "Healthcare", industry: "Biotechnology" },
    TSLA: { sector: "Consumer Cyclical", industry: "Auto" },
    F: { sector: "Consumer Cyclical", industry: "Auto" },
    GM: { sector: "Consumer Cyclical", industry: "Auto" },
    RIVN: { sector: "Consumer Cyclical", industry: "Auto" },
    LCID: { sector: "Consumer Cyclical", industry: "Auto" },
    WMT: { sector: "Consumer Defensive", industry: "Retail" },
    COST: { sector: "Consumer Defensive", industry: "Retail" },
    HD: { sector: "Consumer Cyclical", industry: "Retail" },
    TGT: { sector: "Consumer Defensive", industry: "Retail" },
    KO: { sector: "Consumer Defensive", industry: "Beverages" },
    PEP: { sector: "Consumer Defensive", industry: "Beverages" },
    PG: { sector: "Consumer Defensive", industry: "Household Products" },
    BA: { sector: "Industrials", industry: "Aerospace" },
    LMT: { sector: "Industrials", industry: "Defense" },
    RTX: { sector: "Industrials", industry: "Defense" },
    NOC: { sector: "Industrials", industry: "Defense" },
    CAT: { sector: "Industrials", industry: "Machinery" },
    DE: { sector: "Industrials", industry: "Machinery" },
    NEE: { sector: "Utilities", industry: "Utilities" },
    DUK: { sector: "Utilities", industry: "Utilities" },
    SO: { sector: "Utilities", industry: "Utilities" },
    O: { sector: "Real Estate", industry: "REIT" },
    PLD: { sector: "Real Estate", industry: "REIT" },
    AMT: { sector: "Real Estate", industry: "REIT" },
    EQIX: { sector: "Real Estate", industry: "REIT" },
    SPY: { sector: "ETF", industry: "Broad Market ETF" },
    QQQ: { sector: "ETF", industry: "Technology ETF" },
    XLK: { sector: "ETF", industry: "Technology ETF" },
    XLE: { sector: "ETF", industry: "Energy ETF" },
    XLF: { sector: "ETF", industry: "Financial ETF" },
    XBI: { sector: "ETF", industry: "Biotechnology ETF" },
  };

  function resolveMarketSymbol(symbolInput: string) {
    const requested = symbolInput.trim().toUpperCase();
    return {
      requested,
      fetchSymbol: marketProviderSymbol(requested),
    };
  }

  function marketNumber(value: unknown, fallback = 0) {
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function clampMarketInt(value: unknown, min: number, max: number) {
    const parsed = Number.parseInt(String(value ?? ""), 10);
    const safe = Number.isFinite(parsed) ? parsed : min;
    return Math.max(min, Math.min(max, safe));
  }

  function normalizeFlowCandle(quote: any): MarketFlowCandle | null {
    const date = quote?.date instanceof Date ? quote.date : new Date(quote?.date);
    const timestamp = Math.floor(date.getTime() / 1000);
    const open = marketNumber(quote?.open, NaN);
    const high = marketNumber(quote?.high, NaN);
    const low = marketNumber(quote?.low, NaN);
    const close = marketNumber(quote?.close, NaN);
    const volume = marketNumber(quote?.volume, NaN);
    if (![timestamp, open, high, low, close, volume].every(Number.isFinite)) return null;
    if (open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume <= 0) return null;
    return { timestamp, open, high, low, close, volume };
  }

  function toYahooPercent(value: unknown): number | undefined {
    const parsed = marketNumber(value, NaN);
    if (!Number.isFinite(parsed)) return undefined;
    return parsed;
  }

  function optionalMarketNumber(value: unknown): number | undefined {
    const parsed = marketNumber(value, NaN);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  function marketFieldNumber(value: unknown, fallback = 0) {
    if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
    if (value && typeof value === "object") {
      const raw = (value as { raw?: unknown }).raw;
      if (typeof raw === "number" && Number.isFinite(raw)) return raw;
      const fmt = (value as { fmt?: unknown }).fmt;
      if (typeof fmt === "string") {
        const parsed = Number(fmt.replace(/[$,%\s,]/g, ""));
        return Number.isFinite(parsed) ? parsed : fallback;
      }
    }
    if (typeof value === "string") {
      const parsed = Number(value.replace(/[$,%\s,]/g, ""));
      return Number.isFinite(parsed) ? parsed : fallback;
    }
    return fallback;
  }

  function optionalMarketFieldNumber(value: unknown): number | undefined {
    const parsed = marketFieldNumber(value, NaN);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  function normalizeScreenerText(value: unknown) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function normalizeScreenerKey(value: unknown) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/&/g, "and")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function normalizeDividendPercent(value: unknown, unit: "percent" | "ratio" = "percent") {
    const parsed = optionalMarketFieldNumber(value);
    if (!Number.isFinite(parsed)) return undefined;
    const numeric = parsed as number;
    return numeric < 0 ? undefined : unit === "ratio" ? numeric * 100 : numeric;
  }

  function normalizeScreenerRatioPercent(value?: number) {
    if (!Number.isFinite(value)) return undefined;
    const numeric = value as number;
    return numeric < 0 ? undefined : numeric * 100;
  }

  function parseAnalystRating(value: unknown) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    const parsed = Number.parseFloat(String(value || ""));
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  function analystLabelFromRating(value?: number) {
    if (!Number.isFinite(value)) return undefined;
    if ((value as number) <= 1.8) return "Strong Buy";
    if ((value as number) <= 2.5) return "Buy";
    if ((value as number) <= 3.3) return "Hold";
    if ((value as number) <= 4) return "Underperform";
    return "Sell";
  }

  function isAlcoScreenerSymbol(symbol: string) {
    return /^[A-Z0-9.\-^=]{1,16}$/.test(symbol) && !symbol.includes(" ");
  }

  function withUnique<T>(values: T[]) {
    return values.filter((value, index, array) => array.indexOf(value) === index);
  }

  function sanitizeAlcoScreenerMode(value: unknown): AlcoScreenerMode {
    return value === "prompt" || value === "hybrid" ? value : "normal";
  }

  function sanitizeAlcoScreenerFilterValue<K extends keyof AlcoScreenerFilters>(
    key: K,
    value: AlcoScreenerFilters[K],
    fallback: string
  ) {
    const raw = String(value || "").trim().toLowerCase();
    const normalized = normalizeScreenerKey(value);
    const allowed = ALCO_SCREENER_ALLOWED_VALUES[key as keyof typeof ALCO_SCREENER_ALLOWED_VALUES];
    // Preserve canonical camel-case values; lowercasing used to silently drop many UI filters.
    return [...(allowed || [])].find(option => option.toLowerCase() === raw || normalizeScreenerKey(option) === normalized) || fallback;
  }

  function sanitizeAlcoScreenerFilters(input?: AlcoScreenerFilters): AlcoScreenerFilters {
    const source = input || {};
    const filters: AlcoScreenerFilters = {
      universe: sanitizeAlcoScreenerFilterValue("universe", source.universe, ALCO_SCREENER_DEFAULT_FILTERS.universe),
      marketCap: sanitizeAlcoScreenerFilterValue("marketCap", source.marketCap, ALCO_SCREENER_DEFAULT_FILTERS.marketCap),
      sector: sanitizeAlcoScreenerFilterValue("sector", source.sector, ALCO_SCREENER_DEFAULT_FILTERS.sector),
      industry: sanitizeAlcoScreenerFilterValue("industry", source.industry, ALCO_SCREENER_DEFAULT_FILTERS.industry),
      exchange: sanitizeAlcoScreenerFilterValue("exchange", source.exchange, ALCO_SCREENER_DEFAULT_FILTERS.exchange),
      price: sanitizeAlcoScreenerFilterValue("price", source.price, ALCO_SCREENER_DEFAULT_FILTERS.price),
      volume: sanitizeAlcoScreenerFilterValue("volume", source.volume, ALCO_SCREENER_DEFAULT_FILTERS.volume),
      performance: sanitizeAlcoScreenerFilterValue("performance", source.performance, ALCO_SCREENER_DEFAULT_FILTERS.performance),
      valuation: sanitizeAlcoScreenerFilterValue("valuation", source.valuation, ALCO_SCREENER_DEFAULT_FILTERS.valuation),
      dividend: sanitizeAlcoScreenerFilterValue("dividend", source.dividend, ALCO_SCREENER_DEFAULT_FILTERS.dividend),
      analyst: sanitizeAlcoScreenerFilterValue("analyst", source.analyst, ALCO_SCREENER_DEFAULT_FILTERS.analyst),
      ownership: sanitizeAlcoScreenerFilterValue("ownership", source.ownership, ALCO_SCREENER_DEFAULT_FILTERS.ownership),
      technical: sanitizeAlcoScreenerFilterValue("technical", source.technical, ALCO_SCREENER_DEFAULT_FILTERS.technical),
      sortBy: sanitizeAlcoScreenerFilterValue("sortBy", source.sortBy, ALCO_SCREENER_DEFAULT_FILTERS.sortBy),
      sortDir: sanitizeAlcoScreenerFilterValue("sortDir", source.sortDir, ALCO_SCREENER_DEFAULT_FILTERS.sortDir) as "asc" | "desc",
      limit: source.limit === undefined ? ALCO_SCREENER_DEFAULT_FILTERS.limit : clampMarketInt(source.limit, 10, 60),
    };

    if (filters.price === "custom") {
      filters.priceMin = optionalMarketFieldNumber(source.priceMin);
      filters.priceMax = optionalMarketFieldNumber(source.priceMax);
    }
    if (source.volumeMin !== undefined) {
      filters.volumeMin = optionalMarketFieldNumber(source.volumeMin);
    }
    // Rules are read whole or refused (400): a rule dropped here would widen the screen without a word.
    const rules = readScreenRules(source.rules);
    if (rules) filters.rules = rules;
    return filters;
  }

  function parsePromptFilters(prompt: string, baseFilters: AlcoScreenerFilters): AlcoScreenerFilters {
    const filters: AlcoScreenerFilters = { ...baseFilters };
    const compact = prompt.toLowerCase().replace(/[^\w\s.$%-]+/g, " ").replace(/\s+/g, " ").trim();
    const has = (...terms: string[]) => terms.some((term) => compact.includes(term));

    if (!compact) return filters;

    if (has("most active", "high volume", "unusual volume", "volume")) {
      filters.universe = filters.universe === "broad" ? "most_actives" : filters.universe;
      filters.volume = filters.volume === "any" ? "over500k" : filters.volume;
    }
    if (has("gainer", "green today", "up today", "momentum")) {
      filters.universe = "day_gainers";
      filters.performance = filters.performance === "any" ? "gainers" : filters.performance;
    }
    if (has("loser", "down today", "red today", "selloff", "sold off")) {
      filters.universe = "day_losers";
      filters.performance = filters.performance === "any" ? "losers" : filters.performance;
    }
    if (has("undervalued", "value stock", "cheap valuation", "low pe", "low p e")) {
      filters.universe = filters.universe === "broad" ? "undervalued_large_caps" : filters.universe;
      filters.valuation = has("low pb", "low p b", "book value") ? "lowPb" : "value";
    }
    if (has("growth", "high growth")) filters.universe = filters.universe === "broad" ? "growth_technology_stocks" : filters.universe;
    if (has("small cap", "small-cap")) {
      filters.universe = filters.universe === "broad" ? "aggressive_small_caps" : filters.universe;
      filters.marketCap = filters.marketCap === "any" ? "small" : filters.marketCap;
    }
    if (has("micro cap", "micro-cap")) filters.marketCap = "micro";
    if (has("mega cap", "mega-cap")) filters.marketCap = "mega";
    if (has("large cap", "large-cap")) filters.marketCap = "large";
    if (has("mid cap", "mid-cap")) filters.marketCap = "mid";
    if (has("short squeeze", "shorted", "high short")) {
      filters.universe = filters.universe === "broad" ? "most_shorted_stocks" : filters.universe;
      filters.ownership = "highShortFloat";
    }
    if (has("dividend", "yield")) filters.dividend = has("high dividend", "high yield", "yield over 4") || /(?:over|above|>)\s*4(?:\s*(?:percent|%))?/.test(compact) ? "over4" : /(?:over|above|>)\s*2(?:\s*(?:percent|%))?/.test(compact) ? "over2" : "positive";
    if (has("analyst", "buy rated", "strong buy", "wall street")) filters.analyst = has("strong buy") ? "strongBuy" : "buyOrBetter";
    if (has("upside", "price target")) filters.analyst = "upside";
    if (has("institutional", "institutions", "fund ownership")) filters.ownership = "highInstitutional";
    if (has("insider", "management owns", "founder led")) filters.ownership = "insiderAligned";
    if (has("oversold", "near low", "52 week low", "52-week low")) {
      filters.technical = "oversold";
      filters.performance = filters.performance === "any" ? "nearLow" : filters.performance;
    }
    if (has("overbought", "near high", "52 week high", "52-week high", "breakout")) {
      filters.technical = has("breakout") ? "above50d" : "overbought";
      filters.performance = filters.performance === "any" ? "nearHigh" : filters.performance;
    }
    if (has("golden cross")) filters.technical = "goldenCross";
    if (has("penny", "under $5", "under 5")) {
      filters.price = "under5";
      filters.volume = filters.volume === "any" ? "over100k" : filters.volume;
    }
    if (has("under $10", "under 10")) filters.price = "under10";

    Object.entries(ALCO_SCREENER_SECTOR_ALIASES).forEach(([term, sector]) => {
      if (has(term)) filters.sector = sector;
    });
    if (has("biotech")) filters.industry = "biotechnology";
    if (has("semiconductor", "semiconductors", "chips", "chip stocks")) filters.industry = "semiconductors";
    if (has("cybersecurity", "cyber security")) filters.industry = "cybersecurity";
    if (has("ai infrastructure", "ai infra", "data center", "datacenter")) filters.industry = "ai-infrastructure";
    if (has("software", "saas")) filters.industry = "software";
    if (has("oil and gas", "oil gas")) filters.industry = "oil-gas";
    if (has("nasdaq")) filters.exchange = "nasdaq";
    if (has("nyse")) filters.exchange = "nyse";

    return sanitizeAlcoScreenerFilters(filters);
  }

  function sanitizeAlcoScreenerRequest(body: any): AlcoStockScreenerRequest {
    const mode = sanitizeAlcoScreenerMode(body?.mode);
    const prompt = normalizeScreenerText(body?.prompt).slice(0, 700);
    const baseFilters = sanitizeAlcoScreenerFilters(body?.filters);
    const filters = mode === "prompt" || mode === "hybrid" ? parsePromptFilters(prompt, mode === "prompt" ? sanitizeAlcoScreenerFilters({}) : baseFilters) : baseFilters;
    const rawSymbols: string[] = Array.isArray(body?.symbols)
      ? (body.symbols as unknown[])
          .map((symbol: unknown) => String(symbol || "").trim().toUpperCase())
          .filter((symbol: string) => isAlcoScreenerSymbol(symbol))
      : [];
    const symbols = withUnique(rawSymbols).slice(0, 80);
    const columns = Array.isArray(body?.columns) ? withUnique((body.columns as unknown[]).map(String).filter((column) => (NUMBER_FIELD_IDS as string[]).includes(column))) : undefined;
    return { mode, prompt, filters, symbols, ...(columns ? { columns } : {}) };
  }

  function marketCapBucket(value?: number) {
    if (!Number.isFinite(value)) return "unknown";
    const cap = value as number;
    if (cap >= 200_000_000_000) return "mega";
    if (cap >= 10_000_000_000) return "large";
    if (cap >= 2_000_000_000) return "mid";
    if (cap >= 300_000_000) return "small";
    return "micro";
  }

  function sectorMatches(candidate: AlcoScreenerCandidate, filter: string) {
    if (filter === "any") return true;
    const sector = normalizeScreenerKey(candidate.sector);
    if (filter === "financial") return sector.includes("financial");
    if (filter === "real-estate") return sector.includes("real-estate");
    if (filter === "communication-services") return sector.includes("communication");
    if (filter === "consumer-cyclical") return sector.includes("consumer-cyclical") || sector.includes("consumer-discretionary");
    if (filter === "consumer-defensive") return sector.includes("consumer-defensive") || sector.includes("consumer-staples");
    return sector.includes(filter);
  }

  function industryMatches(candidate: AlcoScreenerCandidate, filter: string) {
    if (filter === "any") return true;
    const haystack = normalizeScreenerKey(candidate.industry);
    const groups: Record<string, string[]> = {
      biotechnology: ["biotechnology", "biotech"],
      semiconductors: ["semiconductor", "semiconductors", "chip"],
      software: ["software", "application", "infrastructure", "saas"],
      banks: ["bank", "banks", "banking"],
      "oil-gas": ["oil", "gas", "energy", "exploration"],
      retail: ["retail", "stores", "ecommerce", "e-commerce"],
      auto: ["auto", "automobile", "vehicle", "ev"],
      pharmaceuticals: ["pharmaceutical", "drug", "therapeutic"],
      cybersecurity: ["security", "cybersecurity", "cyber-security"],
      "ai-infrastructure": ["semiconductor", "infrastructure", "data", "cloud", "hardware", "networking"],
    };
    return (groups[filter] || [filter]).some((term) => haystack.includes(term));
  }

  function exchangeMatches(candidate: AlcoScreenerCandidate, filter: string) {
    if (filter === "any") return true;
    const exchange = normalizeScreenerKey(candidate.exchange);
    if (filter === "nasdaq") return exchange.includes("nasdaq") || exchange === "nms" || exchange === "ngm" || exchange === "ncm";
    if (filter === "nyse") return exchange.includes("nyse") || exchange === "nyq";
    if (filter === "amex") return exchange.includes("amex") || exchange.includes("nyse-american");
    return exchange.includes(filter);
  }

  function pricePasses(candidate: AlcoScreenerCandidate, filters: AlcoScreenerFilters) {
    const price = candidate.quote.c;
    switch (filters.price) {
      case "under5": return price > 0 && price < 5;
      case "under10": return price > 0 && price < 10;
      case "over20": return price >= 20;
      case "over50": return price >= 50;
      case "custom": {
        const min = Number.isFinite(filters.priceMin) ? filters.priceMin as number : 0;
        const max = Number.isFinite(filters.priceMax) ? filters.priceMax as number : Number.POSITIVE_INFINITY;
        return price >= min && price <= max;
      }
      default:
        return price > 0;
    }
  }

  function volumePasses(candidate: AlcoScreenerCandidate, filters: AlcoScreenerFilters) {
    const volume = candidate.quote.v || 0;
    const average = candidate.avgVolume || 0;
    if (Number.isFinite(filters.volumeMin) && volume < (filters.volumeMin as number)) return false;
    switch (filters.volume) {
      case "over100k": return volume >= 100_000;
      case "over500k": return volume >= 500_000;
      case "over1m": return volume >= 1_000_000;
      case "relativeHigh": return average > 0 && volume / average >= 1.5;
      default:
        return true;
    }
  }

  function distancePct(value?: number, reference?: number) {
    if (!Number.isFinite(value) || !Number.isFinite(reference) || !reference) return undefined;
    return (((value as number) - (reference as number)) / (reference as number)) * 100;
  }

  function performancePasses(candidate: AlcoScreenerCandidate, filter?: string) {
    const price = candidate.quote.c;
    const changePct = candidate.quote.dp || 0;
    const nearHigh = distancePct(price, candidate.fiftyTwoWeekHigh);
    const nearLow = distancePct(price, candidate.fiftyTwoWeekLow);
    switch (filter) {
      case "gainers": return changePct > 0;
      case "strongGainers": return changePct >= 3;
      case "losers": return changePct < 0;
      case "nearHigh": return Number.isFinite(nearHigh) ? Math.abs(nearHigh as number) <= 8 : false;
      case "nearLow": return Number.isFinite(nearLow) ? (nearLow as number) <= 12 : false;
      case "above50d": return Number.isFinite(candidate.fiftyDayAverage) ? price >= (candidate.fiftyDayAverage as number) : false;
      case "below50d": return Number.isFinite(candidate.fiftyDayAverage) ? price < (candidate.fiftyDayAverage as number) : false;
      default:
        return true;
    }
  }

  function valuationPasses(candidate: AlcoScreenerCandidate, filter?: string) {
    const pe = candidate.pe;
    const pb = candidate.priceToBook;
    switch (filter) {
      case "lowPe": return Number.isFinite(pe) && (pe as number) > 0 && (pe as number) <= 18;
      case "lowPb": return Number.isFinite(pb) && (pb as number) > 0 && (pb as number) <= 2;
      case "profitable": return Number.isFinite(pe) && (pe as number) > 0;
      case "value": return (
        (Number.isFinite(pe) && (pe as number) > 0 && (pe as number) <= 24) ||
        (Number.isFinite(pb) && (pb as number) > 0 && (pb as number) <= 3) ||
        (Number.isFinite(candidate.dividendYield) && (candidate.dividendYield as number) >= 2)
      );
      default:
        return true;
    }
  }

  function dividendPasses(candidate: AlcoScreenerCandidate, filter?: string) {
    const yieldPct = candidate.dividendYield;
    if (filter && filter !== "any" && !Number.isFinite(yieldPct)) return false;
    switch (filter) {
      case "none": return yieldPct <= 0;
      case "positive": return yieldPct > 0;
      case "over2": return yieldPct >= 2;
      case "over4": return yieldPct >= 4;
      default:
        return true;
    }
  }

  function analystPasses(candidate: AlcoScreenerCandidate, filter?: string) {
    const rating = candidate.analystRating;
    const upside = candidate.targetUpsidePct;
    switch (filter) {
      case "strongBuy": return Number.isFinite(rating) && (rating as number) <= 1.8;
      case "buyOrBetter": return Number.isFinite(rating) && (rating as number) <= 2.5;
      case "upside": return Number.isFinite(upside) && (upside as number) >= 10;
      default:
        return true;
    }
  }

  function ownershipPasses(candidate: AlcoScreenerCandidate, filter?: string) {
    switch (filter) {
      case "highInstitutional": return Number.isFinite(candidate.institutionalOwnershipPct) && (candidate.institutionalOwnershipPct as number) >= 55;
      case "lowInstitutional": return Number.isFinite(candidate.institutionalOwnershipPct) && (candidate.institutionalOwnershipPct as number) <= 25;
      case "highShortFloat": return Number.isFinite(candidate.shortFloatPct) && (candidate.shortFloatPct as number) >= 8;
      case "insiderAligned": return Number.isFinite(candidate.insiderOwnershipPct) && (candidate.insiderOwnershipPct as number) >= 5;
      default:
        return true;
    }
  }

  function technicalPasses(candidate: AlcoScreenerCandidate, filter?: string) {
    const price = candidate.quote.c;
    const sma50 = candidate.fiftyDayAverage;
    const sma200 = candidate.twoHundredDayAverage;
    const nearHigh = distancePct(price, candidate.fiftyTwoWeekHigh);
    const nearLow = distancePct(price, candidate.fiftyTwoWeekLow);
    switch (filter) {
      case "above50d": return Number.isFinite(sma50) && price >= (sma50 as number);
      case "below50d": return Number.isFinite(sma50) && price < (sma50 as number);
      case "above200d": return Number.isFinite(sma200) && price >= (sma200 as number);
      case "below200d": return Number.isFinite(sma200) && price < (sma200 as number);
      case "goldenCross": return Number.isFinite(sma50) && Number.isFinite(sma200) && (sma50 as number) > (sma200 as number) && price >= (sma50 as number);
      case "oversold": return (
        (Number.isFinite(nearLow) && (nearLow as number) <= 15) ||
        (Number.isFinite(sma50) && price < (sma50 as number) && (candidate.quote.dp || 0) < 0)
      );
      case "overbought": return (
        (Number.isFinite(nearHigh) && Math.abs(nearHigh as number) <= 8) ||
        (Number.isFinite(sma50) && price > (sma50 as number) && (candidate.quote.dp || 0) > 2)
      );
      default:
        return true;
    }
  }

  /** A company as the shared strict test reads it. A choice that the source did not give is unknown, not a "no". */
  function screenRuleRow(candidate: AlcoScreenerCandidate) {
    return { numbers: screenNumbers(candidate), choice: (field: "sector" | "industry" | "exchange", value: string): Verdict => !candidate[field] ? undefined
      : field === "sector" ? sectorMatches(candidate, value) : field === "industry" ? industryMatches(candidate, value) : exchangeMatches(candidate, value) };
  }

  function passesAlcoScreenerFilters(candidate: AlcoScreenerCandidate, filters: AlcoScreenerFilters, includeAnalysisFilters: boolean) {
    if (filters.marketCap !== "any" && marketCapBucket(candidate.marketCap) !== filters.marketCap) return false;
    if (!sectorMatches(candidate, filters.sector || "any")) return false;
    if (!industryMatches(candidate, filters.industry || "any")) return false;
    if (!exchangeMatches(candidate, filters.exchange || "any")) return false;
    if (!pricePasses(candidate, filters)) return false;
    if (!volumePasses(candidate, filters)) return false;
    if (!performancePasses(candidate, filters.performance)) return false;
    if (!valuationPasses(candidate, filters.valuation)) return false;
    if (!dividendPasses(candidate, filters.dividend)) return false;
    if (!technicalPasses(candidate, filters.technical)) return false;
    if (includeAnalysisFilters) {
      if (!analystPasses(candidate, filters.analyst)) return false;
      if (!ownershipPasses(candidate, filters.ownership)) return false;
    }
    return !filters.rules || testScreen(filters.rules, screenRuleRow(candidate), includeAnalysisFilters ? undefined : lateRule) === true;
  }

  function addScreenerMatch(matches: string[], label: string, active: boolean) {
    if (active && !matches.includes(label)) matches.push(label);
  }

  function buildScreenerMatchLabels(candidate: AlcoScreenerCandidate, filters: AlcoScreenerFilters) {
    const matches: string[] = [];
    addScreenerMatch(matches, `Cap ${marketCapBucket(candidate.marketCap)}`, filters.marketCap !== "any" && marketCapBucket(candidate.marketCap) === filters.marketCap);
    addScreenerMatch(matches, candidate.sector || "Sector match", filters.sector !== "any" && sectorMatches(candidate, filters.sector || "any"));
    addScreenerMatch(matches, candidate.industry || "Industry match", filters.industry !== "any" && industryMatches(candidate, filters.industry || "any"));
    addScreenerMatch(matches, "Price", filters.price !== "any" && pricePasses(candidate, filters));
    addScreenerMatch(matches, "Volume", (filters.volume !== "any" || Number.isFinite(filters.volumeMin)) && volumePasses(candidate, filters));
    addScreenerMatch(matches, "Performance", filters.performance !== "any" && performancePasses(candidate, filters.performance));
    addScreenerMatch(matches, "Valuation", filters.valuation !== "any" && valuationPasses(candidate, filters.valuation));
    addScreenerMatch(matches, "Dividend", filters.dividend !== "any" && dividendPasses(candidate, filters.dividend));
    addScreenerMatch(matches, "Analyst", filters.analyst !== "any" && analystPasses(candidate, filters.analyst));
    addScreenerMatch(matches, "Ownership", filters.ownership !== "any" && ownershipPasses(candidate, filters.ownership));
    addScreenerMatch(matches, "Technical", filters.technical !== "any" && technicalPasses(candidate, filters.technical));
    return matches.length ? matches : ["Liquid candidate"];
  }

  /** A source's market time (a date, or seconds since 1970) in milliseconds. */
  function marketTimeMs(value: unknown) {
    const time = value instanceof Date ? value.getTime() : typeof value === "number" ? value * (value < 1e11 ? 1000 : 1) : NaN;
    return Number.isFinite(time) && time > 0 ? time : undefined;
  }

  function normalizeScreenerCandidate(item: any, sourceModule: string): AlcoScreenerCandidate | null {
    const symbol = String(item?.symbol || "").trim().toUpperCase();
    if (!isAlcoScreenerSymbol(symbol)) return null;
    const quote = normalizeScreenerQuote({ ...item, symbol });
    if (!Number.isFinite(quote.c) || quote.c <= 0) return null;
    const analystRating = parseAnalystRating(item.averageAnalystRating);
    const classification = ALCO_SCREENER_SYMBOL_CLASSIFICATIONS[symbol];
    return {
      symbol,
      name: normalizeScreenerText(providerDisplayName(item.shortName, item.longName, item.displayName || symbol)),
      quote,
      sector: normalizeScreenerText(item.sector || classification?.sector),
      industry: normalizeScreenerText(item.industry || classification?.industry),
      exchange: normalizeScreenerText(item.fullExchangeName || item.exchange || item.exchangeName),
      country: normalizeScreenerText(item.country),
      marketCap: optionalMarketFieldNumber(item.marketCap),
      pe: optionalMarketFieldNumber(item.trailingPE),
      forwardPe: optionalMarketFieldNumber(item.forwardPE),
      priceToBook: optionalMarketFieldNumber(item.priceToBook),
      dividendYield: item.dividendYield != null ? normalizeDividendPercent(item.dividendYield, "percent") : normalizeDividendPercent(item.trailingAnnualDividendYield, "ratio"),
      avgVolume: optionalMarketFieldNumber(item.averageDailyVolume3Month ?? item.averageDailyVolume10Day),
      fiftyDayAverage: optionalMarketFieldNumber(item.fiftyDayAverage),
      twoHundredDayAverage: optionalMarketFieldNumber(item.twoHundredDayAverage),
      fiftyTwoWeekHigh: optionalMarketFieldNumber(item.fiftyTwoWeekHigh),
      fiftyTwoWeekLow: optionalMarketFieldNumber(item.fiftyTwoWeekLow),
      analystRating,
      analystLabel: analystLabelFromRating(analystRating),
      dayChangePct: optionalMarketFieldNumber(item.regularMarketChangePercent),
      dayVolume: optionalMarketFieldNumber(item.regularMarketVolume),
      pricedAt: marketTimeMs(item.regularMarketTime),
      marketOpen: item.marketState === "REGULAR",
      score: 0,
      reason: "",
      matchedFilters: [],
      sourceModules: [sourceModule],
    };
  }

  function mergeScreenerCandidate(target: Map<string, AlcoScreenerCandidate>, candidate: AlcoScreenerCandidate | null) {
    if (!candidate) return;
    const existing = target.get(candidate.symbol);
    if (!existing) {
      target.set(candidate.symbol, candidate);
      return;
    }
    existing.sourceModules = withUnique([...existing.sourceModules, ...candidate.sourceModules]);
    existing.name = existing.name || candidate.name;
    existing.dayChangePct = candidate.dayChangePct ?? existing.dayChangePct;
    existing.dayVolume = candidate.dayVolume ?? existing.dayVolume;
    existing.quote = Number.isFinite(candidate.quote.c) && candidate.quote.c > 0 ? candidate.quote : existing.quote;
    existing.sector = existing.sector || candidate.sector;
    existing.industry = existing.industry || candidate.industry;
    existing.exchange = existing.exchange || candidate.exchange;
    existing.country = existing.country || candidate.country;
    existing.marketCap = existing.marketCap ?? candidate.marketCap;
    existing.pe = existing.pe ?? candidate.pe;
    existing.forwardPe = existing.forwardPe ?? candidate.forwardPe;
    existing.priceToBook = existing.priceToBook ?? candidate.priceToBook;
    existing.dividendYield = existing.dividendYield ?? candidate.dividendYield;
    existing.avgVolume = existing.avgVolume ?? candidate.avgVolume;
    existing.fiftyDayAverage = existing.fiftyDayAverage ?? candidate.fiftyDayAverage;
    existing.twoHundredDayAverage = existing.twoHundredDayAverage ?? candidate.twoHundredDayAverage;
    existing.fiftyTwoWeekHigh = existing.fiftyTwoWeekHigh ?? candidate.fiftyTwoWeekHigh;
    existing.fiftyTwoWeekLow = existing.fiftyTwoWeekLow ?? candidate.fiftyTwoWeekLow;
    existing.analystRating = existing.analystRating ?? candidate.analystRating;
    existing.analystLabel = existing.analystLabel ?? candidate.analystLabel;
  }

  function modulesForAlcoScreener(filters: AlcoScreenerFilters, prompt: string) {
    const modules = new Set<string>();
    if (filters.universe && filters.universe !== "broad") modules.add(filters.universe);
    if (filters.performance === "gainers" || filters.performance === "strongGainers") modules.add("day_gainers");
    if (filters.performance === "losers") modules.add("day_losers");
    if (filters.volume !== "any") modules.add("most_actives");
    if (filters.valuation !== "any" || filters.dividend !== "any") {
      modules.add("undervalued_large_caps");
      modules.add("undervalued_growth_stocks");
    }
    if (filters.marketCap === "small" || filters.marketCap === "micro") {
      modules.add("aggressive_small_caps");
      modules.add("small_cap_gainers");
    }
    if (filters.sector === "technology" || filters.industry === "semiconductors" || filters.industry === "software" || /\b(ai|cloud|software|chip|semiconductor)\b/i.test(prompt)) {
      modules.add("growth_technology_stocks");
    }
    if (filters.ownership === "highShortFloat") modules.add("most_shorted_stocks");
    rulePlaces(filters.rules).forEach((module) => modules.add(module));
    if (modules.size === 0 || filters.universe === "broad") {
      ["most_actives", "day_gainers", "day_losers", "portfolio_anchors", "undervalued_large_caps", "growth_technology_stocks"].forEach((module) => modules.add(module));
    }
    return Array.from(modules).filter((module) => ALCO_SCREENER_ALLOWED_VALUES.universe.has(module)).slice(0, 8);
  }

  async function mapWithConcurrency<T, R>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let nextIndex = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index], index);
      }
    });
    await Promise.all(workers);
    return results;
  }

  async function collectAlcoScreenerCandidates(request: AlcoStockScreenerRequest) {
    const filters = request.filters || ALCO_SCREENER_DEFAULT_FILTERS;
    const modules = modulesForAlcoScreener(filters, request.prompt || "");
    // A changed rule tests the companies that were just read, so it answers at once and asks the source for nothing.
    const listKey = JSON.stringify([modules, request.symbols || []]);
    const kept = screenCandidateCache.get(listKey);
    if (kept && Date.now() - kept.timestamp < ALCO_STOCK_SCREENER_CACHE_TTL_MS) return { candidates: kept.candidates, modules };
    const candidates = new Map<string, AlcoScreenerCandidate>();

    await mapWithConcurrency(modules, 4, async (module) => {
      try {
        const result: any = await (yahooFinance as any).screener(module, { count: 80 }, { validateResult: false });
        (Array.isArray(result?.quotes) ? result.quotes : [])
          .map((item: any) => normalizeScreenerCandidate(item, module))
          .forEach((candidate: AlcoScreenerCandidate | null) => mergeScreenerCandidate(candidates, candidate));
      } catch (error) {
        console.warn(`ALCO stock screener module skipped (${module}):`, error);
      }
    });

    const explicitSymbols = request.symbols || [];
    const fallbackSymbols = withUnique([...explicitSymbols, ...ALCO_SCREENER_BASE_UNIVERSE]).slice(0, explicitSymbols.length ? 140 : 110);
    // The base universe is read with the provider's batch quote (one request per 50 symbols), like the screen modules
    // above: screens are evaluated on provider fields. It had asked the exchange's real-time source for each of up to
    // 140 symbols, twelve at once, on every run; found natively 24 Nov 2026, when one run was followed by HTTP 403 for
    // every exchange request from the computer. Displayed rows get real-time quotes from the client, a page at a time.
    const batches = Array.from({ length: Math.ceil(fallbackSymbols.length / 50) }, (_, index) => fallbackSymbols.slice(index * 50, index * 50 + 50));
    const fallbackQuotes = await mapWithConcurrency(batches, 2, async (batch) => {
      try {
        const result: unknown = await (yahooFinance as any).quote(batch, {}, { validateResult: false });
        return Array.isArray(result) ? result : [];
      } catch (error) {
        console.warn("ALCO screener base universe batch skipped:", error);
        return [];
      }
    });
    fallbackQuotes.flat().forEach((item) => mergeScreenerCandidate(candidates, normalizeScreenerCandidate(item, "watchlist-fallback")));

    const list = Array.from(candidates.values());
    if (list.length) screenCandidateCache.set(listKey, { timestamp: Date.now(), candidates: list });
    return { candidates: list, modules };
  }

  function enrichScreenerCandidateWithAnalysis(candidate: AlcoScreenerCandidate, analysis?: MarketAnalysisSnapshot) {
    if (!analysis) return candidate;
    const enriched: AlcoScreenerCandidate = { ...candidate, analysis };
    enriched.analystRating = enriched.analystRating ?? analysis.analystRatings.recommendationMean;
    enriched.analystLabel = enriched.analystLabel ?? analystLabelFromRating(enriched.analystRating);
    enriched.targetUpsidePct = analysis.priceTargets.meanUpsidePct;
    enriched.institutionalOwnershipPct = normalizeScreenerRatioPercent(
      analysis.institutionalHoldings.institutionsPercentHeld ?? analysis.institutionalHoldings.institutionsFloatPercentHeld
    );
    enriched.insiderOwnershipPct = normalizeScreenerRatioPercent(analysis.institutionalHoldings.insidersPercentHeld);
    enriched.shortFloatPct = normalizeScreenerRatioPercent(analysis.institutionalHoldings.shortPercentOfFloat);
    return enriched;
  }

  function metricForScreenerSort(candidate: AlcoScreenerCandidate, sortBy?: string) {
    switch (sortBy) {
      case "marketCap": return candidate.marketCap;
      case "volume": return candidate.quote.v;
      case "changePct": return candidate.quote.dp;
      case "pe": return candidate.pe;
      case "dividendYield": return candidate.dividendYield;
      case "analyst": return candidate.analystRating;
      case "shortFloat": return candidate.shortFloatPct;
      case "upside": return candidate.targetUpsidePct;
      case undefined: case "score": return candidate.score;
      default: return screenNumbers(candidate)[sortBy as NumberField];
    }
  }

  function calculateScreenerScore(candidate: AlcoScreenerCandidate, filters: AlcoScreenerFilters) {
    let score = 50;
    const reasons: string[] = [];
    const volume = candidate.quote.v || 0;
    const relVolume = candidate.avgVolume ? volume / candidate.avgVolume : undefined;
    const changePct = candidate.quote.dp || 0;

    if (changePct > 0) score += Math.min(14, changePct * 1.3);
    if (changePct < 0 && filters.performance !== "losers" && filters.technical !== "oversold") score += Math.max(-10, changePct * 0.8);
    if (volume >= 1_000_000) score += 8;
    if (Number.isFinite(relVolume) && (relVolume as number) >= 1.5) score += 7;
    if (Number.isFinite(candidate.marketCap) && (candidate.marketCap as number) >= 10_000_000_000) score += 5;
    if (Number.isFinite(candidate.pe) && (candidate.pe as number) > 0 && (candidate.pe as number) <= 24) score += 6;
    if (Number.isFinite(candidate.dividendYield) && (candidate.dividendYield as number) >= 2) score += 5;
    if (Number.isFinite(candidate.analystRating) && (candidate.analystRating as number) <= 2.5) score += 8;
    if (Number.isFinite(candidate.targetUpsidePct) && (candidate.targetUpsidePct as number) >= 10) score += 8;
    if (Number.isFinite(candidate.institutionalOwnershipPct) && (candidate.institutionalOwnershipPct as number) >= 55) score += 4;
    if (filters.ownership === "highShortFloat" && Number.isFinite(candidate.shortFloatPct)) score += Math.min(12, (candidate.shortFloatPct as number) / 2);
    if (candidate.sourceModules.includes(filters.universe || "")) score += 6;

    if (candidate.sector) reasons.push(candidate.sector);
    if (candidate.marketCap) reasons.push(`${marketCapBucket(candidate.marketCap)} cap`);
    // The day's change and volume come from the provider's screen fields, read when the screen ran; the table's price,
    // change and volume are the real-time last sale. Say which is which (found natively 24 Nov 2026).
    const tape = [
      ...(Number.isFinite(candidate.quote.dp) ? [`${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}% on the day`] : []),
      ...(volume ? [`${Math.round(volume / 1000).toLocaleString()}K volume`] : []),
    ];
    if (tape.length) reasons.push(`when screened ${tape.join(", ")}`);
    if (candidate.pe) reasons.push(`P/E ${candidate.pe.toFixed(candidate.pe >= 20 ? 0 : 1)}`);
    if (candidate.dividendYield) reasons.push(`${candidate.dividendYield.toFixed(1)}% yield`);
    if (candidate.analystLabel) reasons.push(candidate.analystLabel);
    if (Number.isFinite(candidate.targetUpsidePct)) reasons.push(`${(candidate.targetUpsidePct as number) >= 0 ? "+" : ""}${(candidate.targetUpsidePct as number).toFixed(1)}% mean-target upside`);
    if (Number.isFinite(candidate.shortFloatPct) && (candidate.shortFloatPct as number) >= 5) reasons.push(`${(candidate.shortFloatPct as number).toFixed(1)}% short float`);

    return {
      score: Math.max(0, Math.min(100, score)),
      reason: reasons.length
        ? reasons.slice(0, 7).join(" | ")
        : `Matched ${candidate.sourceModules.map((module) => ALCO_SCREENER_MODULE_LABELS[module] || module).join(", ")}`,
    };
  }

  function rankAlcoScreenerCandidates(candidates: AlcoScreenerCandidate[], filters: AlcoScreenerFilters) {
    return candidates
      .map((candidate) => {
        const scored = calculateScreenerScore(candidate, filters);
        return {
          ...candidate,
          score: scored.score,
          reason: candidate.reason || scored.reason,
          matchedFilters: buildScreenerMatchLabels(candidate, filters),
        };
      })
      .sort((left, right) => {
        const sortBy = filters.sortBy || "score";
        return compareScreenMetrics(metricForScreenerSort(left, sortBy), metricForScreenerSort(right, sortBy), filters.sortDir, left.symbol, right.symbol);
      });
  }

  function appliedScreenerFilterLabels(filters: AlcoScreenerFilters) {
    return Object.entries(filters)
      .filter(([key, value]) => key !== "limit" && key !== "sortDir" && key !== "sortBy" && key !== "rules" && value !== undefined && value !== "any" && value !== "broad")
      .map(([key, value]) => `${key}:${value}`)
      .concat((filters.rules?.groups || []).map(groupWords));
  }

  async function runAlcoStockScreener(request: AlcoStockScreenerRequest): Promise<AlcoStockScreenerResponse> {
    const filters = sanitizeAlcoScreenerFilters(request.filters);
    const cacheKey = crypto
      .createHash("sha1")
      .update(JSON.stringify({ mode: request.mode, prompt: request.prompt, filters, symbols: request.symbols, columns: request.columns }))
      .digest("hex");
    const cached = alcoStockScreenerCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < ALCO_STOCK_SCREENER_CACHE_TTL_MS) return cached.data;

    const { candidates, modules } = await collectAlcoScreenerCandidates({ ...request, filters });
    const quoteFiltered = candidates.filter((candidate) => passesAlcoScreenerFilters(candidate, filters, false));
    // The per-company analyst and owner reads are bounded and slow. They run when a rule, the sort or a shown column
    // needs them; a caller that does not name its columns gets them for every row, as before.
    const ruleNeedsAnalysis = filters.analyst !== "any" || filters.ownership !== "any" || usesLateFields(filters.rules);
    const sortNeedsAnalysis = ["analyst", "shortFloat", "upside", "score"].includes(filters.sortBy || "score") || LATE_FIELDS.has(filters.sortBy || "");
    const wide = request.columns === undefined || ruleNeedsAnalysis || sortNeedsAnalysis;
    const ranked = rankAlcoScreenerCandidates(quoteFiltered, filters);
    const preliminary = wide ? ranked.slice(0, 72) : ranked;
    const readAnalysis = async (symbols: string[]) => new Map(((await mapWithConcurrency(symbols, 6, async (symbol) => {
      try {
        return [symbol, await getCachedMarketAnalysis(symbol)] as const;
      } catch {
        return null;
      }
    })).filter(Boolean)) as Array<readonly [string, MarketAnalysisSnapshot]>);
    let analysisSymbols = wide ? preliminary
      .filter((candidate) => filters.analyst !== "any" || filters.ownership !== "any" || candidate.sourceModules.length > 0)
      .slice(0, 48)
      .map((candidate) => candidate.symbol) : [];
    let analysisMap = await readAnalysis(analysisSymbols);
    const enriched = preliminary.map((candidate) => enrichScreenerCandidateWithAnalysis(candidate, analysisMap.get(candidate.symbol)));
    const analysisFiltered = enriched.filter((candidate) => passesAlcoScreenerFilters(candidate, filters, true));
    // An empty strict result is meaningful. Never append non-matches to fill a page.
    const finalPool = rankAlcoScreenerCandidates(analysisFiltered, filters);
    let results = finalPool.slice(0, filters.limit || ALCO_SCREENER_DEFAULT_FILTERS.limit);
    if (!wide && request.columns?.some((column) => LATE_FIELDS.has(column))) {
      // Only the shown rows have the column, so only they are read; the matches are already settled.
      analysisSymbols = results.slice(0, 48).map((candidate) => candidate.symbol);
      analysisMap = await readAnalysis(analysisSymbols);
      results = results.map((candidate) => enrichScreenerCandidateWithAnalysis(candidate, analysisMap.get(candidate.symbol)));
    }
    results = results.map((candidate) => ({ ...candidate, numbers: screenNumbers(candidate) }));
    const shownSymbols = new Set(results.map((candidate) => candidate.symbol)), matchedSymbols = new Set(finalPool.map((candidate) => candidate.symbol));
    const finalBySymbol = new Map(enriched.map((candidate) => [candidate.symbol, candidate]));
    const points = [...candidates].map((candidate) => finalBySymbol.get(candidate.symbol) || candidate).filter((candidate) => !shownSymbols.has(candidate.symbol))
      .map((candidate) => ({ symbol: candidate.symbol, name: candidate.name, match: matchedSymbols.has(candidate.symbol), numbers: Object.fromEntries(Object.entries(screenNumbers(candidate)).map(([key, value]) => [key, Number(value.toPrecision(6))])) as ScreenNumbers }))
      .sort((left, right) => Number(right.match) - Number(left.match) || (right.numbers.marketCap || 0) - (left.numbers.marketCap || 0)).slice(0, 90);
    const missingSize = filters.rules ? candidates.filter((candidate) => testScreen(filters.rules, screenRuleRow(finalBySymbol.get(candidate.symbol) || candidate)) === undefined).length : undefined;
    const newest = candidates.reduce<AlcoScreenerCandidate | undefined>((latest, candidate) => (candidate.pricedAt || 0) > (latest?.pricedAt || 0) ? candidate : latest, undefined);
    const appliedLabels = appliedScreenerFilterLabels(filters);
    const data: AlcoStockScreenerResponse = {
      ok: true,
      generatedAt: Date.now(),
      mode: request.mode || "normal",
      prompt: request.prompt || "",
      filters,
      results,
      points,
      diagnostics: {
        provider: "Yahoo Finance screener, quotes, and quoteSummary analysis modules",
        modules,
        universeSize: candidates.length,
        prefilteredSize: quoteFiltered.length,
        enrichedSize: analysisMap.size,
        // Without the per-company reads, every company was tested on every rule; with them, only the ranked part was.
        evaluatedSize: wide ? preliminary.length : candidates.length,
        matchedSize: finalPool.length,
        ...(missingSize === undefined ? {} : { missingSize }),
        ...(newest?.pricedAt ? { pricedAt: new Date(newest.pricedAt).toISOString(), marketOpen: newest.marketOpen } : {}),
        enrichmentAttemptedSize: analysisSymbols.length,
        limited: finalPool.length > results.length,
        returnedSize: results.length,
        cacheTtlMs: ALCO_STOCK_SCREENER_CACHE_TTL_MS,
        guardrails: [
          "Prompt is parsed into whitelisted filters only; no eval or arbitrary URLs.",
          "Symbols are regex-validated and provider fan-out is capped.",
          "Analysis enrichment is concurrency-limited and cached.",
          "Normal screens do not require model credentials.",
        ],
        caveats: [
          "Yahoo screener universes are broad but not a full exchange master list.",
          "Short float, analyst targets, and ownership fields depend on quoteSummary availability.",
          "All active predicates are required. Missing required metrics exclude a candidate; filters are never relaxed automatically.",
          "Enrichment is limited to 48 candidates; results are a bounded provider sample, not an exhaustive exchange scan.",
          appliedLabels.length ? `Applied filters: ${appliedLabels.join(", ")}` : "No restrictive filters applied.",
        ],
      },
    };
    alcoStockScreenerCache.set(cacheKey, { timestamp: Date.now(), data });
    return data;
  }

  function normalizeHolderRows(rows: any[] | undefined, holderType: "institution" | "fund") {
    return (Array.isArray(rows) ? rows : [])
      .map((row: any) => ({
        organization: String(row.organization || row.holder || "").trim(),
        reportDate: row.reportDate ? new Date(row.reportDate).toISOString() : undefined,
        pctHeld: toYahooPercent(row.pctHeld),
        position: optionalMarketNumber(row.position),
        value: optionalMarketNumber(row.value),
        pctChange: toYahooPercent(row.pctChange),
        holderType,
      }))
      .filter((row) => row.organization)
      .slice(0, 10);
  }

  const MARKET_ANALYSIS_MODULES = [
    "financialData",
    "recommendationTrend",
    "upgradeDowngradeHistory",
    "majorHoldersBreakdown",
    "institutionOwnership",
    "fundOwnership",
    "defaultKeyStatistics",
    "price",
    "earningsHistory",
  ] as const;

  async function getCachedMarketAnalysis(symbolInput: string): Promise<MarketAnalysisSnapshot> {
    const { requested, fetchSymbol } = resolveMarketSymbol(symbolInput);
    const cached = marketAnalysisCache.get(requested);
    if (cached && Date.now() - cached.timestamp < MARKET_ANALYSIS_CACHE_TTL_MS) {
      return cached.data;
    }
    const inflight = marketAnalysisInflight.get(requested);
    if (inflight) return inflight;

    const request = (async () => {
      let quoteSummary: any = null;
      let quote: AlcoQuotePayload | undefined;
      try {
        quoteSummary = await yahooFinance.quoteSummary(fetchSymbol, { modules: [...MARKET_ANALYSIS_MODULES] });
      } catch (error) {
        console.warn(`ALCO analysis partial fallback for ${requested}:`, error);
      }
      // The real-time quote is only the price fallback for target upside when the summary has no price. Asking for it on
      // every analysis sent up to 48 exchange quotes per screen run (found natively 24 Nov 2026).
      const summaryPrice = analysisNumber(quoteSummary?.price?.regularMarketPrice ?? quoteSummary?.price?.postMarketPrice ?? quoteSummary?.price?.preMarketPrice ?? quoteSummary?.financialData?.currentPrice);
      if (!(summaryPrice! > 0)) quote = await getAlcoQuote(requested).catch(() => undefined);

      const snapshot = buildMarketAnalysisSnapshot({
        symbol: requested,
        generatedAt: Date.now(),
        sourceSummary: quoteSummary
          ? "Yahoo Finance quoteSummary financialData/recommendationTrend/ownership/statistics modules"
          : "Yahoo Finance analysis modules unavailable; quote-only fallback",
        quoteSummary,
        quote,
      });
      marketAnalysisCache.set(requested, { timestamp: Date.now(), data: snapshot });
      return snapshot;
    })().finally(() => {
      marketAnalysisInflight.delete(requested);
    });

    marketAnalysisInflight.set(requested, request);
    return request;
  }

  async function getMarketFlowOwnership(symbolInput: string): Promise<MarketFlowOwnership> {
    const { requested, fetchSymbol } = resolveMarketSymbol(symbolInput);
    const cached = ownershipCache.get(requested);
    if (cached && Date.now() - cached.timestamp < OWNERSHIP_CACHE_TTL_MS) {
      return cached.data;
    }

    try {
      const result: any = await yahooFinance.quoteSummary(fetchSymbol, {
        modules: ["majorHoldersBreakdown", "institutionOwnership", "fundOwnership"],
      });
      const breakdown = result?.majorHoldersBreakdown || {};
      const institutionRows = normalizeHolderRows(result?.institutionOwnership?.ownershipList, "institution");
      const fundRows = normalizeHolderRows(result?.fundOwnership?.ownershipList, "fund");
      const topHolders = [...institutionRows, ...fundRows].slice(0, 16);
      const holderChanges = topHolders
        .map((holder) => holder.pctChange)
        .filter((value): value is number => Number.isFinite(value));
      const latestReportDate = topHolders
        .map((holder) => holder.reportDate)
        .filter((value): value is string => Boolean(value))
        .sort()
        .at(-1);
      const ownership: MarketFlowOwnership = {
        source: "Yahoo Finance quoteSummary majorHoldersBreakdown/institutionOwnership/fundOwnership",
        capturedAt: Date.now(),
        institutionsPercentHeld: toYahooPercent(breakdown.institutionsPercentHeld),
        institutionsFloatPercentHeld: toYahooPercent(breakdown.institutionsFloatPercentHeld),
        insidersPercentHeld: toYahooPercent(breakdown.insidersPercentHeld),
        institutionsCount: optionalMarketNumber(breakdown.institutionsCount),
        latestReportDate,
        topHolders,
        netReportedHolderChangePct: holderChanges.length
          ? (holderChanges.reduce((sum, value) => sum + value, 0) / holderChanges.length) * 100
          : undefined,
      };
      ownershipCache.set(requested, { timestamp: Date.now(), data: ownership });
      return ownership;
    } catch (error) {
      const fallback: MarketFlowOwnership = {
        source: "Yahoo Finance ownership unavailable",
        capturedAt: Date.now(),
        topHolders: [],
      };
      ownershipCache.set(requested, { timestamp: Date.now(), data: fallback });
      return fallback;
    }
  }

  function formatFinraDate(date: Date) {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    return `${year}${month}${day}`;
  }

  function finraDateFromIso(isoDate: string) {
    return isoDate.replace(/-/g, "");
  }

  async function fetchWithTimeout(url: string, timeoutMs: number) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "GodsEyeALCO/1.0 flow-intelligence" },
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getFinraShortVolumeRows(dateKey: string): Promise<FinraShortDay | null> {
    const cached = finraShortVolumeCache.get(dateKey);
    if (cached && Date.now() - cached.timestamp < FINRA_SHORT_VOLUME_CACHE_TTL_MS) {
      return cached.rows;
    }
    const inflight = finraShortVolumeInflight.get(dateKey);
    if (inflight) return inflight;

    const request = (async () => {
      const url = `https://cdn.finra.org/equity/regsho/daily/CNMSshvol${dateKey}.txt`;
      const response = await fetchWithTimeout(url, 1800);
      if (!response.ok) {
        finraShortVolumeCache.set(dateKey, { timestamp: Date.now(), rows: null });
        return null;
      }
      const rows = new FinraShortDay(await response.text());
      finraShortVolumeCache.set(dateKey, { timestamp: Date.now(), rows });
      return rows;
    })()
      .catch(() => {
        finraShortVolumeCache.set(dateKey, { timestamp: Date.now(), rows: null });
        return null;
      })
      .finally(() => {
        finraShortVolumeInflight.delete(dateKey);
      });

    finraShortVolumeInflight.set(dateKey, request);
    return request;
  }

  async function getFinraShortVolumeForSymbol(symbol: string, isoDates: string[]) {
    const normalized = symbol.toUpperCase();
    const recentDates = isoDates.slice(-MARKET_FLOW_FINRA_LOOKBACK);
    const rows = await Promise.all(
      recentDates.map(async (isoDate) => {
        const dailyRows = await getFinraShortVolumeRows(finraDateFromIso(isoDate));
        return dailyRows?.get(normalized) || null;
      })
    );
    return rows.filter((row): row is MarketFlowFinraShortVolume => Boolean(row));
  }

  async function getCachedMarketFlow(symbolInput: string, lookbackInput = 30, options: { includeOwnership?: boolean; includeFinra?: boolean } = {}): Promise<MarketFlowSnapshot> {
    const { requested, fetchSymbol } = resolveMarketSymbol(symbolInput);
    const lookback = clampMarketInt(lookbackInput, 5, 90);
    const includeOwnership = options.includeOwnership !== false;
    const includeFinra = options.includeFinra !== false;
    const cacheKey = `${requested}:${lookback}:${includeOwnership ? "ownership" : "no-ownership"}:${includeFinra ? "finra" : "no-finra"}`;
    const cached = marketFlowCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < MARKET_FLOW_CACHE_TTL_MS) {
      return cached.data;
    }

    const now = new Date();
    const period1 = new Date(now);
    period1.setDate(period1.getDate() - Math.max(90, lookback * 3));

    const [chartResult, ownership] = await Promise.all([
      yahooFinance.chart(fetchSymbol, { period1, period2: now, interval: "1d" }),
      includeOwnership ? getMarketFlowOwnership(requested) : Promise.resolve(undefined),
    ]);
    const candles = ((chartResult as any)?.quotes || [])
      .map(normalizeFlowCandle)
      .filter((item: MarketFlowCandle | null): item is MarketFlowCandle => Boolean(item));
    let snapshot = buildMarketFlowSnapshot({ symbol: requested, candles, ownership, lookbackDays: lookback });
    if (!includeOwnership || !includeFinra) {
      snapshot = {
        ...snapshot,
        sourceSummary: ["Yahoo Finance daily OHLCV", includeFinra ? "FINRA short-sale volume pending" : "FINRA short-sale volume not requested"].join("; "),
      };
    }
    if (includeFinra) {
      const dates = snapshot.days.map((day) => day.date);
      const finraRows = await getFinraShortVolumeForSymbol(requested, dates).catch(() => []);
      snapshot = mergeFinraShortVolume(snapshot, finraRows);
    }
    marketFlowCache.set(cacheKey, { timestamp: Date.now(), data: snapshot });
    return snapshot;
  }

  function normalizeScreenerQuote(item: any): AlcoQuotePayload {
    const price = marketFieldNumber(item.regularMarketPrice || item.postMarketPrice || item.preMarketPrice);
    const change = marketFieldNumber(item.regularMarketChange);
    const previousClose = marketFieldNumber(item.regularMarketPreviousClose, price - change || price);
    const open = marketFieldNumber(item.regularMarketOpen, NaN);
    const high = marketFieldNumber(item.regularMarketDayHigh, NaN);
    const low = marketFieldNumber(item.regularMarketDayLow, NaN);

    return {
      symbol: item.symbol,
      name: providerDisplayName(item.shortName, item.longName, item.displayName || item.symbol),
      c: price,
      d: change,
      dp: marketFieldNumber(item.regularMarketChangePercent, previousClose ? (change / previousClose) * 100 : 0),
      h: high,
      l: low,
      o: open,
      pc: previousClose,
      v: marketFieldNumber(item.regularMarketVolume || item.averageDailyVolume3Month || item.averageDailyVolume10Day),
    };
  }

  function rankMoverQuotes(mode: string, quotes: AlcoQuotePayload[]) {
    return quotes
      .filter((quote) => quote.symbol && Number.isFinite(quote.c) && quote.c > 0
        && (mode === "volume" ? Number.isFinite(quote.v) : Number.isFinite(quote.dp)))
      .sort((a, b) => {
        if (mode === "volume") return (b.v || 0) - (a.v || 0);
        if (mode === "losers") return (a.dp ?? 999) - (b.dp ?? 999);
        return (b.dp ?? -999) - (a.dp ?? -999);
      })
      .slice(0, 12)
      .map((quote, index) => ({ rank: index + 1, symbol: quote.symbol as string, quote }));
  }

  const calendarCache = new BoundedRetentionCache<{ timestamp: number; data: any[] }>({ maxEntries: 16, maxBytes: 2 * 1024 * 1024 }, value => value.timestamp + CALENDAR_CACHE_TTL_MS);
  const CALENDAR_CACHE_TTL_MS = 60 * 60 * 1000;
  const calendarReads=createOwnedReadCache<any[]>({ttlMs:CALENDAR_CACHE_TTL_MS,maxEntries:2,maxInflight:2});
  const keptCalendar=new KeptCalendar(deps.calendarFile);

  const NASDAQ_PUBLIC_HEADERS = {
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    Origin: "https://www.nasdaq.com",
    Referer: "https://www.nasdaq.com/",
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  };

  function formatMarketCalendarDate(date: Date) {
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function addDays(date: Date, days: number) {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
  }

  function getCachedCalendar(type: "earnings" | "ipo") {
    const cached = calendarCache.get(type);
    return cached && Date.now() - cached.timestamp < CALENDAR_CACHE_TTL_MS ? cached.data : null;
  }

  function setCachedCalendar(type: "earnings" | "ipo", data: any[]) {
    calendarCache.set(type, { timestamp: Date.now(), data });
  }

  function compactCalendarText(value: unknown, fallback = "") {
    const text = String(value ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text || text === "N/A" || text === "-") return fallback;
    return text;
  }

  function calendarIsoDate(date: Date) {
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  }

  function parseMarketCalendarDate(value: unknown) {
    const raw=compactCalendarText(value);
    const iso=raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
    const us=raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const words=raw.match(/^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{4})$/i);
    const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
    const parts=iso?[+iso[1],+iso[2],+iso[3]]:us?[+us[3],+us[1],+us[2]]:words?[+words[3],months.indexOf(words[1].slice(0,3).toLowerCase())+1,+words[2]]:null;
    if(!parts)return new Date(NaN);
    const [year,month,day]=parts,next=new Date(year,month-1,day);
    return year>=1900&&year<=2200&&next.getFullYear()===year&&next.getMonth()===month-1&&next.getDate()===day?next:new Date(NaN);
  }

  function nextMarketCalendarDates(days: number) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Array.from({ length: days }, (_, index) => addDays(today, index))
      .filter((date) => {
        const day = date.getDay();
        return day !== 0 && day !== 6;
      });
  }

  async function fetchNasdaqCalendarJson(pathname: string,signal:AbortSignal) {
    const url = new URL(`https://api.nasdaq.com/api${pathname}`);
    const { response } = await safeExternalFetch(url.toString(), {
      headers: NASDAQ_PUBLIC_HEADERS,
    }, { timeoutMs: 6500, maxRedirects: 2,signal });
    if (!response.ok) throw new Error(`Nasdaq calendar returned HTTP ${response.status}`);
    return JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response,2500000,{timeoutMs:6500,signal})));
  }

  function marketCalendarImpact(marketCap: string, estimates: string) {
    const capNumber = Number(marketCap.replace(/[$,\s]/g, ""));
    const estimateCount = Number(estimates.replace(/[^\d.]/g, ""));
    if (capNumber >= 50_000_000_000 || estimateCount >= 10) return "high";
    if (capNumber >= 5_000_000_000 || estimateCount >= 3) return "medium";
    return "low";
  }

  async function calendarJobs<T>(jobs: Array<() => Promise<T>>, atOnce = 3): Promise<T[]> {
    const results: T[] = []; let next = 0;
    await Promise.all(Array.from({length: Math.min(atOnce, jobs.length)}, async () => { while(next < jobs.length) { const index=next++; results[index]=await jobs[index](); } }));
    return results;
  }

  async function fetchYahooEarningsCalendar(signal:AbortSignal) {
    const symbols = ["NVDA", "AAPL", "MSFT", "AMZN", "GOOGL", "META", "TSLA", "NFLX", "AMD", "INTC", "PYPL", "ADBE", "CRM", "ORCL", "CSCO"];
    const results = await calendarJobs(
      symbols.map((symbol) => () => {signal.throwIfAborted();return yahooFinance.quoteSummary(symbol, { modules: ["calendarEvents", "price"] }, {fetchOptions:{signal:AbortSignal.any([signal,AbortSignal.timeout(6500)])}}).catch(() => null);})
    );

    if(results.every(row=>row===null))throw Error('Yahoo calendar unavailable.');
    return results
      .flatMap((result:any,index:number) => {
        const symbol=symbols[index];
        if (!result || result.price?.symbol?.toUpperCase()!==symbol) return [];
        const row=earningsRow(symbol,result,new Date());
        if(!row)return [];
        const date=parseMarketCalendarDate(row.isoDate), currency=result.calendarEvents.earnings.currency;
        if(!Number.isFinite(date.getTime()))return [];
        return [{
          ...row, date:formatMarketCalendarDate(date), sortTime:date.getTime(),
          // A stock's trading currency is not an EPS reporting basis.
          ...(typeof currency==='string'&&/^[A-Z]{3}$/.test(currency)?{epsCurrency:currency}:{}),
          epsEst:row.epsForecast===undefined?'TBD':String(row.epsForecast), revEst:'TBD',
          impact:row.epsForecast!==undefined&&row.epsForecast>1?'high':'medium',
          source:'Yahoo Finance',sourceQuality:'quote-summary',isFallback:false,
        }];
      });
  }

  async function fetchNasdaqEarningsCalendar(signal:AbortSignal) {
    const dates = nextMarketCalendarDates(7);
    const payloads = await calendarJobs(
      dates.map((date) => async () => {
        const iso = calendarIsoDate(date);
        try {
          signal.throwIfAborted();
          const payload = await fetchNasdaqCalendarJson(`/calendar/earnings?date=${iso}`,signal);
          return { payload, date };
        } catch (error) {
          console.warn(`Nasdaq earnings calendar skipped for ${iso}:`, error);
          return null;
        }
      }), 5 // The week's days together: a provider that hangs costs one timeout, not two.
    );

    if(payloads.every(row=>row===null))throw Error('Nasdaq earnings calendar unavailable.');
    return payloads
      .filter(Boolean)
      .flatMap((entry: any) => {
        const rows = entry.payload?.data?.rows;
        if (!Array.isArray(rows)) return [];
        return rows.map((row: any) => {
          const date = entry.date; // Requested report day; provider asOf can be a retrieval timestamp.
          const symbol = compactCalendarText(row.symbol).toUpperCase();
          const name = compactCalendarText(row.name, symbol);
          const marketCap = compactCalendarText(row.marketCap, "TBD");
          const noOfEsts = compactCalendarText(row.noOfEsts, "Not supplied");
          return {
            symbol,
            name,
            date: formatMarketCalendarDate(date),
            isoDate: calendarIsoDate(date),
            sortTime: date.getTime(),
            epsEst: compactCalendarText(row.epsForecast, "TBD"),
            ...(row.epsCurrency!=null?{epsCurrency:/^[A-Z]{3}$/.test(row.epsCurrency)?row.epsCurrency:'Unknown'}:{}),
            ...(typeof row.epsBasis==='string'?{epsBasis:row.epsBasis.slice(0,80)}:{}),
            revEst: "TBD",
            impact: marketCalendarImpact(marketCap, noOfEsts),
            time: compactCalendarText(row.time, "time-not-supplied").replace(/^time-/, "").replace(/-/g, " "),
            marketCap,
            fiscalQuarterEnding: compactCalendarText(row.fiscalQuarterEnding, "TBD"),
            noOfEsts,
            lastYearEPS: compactCalendarText(row.lastYearEPS, "TBD"),
            lastYearRptDt: compactCalendarText(row.lastYearRptDt, "TBD"),
            source: "Nasdaq earnings calendar",
            sourceQuality: "provider-schedule",
            retrievedAt: new Date().toISOString(),
            isFallback: false,
          };
        });
      })
      .filter((item: any) => item.symbol && item.name);
  }

  function dedupeCalendarItems(items: any[]) {
    const seen = new Map<string, any>();
    items.forEach((item) => {
      const key = `${String(item.symbol || "").toUpperCase()}:${item.isoDate || item.date}:${item.source?.includes("Finnhub") ? "ipo" : "earnings"}`;
      if (!seen.has(key)) {
        seen.set(key, item);
        return;
      }
      const current = seen.get(key);
      if (current.sourceQuality !== "public-live" && item.sourceQuality === "public-live") seen.set(key, item);
    });
    return Array.from(seen.values());
  }

  function ipoStatusRank(status: unknown) {
    const normalized = String(status || "").toLowerCase();
    if (normalized.includes("upcoming")) return 0;
    if (normalized.includes("priced")) return 1;
    if (normalized.includes("filed")) return 2;
    return 3;
  }

  async function fetchFinnhubIpoCalendar(signal:AbortSignal) {
    const apiKey = getEnv("FINNHUB_API_KEY", "VITE_FINNHUB_API_KEY");
    if (!apiKey) throw Error('Finnhub calendar not configured.');

    const from = new Date();
    const to = new Date();
    to.setMonth(to.getMonth() + 3);
    const url = `https://finnhub.io/api/v1/calendar/ipo?from=${calendarIsoDate(from)}&to=${calendarIsoDate(to)}&token=${apiKey}`;
    const { response } = await safeExternalFetch(url, {
      headers: { Accept: "application/json" },
    }, { timeoutMs: 6500, maxRedirects: 1,signal });
    if (!response.ok) throw new Error(`Finnhub IPO calendar returned HTTP ${response.status}`);
    const data = JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response,1000000,{timeoutMs:6500,signal})));
    return Array.isArray(data.ipoCalendar) ? data.ipoCalendar.map((item: any) => {
      const rawDate=item.date || item.ipoDate;
      const date = parseMarketCalendarDate(rawDate);
      if(!Number.isFinite(date.getTime()))return null;
      const low = compactCalendarText(item.priceFrom || item.priceLow);
      const high = compactCalendarText(item.priceTo || item.priceHigh);
      return {
        symbol: compactCalendarText(item.symbol || item.ticker).toUpperCase(),
        name: compactCalendarText(item.name || item.company, "Unknown issuer"),
        date: rawDate ? formatMarketCalendarDate(date) : "Date not supplied",
        dateBasis: "Provider IPO date",
        retrievedAt: new Date().toISOString(),
        isoDate: rawDate ? calendarIsoDate(date) : null,
        sortTime: rawDate ? date.getTime() : NaN,
        priceRange: compactCalendarText(item.priceRange) || [low, high].filter(Boolean).join(" - ") || compactCalendarText(item.price, "TBD"),
        sharesOffered: compactCalendarText(item.numberOfShares || item.sharesOffered, "TBD"),
        offerAmount: compactCalendarText(item.totalSharesValue || item.dollarValueOfSharesOffered, "TBD"),
        exchange: compactCalendarText(item.exchange, "TBD"),
        status: compactCalendarText(item.status, "upcoming").toLowerCase(),
        source: "Finnhub IPO calendar",
        sourceQuality: "provider-schedule",
        isFallback: false,
      };
    }).filter(Boolean) : [];
  }

  async function fetchNasdaqIpoCalendar(signal:AbortSignal) {
    const monthStarts = Array.from({ length: 4 }, (_, index) => {
      const date = new Date();
      date.setDate(1);
      date.setMonth(date.getMonth() + index);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    });
    const payloads = await calendarJobs(
      monthStarts.map((month) => async () => {
        try {
          signal.throwIfAborted();
          return await fetchNasdaqCalendarJson(`/ipo/calendar?date=${month}`,signal);
        } catch (error) {
          console.warn(`Nasdaq IPO calendar skipped for ${month}:`, error);
          return null;
        }
      })
    );

    if(payloads.every(row=>row===null))throw Error('Nasdaq IPO calendar unavailable.');
    const normalizeNasdaqIpo = (row: any, status: string) => {
      const rawDate = status==='upcoming'?row.expectedPriceDate:status==='priced'?row.pricedDate:status==='filed'?row.filedDate:row.withdrawnDate;
      const date = parseMarketCalendarDate(rawDate);
      if(!Number.isFinite(date.getTime()))return null;
      return {
        symbol: compactCalendarText(row.proposedTickerSymbol || row.symbol).toUpperCase(),
        name: compactCalendarText(row.companyName || row.name, "Unknown issuer"),
        date: rawDate ? formatMarketCalendarDate(date) : "Date not supplied",
        dateBasis: status === "upcoming" ? "Expected pricing" : status,
        retrievedAt: new Date().toISOString(),
        isoDate: rawDate ? calendarIsoDate(date) : null,
        sortTime: rawDate ? date.getTime() : NaN,
        priceRange: compactCalendarText(row.proposedSharePrice || row.price, "TBD"),
        sharesOffered: compactCalendarText(row.sharesOffered, "TBD"),
        offerAmount: compactCalendarText(row.dollarValueOfSharesOffered, "TBD"),
        exchange: compactCalendarText(row.proposedExchange, "TBD"),
        status,
        dealId: compactCalendarText(row.dealID),
        source: "Nasdaq IPO calendar",
        sourceQuality: "provider-schedule",
        isFallback: false,
      };
    };

    return payloads
      .filter(Boolean)
      .flatMap((payload: any) => {
        const data = payload?.data || {};
        const upcomingRows = data.upcoming?.upcomingTable?.rows || data.upcoming?.rows || [];
        const pricedRows = data.priced?.rows || [];
        const filedRows = data.filed?.rows || [];
        return [
          ...upcomingRows.map((row: any) => normalizeNasdaqIpo(row, "upcoming")),
          ...pricedRows.map((row: any) => normalizeNasdaqIpo(row, "priced")),
          ...filedRows.map((row: any) => normalizeNasdaqIpo(row, "filed")),
        ];
      })
      .filter((item: any) => item?.symbol && item.symbol !== "TBD" && item.name);
  }

  const WEBULL_LEVEL2_DOCS = [
    "https://developer.webull.com/apis/docs/market-data-api/getting-started/",
    "https://developer.webull.com/apis/docs/market-data-api/overview/",
    "https://developer.webull.com/apis/docs/market-data-api/subscribe-quotes/",
    "https://developer.webull.com/apis/docs/reference/quotes/",
    "https://developer.webull.com/apis/docs/market-data-api/data-streaming-api/",
  ];

  const ANALYST_OWNERSHIP_DOCS = [
    "https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets",
    "https://github.com/gadicc/node-yahoo-finance2/blob/devel/docs/modules/quoteSummary.md",
  ];

  function getWebullLevel2Config() {
    const appKey = getEnv("WEBULL_APP_KEY");
    const appSecret = getEnv("WEBULL_APP_SECRET");
    const proxyUrl = getEnv("WEBULL_LEVEL2_PROXY_URL");
    return {
      configured: Boolean(appKey && appSecret),
      proxyConfigured: Boolean(proxyUrl),
      httpHost: getEnv("WEBULL_API_ENDPOINT") || "api.webull.com",
      mqttHost: getEnv("WEBULL_MQTT_ENDPOINT") || "data-api.webull.com",
      proxyUrl,
    };
  }

  function webullLevel2Status() {
    const config = getWebullLevel2Config();
    const missingKeys = [
      !getEnv("WEBULL_APP_KEY") ? "WEBULL_APP_KEY" : "",
      !getEnv("WEBULL_APP_SECRET") ? "WEBULL_APP_SECRET" : "",
      !config.proxyUrl ? "WEBULL_LEVEL2_PROXY_URL" : "",
    ].filter(Boolean);

    return {
      provider: "Webull OpenAPI Advanced Market Data",
      configured: config.configured,
      proxyConfigured: config.proxyConfigured,
      ready: config.configured && config.proxyConfigured,
      missingKeys,
      httpHost: config.httpHost,
      mqttHost: config.mqttHost,
      proxyUrl: config.proxyUrl ? config.proxyUrl.replace(/:\/\/([^/@]+@)?/, "://") : "",
      requiredEntitlements: [
        "OpenAPI Advanced Quotes",
        "US stock Level 1 market data",
        "US stock Level 2 market data",
      ],
      supportedLiveData: ["HTTP stock quotes/order book", "MQTT QUOTE order book", "MQTT SNAPSHOT", "MQTT TICK/time-and-sales"],
      docs: WEBULL_LEVEL2_DOCS,
      setup: [
        "Apply for Webull OpenAPI access and create an App Key/App Secret.",
        "Subscribe to OpenAPI Advanced Quotes; normal Webull app/QT advanced quotes do not carry over to OpenAPI.",
        "Install the official Python SDK with: pip3 install --upgrade webull-openapi-python-sdk",
        "Run scripts/webull_level2_proxy.py locally and set WEBULL_LEVEL2_PROXY_URL to its local URL.",
        "Keep WEBULL_APP_SECRET server-side only. Do not put broker login credentials or secrets in browser env vars.",
      ],
    };
  }

  function assertSafeWebullProxyUrl(rawUrl: string) {
    if (!rawUrl) throw new Error("WEBULL_LEVEL2_PROXY_URL is not configured.");
    const url = new URL(rawUrl);
    if (!["http:", "https:"].includes(url.protocol)) {
      throw new Error("WEBULL_LEVEL2_PROXY_URL must be an http(s) URL.");
    }
    const host = url.hostname.toLowerCase();
    const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
    if (!isLoopback && getEnv("WEBULL_LEVEL2_ALLOW_REMOTE_PROXY") !== "1") {
      throw new Error("WEBULL_LEVEL2_PROXY_URL must point to localhost unless WEBULL_LEVEL2_ALLOW_REMOTE_PROXY=1 is explicitly set.");
    }
    return url;
  }

  function numberFromMarketValue(value: unknown) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
      const parsed = Number(value.replace(/[$,%\s,]/g, ""));
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }

  function findDepthArray(payload: unknown, keys: string[], seen = new Set<unknown>()): any[] {
    if (!payload || typeof payload !== "object" || seen.has(payload)) return [];
    seen.add(payload);
    if (Array.isArray(payload)) {
      for (const item of payload) {
        const found = findDepthArray(item, keys, seen);
        if (found.length) return found;
      }
      return [];
    }
    const objectPayload = payload as Record<string, unknown>;
    for (const key of keys) {
      const value = objectPayload[key];
      if (Array.isArray(value)) return value;
    }
    for (const key of ["normalized", "data", "result", "quote", "quotes", "payload", "raw"]) {
      const found = findDepthArray(objectPayload[key], keys, seen);
      if (found.length) return found;
    }
    return [];
  }

  function normalizeWebullOrders(raw: any) {
    const rawOrders = raw?.orders || raw?.order || raw?.orderDetails || [];
    return Array.isArray(rawOrders)
      ? rawOrders.slice(0, 12).map((order) => ({
        mpid: String(order?.mpid || order?.marketParticipant || order?.id || "").trim(),
        size: numberFromMarketValue(order?.size ?? order?.qty ?? order?.quantity),
      })).filter((order) => order.mpid || order.size)
      : [];
  }

  function normalizeWebullDepthRows(payload: unknown, side: "bid" | "ask") {
    const rows = findDepthArray(payload, side === "bid"
      ? ["bids", "bid", "bidList", "buy", "buys", "bidQuotes"]
      : ["asks", "ask", "askList", "sell", "sells", "askQuotes"]);

    return rows
      .map((row: any) => ({
        price: numberFromMarketValue(row?.price ?? row?.p ?? row?.bidPrice ?? row?.askPrice),
        size: numberFromMarketValue(row?.size ?? row?.qty ?? row?.quantity ?? row?.volume ?? row?.totalSize),
        orders: normalizeWebullOrders(row),
        broker: Array.isArray(row?.broker) ? row.broker.slice(0, 8) : Array.isArray(row?.brokers) ? row.brokers.slice(0, 8) : [],
      }))
      .filter((row) => row.price > 0 && row.size > 0);
  }

  function normalizeWebullLevel2Payload(payload: unknown, symbol: string, depth: number) {
    const bids = normalizeWebullDepthRows(payload, "bid").slice(0, depth);
    const asks = normalizeWebullDepthRows(payload, "ask").slice(0, depth);
    const bestBid = bids[0]?.price || 0;
    const bestAsk = asks[0]?.price || 0;
    const midpoint = bestBid && bestAsk ? (bestBid + bestAsk) / 2 : bestBid || bestAsk || 0;
    const totalBidSize = bids.reduce((sum, row) => sum + row.size, 0);
    const totalAskSize = asks.reduce((sum, row) => sum + row.size, 0);
    const maxSize = Math.max(1, ...bids.map((row) => row.size), ...asks.map((row) => row.size));
    const levels = Array.from({ length: Math.max(bids.length, asks.length) }, (_, index) => {
      const bid = bids[index];
      const ask = asks[index];
      return {
        level: index + 1,
        bidPrice: bid?.price || 0,
        bidSize: bid?.size || 0,
        bidValueUsd: (bid?.price || 0) * (bid?.size || 0),
        askPrice: ask?.price || 0,
        askSize: ask?.size || 0,
        askValueUsd: (ask?.price || 0) * (ask?.size || 0),
        bidPct: Math.max(2, ((bid?.size || 0) / maxSize) * 100),
        askPct: Math.max(2, ((ask?.size || 0) / maxSize) * 100),
        bidOrders: bid?.orders || [],
        askOrders: ask?.orders || [],
      };
    });

    return {
      symbol,
      generatedAt: Date.now(),
      provider: "Webull OpenAPI Advanced Market Data",
      sourceQuality: levels.length ? "observed" : "entitlement-required",
      depth,
      bestBid,
      bestAsk,
      midpoint,
      spread: bestBid && bestAsk ? bestAsk - bestBid : 0,
      spreadPct: midpoint ? ((bestAsk - bestBid) / midpoint) * 100 : 0,
      totalBidSize,
      totalAskSize,
      imbalancePct: totalBidSize + totalAskSize ? ((totalBidSize - totalAskSize) / (totalBidSize + totalAskSize)) * 100 : 0,
      levels,
      caveat: levels.length
        ? "Observed Webull OpenAPI depth. Entitlement and exchange latency depend on your OpenAPI market-data subscription."
        : "The Webull adapter responded, but no bid/ask depth was found. Check OpenAPI Advanced Quotes and Level 2 entitlements.",
    };
  }

  function analystOwnershipStatus() {
    return {
      provider: "Yahoo Finance quoteSummary analyst/ownership modules",
      configured: true,
      ready: true,
      requiresKey: false,
      endpoints: {
        single: "/api/analysis?symbol=AAPL",
        batch: "/api/analyses?symbols=AAPL,NVDA,TSLA",
      },
      cacheTtlMs: MARKET_ANALYSIS_CACHE_TTL_MS,
      batchLimit: 12,
      modules: [...MARKET_ANALYSIS_MODULES],
      fields: [
        "analyst consensus",
        "recommendation distribution",
        "price targets and upside percentages",
        "institutional/fund ownership",
        "top holders",
        "holder percent changes when Yahoo exposes them",
        "short float context",
        "fundamental pulse",
        "analyst upgrade/downgrade actions",
      ],
      packagedFor: [
        "asset-view",
        "terminal-view",
        "intel-search",
        "automations",
        "dossier",
        "market-catalyst-watch",
      ],
      sourceQualityLevels: {
        observed: "Five or more quoteSummary modules loaded, including ownership/analyst context.",
        partial: "Some modules loaded, but the ticker/source did not expose the full analysis set.",
        fallback: "Yahoo analysis modules unavailable; quote-only fallback packet returned so consumers do not crash.",
      },
      caveats: [
        "Institutional holder data is delayed reported ownership, not same-day institutional tape.",
        "Sold-out holder rows require historical 13F delta history; the current free Yahoo path marks sold-out as partial when unavailable.",
        "Analyst consensus and target data are provider-lagged and should be treated as context, not a live order-flow signal.",
      ],
      docs: ANALYST_OWNERSHIP_DOCS,
    };
  }

  async function fetchWebullLevel2FromProxy(symbol: string, depth: number) {
    const config = getWebullLevel2Config();
    const proxyUrl = assertSafeWebullProxyUrl(config.proxyUrl);
    proxyUrl.pathname = proxyUrl.pathname.replace(/\/$/, "") || "/level2";
    if (!/\/level2$/i.test(proxyUrl.pathname)) {
      proxyUrl.pathname = `${proxyUrl.pathname.replace(/\/$/, "")}/level2`;
    }
    proxyUrl.searchParams.set("symbol", symbol);
    proxyUrl.searchParams.set("depth", String(depth));
    proxyUrl.searchParams.set("httpHost", config.httpHost);
    proxyUrl.searchParams.set("mqttHost", config.mqttHost);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(proxyUrl, { signal: controller.signal, headers: { Accept: "application/json" } });
      const text = await response.text();
      let payload: any = {};
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        throw new Error(`Webull Level 2 proxy returned non-JSON response (${response.status}).`);
      }
      if (!response.ok || payload?.ok === false) {
        throw new Error(payload?.error || `Webull Level 2 proxy returned ${response.status}.`);
      }
      const normalized = payload.normalized?.levels
        ? payload.normalized
        : normalizeWebullLevel2Payload(payload.normalized || payload.raw || payload.data || payload, symbol, depth);
      return { payload, normalized };
    } finally {
      clearTimeout(timeout);
    }
  }

  let clearPublicContext: (() => void) | undefined;
  function registerAlcoRoutes(app: express.Express) {
    clearPublicContext = registerPublicMarketContext(app,deps);
    app.get("/api/alco/level2/status", requireSensitiveRead, (_req, res) => {
      res.json(webullLevel2Status());
    });

    app.get("/api/alco/analysis/status", requireSensitiveRead, (_req, res) => {
      res.json(analystOwnershipStatus());
    });

    app.get("/api/alco/level2", requireSensitiveRead, async (req, res) => {
      const symbol = String(req.query.symbol || "").trim().toUpperCase();
      const depth = Math.max(1, Math.min(50, Number(req.query.depth || getEnv("WEBULL_LEVEL2_DEPTH") || 10) || 10));
      if (!symbol || !/^[A-Z0-9.\-^=]{1,16}$/.test(symbol)) {
        return res.status(400).json({ error: "A valid symbol is required.", status: webullLevel2Status() });
      }
      const status = webullLevel2Status();
      if (!status.ready) {
        return res.status(424).json({
          error: "Webull Level 2 is not live yet. Add Webull OpenAPI keys and start the local Level 2 proxy.",
          status,
        });
      }
      try {
        const { payload, normalized } = await fetchWebullLevel2FromProxy(symbol, depth);
        res.json({
          ok: true,
          symbol,
          depth,
          status,
          ...normalized,
          raw: req.query.raw === "1" ? payload.raw || payload.data || payload : undefined,
        });
      } catch (error) {
        res.status(502).json({
          ok: false,
          error: error instanceof Error ? error.message : "Failed to fetch Webull Level 2 data.",
          status,
        });
      }
    });

    const normalizeMarketSearchQuotes = (payload: any) => {
      const quotes = Array.isArray(payload?.quotes) ? payload.quotes : [];
      const supportedTypes = new Set([
        "EQUITY",
        "ETF",
        "INDEX",
        "MUTUALFUND",
        "CURRENCY",
        "CRYPTOCURRENCY",
        "FUTURE",
        "OPTION",
      ]);
      const seen = new Set<string>();
      return quotes
        .map((quote: any) => {
          const symbol = String(quote?.symbol || "").trim().toUpperCase();
          const type = String(quote?.quoteType || quote?.typeDisp || "EQUITY").trim().toUpperCase();
          if (!symbol || symbol.length > 32 || !supportedTypes.has(type) || seen.has(symbol)) return null;
          seen.add(symbol);
          return {
            description: String(quote?.shortname || quote?.longname || quote?.name || symbol).trim().slice(0, 240),
            displaySymbol: symbol,
            symbol,
            type,
          };
        })
        .filter(Boolean)
        .slice(0, 24);
    };

    const fetchYahooMarketSearchFallback = async (query: string) => {
      const url = new URL("https://query1.finance.yahoo.com/v1/finance/search");
      url.searchParams.set("q", query);
      url.searchParams.set("quotesCount", "24");
      url.searchParams.set("newsCount", "0");
      url.searchParams.set("enableFuzzyQuery", "false");
      const response = await fetch(url, {
        signal: AbortSignal.timeout(8_000),
        headers: {
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (compatible; GodsEyeMarketSearch/1.0)",
        },
      });
      if (!response.ok) throw new Error(`Yahoo market search returned HTTP ${response.status}`);
      return readLimitedJson(response, 1_000_000);
    };

    const handleMarketSymbolSearch: RequestHandler = async (req, res) => {
      const query = String(req.query.q || "").replace(/\s+/g, " ").trim().slice(0, 120);
      if (!query) return res.json({ result: [] });

      try {
        let result: any;
        try {
          result = await (yahooFinance as any).search(query, undefined, { validateResult: false });
        } catch (error: any) {
          // yahoo-finance2 exposes the usable provider payload on validation errors.
          result = error?.result;
        }

        let mapped = normalizeMarketSearchQuotes(result);
        if (mapped.length === 0) {
          mapped = normalizeMarketSearchQuotes(await fetchYahooMarketSearchFallback(query));
        }
        res.json({ result: mapped });
      } catch (error: any) {
        console.warn("ALCO market search degraded:", error?.message || error);
        res.json({ result: [], degraded: true, error: "Market symbol provider is temporarily unavailable" });
      }
    };

    app.get("/api/market/search", handleMarketSymbolSearch);
    app.get("/api/search", handleMarketSymbolSearch);

    app.get("/api/quote", async (req, res) => {
      try {
        const symbol = String(req.query.symbol || "").trim().toUpperCase();
        if (!symbol) return res.status(400).json({ error: "Symbol required" });
        if (!/^[A-Z0-9.\-^]{1,12}$/.test(symbol)) {
          return res.status(400).json({ error: "Invalid symbol format" });
        }

        // Compatibility alias of the canonical real-time quote route (saved automations call it).
        res.json(await withHttpRequestLifetime(req, res, signal => getAlcoQuote(symbol, signal)));
      } catch (error: any) {
        if (!res.destroyed) res.status([400,404,409,503].includes(error?.statusCode) ? error.statusCode : 502).json({ error: error?.message || "No real-time quote source answered." });
      }
    });

    // Compatibility alias of the canonical real-time batch route (saved automations call it).
    app.get("/api/quotes", async (req, res) => {
      try { res.json(await withHttpRequestLifetime(req, res, signal => getAlcoQuotes(req.query.symbols, signal))); }
      catch (error: any) { if (!res.destroyed) res.status([400,404,409,503].includes(error?.statusCode) ? error.statusCode : 502).json({ error: error?.message || "No real-time quote source answered." }); }
    });

    app.post("/api/alco/screener", async (req, res) => {
      try {
        const request = sanitizeAlcoScreenerRequest(req.body || {});
        const data = await runAlcoStockScreener(request);
        res.json(data);
      } catch (error: any) {
        if (error?.statusCode === 400) return void res.status(400).json({ error: error.message });
        console.error("ALCO stock screener error:", error);
        res.status(500).json({ error: "Failed to run ALCO stock screener" });
      }
    });

    app.get("/api/market-movers", async (req, res) => {
      const { signal, dispose } = createHttpRequestLifetime(req, res);
      try {
        signal.throwIfAborted();
        const mode = String(req.query.mode || "gainers").toLowerCase();
        const watchlist = String(req.query.watchlist || "")
          .split(",")
          .map((symbol) => symbol.trim().toUpperCase())
          .filter(Boolean);
        const screenerByMode: Record<string, string> = {
          volume: "most_actives",
          gainers: "day_gainers",
          losers: "day_losers",
        };
        const screenerId = screenerByMode[mode];

        if (screenerId) {
          const cached = screenerCache.get(screenerId);
          if (cached && Date.now() - cached.timestamp < SCREENER_CACHE_TTL_MS) {
            return res.json(cached.movers);
          }

          try {
            const result: any = await (yahooFinance as any).screener(screenerId, { count: 50 }, { validateResult: false, ...providerSignal(signal) });
            // The provider screen decides which symbols are listed; every displayed price is a real-time quote.
            const listed = (result?.quotes || []).map((item: any) => String(item?.symbol || "").toUpperCase()).filter((symbol: string) => /^[A-Z]{1,5}(?:\.[A-Z]{1,2})?$/.test(symbol)).slice(0, 24);
            const movers = rankMoverQuotes(mode, Object.values(await getAlcoQuotes(listed, signal)));

            if (movers.length) {
              screenerCache.set(screenerId, { timestamp: Date.now(), movers });
              return res.json(movers);
            }
          } catch (error) {
            if (signal.aborted) return;
            console.warn(`ALCO screener fallback for ${screenerId}:`, error);
          }
        }

        let trending: string[] = [];
        try {
          const result: any = await (yahooFinance as any).trendingSymbols("US", {}, providerSignal(signal));
          trending = (result?.quotes || [])
            .map((item: any) => item.symbol)
            .filter((symbol: any) => typeof symbol === "string" && /^[A-Z0-9.^=-]+$/.test(symbol))
            .slice(0, 30);
        } catch {
          trending = [];
        }

        const symbols = Array.from(new Set([...watchlist, ...trending, ...MARKET_MOVER_UNIVERSE])).slice(0, 32);
        const ranked = rankMoverQuotes(mode, Object.values(await getAlcoQuotes(symbols, signal)));

        res.json(ranked);
      } catch (error) {
        if (signal.aborted) return;
        console.error("ALCO market movers error:", error);
        res.status(500).json({ error: "Failed to fetch market movers" });
      } finally { dispose(); }
    });

    // Reported statements and the rate inputs for a cash flow model. Missing lines stay missing.
    app.get("/api/alco/valuation-inputs", async (req, res) => {
      const symbol = String(req.query.symbol || "").trim();
      if (!symbol) return res.status(400).json({ error: "Symbol required" });
      try {
        const { fetchSymbol } = resolveMarketSymbol(symbol);
        const cached = valuationInputsCache.get(fetchSymbol);
        if (cached && Date.now() - cached.timestamp < VALUATION_INPUTS_TTL_MS) return res.json(cached.data);
        const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
        const [summary, rows, treasury]: any[] = await Promise.all([
          yahooFinance.quoteSummary(fetchSymbol, { modules: ["price", "defaultKeyStatistics", "financialData"] }, { validateResult: false } as any),
          (yahooFinance as any).fundamentalsTimeSeries(fetchSymbol, { period1: new Date(Date.now() - 6 * 365 * 86400000).toISOString().slice(0, 10), type: "annual", module: "all" }, { validateResult: false }),
          // The official 10-year Treasury yield (Federal Reserve H.15), dated; the same observation the macro cards show.
          fetchFredSeries({ safeExternalFetch }, "DGS10").then((observations) => observations.at(-1) || null).catch(() => null),
        ]);
        const price = summary?.price || {}, statistics = summary?.defaultKeyStatistics || {}, financial = summary?.financialData || {};
        const data = {
          symbol: fetchSymbol, instrumentType: price.quoteType, currency: price.currency, financialCurrency: financial.financialCurrency, exchange: price.exchangeName, instrument: instrumentFromQuote({ symbol: fetchSymbol, exchange: price.exchangeName, quoteType: price.quoteType, currency: price.currency, providerNamespace: "provider:yahoo-finance" }), issuerName: price.longName || price.shortName || undefined,
          price: number(price.regularMarketPrice), shares: number(statistics.sharesOutstanding), beta: number(statistics.beta), marketCap: number(price.marketCap),
          totalDebt: number(financial.totalDebt), cash: number(financial.totalCash), riskFreePct: number(treasury?.value), riskFreeDate: treasury?.date,
          // The provider often leaves totalRevenue out and reports the same line as operatingRevenue (AAPL, 21 Dec 2026).
          // A failed statements read answers 502 (with Retry) and is not cached as "no statements".
          statements: (Array.isArray(rows) ? rows : []).slice(-6).map((row: any) => ({
            fiscalYearEnd: new Date(row.date).toISOString().slice(0, 10), revenue: number(row.totalRevenue ?? row.operatingRevenue), costOfRevenue: number(row.costOfRevenue), operatingExpense: number(row.operatingExpense),
            ebitda: number(row.EBITDA), tax: number(row.taxProvision), pretaxIncome: number(row.pretaxIncome), depreciation: number(row.reconciledDepreciation), capex: number(row.capitalExpenditure),
            freeCashFlow: number(row.freeCashFlow), interestExpense: number(row.interestExpense),
            netIncome: number(row.netIncome), dilutedEps: number(row.dilutedEPS), stockholdersEquity: number(row.stockholdersEquity),
          })),
          source: "Yahoo Finance reported statements", retrievedAt: new Date().toISOString(),
        };
        valuationInputsCache.set(fetchSymbol, { timestamp: Date.now(), data });
        res.json(data);
      } catch (error) {
        console.error("ALCO valuation inputs error:", error);
        res.status(502).json({ error: "Company statements are unavailable right now. Retry in a moment." });
      }
    });

    app.get("/api/profile", async (req, res) => {
      try {
        const symbol = req.query.symbol as string;
        if (!symbol) return res.status(400).json({ error: "Symbol required" });

        const { fetchSymbol } = resolveMarketSymbol(symbol);
        const result: any = await yahooFinance.quoteSummary(fetchSymbol, { modules: ["assetProfile", "price", "summaryProfile", "defaultKeyStatistics"] });
        const profile: any = result.assetProfile || result.summaryProfile || {};
        const price: any = result.price || {};

        res.json({
          country: profile.country || "",
          currency: price.currency || "",
          exchange: price.exchangeName || "",
          ipo: "",
          marketCapitalization: price.marketCap || 0,
          name: providerDisplayName(price.shortName, price.longName, symbol),
          phone: profile.phone || "",
          shareOutstanding: price.sharesOutstanding || result.defaultKeyStatistics?.sharesOutstanding || 0,
          ticker: symbol,
          instrumentType: price.quoteType || "UNKNOWN",
          weburl: profile.website || "",
          logo: "",
          finnhubIndustry: profile.industry || "",
          source: "Yahoo Finance company profile",
          retrievedAt: new Date().toISOString(),
        });
      } catch (error) {
        console.error("ALCO profile error:", error);
        res.status(500).json({ error: "Failed to fetch profile" });
      }
    });

    app.get("/api/analysis", async (req, res) => {
      try {
        const symbol = req.query.symbol as string;
        if (!symbol) return res.status(400).json({ error: "Symbol required" });
        res.json(await getCachedMarketAnalysis(symbol));
      } catch (error) {
        console.error("ALCO analysis error:", error);
        res.status(500).json({ error: "Failed to fetch analyst and ownership analysis" });
      }
    });

    app.get("/api/analyses", async (req, res) => {
      try {
        const symbols = String(req.query.symbols || "")
          .split(",")
          .map((symbol) => symbol.trim().toUpperCase())
          .filter(Boolean)
          .slice(0, 12);

        if (symbols.length === 0) return res.json({});

        const entries = await Promise.all(
          symbols.map(async (symbol) => {
            try {
              return [symbol, await getCachedMarketAnalysis(symbol)] as const;
            } catch (error) {
              console.warn(`ALCO analysis skipped for ${symbol}:`, error);
              return null;
            }
          })
        );

        res.json(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, MarketAnalysisSnapshot]>));
      } catch (error) {
        console.error("ALCO batch analysis error:", error);
        res.status(500).json({ error: "Failed to fetch analyst and ownership analyses" });
      }
    });

    app.get("/api/chart", async (req, res) => {
      const arg = (key:string) => typeof req.query[key] === 'string' ? String(req.query[key]) : '';
      const seconds = (key:string) => /^[0-9]{1,12}$/.test(arg(key)) ? Number(arg(key)) : NaN;
      try {
        const input = {symbol:arg('symbol'),resolution:arg('resolution') || 'D',from:seconds('from'),to:seconds('to')};
        res.json(await withHttpRequestLifetime(req,res,signal => readChartCandles(input,signal)));
      } catch (error: any) {
        if (res.destroyed || res.writableEnded) return;
        if (error?.statusCode === 400 || error?.statusCode === 503)
          return res.status(error.statusCode).json({error:error.message,s:'unavailable'});
        if (error?.chart === 'intraday') return res.status(error?.statusCode === 404 ? 404 : 502).json({ error: error?.message || 'Real-time intraday source unavailable.', c: [], h: [], l: [], o: [], t: [], v: [], s: 'unavailable' });
        console.error("ALCO chart error:", error);
        res.status(502).json({error:'Price-history provider unavailable. Retry or choose another range.',c:[],h:[],l:[],o:[],t:[],v:[],s:'unavailable'});
      }
    });

    app.get("/api/flow", async (req, res) => {
      try {
        const symbol = req.query.symbol as string;
        const lookback = clampMarketInt(req.query.lookback, 5, 90);
        const depth = String(req.query.depth || "full").toLowerCase();
        if (!symbol) return res.status(400).json({ error: "Symbol required" });
        res.json(await getCachedMarketFlow(symbol, lookback, {
          includeOwnership: depth !== "fast",
          includeFinra: depth !== "fast",
        }));
      } catch (error) {
        console.error("ALCO market flow error:", error);
        res.status(500).json({ error: "Failed to fetch market flow" });
      }
    });

    app.get("/api/flows", async (req, res) => {
      try {
        const symbols = String(req.query.symbols || "")
          .split(",")
          .map((symbol) => symbol.trim().toUpperCase())
          .filter(Boolean)
          .slice(0, 16);
        const lookback = clampMarketInt(req.query.lookback, 5, 90);
        const depth = String(req.query.depth || "full").toLowerCase();

        if (symbols.length === 0) return res.json({});

        const entries = await Promise.all(
          symbols.map(async (symbol) => {
            try {
              return [symbol, await getCachedMarketFlow(symbol, lookback, {
                includeOwnership: depth !== "fast",
                includeFinra: depth !== "fast",
              })] as const;
            } catch (error) {
              console.warn(`ALCO flow skipped for ${symbol}:`, error);
              return null;
            }
          })
        );

        res.json(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, MarketFlowSnapshot]>));
      } catch (error) {
        console.error("ALCO batch market flow error:", error);
        res.status(500).json({ error: "Failed to fetch market flows" });
      }
    });

    app.get("/api/news", async (req, res) => {
      const lifetime = createHttpRequestLifetime(req, res);
      try {
        const symbol = req.query.symbol as string;
        const feed = await getMarketNewsFeed(symbol, 30, lifetime.signal);
        lifetime.signal.throwIfAborted();
        const articles = Array.isArray(feed) ? feed : feed.articles;
        if (!Array.isArray(feed) && feed.fallbackReason) {
          res.setHeader('X-News-Fallback-Reason', feed.fallbackReason);
        }
        if (!Array.isArray(feed) && feed.fallbackSource) {
          res.setHeader('X-News-Fallback-Source', feed.fallbackSource);
        }
        res.json(articles.map((article) => toLegacyMarketArticle(article, symbol || "")));
      } catch (error) {
        if (lifetime.signal.aborted || (error as { name?: unknown })?.name === 'AbortError') return;
        console.error("ALCO news error:", error);
        res.json([]);
      } finally {
        lifetime.dispose();
      }
    });

    // Each watched company's own next earnings date (F-331); the market calendar covers only the next seven days.
    const watchedEarnings=new WatchedEarningsReader((symbol,signal)=>yahooFinance.quoteSummary(symbol,{modules:['calendarEvents','price']},{fetchOptions:{signal:AbortSignal.any([signal,AbortSignal.timeout(6500)])}}));
    app.get('/api/calendar/earnings/watched',async(req,res)=>{
      const lifetime=createHttpRequestLifetime(req,res);
      try{
        const symbols=watchedSymbols(req.query.symbols);
        if(!symbols.length){res.status(400).json({error:`Choose up to ${WATCHED_EARNINGS_LIMIT} watched symbols.`});return;}
        const value=await watchedEarnings.read(symbols,lifetime.signal,req.query.refresh==='1');
        if(!lifetime.signal.aborted)res.json(value);
      }catch{
        if(!lifetime.signal.aborted)res.status(503).json({error:'The earnings provider is unavailable. Retry to check the dates.'});
      }finally{lifetime.dispose();}
    });

    // A company's peer table (F-331): related symbols, operator-added peers and one batched quote read.
    const providerSignal=(signal:AbortSignal)=>({fetchOptions:{signal:AbortSignal.any([signal,AbortSignal.timeout(6500)])}});
    const companyPeers=new CompanyPeersReader({
      related:(symbol,signal)=>yahooFinance.recommendationsBySymbol(symbol,undefined,providerSignal(signal) as never),
      quotes:(symbols,signal)=>yahooFinance.quote(symbols,undefined,providerSignal(signal) as never),
      profile:(symbol,signal)=>yahooFinance.quoteSummary(symbol,{modules:['assetProfile']},providerSignal(signal) as never),
    });
    app.get('/api/stock-desk/peers/:symbol',async(req,res)=>{
      const lifetime=createHttpRequestLifetime(req,res);
      try{
        const symbol=peerSymbol(req.params.symbol);
        if(!symbol){res.status(400).json({error:'Choose a valid market symbol.'});return;}
        const value=await companyPeers.read(symbol,addedPeers(req.query.with,symbol),lifetime.signal);
        if(!lifetime.signal.aborted)res.json(value);
      }catch{
        if(!lifetime.signal.aborted)res.status(503).json({error:'Peer quotes are unavailable. Retry to check.'});
      }finally{lifetime.dispose();}
    });

    // Stated dividends for the Portfolio's income line: one batched quote read, kept for twelve hours.
    registerDividendRoute(app,new DividendReader((symbols,signal)=>yahooFinance.quote(symbols,undefined,providerSignal(signal) as never)),createHttpRequestLifetime as never);

    for(const type of ['earnings','ipo'] as const){
      app.get('/api/calendar/'+type,async(req,res)=>{
        const lifetime=createHttpRequestLifetime(req,res);
        try{
          if(req.query.refresh==='1')calendarReads.invalidate(type);
          const readNow=(owner:AbortSignal)=>calendarReads.read(type,owner,async signal=>{
            let failed=0;
            const read=async(fn:()=>Promise<any[]>)=>{try{return await fn();}catch{failed++;return [];}};
            const providers=type==='earnings'
              ? await withGrace(read(()=>fetchNasdaqEarningsCalendar(signal)),read(()=>fetchYahooEarningsCalendar(signal)))
              : await Promise.all([read(()=>fetchFinnhubIpoCalendar(signal)),read(()=>fetchNasdaqIpoCalendar(signal))]);
            signal.throwIfAborted();
            if(failed===2)throw Error('Calendar providers unavailable.');
            const today=new Date().setHours(0,0,0,0),lookback=addDays(new Date(),-14).setHours(0,0,0,0);
            const items=providers.flat();
            const rows=(type==='earnings'?mergeEarnings(items):dedupeCalendarItems(items)).filter((item:any)=>Number.isFinite(item.sortTime)&&item.sortTime>=(type==='earnings'?today:lookback))
              .sort((a:any,b:any)=>type==='earnings'?a.sortTime-b.sortTime:ipoStatusRank(a.status)-ipoStatusRank(b.status)||a.sortTime-b.sortTime)
              .slice(0,120).map(({sortTime:_sortTime,...item}:any)=>item);
            setCachedCalendar(type,rows);
            keptCalendar.write(type,rows);
            return rows;
          });
          // A kept list answers at once, also the first time after a start (a fresh one once waited 6.5 s for the providers
          // again, 20 Dec 2026). When it is older than an hour the providers are read behind it, and the view asks again with
          // wait=1 to join that read.
          const kept=req.query.refresh==='1'||req.query.wait==='1'?null:keptCalendar.read(type);
          if(kept){
            if(kept.stale){
              void readNow(AbortSignal.timeout(30000)).catch(()=>{});
              res.setHeader('X-GodsEye-Calendar-Status','refreshing');
            }
            res.json(kept.rows);
            return;
          }
          const rows=await readNow(lifetime.signal);
          if(!lifetime.signal.aborted)res.json(rows);
        }catch{
          if(!lifetime.signal.aborted){
            const cached=getCachedCalendar(type)||keptCalendar.read(type)?.rows;
            res.setHeader('X-GodsEye-Calendar-Status',cached?'cached-on-outage':'unavailable');
            if(cached)res.json(cached);else res.status(503).json({error:'Calendar providers unavailable. Retry to check the schedule.'});
          }
        }finally{lifetime.dispose();}
      });
    }

    app.get("/api/alt/usaspending", async (req, res) => {
      try {
        const keyword = req.query.keyword as string;
        if (!keyword) return res.status(400).json({ error: "Keyword required" });

        const { response } = await safeExternalFetch("https://api.usaspending.gov/api/v2/search/spending_by_award/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filters: { keywords: [keyword] },
            fields: ["Award ID", "Recipient Name", "Start Date", "End Date", "Award Amount", "Description"],
            limit: 10,
          }),
        }, { timeoutMs: 6500, maxRedirects: 1 });
        const data = await readLimitedJson(response, 1_000_000);
        res.json(data.results || []);
      } catch (error) {
        console.error("ALCO USAspending error:", error);
        res.json([]);
      }
    });

    app.get("/api/alt/reddit", async (req, res) => {
      try {
        const symbol = req.query.symbol as string;
        if (!symbol) return res.status(400).json({ error: "Symbol required" });

        const { response } = await safeExternalFetch(`https://www.reddit.com/r/wallstreetbets/search.json?q=${encodeURIComponent(symbol)}&restrict_sr=1&sort=new&limit=10`, {
          headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36" },
        }, { timeoutMs: 6500, maxRedirects: 1 });
        if (!response.ok) return res.json([]);

        const data = await readLimitedJson(response, 1_000_000);
        const posts = data.data?.children?.map((child: any) => ({
          title: child.data.title,
          url: child.data.url,
          score: child.data.score,
          created: child.data.created_utc,
          num_comments: child.data.num_comments,
        })) || [];

        res.json(posts);
      } catch (error) {
        console.error("ALCO Reddit error:", error);
        res.json([]);
      }
    });

    app.get("/api/alt/itunes", async (req, res) => {
      try {
        const term = req.query.term as string;
        if (!term) return res.status(400).json({ error: "Term required" });

        const { response } = await safeExternalFetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=software&limit=5`, {}, { timeoutMs: 6500, maxRedirects: 1 });
        if (!response.ok) return res.json([]);
        const data = await readLimitedJson(response, 1_000_000);
        res.json(data.results || []);
      } catch (error) {
        console.error("ALCO iTunes error:", error);
        res.json([]);
      }
    });

    app.get("/api/alt/wikipedia", async (req, res) => {
      try {
        const requested = String(req.query.article || "").trim();
        const article = /^[A-Z0-9.\-^=]{1,24}$/.test(requested) ? companyWikipediaPage(requested) : requested;
        if (!article) return res.status(400).json({ error: "Article required" });

        const end = new Date(); end.setUTCDate(end.getUTCDate() - 1);
        const start = new Date(end);
        start.setUTCDate(start.getUTCDate() - 29);
        const formatDate = (date: Date) => date.toISOString().split("T")[0].replace(/-/g, "");
        const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia.org/all-access/user/${encodeURIComponent(article)}/daily/${formatDate(start)}/${formatDate(end)}`;
        const { response } = await safeExternalFetch(url, { headers: { "User-Agent": "GodsEyeALCO/1.0" } }, { timeoutMs: 6500, maxRedirects: 1 });
        if (!response.ok) return res.json([]);
        const data = await readLimitedJson(response, 1_000_000);
        res.json(data.items || []);
      } catch (error) {
        console.error("ALCO Wikipedia error:", error);
        res.json([]);
      }
    });

    app.get("/api/alt/uspto", async (req, res) => {
      try {
        const assignee = req.query.assignee as string;
        if (!assignee) return res.status(400).json({ error: "Assignee required" });

        const url = `https://developer.uspto.gov/ibd-api/v1/application/publications?assigneeEntityName=${encodeURIComponent(assignee)}&start=0&rows=10`;
        const { response } = await safeExternalFetch(url, {}, { timeoutMs: 6500, maxRedirects: 1 });
        if (!response.ok) return res.json([]);
        const data = await readLimitedJson(response, 1_000_000);
        res.json(data.results || []);
      } catch (error) {
        console.error("ALCO USPTO error:", error);
        res.json([]);
      }
    });

    app.get("/api/alt/sec", async (req, res) => {
      try {
        const cik = req.query.cik as string;
        if (!cik) return res.status(400).json({ error: "CIK required" });

        const paddedCik = cik.padStart(10, "0");
        const { response } = await safeExternalFetch(`https://data.sec.gov/submissions/CIK${paddedCik}.json`, {
          headers: { "User-Agent": "GodsEyeALCO/1.0 contact@example.com" },
        }, { timeoutMs: 6500, maxRedirects: 1 });
        if (!response.ok) return res.json({});
        const data = await readLimitedJson(response, 2_000_000);
        res.json(data.filings?.recent || {});
      } catch (error) {
        console.error("ALCO SEC error:", error);
        res.json({});
      }
    });
  }

  // END PRESERVED STOCK DESK
  // Next-report consensus for one company (calendar provider, the same quote-summary read the calendar uses), cached
  // 30 minutes. It names the report date it belongs to: after a report it moves on to the following quarter.
  const consensusReads = new Map<string, { at: number; value: Promise<EarningsConsensus | null> }>();
  const earningsConsensus = (symbol: string): Promise<EarningsConsensus | null> => {
    const cached = consensusReads.get(symbol);
    if (cached && Date.now() - cached.at < 30 * 60_000) return cached.value;
    const value = yahooFinance.quoteSummary(symbol, { modules: ["calendarEvents"] }, { fetchOptions: { signal: AbortSignal.timeout(8000) } } as never)
      .then((result: any): EarningsConsensus | null => {
        const earnings = result?.calendarEvents?.earnings, date = earnings?.earningsDate?.[0] ? new Date(earnings.earningsDate[0]) : null;
        const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : (value as { raw?: number })?.raw ?? null;
        if (!date || !Number.isFinite(date.getTime())) return null;
        return { reportDate: date.toISOString().slice(0, 10), epsAverage: number(earnings.earningsAverage), epsLow: number(earnings.earningsLow), epsHigh: number(earnings.earningsHigh),
          revenueAverage: number(earnings.revenueAverage), revenueLow: number(earnings.revenueLow), revenueHigh: number(earnings.revenueHigh), observedAt: new Date().toISOString(), source: "calendar provider (quote summary)" };
      }).catch(() => null);
    consensusReads.set(symbol, { at: Date.now(), value }); if (consensusReads.size > 200) consensusReads.delete(consensusReads.keys().next().value!);
    return value;
  };
  const history = new HistoryOwner(async ({symbol, interval, minutes, from, to},signal) => {
    if (minutes) {
      try { return await fetchIntradayBars(defaultFetchJson, symbol, minutes, from, to, signal); }
      catch (error: any) {
        signal.throwIfAborted();
        throw Object.assign(error instanceof Error ? error : Error(String(error)), { chart: 'intraday' });
      }
    }
    const { fetchSymbol } = resolveMarketSymbol(symbol);
    const result = await yahooFinance.chart(fetchSymbol, {
      period1:new Date(from * 1000), period2:new Date(to * 1000), interval:interval as '1d'|'1wk'|'1mo'
    }, { fetchOptions:{signal} } as never);
    signal.throwIfAborted();
    return dailyPacket(result as Parameters<typeof dailyPacket>[0], fetchSymbol, interval);
  });
  function readChartCandles(input:HistoryRequest, signal?:AbortSignal) { return history.read(input,signal); }

  return {
    registerAlcoRoutes,
    readChartCandles,
    earningsConsensus,
    /** Screen alerts (market rules): the symbols a saved screen returns now, from provider fields only. No model run and
     * no exchange quote; the screen's own cache and bounds apply. */
    async screenMembers(filters: Record<string, unknown>) {
      const data = await runAlcoStockScreener(sanitizeAlcoScreenerRequest({ mode: "normal", filters: { ...filters, limit: 60 }, columns: [] }));
      return { symbols: data.results.map((result) => result.symbol), matched: data.diagnostics.matchedSize, limited: data.diagnostics.limited };
    },
    clearCaches() {
      calendarReads.clear();
      clearPublicContext?.();
      for (const cache of [valuationInputsCache, screenerCache, alcoStockScreenerCache, screenCandidateCache, history, marketFlowCache, ownershipCache, marketAnalysisCache, finraShortVolumeCache, calendarCache]) cache.clear();
    },
  };
}
