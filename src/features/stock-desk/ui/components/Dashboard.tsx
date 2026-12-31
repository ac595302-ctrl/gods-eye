import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { ProvenanceChip } from './ProvenanceChip';
import { quoteProvenance } from '../lib/provenance';
import { jumpToSection } from '../lib/sectionJump';
import {
  marketResearchRequest,
  type MarketResearchRequest,
} from "../lib/marketResearchRequest";
import AssetIdentity from "./AssetIdentity";
import MarketHeatmap from "./MarketHeatmap";
import { priceText } from "../lib/marketNumbers";
import MarketPulse from "./MarketPulse";
import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { lazy } from "../../../../platform/lazyView";
import { oneOf, useRememberedState } from "../../../../platform/rememberedPlace";
import { MarketOverviewCards } from "./MarketOverviewCards";
import { YieldCurvePanel } from "./YieldCurvePanel";
import { FxReferencePanel } from "./FxReferencePanel";
import { EconomicCalendarPanel } from "./EconomicCalendarPanel";
import {
  MARKET_CATEGORY_INSTRUMENTS,
  MARKET_FUND_SYMBOLS,
  LiquidQuoteCard,
  useQuoteMap,
} from "./LiquidMarketWidgets";
import {
  getMarketAnalyses,
  getMarketMovers,
  getMarketNews,
  type MarketMover,
  type NewsArticle,
} from "../lib/api";
import {
  ArrowUpRight,
  BrainCircuit,
  Send,
} from "lucide-react";
import { useAppStore } from "../../../../store/useAppStore";
import {
  formatQuoteMove,
  getQuoteDisplayStatus,
  QUOTE_MOVE_TONE_CLASS,
} from "../lib/quoteStatus";
import { dedupeNewsArticles } from "../lib/newsReader";
import { startVisibilityOwnedInterval } from "../../../../utils/visibilityScheduler";
import { useOwnerWindow } from "../../../../platform/windows/ownerWindow";
import {
  consensusLabel,
  formatAnalysisPct,
  normalizeRatioPercent,
  type MarketAnalysisSnapshot,
} from "../lib/marketAnalysis";

interface DashboardProps {
  onResearch?(request: MarketResearchRequest): void;
  onContext?(request: MarketResearchRequest): void;
  selectedSymbol?: string;
  onFocusSymbol?: (symbol: string) => void;
  onSelectAsset: (symbol: string) => void;
  watchlist: string[];
  onSendToStrategies?: (symbols: string[]) => void;
  onOpenTerminal?: () => void;
  onOpenCall?: (symbol: string, isoDate: string) => void;
  /** A ⌘K jump to a detail section (news, calendar, macro, analysts). */
  detail?: { name: "news" | "calendar" | "macro" | "analysis"; nonce: number } | null;
}

type MarketCategory = keyof typeof MARKET_CATEGORY_INSTRUMENTS;

const OverviewChart = lazy(() => import("./MarketChart"));
const companyCoverageEligible = (symbol: string) =>
  !MARKET_FUND_SYMBOLS.has(symbol) && !/[=^]|-USD$/.test(symbol);
const CalendarsPanel = lazy(() =>
  import("./Calendars").then((module) => ({ default: module.Calendars })),
);
const AlternativeDataHighlightsPanel = lazy(() =>
  import("./AlternativeDataHighlights").then((module) => ({
    default: module.AlternativeDataHighlights,
  })),
);

const marketCategoryLabels: Record<MarketCategory, string> = {
  overview: "All markets",
  stocks: "Stocks",
  crypto: "Crypto",
  rates: "Rates",
  commodities: "Commodities",
};

function formatVolume(value?: number) {
  if (!value || !Number.isFinite(value)) return "N/A";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString();
}

function PanelFallback({ label = "Warming panel" }: { label?: string }) {
  return (
    <section className="liquid-glass flex h-full min-h-[260px] items-center justify-center rounded-3xl">
      <div className="text-center">
        <div className="mx-auto mb-3 h-1.5 w-20 overflow-hidden rounded-full [background:var(--ge-inset)]">
          <div className="h-full w-1/2 rounded-full [background:var(--ge-inset)]" />
        </div>
        <div className="text-[11px] font-semibold text-(--ge-ink-3)">
          {label}
        </div>
      </div>
    </section>
  );
}

export function Dashboard({
  selectedSymbol,
  onFocusSymbol,
  onSelectAsset,
  watchlist,
  onSendToStrategies,
  onOpenCall,
  onContext,
  onResearch,
  detail,
}: DashboardProps) {
  const openWindow = useAppStore((state) => state.openWindow);
  const [localFocus, setLocalFocus] = useState("SPY");
  const focusSymbol = selectedSymbol || localFocus;
  const setFocusSymbol = useCallback(
    (symbol: string) => {
      setLocalFocus(symbol);
      onFocusSymbol?.(symbol);
    },
    [onFocusSymbol],
  );
  const [moverView, setMoverView] = useState<"table" | "heatmap">("table");
  const [marketCategory, setMarketCategory] =
    useState<MarketCategory>("overview");
  const [moverMode, setMoverMode] = useState<
    "watchlist" | "volume" | "gainers" | "losers"
  >("watchlist");
  const [externalMovers, setExternalMovers] = useState<{ mode: string; items: MarketMover[] } | null>(null);
  const [marketNews, setMarketNews] = useState<NewsArticle[]>([]);
  const [analysisData, setAnalysisData] = useState<
    Record<string, MarketAnalysisSnapshot>
  >({});
  const [intelQuery, setIntelQuery] = useState("");
  const [analysisLoading, setAnalysisLoading] = useState(false),
    [analysisError, setAnalysisError] = useState(""),
    [analysisRetry, setAnalysisRetry] = useState(0);
  // Kept while the feature is away or redrawn; a ⌘K jump still chooses.
  const [detailView, setDetailView] = useRememberedState<
    "news" | "calendar" | "alternative" | "macro" | "analysis" | "tools"
  >("stock-desk:detail", detail?.name || "news", oneOf(["news", "calendar", "alternative", "macro", "analysis", "tools"]), Boolean(detail));
  const detailSurface = useRef<HTMLElement>(null);
  const ownerWindow = useOwnerWindow();
  // A ⌘K jump: show the section and bring it into view with keyboard focus.
  useEffect(() => {
    if (!detail) return;
    setDetailView(detail.name);
    return jumpToSection(() => detailSurface.current, { win: ownerWindow });
  }, [detail?.nonce]);
  const moverUniverse = useMemo(
    () =>
      Array.from(
        new Set([
          ...watchlist,
          "SPY",
          "QQQ",
          "NVDA",
          "AAPL",
          "TSLA",
          "MSFT",
          "AMD",
          "META",
          "GOOGL",
          "AMZN",
        ]),
      ).slice(0, 18),
    [watchlist],
  );
  const activeInstruments = MARKET_CATEGORY_INSTRUMENTS[marketCategory];
  const { quotes, loading: quotesLoading } = useQuoteMap(
    [
      ...activeInstruments.map((item) => item.symbol),
      ...moverUniverse,
      focusSymbol,
    ],
    90_000,
  );

  useEffect(() => {
    let isMounted = true;
    getMarketNews()
      .then((items) => {
        if (isMounted) setMarketNews(dedupeNewsArticles(items).slice(0, 18));
      })
      .catch(() => {
        if (isMounted) setMarketNews([]);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (moverMode === "watchlist") return;
    let isMounted = true;
    const load = () => {
      getMarketMovers(moverMode, watchlist)
        .then((items) => {
          if (isMounted) setExternalMovers({ mode: moverMode, items });
        })
        .catch(() => {
          if (isMounted) setExternalMovers({ mode: moverMode, items: [] });
        });
    };
    load();
    const scheduler = startVisibilityOwnedInterval(load, 90_000, { ownerWindow });
    return () => {
      isMounted = false;
      scheduler.stop();
    };
  }, [moverMode, watchlist.join("|")]);

  const marketMovers = useMemo(() => {
    const ranked = moverUniverse.map((symbol, index) => ({
      symbol,
      quote: quotes[symbol],
      rank: index + 1,
    }));
    // A list belongs to the tab that asked for it; while the next one loads, the desk's own symbols stand in, and only
    // those that moved the way the tab says.
    if (moverMode !== "watchlist" && externalMovers?.mode === moverMode && externalMovers.items.length) {
      return externalMovers.items.map((item) => ({
        symbol: item.symbol,
        quote: item.quote,
        rank: item.rank,
      }));
    }
    if (moverMode === "volume")
      return ranked
        .sort((a, b) => (b.quote?.v || 0) - (a.quote?.v || 0))
        .slice(0, 8);
    if (moverMode === "gainers")
      return ranked
        .filter((item) => typeof item.quote?.dp === "number" && item.quote.dp > 0)
        .sort((a, b) => (b.quote?.dp ?? -999) - (a.quote?.dp ?? -999))
        .slice(0, 8);
    if (moverMode === "losers")
      return ranked
        .filter((item) => typeof item.quote?.dp === "number" && item.quote.dp < 0)
        .sort((a, b) => (a.quote?.dp ?? 999) - (b.quote?.dp ?? 999))
        .slice(0, 8);
    return ranked.filter((item) => watchlist.includes(item.symbol)).slice(0, 8);
  }, [externalMovers, moverMode, moverUniverse, quotes, watchlist]);
  const analysisSymbols = useMemo(
    () =>
      Array.from(
        new Set([
          ...marketMovers.map((item) => item.symbol),
          ...activeInstruments.map((instrument) => instrument.symbol),
          ...watchlist,
        ]),
      )
        .filter(companyCoverageEligible)
        .slice(0, 12),
    [activeInstruments, marketMovers, watchlist],
  );

  useEffect(() => {
    if (!analysisSymbols.length || detailView !== "analysis") {setAnalysisLoading(false);return;}
    const owner = new AbortController();
    const missing = analysisSymbols.filter((symbol) => !analysisData[symbol]);
    if (!missing.length) {setAnalysisLoading(false);return;}
    setAnalysisLoading(true);
    setAnalysisError("");
    void getMarketAnalyses(
      missing,
      AbortSignal.any([owner.signal, AbortSignal.timeout(15000)]),
    )
      .then((snapshots) => {
        if (owner.signal.aborted) return;
        setAnalysisData((current) => ({ ...current, ...snapshots }));
      })
      .catch((error) => {
        if (!owner.signal.aborted)
          setAnalysisError(
            "Analyst coverage could not be checked. Loaded snapshots remain available.",
          );
      })
      .finally(() => {
        if (!owner.signal.aborted) setAnalysisLoading(false);
      });
    return () => {
      owner.abort();
    };
  }, [analysisSymbols.join("|"), detailView, analysisRetry]);

  const sendDashboardContextToIntel = (mission?: string) => {
    onResearch?.({
      ...currentResearch,
      question:
        mission?.trim() || intelQuery.trim() || currentResearch.question,
    });
  };

  const currentResearch = useMemo(
    () =>
      marketResearchRequest(
        "Market overview · " + focusSymbol,
        "Explain this market selection with dated evidence. Verify relevant catalysts, quote freshness and risks; distinguish inference from observation.",
        {
          focus: focusSymbol,
          quote: quotes[focusSymbol] || null,
          selection: watchlist
            .slice(0, 8)
            .map((symbol) => ({ symbol, quote: quotes[symbol] || null })),
        },
        [focusSymbol, ...watchlist],
      ),
    [focusSymbol, quotes, watchlist],
  );
  useEffect(() => onContext?.(currentResearch), [currentResearch, onContext]);
  return (
    <div className="stock-overview" data-stock-view="overview">
      <h2 className="sr-only">Stock Desk overview</h2>
      <nav className="ge-tabs" aria-label="Market category">
        {(Object.keys(marketCategoryLabels) as MarketCategory[]).map(
          (category) => (
            <button
              type="button"
              key={category}
              className="ge-tab"
              aria-pressed={marketCategory === category}
              onClick={() => {
                setMarketCategory(category);
                setFocusSymbol(MARKET_CATEGORY_INSTRUMENTS[category][0].symbol);
              }}
            >
              {marketCategoryLabels[category]}
            </button>
          ),
        )}
      </nav>
      <div className="stock-quote-strip">
        {activeInstruments.map((instrument) => (
          <LiquidQuoteCard
            key={instrument.symbol}
            instrument={instrument}
            quote={quotes[instrument.symbol]}
            pending={quotesLoading}
            onSelect={setFocusSymbol}
          />
        ))}
      </div>
      <div className="stock-overview-grid stock-chart-grid">
        <section
          className="stock-surface stock-chart-surface"
          aria-label="Market focus"
        >
          <header>
            <div className="stock-focus-identity">
              <AssetIdentity symbol={focusSymbol} />
              <div>
                <h3>
                  {focusSymbol} <span>{quotes[focusSymbol]?.name}</span>
                </h3>
              </div>
            </div>
            <button
              type="button"
              className="stock-action"
              onClick={() => onSelectAsset(focusSymbol)}
            >
              Asset details <ArrowUpRight size={14} />
            </button>
          </header>
          <div className="stock-focus-price">
            <strong>
              {quotes[focusSymbol]
                ? priceText(quotes[focusSymbol].c)
                : "—"}
            </strong>
            <span
              className={
                QUOTE_MOVE_TONE_CLASS[
                  formatQuoteMove(quotes[focusSymbol]?.dp).tone
                ]
              }
            >
              {formatQuoteMove(quotes[focusSymbol]?.dp).label}
            </span>
            {quotes[focusSymbol] ? <ProvenanceChip provenance={quoteProvenance(quotes[focusSymbol])} /> : <small>
              {getQuoteDisplayStatus(quotes[focusSymbol], undefined, { pending: quotesLoading, symbol: focusSymbol }).label} ·{" "}
              {getQuoteDisplayStatus(quotes[focusSymbol], undefined, { pending: quotesLoading, symbol: focusSymbol }).provider}
            </small>}
          </div>
          <nav className="stock-focus-symbols" aria-label="Focus chart symbol">
            {[
              ...new Set([
                ...activeInstruments.map((item) => item.symbol),
                ...watchlist,
              ]),
            ]
              .slice(0, 10)
              .map((symbol) => (
                <button
                  type="button"
                  key={symbol}
                  aria-pressed={focusSymbol === symbol}
                  onClick={() => setFocusSymbol(symbol)}
                >
                  {symbol}
                </button>
              ))}
          </nav>
          <div className="stock-overview-chart">
            <Suspense
              fallback={<LoadingSkeleton label="Loading price history" shape="block" height={220} />}
            >
              <OverviewChart symbol={focusSymbol} />
            </Suspense>
          </div>
        </section>
        <section
          className="stock-surface stock-movers"
          aria-label="Market movers"
        >
          <header>
            <h3>Market movers</h3>
            <div className="stock-segmented">
              {[
                ["watchlist", "Watchlist"],
                ["volume", "Most active"],
                ["gainers", "Gainers"],
                ["losers", "Losers"],
              ].map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={moverMode === value}
                  onClick={() => setMoverMode(value as typeof moverMode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </header>
          <div className="stock-mover-view">
            <div className="stock-segmented" aria-label="Mover display">
              {(["table", "heatmap"] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={moverView === value}
                  onClick={() => setMoverView(value)}
                >
                  {value === "table" ? "Table" : "Heatmap"}
                </button>
              ))}
            </div>
            <small>{marketMovers.length} instruments</small>
          </div>
          {moverView === "heatmap" ? (
            <MarketHeatmap rows={marketMovers} onSelect={setFocusSymbol} />
          ) : (
            <div className="stock-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Company</th>
                    <th>Price</th>
                    <th>Change</th>
                    <th>Volume</th>
                    <th>Data</th>
                  </tr>
                </thead>
                <tbody>
                  {marketMovers.map(({ symbol, quote }) => {
                    const move = formatQuoteMove(quote?.dp);
                    return (
                      <tr
                        key={symbol}
                        className="stock-mover-row"
                        aria-selected={focusSymbol === symbol}
                        onClick={() => setFocusSymbol(symbol)}
                      >
                        <th scope="row">
                          <button
                            type="button"
                            className="stock-asset-link"
                            aria-label={`Chart ${symbol}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setFocusSymbol(symbol);
                            }}
                          >
                            <AssetIdentity symbol={symbol} />
                            <span>{symbol}</span>
                          </button>
                        </th>
                        <td>{quote?.name || "Quote pending"}</td>
                        <td className="stock-number">
                          {quote ? priceText(quote.c) : "—"}
                        </td>
                        <td className={QUOTE_MOVE_TONE_CLASS[move.tone]}>
                          {move.label}
                        </td>
                        <td className="stock-number">
                          {formatVolume(quote?.v)}
                        </td>
                        <td>{quote ? <ProvenanceChip provenance={quoteProvenance(quote)} label={getQuoteDisplayStatus(quote).label} /> : getQuoteDisplayStatus(quote).label}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!marketMovers.length && (
                <p className="stock-empty">
                  Add a symbol to your watchlist or choose another ranking.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
      <div className="stock-overview-bottom">
        <aside className="stock-overview-companion">
          <section
            className="stock-surface stock-research-launch"
            aria-label="Research market context"
          >
            <header>
              <h3>Research this view</h3>
              <BrainCircuit size={18} />
            </header>
            <p>
              Ask Feed follows this view’s quotes and selection. Review the
              market brief beside your chart, then send when ready.
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void sendDashboardContextToIntel();
              }}
            >
              <input
                aria-label="Market research question"
                value={intelQuery}
                onChange={(event) => setIntelQuery(event.target.value)}
                placeholder="What should we investigate?"
              />
              <button type="submit" className="stock-action">
                <Send size={15} />
                Prepare research
              </button>
            </form>
            <div className="stock-research-suggestions">
              {[
                "Explain today’s strongest anomaly",
                "Find catalysts behind top movers",
                "Build a risk watchlist",
              ].map((mission) => (
                <button
                  type="button"
                  key={mission}
                  onClick={() => void sendDashboardContextToIntel(mission)}
                >
                  {mission}
                  <ArrowUpRight size={13} />
                </button>
              ))}
            </div>
          </section>
          <MarketPulse
            symbols={watchlist}
            quotes={quotes}
            activeSymbol={focusSymbol}
            onSelect={setFocusSymbol}
          />
        </aside>
        <section ref={detailSurface} tabIndex={-1} data-stock-section="dashboard-detail" className="stock-surface stock-detail-surface">
          <header>
            <h3>
              {detailView === "news"
                ? "Market news"
                : detailView === "calendar"
                  ? "Earnings & IPOs"
                  : detailView === "alternative"
                    ? "Alternative data"
                    : detailView === "macro"
                      ? "Macro indicators"
                      : detailView === "analysis"
                        ? "Analyst coverage"
                        : "Connected tools"}
            </h3>
            <nav className="stock-segmented" aria-label="Market detail">
              {[
                ["news", "News"],
                ["calendar", "Calendar"],
                ["alternative", "Alt data"],
                ["macro", "Macro"],
                ["analysis", "Analysts"],
                ["tools", "Tools"],
              ].map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={detailView === value}
                  onClick={() => setDetailView(value as typeof detailView)}
                >
                  {label}
                </button>
              ))}
            </nav>
          </header>
          {detailView === "news" && (
            <div className="stock-news-list">
              {marketNews.map((item) => (
                <button
                  type="button"
                  key={item.id || item.url}
                  onClick={() =>
                    openWindow("reader", "Article Reader", {
                      link: item.url,
                      title: item.headline,
                      source: item.source,
                      image: item.image,
                    })
                  }
                >
                  <span className="stock-news-source">
                    {item.source || "Publisher"}
                  </span>
                  <span>
                    <strong>{item.headline}</strong>
                    {item.summary?.trim() !== item.headline?.trim() && (
                      <small>{item.summary}</small>
                    )}
                  </span>
                  <ArrowUpRight size={16} />
                </button>
              ))}
              {!marketNews.length && (
                <p className="stock-empty">
                  No market headlines returned yet. Other market tools remain
                  available.
                </p>
              )}
            </div>
          )}
          {detailView === "calendar" && (
            <Suspense fallback={<PanelFallback label="Loading calendar" />}>
              <CalendarsPanel onSelectAsset={onSelectAsset} onOpenCall={onOpenCall} watchlist={watchlist} />
            </Suspense>
          )}
          {detailView === "alternative" && (
            <Suspense
              fallback={<PanelFallback label="Loading alternative data" />}
            >
              <AlternativeDataHighlightsPanel onSelectAsset={onSelectAsset} />
            </Suspense>
          )}
          {detailView === "macro" && (
            <>
              <YieldCurvePanel />
              <FxReferencePanel />
              <EconomicCalendarPanel />
              <MarketOverviewCards
                onSelectAsset={onSelectAsset}
                quotes={quotes}
              />
            </>
          )}
          {detailView === "analysis" && (
            <section>
              {analysisLoading && (
                <p role="status" className="stock-panel-note">
                  Checking company coverage…
                </p>
              )}
              {analysisError && (
                <p role="alert" className="stock-panel-note">
                  {analysisError}{" "}
                  <button
                    className="stock-action"
                    onClick={() => setAnalysisRetry((value) => value + 1)}
                  >
                    Retry coverage
                  </button>
                </p>
              )}
              <p className="stock-coverage-note">
                Company analyst consensus is context, not a recommendation.
                ETFs, indexes and other non-company instruments do not receive
                company ratings. Coverage and ownership can be delayed.
              </p>
              <div className="stock-table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>Consensus</th>
                      <th>Analysts</th>
                      <th>Institutional holding</th>
                      <th>Snapshot</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysisSymbols
                      .filter(
                        (symbol) =>
                          companyCoverageEligible(symbol),
                      )
                      .map((symbol) => {
                        const analysis = analysisData[symbol],
                          coverageUnavailable=!analysis||['fallback','entitlement-required'].includes(analysis.sourceQuality),
                          ownership = analysis
                            ? normalizeRatioPercent(
                                analysis.institutionalHoldings
                                  .institutionsPercentHeld ??
                                  analysis.institutionalHoldings
                                    .institutionsFloatPercentHeld,
                              )
                            : undefined;
                        return (
                          <tr key={symbol}>
                            <th>
                              <button
                                className="stock-asset-link"
                                onClick={() => onSelectAsset(symbol)}
                              >
                                <AssetIdentity symbol={symbol} />
                                {symbol}
                              </button>
                            </th>
                            <td>
                              {coverageUnavailable?'Coverage unavailable':analysis?.analystRatings.totalAnalysts
                                ? consensusLabel(analysis)
                                : "No ratings returned"}
                            </td>
                            <td>
                              {(!coverageUnavailable?analysis?.analystRatings.totalAnalysts:undefined) ??
                                "Unavailable"}
                            </td>
                            <td>
                              {ownership !== undefined
                                ? formatAnalysisPct(ownership)
                                : "Unavailable"}
                            </td>
                            <td>
                              {!coverageUnavailable&&analysis?.generatedAt
                                ? new Date(
                                    analysis.generatedAt,
                                  ).toLocaleString()
                                : "Source unavailable"}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              <p className="stock-coverage-note">
                Yahoo Finance provider snapshots. Open a company to inspect its
                detailed coverage and source limitations. Snapshot time is
                retrieval, not the date of an analyst recommendation.
              </p>
            </section>
          )}
          {detailView === "tools" && (
            <div className="stock-tools-list">
              <p className="stock-panel-note">
                Open a workspace or prepare a question with the loaded market
                selection. A model run begins when you send the question.
              </p>
              {[
                {
                  id: "risk",
                  label: "Market risk review",
                  description:
                    "Prepare the current watchlist and quote context in Ask Feed.",
                  action: () =>
                    onResearch?.(
                      marketResearchRequest(
                        "Market risk review",
                        "Review the risks in these loaded observations. Check freshness, identify missing evidence and distinguish measured values from inference.",
                        currentResearch.snapshot,
                        currentResearch.symbols,
                      ),
                    ),
                  button: "Prepare question",
                },
                {
                  id: "news",
                  label: "Market news",
                  description: "Read market headlines in Global Feed.",
                  action: () =>
                    openWindow("global-feed", "Global Feed", {
                      initialTopic: "FINANCE",
                    }),
                  button: "Open feed",
                },
                {
                  id: "strategies",
                  label: "Strategies",
                  description:
                    "Use your selected symbols in the existing strategy workspace.",
                  action: () => onSendToStrategies?.(moverUniverse.slice(0, 8)),
                  button: "Open Strategies",
                },
                {
                  id: "analytics",
                  label: "Export market observations",
                  description:
                    "Download the prices on this page as a file. Analytics can open it.",
                  action: () => {
                    const blob = new Blob(
                      [
                        JSON.stringify(
                          {
                            title: "Stock Desk observations",
                            capturedAt: new Date().toISOString(),
                            quotes,
                            analysisData,
                          },
                          null,
                          2,
                        ),
                      ],
                      { type: "application/json" },
                    );
                    const url = URL.createObjectURL(blob),
                      link = document.createElement("a");
                    link.href = url;
                    link.download = "stock-desk-observations.json";
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  },
                  button: "Export JSON",
                },
                {
                  id: "analytics-open",
                  label: "Analytics",
                  description:
                    "Import the exported observations, inspect originals and review extraction.",
                  action: () => openWindow("analytics", "Analytics"),
                  button: "Open Analytics",
                },
                {
                  id: "reports",
                  label: "Report Studio",
                  description:
                    "Write a report. What Unified Memory keeps is there to use.",
                  action: () => openWindow("dossier", "Report Studio"),
                  button: "Open reports",
                },
              ].map((tool) => (
                <div key={tool.id}>
                  <span>
                    <strong>{tool.label}</strong>
                    <small>{tool.description}</small>
                  </span>
                  <button className="stock-action" onClick={tool.action}>
                    {tool.button}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
