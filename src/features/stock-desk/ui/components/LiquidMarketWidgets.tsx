import { moveText, priceText } from '../lib/marketNumbers';
import AssetIdentity,{assetIdentityUrl} from './AssetIdentity';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, BarChart3, CircleDollarSign, Gauge, Globe2, TrendingUp } from 'lucide-react';
import { readPriceBars } from '../../shared/candleEvidence';
import { AlcoApiError, getCandles, type Quote } from '../lib/api';
import { acquireQuoteMapRequest } from '../lib/quoteRequestOwnership';
import { getQuoteDisplayStatus,ageRetainedQuote, formatQuoteMove, hasRealtimeQuote, QUOTE_MOVE_TONE_CLASS } from '../lib/quoteStatus';
import { cn } from '../lib/utils';
import { startVisibilityOwnedInterval, ownerWindowAtRest } from '../../../../utils/visibilityScheduler';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { WindowCache } from '../../../../platform/windowCache';

export type MarketInstrument = {
  symbol: string;
  label: string;
  subtitle: string;
  icon?: React.ElementType;
  tone?: 'blue' | 'green' | 'red' | 'cyan';
};

export const CORE_MARKET_INSTRUMENTS: MarketInstrument[] = [
  { symbol: 'SPY', label: 'S&P 500', subtitle: 'ETF', icon: CircleDollarSign, tone: 'cyan' },
  { symbol: 'QQQ', label: 'Nasdaq 100', subtitle: 'ETF', icon: TrendingUp, tone: 'blue' },
  { symbol: 'DIA', label: 'Dow Jones', subtitle: 'ETF', icon: CircleDollarSign, tone: 'red' },
  { symbol: 'IWM', label: 'Russell 2000', subtitle: 'ETF', icon: Gauge, tone: 'green' },
];

/** Every symbol here has a free real-time source (owner, 24 Nov 2026: no delayed quotes). Rates and commodities
 * are shown through exchange-traded funds, labelled as funds; official yields and spot prices are in the macro cards. */
export const MARKET_CATEGORY_INSTRUMENTS = {
  overview: CORE_MARKET_INSTRUMENTS,
  stocks: [
    { symbol: 'NVDA', label: 'Nvidia', subtitle: 'AI Semis', icon: TrendingUp, tone: 'green' },
    { symbol: 'AAPL', label: 'Apple', subtitle: 'Mega-cap Tech', icon: CircleDollarSign, tone: 'blue' },
    { symbol: 'MSFT', label: 'Microsoft', subtitle: 'Cloud + AI', icon: BarChart3, tone: 'cyan' },
    { symbol: 'TSLA', label: 'Tesla', subtitle: 'EV Momentum', icon: Gauge, tone: 'red' },
  ],
  crypto: [
    { symbol: 'BTC-USD', label: 'Bitcoin', subtitle: 'BTC', icon: CircleDollarSign, tone: 'blue' },
    { symbol: 'ETH-USD', label: 'Ethereum', subtitle: 'ETH', icon: Globe2, tone: 'cyan' },
    { symbol: 'SOL-USD', label: 'Solana', subtitle: 'SOL', icon: TrendingUp, tone: 'green' },
    { symbol: 'DOGE-USD', label: 'Dogecoin', subtitle: 'DOGE', icon: Gauge, tone: 'red' },
  ],
  rates: [
    { symbol: 'SHY', label: '1–3 year Treasuries', subtitle: 'ETF', icon: Globe2, tone: 'cyan' },
    { symbol: 'IEF', label: '7–10 year Treasuries', subtitle: 'ETF', icon: Globe2, tone: 'blue' },
    { symbol: 'TLT', label: '20+ year Treasuries', subtitle: 'ETF', icon: BarChart3, tone: 'blue' },
    { symbol: 'UUP', label: 'US dollar', subtitle: 'Fund', icon: CircleDollarSign, tone: 'green' },
  ],
  commodities: [
    { symbol: 'GLD', label: 'Gold', subtitle: 'ETF', icon: CircleDollarSign, tone: 'green' },
    { symbol: 'SLV', label: 'Silver', subtitle: 'ETF', icon: Gauge, tone: 'cyan' },
    { symbol: 'USO', label: 'Crude oil', subtitle: 'Fund', icon: TrendingUp, tone: 'red' },
    { symbol: 'UNG', label: 'Natural gas', subtitle: 'Fund', icon: BarChart3, tone: 'blue' },
  ],
} satisfies Record<string, MarketInstrument[]>;

/** Funds and ETFs on the market tabs: no company coverage (analysts, holders) applies to them. */
export const MARKET_FUND_SYMBOLS = new Set([...MARKET_CATEGORY_INSTRUMENTS.overview, ...MARKET_CATEGORY_INSTRUMENTS.rates, ...MARKET_CATEGORY_INSTRUMENTS.commodities].map((item) => item.symbol));

const candleSeriesCache = new WindowCache<{ timestamp: number; values: number[] }>('price-lines', 200, 512 * 1024);
const CANDLE_SERIES_TTL_MS = 300_000;
const quoteMapCache = new WindowCache<{ timestamp: number; quotes: Record<string, Quote> }>('quotes', 32, 2 ** 20);
const QUOTE_MAP_CACHE_TTL_MS = 90_000;
const SPARKLINE_REMOTE_STORAGE_KEY = 'alco_full_sparklines';

function quoteMapsEqual(a: Record<string, Quote>, b: Record<string, Quote>) {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return bKeys.every((key) => {
    const prev = a[key];
    const next = b[key];
    return prev?.c === next?.c && prev?.symbol === next?.symbol && prev?.currency === next?.currency && prev?.source === next?.source
      && prev?.d === next?.d
      && prev?.pc === next?.pc
      && prev?.o === next?.o
      && prev?.bid === next?.bid
      && prev?.ask === next?.ask
      && prev?.session === next?.session
      && prev?.marketState === next?.marketState
      && prev?.extended?.at === next?.extended?.at
      && prev?.extended?.price === next?.extended?.price
      && prev?.dp === next?.dp
      && prev?.v === next?.v
      && prev?.h === next?.h
      && prev?.l === next?.l
      && prev?.sourceQuality === next?.sourceQuality
      && prev?.provider === next?.provider
      && prev?.stale === next?.stale
      && prev?.marketTimestamp === next?.marketTimestamp
      && prev?.receivedAt === next?.receivedAt;
  });
}

async function loadSparklineSeries(symbol: string, signal:AbortSignal) {
  const normalized = symbol.toUpperCase();
  const cached = candleSeriesCache.get(normalized);
  if (cached && Date.now() - cached.timestamp < CANDLE_SERIES_TTL_MS) return cached.values;
  const now = Math.floor(Date.now() / 60_000) * 60;
  const intraday = await getCandles(normalized,'5',now-36*3600,now,signal).catch(error=>{
    if (error instanceof AlcoApiError && error.status === 404) return null;
    throw error;
  });
  signal.throwIfAborted();
  const latest = readPriceBars(intraday).rows;
  const observations = latest.length > 8 ? latest
    : readPriceBars(await getCandles(normalized,'D',now-120*86_400,now,signal).catch(()=>null)).rows;
  signal.throwIfAborted();
  const clean = observations.slice(-80).map(row=>row.close);
  if (clean.length) candleSeriesCache.set(normalized, {timestamp:Date.now(),values:clean});
  return clean;
}

/** The last price of each symbol from an earlier opening of the app, marked as old: the desk opens with its cards filled
 * and the new prices replace them (owner, 23 Dec 2026: "Stock Desk takes about 3 seconds to open"). A copy on this
 * device for the first frame only; prices are kept as evidence by the desk's own market reads. */
const LAST_QUOTES = 'alco_last_quotes', LAST_QUOTES_MOST = 160;
function readLastQuotes(): Record<string, Quote> { try { const kept = JSON.parse(localStorage.getItem(LAST_QUOTES) || '{}'); return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {}; } catch { return {}; } }
function lastQuotes(symbols: string[]) {
  const kept = readLastQuotes(), found = symbols.filter(Boolean).map((symbol) => symbol.toUpperCase()).filter((symbol) => Number.isFinite(kept[symbol]?.c) && Number.isFinite(kept[symbol]?.receivedAt));
  return found.length ? Object.fromEntries(found.map((symbol) => [symbol, { ...kept[symbol]!, stale: true }])) : undefined;
}
function keepLastQuotes(quotes: Record<string, Quote>) {
  const kept = readLastQuotes();
  // The newest answers go to the end, so the symbols that nobody looks at leave first.
  for (const [symbol, quote] of Object.entries(quotes)) if (Number.isFinite(quote?.c) && !quote.stale) { delete kept[symbol]; kept[symbol] = quote; }
  try { localStorage.setItem(LAST_QUOTES, JSON.stringify(Object.fromEntries(Object.entries(kept).slice(-LAST_QUOTES_MOST)))); } catch { /* no room on this device: the next opening waits for the prices */ }
}

const quoteMapKey = (symbols: string[]) => Array.from(new Set(symbols.filter(Boolean).map((symbol) => symbol.toUpperCase()))).sort().join('|');
/** The last answer for these symbols: in the first frame of a screen that opens again, marked as old when it is. */
function keptQuotes(symbols: string[]) {
  const cached = quoteMapCache.get(quoteMapKey(symbols));
  if (!cached) return lastQuotes(symbols);
  return Object.fromEntries(Object.entries(cached.quotes).map(([symbol, quote]) => [symbol, ageRetainedQuote(quote)]));
}

export function useQuoteMap(symbols: string[], refreshMs = 60_000) {
  const key = quoteMapKey(symbols);
  const [activeKey, setActiveKey] = useState(key);
  const [quotes, setQuotes] = useState<Record<string, Quote>>(() => keptQuotes(symbols) || {});
  const [loading, setLoading] = useState(() => !quoteMapCache.has(key));

  const ownerWindow = useOwnerWindow();
  const shown = useScreenShown();
  useEffect(() => {
    if (!shown) return;
    let isMounted = true;
    let loadController: AbortController | null = null;
    let retryTimer: number | undefined;
    setActiveKey(key);
    const unique = Array.from(new Set(symbols.filter(Boolean).map((symbol) => symbol.toUpperCase()))).sort();
    const requested = unique.filter(hasRealtimeQuote);
    const cached = quoteMapCache.get(key);
    // The server leaves a failed symbol out of the batch, so an answer can be only partly there.
    const initial = keptQuotes(unique) || {};
    let prior = initial;
    setQuotes(current => quoteMapsEqual(current, initial) ? current : initial);
    const warm = cached && Date.now() - cached.timestamp < QUOTE_MAP_CACHE_TTL_MS;
    const pending = requested.filter(symbol => !warm || !initial[symbol] || initial[symbol].stale);
    let initialLoad = pending.length > 0;
    let timestamp = warm ? cached.timestamp : 0;
    setLoading(initialLoad && !cached);

    function display(data: Record<string, Quote>, asked: string[]) {
      if (!isMounted) return;
      // Do not let a warm cache or a later render turn a failed observation
      // back into a live mark. Keep its original observation and receipt.
      const next = { ...prior };
      for (const symbol of asked) {
        if (data[symbol]) next[symbol] = data[symbol];
        else if (prior[symbol]) next[symbol] = { ...prior[symbol], stale: true };
      }
      prior = next;
      if (asked.length === requested.length) timestamp = Date.now();
      quoteMapCache.set(key, { timestamp, quotes: next });
      setQuotes(current => quoteMapsEqual(current, next) ? current : next);
    }

    async function load(asked = requested, retry = 0) {
      if (!isMounted || loadController || ownerWindowAtRest(ownerWindow)) return;
      ownerWindow.clearTimeout(retryTimer);
      const recovering = initialLoad || retry > 0;
      initialLoad = false;
      const controller = new AbortController();
      loadController = controller;

      try {
        const data = await acquireQuoteMapRequest(quoteMapKey(asked), asked, controller.signal);
        if (controller.signal.aborted) return;
        keepLastQuotes(data);
        display(data, asked);
        // Only a partial first answer gets early recovery. getQuotes keeps
        // successful 32-symbol groups on a failure, so exclude unanswered
        // groups and never fan a refusal out to individual requests.
        if (recovering && retry < 3) {
          const missing: string[] = [];
          for (let i = 0; i < asked.length; i += 32) {
            const group = asked.slice(i, i + 32);
            if (group.some(symbol => data[symbol])) missing.push(...group.filter(symbol => !data[symbol]));
          }
          if (missing.length) retryTimer = ownerWindow.setTimeout(() => void load(missing, retry + 1), 5_000 * 2 ** retry);
        }
      } catch {
        if (!controller.signal.aborted) display({}, asked);
      } finally {
        if (loadController === controller) loadController = null;
        if (isMounted) setLoading(false);
      }
    }

    // New symbols are still being asked for: their cards say Loading, not Unavailable.
    if (!requested.length) return;
    if (initialLoad) void load(pending);
    const scheduler = startVisibilityOwnedInterval(load, refreshMs, { ownerWindow });
    return () => {
      isMounted = false;
      ownerWindow.clearTimeout(retryTimer);
      loadController?.abort();
      loadController = null;
      scheduler.stop();
    };
  }, [key, refreshMs, ownerWindow, shown]);

  // A new selection renders once before its effect retires the old request.
  if (activeKey !== key) return { quotes: keptQuotes(symbols) || {}, loading: symbols.some(hasRealtimeQuote) };
  return { quotes, loading };
}

function shouldUseRemoteSparklines() {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(SPARKLINE_REMOTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function buildSparklineValues(_quote: Quote | undefined, _value: number, remoteSeries: number[], useRemoteSeries: boolean) {
  return useRemoteSeries ? remoteSeries.filter(Number.isFinite).slice(-60) : [];
}

function buildSparklinePath(values: number[], width = 160, height = 56) {
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const padding = 5;
  return values.map((price, index) => {
    const x = (index / Math.max(1, values.length - 1)) * width;
    const y = height - padding - ((price - min) / span) * (height - padding * 2);
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
}

function sparklinePoint(values: number[], index: number, width = 160, height = 56) {
  if (!values.length) return { x: 0, y: height / 2 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const padding = 5;
  const boundedIndex = Math.max(0, Math.min(values.length - 1, index));
  return {
    x: (boundedIndex / Math.max(1, values.length - 1)) * width,
    y: height - padding - ((values[boundedIndex] - min) / span) * (height - padding * 2),
  };
}

export const Sparkline = React.memo(function Sparkline({
  value = 0,
  className,
  symbol = 'ALCO',
  quote,
}: {
  value?: number;
  tone?: MarketInstrument['tone'];
  className?: string;
  symbol?: string;
  quote?: Quote;
}) {
  const [shownSeries, setSeries] = useState<{symbol:string; values:number[]}>();
  const series = shownSeries?.symbol===symbol ? shownSeries.values : [];
  const [shouldLoad, setShouldLoad] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const remoteSparklinesEnabled = useMemo(shouldUseRemoteSparklines, []);

  useEffect(() => {
    if (!remoteSparklinesEnabled) return;
    const node = sentinelRef.current;
    if (!node) {
      setShouldLoad(true);
      return;
    }

    if (!('IntersectionObserver' in window)) {
      setShouldLoad(true);
      return;
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setShouldLoad(true);
        observer.disconnect();
      }
    }, { rootMargin: '240px 0px' });

    observer.observe(node);
    return () => observer.disconnect();
  }, [remoteSparklinesEnabled, symbol]);

  useEffect(() => {
    if (!remoteSparklinesEnabled || !shouldLoad) return;
    let isMounted = true;
    let idleId: number | undefined;
    let timeoutId: number | undefined;
    const controller = new AbortController();

    const load = () => {
      loadSparklineSeries(symbol,controller.signal)
        .then((values) => {
          if (isMounted) setSeries({symbol,values});
        })
        .catch(() => {
          if (isMounted) setSeries(undefined);
        });
    };

    const idleWindow = typeof window !== 'undefined'
      ? window as Window & {
        requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      }
      : null;

    if (idleWindow?.requestIdleCallback) {
      idleId = idleWindow.requestIdleCallback(load, { timeout: 1500 });
    } else if (typeof window !== 'undefined') {
      timeoutId = window.setTimeout(load, 500);
    } else {
      load();
    }

    return () => {
      isMounted = false;
      controller.abort();
      if (idleId !== undefined) idleWindow?.cancelIdleCallback?.(idleId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [remoteSparklinesEnabled, shouldLoad, symbol]);

  const values = useMemo(
    () => buildSparklineValues(quote, value, series, remoteSparklinesEnabled),
    [quote, remoteSparklinesEnabled, series, value]
  );
  const path = useMemo(() => buildSparklinePath(values), [values]);
  const stroke = value >= 0 ? '#22d3ee' : '#fb7185';
  const reactId = React.useId();
  const fillId = useMemo(
    () => `alcoSpark_${reactId.replace(/[^a-z0-9]/gi, '')}_${symbol.replace(/[^a-z0-9]/gi, '').toLowerCase()}_${value >= 0 ? 'up' : 'down'}`,
    [reactId, symbol, value]
  );
  const lastPoint = useMemo(() => sparklinePoint(values, values.length - 1), [values]);
  const previousPoint = useMemo(() => sparklinePoint(values, Math.max(0, values.length - 2)), [values]);

  if (series.length < 2 || !remoteSparklinesEnabled) {
    const valid = quote && Number.isFinite(quote.l) && Number.isFinite(quote.h) && quote.h > quote.l && Number.isFinite(quote.c);
    const position = valid ? Math.min(100, Math.max(0, (quote.c - quote.l) / (quote.h - quote.l) * 100)) : null;
    return <div ref={sentinelRef} className={cn('stock-day-range', className)} aria-label={valid ? 'Price within the reported daily range, not a historical chart' : 'Historical chart unavailable'}>
      <div><span>{valid ? quote.l.toFixed(2) : '—'}</span><small>{valid ? 'Day range' : remoteSparklinesEnabled ? 'History loading / unavailable' : 'No history loaded'}</small><span>{valid ? quote.h.toFixed(2) : '—'}</span></div>
      <div className="stock-range-track">{position !== null && <i style={{ left: `${position}%` }} />}</div>
    </div>;
  }
  if (!path) {
    return <div ref={sentinelRef} className={cn('h-20 w-full rounded-2xl [background:var(--ge-sidebar-selection)]', className)} />;
  }

  return (
    <div
      ref={sentinelRef}
      className={cn('relative h-20 w-full overflow-hidden rounded-2xl [background:var(--ge-sidebar-selection)]', className)}
      title="Sparkline: provider candle history (alco_full_sparklines)"
    >
      {remoteSparklinesEnabled && (
        <span className="pointer-events-none absolute right-1 top-1 z-10 rounded-md [background:var(--ge-inset)] px-1.5 py-0.5 text-[11px] font-semibold text-(--ge-accent)">
          Remote
        </span>
      )}
      <svg viewBox="0 0 160 56" preserveAspectRatio="none" className="h-full w-full">
        <defs>
          <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.26" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d="M0 10 H160 M0 28 H160 M0 46 H160" stroke="rgba(148,163,184,0.11)" strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
        <path d={`M0 ${previousPoint.y.toFixed(2)} H160`} stroke="rgba(148,163,184,0.16)" strokeDasharray="3 5" strokeWidth="0.75" vectorEffect="non-scaling-stroke" />
        <path d={`${path} L160,56 L0,56 Z`} fill={`url(#${fillId})`} opacity="0.8" />
        <path d={path} fill="none" stroke={stroke} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.35" vectorEffect="non-scaling-stroke" />
        <circle cx={lastPoint.x.toFixed(2)} cy={lastPoint.y.toFixed(2)} r="2.5" fill={stroke} stroke="#071322" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}, (prev, next) => {
  const prevQuote = prev.quote;
  const nextQuote = next.quote;
  return prev.symbol === next.symbol
    && prev.value === next.value
    && prev.tone === next.tone
    && prev.className === next.className
    && prevQuote?.c === nextQuote?.c
    && prevQuote?.dp === nextQuote?.dp
    && prevQuote?.h === nextQuote?.h
    && prevQuote?.l === nextQuote?.l
    && prevQuote?.o === nextQuote?.o
    && prevQuote?.pc === nextQuote?.pc
    && prevQuote?.v === nextQuote?.v
    && prevQuote?.sourceQuality === nextQuote?.sourceQuality
    && prevQuote?.provider === nextQuote?.provider
    && prevQuote?.stale === nextQuote?.stale
    && prevQuote?.marketTimestamp === nextQuote?.marketTimestamp;
});

export const LiquidQuoteCard = React.memo(function LiquidQuoteCard({ instrument, quote, onSelect, large = false, pending = false }: { instrument: MarketInstrument; quote?: Quote; onSelect: (symbol: string) => void; large?: boolean; pending?: boolean }) {
  const move = formatQuoteMove(quote?.dp);
  const Icon = instrument.icon || CircleDollarSign;
  const quoteStatus = getQuoteDisplayStatus(quote, undefined, { pending, symbol: instrument.symbol });

  return (
    <button
      onClick={() => onSelect(instrument.symbol)}
      className={cn(
        'liquid-glass group relative overflow-hidden rounded-3xl p-5 text-left transition duration-300 hover:-translate-y-0.5 hover:border-(--ge-hair) ',
        large ? 'min-h-[260px]' : 'min-h-[176px]'
      )}
    >
      <div className="relative z-10 flex h-full flex-col">
        <div className="stock-quote-heading flex items-start justify-between">
          <div className="stock-quote-identity flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl [background:var(--ge-inset)]">
              {assetIdentityUrl(instrument.symbol)?<AssetIdentity symbol={instrument.symbol}/>:<Icon className="h-5 w-5" />}
            </span>
            <div>
              <div className="font-semibold text-(--ge-ink)">{instrument.label}</div>
              <div className="text-xs font-medium text-(--ge-ink-3)">{instrument.symbol}{instrument.subtitle!==instrument.symbol?` · ${instrument.subtitle}`:''}</div>
            </div>
          </div>
          <span
            className={cn(
              'stock-quote-status rounded-2xl px-2 py-1 text-[11px] font-semibold',
              quoteStatus.quality === 'live' && '[background:var(--ge-inset)] text-(--ge-accent)',
              quoteStatus.quality === 'stale' && 'bg-rose-300/10 text-rose-100',
              quoteStatus.quality === 'unavailable' && 'bg-slate-300/5 text-(--ge-ink-2)'
            )}
            title={`${quoteStatus.provider}: ${quoteStatus.detail}`}
          >
            {quoteStatus.label}{quoteStatus.session?' · '+quoteStatus.session:''}
          </span>
        </div>

        <div className="mt-5">
          <div className="tabular-nums text-3xl font-semibold tracking-tight text-(--ge-ink)">
            {quote ? priceText(quote.c) : '--'}
          </div>
          <div className={cn('mt-1 flex items-center gap-1 text-sm font-semibold', QUOTE_MOVE_TONE_CLASS[move.tone])}>
            {move.tone === 'up' && <ArrowUpRight className="h-4 w-4" />}
            {move.tone === 'down' && <ArrowDownRight className="h-4 w-4" />}
            {move.label}
            {typeof quote?.d === 'number' && Number.isFinite(quote.d) ? (
              <span className="text-(--ge-ink-3)">({moveText(quote.d, quote.c)})</span>
            ) : null}
          </div>
        </div>

        <div className="mt-auto pt-3">
          <Sparkline value={move.value ?? 0} tone={instrument.tone} symbol={instrument.symbol} quote={quote} />
        </div>
      </div>
    </button>
  );
}, (prev, next) => prev.instrument.symbol === next.instrument.symbol
  && prev.large === next.large
  && prev.pending === next.pending
  && prev.onSelect === next.onSelect
  && prev.quote?.c === next.quote?.c
  && prev.quote?.d === next.quote?.d
  && prev.quote?.dp === next.quote?.dp
  && prev.quote?.h === next.quote?.h
  && prev.quote?.l === next.quote?.l
  && prev.quote?.o === next.quote?.o
  && prev.quote?.pc === next.quote?.pc
  && prev.quote?.v === next.quote?.v
  && prev.quote?.sourceQuality === next.quote?.sourceQuality
  && prev.quote?.provider === next.quote?.provider
  && prev.quote?.stale === next.quote?.stale
  && prev.quote?.marketTimestamp === next.quote?.marketTimestamp
  && prev.quote?.receivedAt === next.quote?.receivedAt);
