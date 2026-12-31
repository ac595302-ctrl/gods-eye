import { marketBreadth } from './marketBreadth';
import type { CompanyProfile, NewsArticle, Quote, TickerAltData } from './api';
import { formatQuoteMove, getQuoteDisplayStatus } from './quoteStatus';
import { DEEPSEEK_V4_FLASH_ROUTE } from '../../../../platform/ai/runtime/aiModelRoutes';
import { alcoMarketPacketToIntelligencePacket } from '../../../../application/adapters/packets/intelligencePackets';
import { computePortfolioRiskSnapshot } from './financeDesk';
import { macroSeries, type MacroSeries } from './officialMacro';
import { buildMarketFlowIntelSummary, compactFlowNumber, marketFlowForEvidence, type MarketFlowSnapshot } from './marketFlow';
import { buildMarketAnalysisIntelSummary, compactAnalysisNumber, consensusLabel, formatAnalysisPct, normalizeRatioPercent, type MarketAnalysisSnapshot } from './marketAnalysis';
import { buildAlcoDataSourceManifest, openSecretsRecordCount, summarizeAlcoSourceReadiness, type AlcoDataSourceStatus } from './marketDataSources';
import {
  buildOrderFlowIntelSummary,
  NO_OBSERVED_DEPTH,
  observedLevel2,
  orderFlowForEvidence,
  type OrderFlowEvidence,
  buildOrderFlowMicrostructureSnapshot,
  type OrderFlowMicrostructureSnapshot,
} from './orderFlowMicrostructure';
import { syncCanonicalAlcoPacket, type CanonicalAlcoRefs, type CanonicalObservationPlan } from './canonicalMarket';

export type AlcoRouteId =
  | 'intel-risk'
  | 'global-catalysts'
  | 'strategy-builder'
  | 'analytics-export'
  | 'dossier-packet'
  | 'automation-loop';

export type AlcoPulse = {
  breadthPct: number | null;
  riskRegime: 'risk-on' | 'balanced' | 'risk-off' | 'unavailable';
  /** The rule that produced riskRegime, shown wherever the regime is shown. */
  regimeRule: string;
  volatilityLabel: string;
  strongest?: { symbol: string; quote: Quote };
  weakest?: { symbol: string; quote: Quote };
  avgMove: number | null;
  activeQuotes: number;
  staleQuotes: number;
};

export type AlcoRoute = {
  id: AlcoRouteId;
  label: string;
  description: string;
  target: 'intel-search' | 'global-feed' | 'strategies' | 'analytics' | 'dossier' | 'tools';
  readiness: number;
  payloadHint: string;
};

export type AlcoTriggeredQuoteSignal = {
  symbol: string;
  price: number;
  movePct: number;
  volume: number;
  reason: string;
};

export type AlcoTriggeredFlowSignal = {
  symbol: string;
  date: string;
  severity: string;
  type: string;
  metric: string;
  reason: string;
  institutionalNetVolume: number;
  retailNetVolume: number;
};

export type AlcoAutomationDataset = {
  version: 'alco-automation-dataset-v1';
  generatedAt: number;
  title: string;
  symbols: string[];
  quotes: Record<string, Quote>;
  pulse: AlcoPulse;
  routes: AlcoRoute[];
  news: NewsArticle[];
  flowSnapshots: Record<string, MarketFlowSnapshot>;
  orderFlowSnapshots: Record<string, OrderFlowEvidence>;
  analysisSnapshots: Record<string, MarketAnalysisSnapshot>;
  alternativeDataBySymbol: Record<string, unknown>;
  sourceManifest: AlcoDataSourceStatus[];
  sourceReadiness: ReturnType<typeof summarizeAlcoSourceReadiness>;
  triggeredSignals: AlcoTriggeredQuoteSignal[];
  triggeredFlowSignals: AlcoTriggeredFlowSignal[];
  automationContract: {
    datasetId: string;
    supportedConsumers: string[];
    recommendedModel: string;
    cacheHint: string;
    staticPromptPrefix: string;
    dynamicPayloadKeys: string[];
  };
  canonical?: CanonicalAlcoRefs;
};

type AssetPacketConsumer =
  | 'intel-search'
  | 'dossier'
  | 'alerts'
  | 'analytics'
  | 'market-catalyst-watch';

export type AlcoAssetPacketSections = {
  identity: {
    symbol: string;
    companyName: string;
    exchange: string;
    sector: string;
    country: string;
    currency: string;
  };
  marketSnapshot: {
    price: number;
    change: number;
    changePct: number;
    open?: number;
    high?: number;
    low?: number;
    previousClose: number;
    volume?: number;
    marketCapitalization?: number;
    shareOutstanding?: number;
  };
  dailyMarketActivity: {
    status: 'ready' | 'missing';
    sourceQuality?: MarketFlowSnapshot['sourceQuality'];
    sourceSummary?: string;
    latest?: MarketFlowDayForPacket;
    recentDays: MarketFlowDayForPacket[];
    diagnostics?: MarketFlowSnapshot['diagnostics'];
  };
  /** F-037: observed depth only; no invented book reaches a packet. */
  level2OrderBook: {
    status: 'ready' | 'missing';
    provider: string | null;
    sourceQuality: NonNullable<OrderFlowMicrostructureSnapshot['level2']>['sourceQuality'] | null;
    bestBid: number | null;
    bestAsk: number | null;
    midpoint: number | null;
    spread: number | null;
    spreadPct: number | null;
    totalBidSize: number | null;
    totalAskSize: number | null;
    imbalancePct: number | null;
    levels: NonNullable<OrderFlowMicrostructureSnapshot['level2']>['levels'];
    caveat: string;
    providerUpgradePath: OrderFlowMicrostructureSnapshot['providerUpgradePath'];
  };
  analystOwnership: {
    status: 'ready' | 'missing';
    sourceQuality?: MarketAnalysisSnapshot['sourceQuality'];
    sourceSummary?: string;
    analystRatings?: MarketAnalysisSnapshot['analystRatings'];
    priceTargets?: MarketAnalysisSnapshot['priceTargets'];
    institutionalHoldings?: MarketAnalysisSnapshot['institutionalHoldings'];
    fundamentals?: MarketAnalysisSnapshot['fundamentals'];
    analystActions?: MarketAnalysisSnapshot['analystActions'];
    diagnostics?: MarketAnalysisSnapshot['diagnostics'];
  };
  catalystsNews: {
    status: 'ready' | 'missing';
    count: number;
    headlines: ReturnType<typeof compactNews>;
  };
  alternativeSignals: ReturnType<typeof buildAlternativeDataPacket>;
  sourceHealth: {
    readiness: ReturnType<typeof summarizeAlcoSourceReadiness>;
    manifest: AlcoDataSourceStatus[];
  };
  sentinelIntelContract: {
    packetPurpose: string;
    recommendedModel: string;
    primaryTasks: string[];
    requiredOutputShape: string[];
    supportedConsumers: AssetPacketConsumer[];
  };
};

type MarketFlowDayForPacket = Pick<
  MarketFlowSnapshot['days'][number],
  | 'date'
  | 'close'
  | 'volume'
  | 'averageVolume20'
  | 'volumeVsAverage'
  | 'priceChangePct'
  | 'volumeBaselineSessions'
  | 'shortVolumeRatioPct'
  | 'shortVolumeSource'
>;

export type AlcoAssetPacketData = {
  version: 'alco-asset-packet-v1';
  generatedAt: number;
  title: string;
  symbol: string;
  companyName: string;
  task?: string;
  quote: {
    price: number;
    change: number;
    changePct: number;
    open?: number;
    high?: number;
    low?: number;
    previousClose: number;
    volume?: number;
    currency: string;
    provider?: string;
    source?: string;
    sourceQuality?: Quote['sourceQuality'];
    session?: Quote['session'];
    extended?: Quote['extended'];
    stale?: boolean;
    caveat?: string;
    marketTimestamp?: number;
    receivedAt?: number;
    marketState?: string;
    attribution?: string;
    fieldSources?: Record<string, string>;
  };
  profile: {
    name: string;
    ticker: string;
    exchange: string;
    sector: string;
    country: string;
    ipo: string;
    marketCapitalization?: number;
    shareOutstanding?: number;
    website?: string;
  };
  news: Array<{
    headline: string;
    source: string;
    url?: string;
    datetime?: number;
    summary?: string;
  }>;
  flow: MarketFlowSnapshot | null;
  orderFlow: OrderFlowEvidence;
  analysis: MarketAnalysisSnapshot | null;
  alternativeData: {
    capturedAt?: number;
    counts: Record<'congress' | 'wsb' | 'apps' | 'wikipedia' | 'patents' | 'sec' | 'openSecretsArticles', number>;
    samples: Record<'congress' | 'wsb' | 'apps' | 'wikipedia' | 'patents' | 'sec', unknown[]> & { openSecrets: unknown | null };
  };
  sourceManifest: AlcoDataSourceStatus[];
  sourceReadiness: ReturnType<typeof summarizeAlcoSourceReadiness>;
  routing: {
    sourceApp: '$ALCO Asset View';
    primaryConsumers: AssetPacketConsumer[];
    storageTargets: string[];
    alertTargets: AssetPacketConsumer[];
    packetKind: 'alco_asset_packet';
  };
  sections: AlcoAssetPacketSections;
  modelInput: {
    promptCacheKey: string;
    staticPromptPrefix: string;
    taskPrompt: string;
    dynamicPayloadKeys: string[];
    requiredOutput: {
      format: 'json+markdown';
      fields: string[];
    };
    dynamicPayload: AlcoAssetPacketSections;
  };
  automationContract: {
    datasetId: string;
    supportedConsumers: string[];
    recommendedModel: string;
    cacheHint: string;
    staticPromptPrefix: string;
    dynamicPayloadKeys: string[];
  };
  canonical?: CanonicalAlcoRefs;
  canonicalInputs: {
    instrumentIds: string[];
    observationIds: string[];
    packetIds: string[];
    contextPacketIds: string[];
    qualityCaveats: string[];
  };
};

export function compactNumber(value?: number) {
  if (value == null || !Number.isFinite(value)) return '--';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000_000) return `${(value / 1_000_000_000_000).toFixed(1)}T`;
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(abs >= 100 ? 0 : 2);
}

function breadthText(pulse: AlcoPulse) {
  return pulse.breadthPct == null || pulse.avgMove == null ? 'Breadth unavailable'
    : `${pulse.breadthPct}% up across ${pulse.activeQuotes} priced instruments · average move ${pulse.avgMove.toFixed(2)}%`;
}

/** Watchlist breadth and movers from real-time quotes; volatility from the official daily VIX close (a dated
 * observation, since VIX has no free real-time source). The regime is a stated rule, not a forecast. */
export function computeAlcoPulse(quotes: Record<string, Quote>, watchlist: string[] = [], macro?: MacroSeries[]): AlcoPulse {
  const symbols = Array.from(new Set([...watchlist, ...Object.keys(quotes)])).filter(Boolean);
  const { active, breadthPct, averageMovePct: avgMove, strongest, weakest } = marketBreadth(quotes, symbols);
  const vix = macroSeries(macro, 'VIXCLS')?.latest;
  const band = !vix ? '' : vix.value >= 25 ? 'elevated' : vix.value >= 18 ? 'active' : 'calm';
  const volatilityLabel = vix ? `VIX close ${vix.value.toFixed(2)} (${vix.date}) · ${band}` : 'VIX close not loaded';
  const riskRegime: AlcoPulse['riskRegime'] = (vix && vix.value >= 22) || (active.length > 0 && breadthPct < 38)
    ? 'risk-off'
    : !active.length ? 'unavailable'
    : vix && vix.value <= 17 && breadthPct >= 55
      ? 'risk-on'
      : 'balanced';

  return {
    breadthPct,
    riskRegime,
    regimeRule: 'Risk-off when the VIX close is at least 22 or fewer than 38% of current quotes with reported changes are up. Risk-on when it is at most 17 and at least 55% are up.',
    volatilityLabel,
    strongest,
    weakest,
    avgMove,
    activeQuotes: active.length,
    staleQuotes: Math.max(0, symbols.length - active.length),
  };
}

export function buildAlcoRoutes(args: {
  pulse: AlcoPulse;
  watchlist: string[];
  newsCount: number;
  savedStrategies: number;
  savedScreeners: number;
}): AlcoRoute[] {
  const { pulse, watchlist, newsCount, savedStrategies, savedScreeners } = args;
  const quoteReady = Math.min(100, Math.round((pulse.activeQuotes / Math.max(1, watchlist.length || 4)) * 100));
  const newsReady = Math.min(100, newsCount * 12);
  const strategyReady = Math.min(100, savedStrategies * 24 + savedScreeners * 16 + quoteReady * 0.35);

  return [
    {
      id: 'intel-risk',
      label: 'Risk Sweep',
      description: 'Send breadth, the VIX close, movers and watchlist anomalies to Intel Search for a market risk pass.',
      target: 'intel-search',
      readiness: Math.max(quoteReady, 45),
      payloadHint: `${pulse.riskRegime} · ${breadthText(pulse)}`,
    },
    {
      id: 'global-catalysts',
      label: 'Catalyst Lens',
      description: 'Open Global Feed with market catalysts in mind, then route story clusters back into ALCO.',
      target: 'global-feed',
      readiness: Math.max(newsReady, 35),
      payloadHint: `${newsCount} ALCO market stories available`,
    },
    {
      id: 'strategy-builder',
      label: 'Strategy Forge',
      description: 'Turn selected symbols, screeners, and saved theses into repeatable strategy drafts.',
      target: 'strategies',
      readiness: Math.max(strategyReady, 40),
      payloadHint: `${savedStrategies} saved strategies · ${savedScreeners} screeners`,
    },
    {
      id: 'analytics-export',
      label: 'Analytics Pack',
      description: 'Package quote matrix and mover context for Analytics Engine chart/report work.',
      target: 'analytics',
      readiness: quoteReady,
      payloadHint: `${pulse.activeQuotes} quote rows ready`,
    },
    {
      id: 'dossier-packet',
      label: 'Dossier Packet',
      description: 'Send ticker profile, headlines, and assumptions into Report Studio for deeper case files.',
      target: 'dossier',
      readiness: Math.max(newsReady, quoteReady * 0.75),
      payloadHint: 'Ticker evidence packet',
    },
    {
      id: 'automation-loop',
      label: 'Automation Loop',
      description: 'Build or review persistent ALCO automations: catalyst watch, quote alerts, and scheduled sweeps.',
      target: 'tools',
      readiness: 80,
      payloadHint: 'Open Automation Creator',
    },
  ];
}

export function normalizeSnapshotRecord<T extends { symbol: string }>(snapshots?: Record<string, T> | T[]): Record<string, T> {
  if (!snapshots) return {};
  if (Array.isArray(snapshots)) {
    return Object.fromEntries(snapshots.map((snapshot) => [snapshot.symbol.toUpperCase(), snapshot]));
  }
  return Object.fromEntries(Object.entries(snapshots).map(([symbol, snapshot]) => [symbol.toUpperCase(), snapshot]));
}

export function buildAlcoAutomationDataset(args: {
  title: string;
  symbols: string[];
  quotes: Record<string, Quote>;
  pulse: AlcoPulse;
  routes?: AlcoRoute[];
  news?: NewsArticle[];
  flowSnapshots?: Record<string, MarketFlowSnapshot> | MarketFlowSnapshot[];
  orderFlowSnapshots?: Record<string, OrderFlowMicrostructureSnapshot> | OrderFlowMicrostructureSnapshot[];
  analysisSnapshots?: Record<string, MarketAnalysisSnapshot> | MarketAnalysisSnapshot[];
  alternativeDataBySymbol?: Record<string, unknown>;
  triggeredSignals?: AlcoTriggeredQuoteSignal[];
  triggeredFlowSignals?: AlcoTriggeredFlowSignal[];
  recommendedModel?: string;
}): AlcoAutomationDataset {
  const incomingFlows = normalizeSnapshotRecord(args.flowSnapshots);
  const flowSnapshots = Object.fromEntries(Object.entries(incomingFlows).map(([symbol, flow]) => [symbol, marketFlowForEvidence(flow)]));
  const suppliedOrderFlowSnapshots = normalizeSnapshotRecord(args.orderFlowSnapshots);
  const analysisSnapshots = normalizeSnapshotRecord(args.analysisSnapshots);
  const symbols = Array.from(new Set(args.symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)));
  const orderFlowSnapshots = Object.fromEntries(
    symbols
      .map((symbol) => {
        const supplied = suppliedOrderFlowSnapshots[symbol];
        if (supplied) return [symbol, orderFlowForEvidence(supplied)] as const;
        const flow = flowSnapshots[symbol];
        if (!flow) return null;
        return [symbol, orderFlowForEvidence(buildOrderFlowMicrostructureSnapshot({ symbol, flow, quote: args.quotes[symbol] }))] as const;
      })
      .filter((entry): entry is readonly [string, OrderFlowEvidence] => Boolean(entry))
  );
  const sourceManifest = buildAlcoDataSourceManifest({
    hasQuote: Object.keys(args.quotes).length > 0,
    hasChart: true,
    hasFlow: Object.keys(flowSnapshots).length > 0,
    hasOrderFlow: Object.values(orderFlowSnapshots).some(value => Boolean(value.level2)),
    hasAnalysis: Object.keys(analysisSnapshots).length > 0,
    hasNews: Boolean(args.news?.length),
    hasAltData: Boolean(args.alternativeDataBySymbol && Object.keys(args.alternativeDataBySymbol).length),
    hasAutomationDataset: true,
  });

  return {
    version: 'alco-automation-dataset-v1',
    generatedAt: Date.now(),
    title: args.title,
    symbols,
    quotes: args.quotes,
    pulse: args.pulse,
    routes: args.routes || [],
    news: args.news || [],
    flowSnapshots,
    orderFlowSnapshots,
    analysisSnapshots,
    alternativeDataBySymbol: args.alternativeDataBySymbol || {},
    sourceManifest,
    sourceReadiness: summarizeAlcoSourceReadiness(sourceManifest),
    triggeredSignals: args.triggeredSignals || [],
    triggeredFlowSignals: [],
    automationContract: {
      datasetId: `alco-dataset-${Date.now()}`,
      supportedConsumers: ['intel-search', 'dossier', 'alerts', 'analytics', 'market-catalyst-watch'],
      recommendedModel: args.recommendedModel || DEEPSEEK_V4_FLASH_ROUTE,
      cacheHint: 'DeepSeek/OpenRouter prompt caching eligible when the static prompt prefix is preserved and dynamic ticker payloads are appended after it.',
      staticPromptPrefix: 'Review sourced daily prices and volume, and observed depth when present. Daily bars cannot identify participants or large orders; book imbalance is not auction imbalance.',
      dynamicPayloadKeys: ['symbols', 'quotes', 'flowSnapshots', 'orderFlowSnapshots', 'analysisSnapshots', 'alternativeDataBySymbol', 'news', 'sourceManifest'],
    },
  };
}

/** The packet's quote caveat from the quote itself: its real status and source, never a fixed label. */
function quotePacketCaveat(quote?: Quote | null) {
  const status = getQuoteDisplayStatus(quote);
  return `Quote: ${status.label.toUpperCase()} — ${status.provider}: ${status.detail}`;
}

function canonicalCaptureTime(value?: number) {
  const millis = value && value > 0 ? (value < 10_000_000_000 ? value * 1_000 : value) : Date.now();
  return new Date(Math.floor(millis / 60_000) * 60_000).toISOString();
}

function quoteObservation(symbol: string, quote: Quote): CanonicalObservationPlan {
  const status = getQuoteDisplayStatus(quote);
  const sourceQuality = status.quality === 'live' ? 'observed' : 'fallback';
  const { canonical: _canonical, ...value } = quote;
  return {
    symbol,
    kind: 'quote',
    observedAt: canonicalCaptureTime(quote.marketTimestamp || quote.receivedAt),
    provider: quote.provider || quote.source || 'market-quote-provider',
    sourceQuality,
    value,
    caveat: quote.caveat || status.detail,
    freshnessMs: status.quality === 'live' ? 30_000 : 90_000,
    provenance: {
      quoteSourceQuality: status.quality,
      source: quote.source,
      attribution: quote.attribution,
      marketTimestamp: quote.marketTimestamp,
      receivedAt: quote.receivedAt,
      fieldSources: quote.fieldSources,
    },
    // The source's own licence (quotes are personal use), never a guessed tier; real-time only when the read was live.
    license: { licence: quote.licence || 'not stated', realtime: status.quality === 'live' },
  };
}

function flowObservation(symbol: string, flow: MarketFlowSnapshot): CanonicalObservationPlan {
  const value = marketFlowForEvidence(flow);
  return {
    symbol,
    kind: 'market-flow',
    observedAt: canonicalCaptureTime(flow.generatedAt),
    provider: value.sourceSummary,
    sourceQuality: value.sourceQuality,
    value,
    caveat: value.diagnostics.caveat,
    modelVersion: value.diagnostics.modelVersion,
    provenance: { exactInstitutionalTapeAvailable: false },
    entitlement: { requiredFor: ['participant identity'] },
  };
}

function analysisObservation(symbol: string, analysis: MarketAnalysisSnapshot): CanonicalObservationPlan {
  const { canonical: _canonical, ...value } = analysis;
  return {
    symbol,
    kind: 'market-analysis',
    observedAt: canonicalCaptureTime(analysis.generatedAt),
    provider: analysis.sourceSummary || 'yahoo-finance-public-analysis',
    sourceQuality: analysis.sourceQuality,
    value,
    caveat: analysis.diagnostics.caveat,
    modelVersion: analysis.diagnostics.modelVersion,
    license: { licence: 'personal-use', realtime: false },
  };
}

export async function persistAlcoWorkspacePacket(args: {
  kind: 'dashboard-sweep' | 'terminal-sweep' | 'institutional-flow-sentinel' | 'market-catalyst-watch' | 'automation-dataset';
  title: string;
  symbols: string[];
  payload: unknown;
  quotes?: Record<string, Quote>;
  flowSnapshots?: Record<string, MarketFlowSnapshot>;
  analysisSnapshots?: Record<string, MarketAnalysisSnapshot>;
  signal?: AbortSignal;
}) {
  const refs = [
    ...Object.values(args.quotes || {}).map((quote) => quote.canonical),
    ...Object.values(args.analysisSnapshots || {}).map((analysis) => analysis.canonical),
  ].filter((item): item is CanonicalAlcoRefs => Boolean(item));
  const observations = [
    ...Object.entries(args.quotes || {}).map(([symbol, quote]) => quoteObservation(symbol, quote)),
    ...Object.entries(args.flowSnapshots || {}).map(([symbol, flow]) => flowObservation(symbol, flow)),
    ...Object.entries(args.analysisSnapshots || {}).map(([symbol, analysis]) => analysisObservation(symbol, analysis)),
  ];
  return syncCanonicalAlcoPacket({
    kind: args.kind,
    observations,
    sourceObservationIds: [...new Set(refs.flatMap((item) => item.observationIds))],
    payload: args.payload,
    requestContext: true,
    contextQuery: `${args.title}. Symbols: ${args.symbols.join(', ')}. Include source health, market relationships, catalysts, and quality caveats.`,
    provenance: {
      symbols: args.symbols,
      supportedConsumers: ['intel-search', 'dossier', 'alerts', 'analytics', 'market-catalyst-watch'],
      deterministicAlertAuthority: true,
      modelRole: 'annotation-and-explanation-only',
      caveat: 'Quote status follows its source. Daily bars do not identify participants or order size; book depth requires an observed source.',
      inputMarketPacketIds: refs.flatMap((item) => item.marketPacketId ? [item.marketPacketId] : []),
    },
  }, { signal: args.signal });
}

function compactNews(news: NewsArticle[] = []) {
  return news.slice(0, 14).map((item) => ({
    headline: item.headline,
    source: item.source || 'Market Wire',
    url: item.url,
    datetime: item.datetime,
    summary: item.summary,
  }));
}

function altSamples(items: unknown[] = []) {
  return items.slice(0, 6);
}

function buildAlternativeDataPacket(altData?: TickerAltData | null): AlcoAssetPacketData['alternativeData'] {
  return {
    capturedAt: altData?.capturedAt,
    counts: {
      congress: altData?.congress.length || 0,
      wsb: altData?.wsb.length || 0,
      apps: altData?.apps.length || 0,
      wikipedia: altData?.wikipedia.length || 0,
      patents: altData?.patents.length || 0,
      sec: altData?.sec.length || 0,
      openSecretsArticles: Array.isArray((altData?.openSecrets as any)?.newsPacket?.articles) ? (altData?.openSecrets as any).newsPacket.articles.length : 0,
    },
    samples: {
      congress: altSamples(altData?.congress),
      wsb: altSamples(altData?.wsb),
      apps: altSamples(altData?.apps),
      wikipedia: altSamples(altData?.wikipedia),
      patents: altSamples(altData?.patents),
      sec: altSamples(altData?.sec),
      openSecrets: altData?.openSecrets ? {
        configured: Boolean((altData.openSecrets as any)?.status?.configured),
        query: (altData.openSecrets as any)?.query,
        crpId: (altData.openSecrets as any)?.crpId,
        apiError: (altData.openSecrets as any)?.apiError,
        searchLinks: ((altData.openSecrets as any)?.searchLinks || []).slice(0, 4),
        relationshipHints: ((altData.openSecrets as any)?.relationshipHints || []).slice(0, 4),
        articles: ((altData.openSecrets as any)?.newsPacket?.articles || []).slice(0, 4),
      } : null,
    },
  };
}

function compactFlowDay(day: MarketFlowSnapshot['days'][number]): MarketFlowDayForPacket {
  return {
    date: day.date,
    close: day.close,
    volume: day.volume,
    averageVolume20: day.averageVolume20,
    volumeVsAverage: day.volumeVsAverage,
    priceChangePct: day.priceChangePct,
    volumeBaselineSessions: day.volumeBaselineSessions,
    shortVolumeRatioPct: day.shortVolumeRatioPct,
    shortVolumeSource: day.shortVolumeSource,
  };
}

function buildAlcoAssetPacketSections(args: {
  symbol: string;
  quote: Quote;
  profile: CompanyProfile;
  news?: NewsArticle[];
  flow?: MarketFlowSnapshot | null;
  orderFlow: OrderFlowEvidence;
  analysis?: MarketAnalysisSnapshot | null;
  alternativeData: ReturnType<typeof buildAlternativeDataPacket>;
  sourceManifest: AlcoDataSourceStatus[];
  sourceReadiness: ReturnType<typeof summarizeAlcoSourceReadiness>;
}): AlcoAssetPacketSections {
  const flow = args.flow ? marketFlowForEvidence(args.flow) : null;
  const analysis = args.analysis || null;
  const level2 = observedLevel2(args.orderFlow);
  const supportedConsumers: AssetPacketConsumer[] = ['intel-search', 'dossier', 'alerts', 'analytics', 'market-catalyst-watch'];

  return {
    identity: {
      symbol: args.symbol,
      companyName: args.profile.name || args.symbol,
      exchange: args.profile.exchange || 'N/A',
      sector: args.profile.finnhubIndustry || 'Unknown',
      country: args.profile.country || 'Unknown',
      currency: args.profile.currency || 'USD',
    },
    marketSnapshot: {
      price: args.quote.c,
      change: args.quote.d,
      changePct: args.quote.dp,
      open: args.quote.o,
      high: args.quote.h,
      low: args.quote.l,
      previousClose: args.quote.pc,
      volume: args.quote.v,
      marketCapitalization: args.profile.marketCapitalization || undefined,
      shareOutstanding: args.profile.shareOutstanding || undefined,
    },
    dailyMarketActivity: {
      status: flow?.latest ? 'ready' : 'missing',
      sourceQuality: flow?.sourceQuality,
      sourceSummary: flow?.sourceSummary,
      latest: flow?.latest ? compactFlowDay(flow.latest) : undefined,
      recentDays: flow?.days.slice(-12).map(compactFlowDay) || [],
      diagnostics: flow?.diagnostics,
    },
    level2OrderBook: {
      status: level2?.levels.length ? 'ready' : 'missing',
      provider: level2?.provider ?? null,
      sourceQuality: level2?.sourceQuality ?? null,
      bestBid: level2?.bestBid ?? null,
      bestAsk: level2?.bestAsk ?? null,
      midpoint: level2?.midpoint ?? null,
      spread: level2?.spread ?? null,
      spreadPct: level2?.spreadPct ?? null,
      totalBidSize: level2?.totalBidSize ?? null,
      totalAskSize: level2?.totalAskSize ?? null,
      imbalancePct: level2?.imbalancePct ?? null,
      levels: level2?.levels ?? [],
      caveat: level2?.caveat ?? NO_OBSERVED_DEPTH,
      providerUpgradePath: args.orderFlow.providerUpgradePath,
    },
    analystOwnership: {
      status: analysis ? 'ready' : 'missing',
      sourceQuality: analysis?.sourceQuality,
      sourceSummary: analysis?.sourceSummary,
      analystRatings: analysis?.analystRatings,
      priceTargets: analysis?.priceTargets,
      institutionalHoldings: analysis?.institutionalHoldings,
      fundamentals: analysis?.fundamentals,
      analystActions: analysis?.analystActions,
      diagnostics: analysis?.diagnostics,
    },
    catalystsNews: {
      status: args.news?.length ? 'ready' : 'missing',
      count: args.news?.length || 0,
      headlines: compactNews(args.news),
    },
    alternativeSignals: args.alternativeData,
    sourceHealth: {
      readiness: args.sourceReadiness,
      manifest: args.sourceManifest,
    },
    sentinelIntelContract: {
      packetPurpose: 'Single-ticker asset dossier for Intel Search, alert generation, market-catalyst-watch, and future notification systems.',
      recommendedModel: DEEPSEEK_V4_FLASH_ROUTE,
      primaryTasks: [
        'Describe dated price and volume with source caveats.',
        'Discuss observed book depth only when available; a book imbalance is not auction imbalance.',
        'Compare dated reporting with market moves without claiming causation.',
        'Return evidence, uncertainty, and next app route.',
      ],
      requiredOutputShape: [
        'ticker',
        'directional_bias',
        'daily_market_activity',
        ...(level2 ? ['level2_bias'] : []),
        'catalysts',
        'risks',
        'confidence',
        'recommended_routes',
      ],
      supportedConsumers,
    },
  };
}

export function buildAlcoAssetPacketData(args: {
  symbol: string;
  quote: Quote;
  profile: CompanyProfile;
  news?: NewsArticle[];
  flow?: MarketFlowSnapshot | null;
  orderFlow?: OrderFlowMicrostructureSnapshot;
  analysis?: MarketAnalysisSnapshot | null;
  altData?: TickerAltData | null;
  task?: string;
}): AlcoAssetPacketData {
  const symbol = args.symbol.trim().toUpperCase();
  const flow = args.flow ? marketFlowForEvidence(args.flow) : null;
  const orderFlow = orderFlowForEvidence(args.orderFlow || buildOrderFlowMicrostructureSnapshot({ symbol, flow: args.flow, quote: args.quote }));
  const sourceManifest = buildAlcoDataSourceManifest({
    symbol,
    hasQuote: Boolean(args.quote?.c),
    hasChart: true,
    hasFlow: Boolean(flow?.latest),
    hasOrderFlow: Boolean(orderFlow.level2?.levels.length),
    hasAnalysis: Boolean(args.analysis),
    hasNews: Boolean(args.news?.length),
    hasAltData: Boolean(args.altData && (
      args.altData.congress.length ||
      args.altData.wsb.length ||
      args.altData.apps.length ||
      args.altData.wikipedia.length ||
      args.altData.patents.length ||
      args.altData.sec.length
    )),
    hasOpenSecrets: openSecretsRecordCount(args.altData?.openSecrets) > 0,
    hasAutomationDataset: true,
  });
  const sourceReadiness = summarizeAlcoSourceReadiness(sourceManifest);
  const alternativeData = buildAlternativeDataPacket(args.altData);
  const supportedConsumers: AssetPacketConsumer[] = ['intel-search', 'dossier', 'alerts', 'analytics', 'market-catalyst-watch'];
  const sections = buildAlcoAssetPacketSections({
    symbol,
    quote: args.quote,
    profile: args.profile,
    news: args.news,
    flow,
    orderFlow,
    analysis: args.analysis,
    alternativeData,
    sourceManifest,
    sourceReadiness,
  });
  const canonicalRefs = [args.quote.canonical, args.analysis?.canonical]
    .filter((refs): refs is CanonicalAlcoRefs => Boolean(refs));
  const canonicalInputs: AlcoAssetPacketData['canonicalInputs'] = {
    instrumentIds: [...new Set(canonicalRefs.flatMap((refs) => refs.instrumentId ? [refs.instrumentId] : []))],
    observationIds: [...new Set(canonicalRefs.flatMap((refs) => refs.observationIds))],
    packetIds: [...new Set(canonicalRefs.flatMap((refs) => refs.marketPacketId ? [refs.marketPacketId] : []))],
    contextPacketIds: [...new Set(canonicalRefs.flatMap((refs) => refs.contextPacketId ? [refs.contextPacketId] : []))],
    qualityCaveats: [
      quotePacketCaveat(args.quote),
      `Daily activity: ${(flow?.sourceQuality || 'fallback').toUpperCase()} — ${flow?.diagnostics.caveat || 'daily bars were not available.'}`,
      `Order flow: ${orderFlow.sourceQuality.toUpperCase()} — ${orderFlow.sourceSummary}`,
      orderFlow.level2 ? `Level 2: ${orderFlow.level2.sourceQuality.toUpperCase()} — ${orderFlow.level2.caveat}` : `Level 2: ${NO_OBSERVED_DEPTH}`,
      `Analysis: ${(args.analysis?.sourceQuality || 'fallback').toUpperCase()} — ${args.analysis?.diagnostics.caveat || 'analysis was not available.'}`,
    ],
  };
  const staticPromptPrefix = 'Review dated prices, volume, observed depth when available, analyst and ownership reports, catalysts, risk, and source quality. Do not infer participants or auction imbalance from daily bars or a book.';
  const dynamicPayloadKeys = [
    'sections.identity',
    'sections.marketSnapshot',
    'sections.dailyMarketActivity',
    'sections.level2OrderBook',
    'sections.analystOwnership',
    'sections.catalystsNews',
    'sections.alternativeSignals',
    'sections.sourceHealth',
    'rawCompatibilityFields',
  ];

  return {
    version: 'alco-asset-packet-v1',
    generatedAt: Date.now(),
    title: `${symbol} $ALCO asset intelligence packet`,
    symbol,
    companyName: args.profile.name || symbol,
    task: args.task,
    quote: {
      price: args.quote.c,
      change: args.quote.d,
      changePct: args.quote.dp,
      open: args.quote.o,
      high: args.quote.h,
      low: args.quote.l,
      previousClose: args.quote.pc,
      volume: args.quote.v,
      currency: args.profile.currency || 'USD',
      provider: args.quote.provider,
      source: args.quote.source,
      sourceQuality: args.quote.sourceQuality,
      session: args.quote.session,
      extended: args.quote.extended,
      stale: args.quote.stale,
      caveat: args.quote.caveat,
      marketTimestamp: args.quote.marketTimestamp,
      receivedAt: args.quote.receivedAt,
      marketState: args.quote.marketState,
      attribution: args.quote.attribution,
      fieldSources: args.quote.fieldSources,
    },
    profile: {
      name: args.profile.name || symbol,
      ticker: args.profile.ticker || symbol,
      exchange: args.profile.exchange || 'N/A',
      sector: args.profile.finnhubIndustry || 'Unknown',
      country: args.profile.country || 'Unknown',
      ipo: args.profile.ipo || 'N/A',
      marketCapitalization: args.profile.marketCapitalization || undefined,
      shareOutstanding: args.profile.shareOutstanding || undefined,
      website: args.profile.weburl,
    },
    news: compactNews(args.news),
    flow,
    orderFlow,
    analysis: args.analysis || null,
    alternativeData,
    sourceManifest,
    sourceReadiness,
    routing: {
      sourceApp: '$ALCO Asset View',
      primaryConsumers: supportedConsumers,
      storageTargets: ['Unified Files', 'alco-asset-packets', 'dossier-inbox'],
      alertTargets: ['alerts', 'market-catalyst-watch'],
      packetKind: 'alco_asset_packet',
    },
    sections,
    modelInput: {
      promptCacheKey: 'ALCO_ASSET_INTEL_PACKET_V1',
      staticPromptPrefix,
      taskPrompt: args.task || 'Run full ticker intelligence search, catalyst verification, and buy/sell/short evidence table.',
      dynamicPayloadKeys,
      requiredOutput: {
        format: 'json+markdown',
        fields: sections.sentinelIntelContract.requiredOutputShape,
      },
      dynamicPayload: sections,
    },
    automationContract: {
      datasetId: `alco-asset-${symbol}-${Date.now()}`,
      supportedConsumers,
      recommendedModel: DEEPSEEK_V4_FLASH_ROUTE,
      cacheHint: 'Keep ALCO_ASSET_INTEL_PACKET_V1 instructions stable and append ticker JSON as the dynamic payload so DeepSeek/OpenRouter prompt caching can reuse the fixed prefix.',
      staticPromptPrefix,
      dynamicPayloadKeys,
    },
    canonicalInputs,
  };
}

export async function persistAlcoAssetPacket(data: AlcoAssetPacketData, options: { signal?: AbortSignal } = {}) {
  const observations: CanonicalObservationPlan[] = [
    quoteObservation(data.symbol, {
      c: data.quote.price,
      d: data.quote.change,
      dp: data.quote.changePct,
      o: data.quote.open,
      h: data.quote.high,
      l: data.quote.low,
      pc: data.quote.previousClose,
      v: data.quote.volume,
      provider: data.quote.provider,
      source: data.quote.source,
      sourceQuality: data.quote.sourceQuality,
      session: data.quote.session,
      extended: data.quote.extended,
      stale: data.quote.stale,
      marketTimestamp: data.quote.marketTimestamp,
      receivedAt: data.quote.receivedAt,
      marketState: data.quote.marketState,
      attribution: data.quote.attribution,
      caveat: data.quote.caveat,
      fieldSources: data.quote.fieldSources,
    }),
    ...(data.flow ? [flowObservation(data.symbol, data.flow)] : []),
    ...(data.analysis ? [analysisObservation(data.symbol, data.analysis)] : []),
    // F-037: only observed depth is an observation.
    ...(data.orderFlow.level2 ? [{
      symbol: data.symbol,
      kind: 'level2-depth',
      observedAt: canonicalCaptureTime(data.orderFlow.level2.generatedAt),
      provider: data.orderFlow.level2.provider,
      sourceQuality: data.orderFlow.level2.sourceQuality,
      value: data.orderFlow.level2,
      caveat: data.orderFlow.level2.caveat,
      entitlement: null,
    }] : []),
  ];
  data.canonical = await syncCanonicalAlcoPacket({
    kind: 'alco-asset-intelligence',
    symbol: data.symbol,
    instrument: {
      symbol: data.symbol,
      exchange: data.profile.exchange,
      currency: data.quote.currency,
      name: data.profile.name,
      sector: data.profile.sector,
      country: data.profile.country,
    },
    sourceObservationIds: data.canonicalInputs.observationIds,
    observations,
    payload: data,
    requestContext: true,
    contextQuery: data.task || `Asset intelligence, catalysts, market flow, and risk context for ${data.symbol}`,
    provenance: {
      supportedConsumers: data.routing.primaryConsumers,
      alertTargets: data.routing.alertTargets,
      sourcePacketIds: data.canonicalInputs.packetIds,
      inputContextPacketIds: data.canonicalInputs.contextPacketIds,
      qualityCaveats: data.canonicalInputs.qualityCaveats,
    },
  }, options);
  data.canonicalInputs = {
    ...data.canonicalInputs,
    instrumentIds: [...new Set([
      ...data.canonicalInputs.instrumentIds,
      ...(data.canonical.instrumentId ? [data.canonical.instrumentId] : []),
    ])],
    observationIds: [...new Set([...data.canonicalInputs.observationIds, ...data.canonical.observationIds])],
    packetIds: [...new Set([
      ...data.canonicalInputs.packetIds,
      ...(data.canonical.marketPacketId ? [data.canonical.marketPacketId] : []),
    ])],
    contextPacketIds: [...new Set([
      ...data.canonicalInputs.contextPacketIds,
      ...(data.canonical.contextPacketId ? [data.canonical.contextPacketId] : []),
    ])],
  };
  return data.canonical;
}

function latestFlowLine(flow?: MarketFlowSnapshot | null) {
  const latest = flow ? marketFlowForEvidence(flow).latest : undefined;
  if (!latest) return 'Daily price and volume: not loaded.';
  return [
    `Latest daily bar (${latest.date}): volume ${compactFlowNumber(latest.volume)}`,
    latest.volumeVsAverage === undefined ? '' : `${latest.volumeVsAverage.toFixed(2)}× average of ${latest.volumeBaselineSessions} prior sessions`,
    latest.shortVolumeRatioPct === undefined ? '' : `FINRA short-sale volume ${latest.shortVolumeRatioPct.toFixed(1)}% of FINRA-reported volume`,
  ].filter(Boolean).join('; ');
}

export function buildAlcoAssetPacket(args: {
  data?: AlcoAssetPacketData;
  symbol: string;
  quote: Quote;
  profile: CompanyProfile;
  news?: NewsArticle[];
  flow?: MarketFlowSnapshot | null;
  orderFlow?: OrderFlowMicrostructureSnapshot;
  analysis?: MarketAnalysisSnapshot | null;
  altData?: TickerAltData | null;
  task?: string;
}) {
  const data = args.data || buildAlcoAssetPacketData(args);
  const quote = data.quote;
  const newsRows = data.news
    .slice(0, 10)
    .map((item, index) => `${index + 1}. ${item.headline} (${item.source}${item.datetime ? `; ${new Date(item.datetime * 1000).toISOString().slice(0, 10)}` : ''})${item.url ? ` URL: ${item.url}` : ''}`)
    .join('\n');
  const alertRows = (data.flow?.alertCandidates || [])
    .slice(0, 8)
    .map((alert) => `- ${alert.severity.toUpperCase()} ${alert.type}: ${alert.title}; ${alert.metric}; ${alert.rationale}`)
    .join('\n');
  const sourceRows = data.sourceManifest
    .map((source) => `- ${source.label}: ${source.state}; ${source.provider}; ${source.freshness}; automation=${source.automationReady ? 'yes' : 'no'}; caveat=${source.caveat || 'none'}`)
    .join('\n');
  const altCounts = Object.entries(data.alternativeData.counts)
    .map(([key, value]) => `${key}=${value}`)
    .join(', ');
  const payloadKeys = data.modelInput.dynamicPayloadKeys.map((key) => `- ${key}`).join('\n');
  const requiredOutput = data.modelInput.requiredOutput.fields.map((field) => `- ${field}`).join('\n');

  return [
    `$ALCO ASSET INTELLIGENCE PACKET: ${data.symbol} - ${data.companyName}`,
    `Generated: ${new Date(data.generatedAt).toISOString()}`,
    `Task: ${data.task || 'Run full ticker intelligence search, catalyst verification, and buy/sell/short evidence table.'}`,
    '',
    'Intel routing:',
    `Consumers: ${data.routing.primaryConsumers.join(', ')}`,
    `Storage targets: ${data.routing.storageTargets.join(', ')}`,
    `Alert targets: ${data.routing.alertTargets.join(', ')}`,
    `Canonical market packet: ${data.canonical?.marketPacketId || 'pending canonical persistence'}`,
    `Canonical Neural Context: ${data.canonical?.contextPacketId || 'pending canonical persistence'}`,
    `Canonical input observations: ${data.canonicalInputs.observationIds.join(', ') || 'none available'}`,
    'Mandatory source-quality disclosures:',
    ...data.canonicalInputs.qualityCaveats.map((caveat) => `- ${caveat}`),
    `Static prompt prefix: ${data.modelInput.staticPromptPrefix}`,
    `Prompt cache key: ${data.modelInput.promptCacheKey}`,
    'Dynamic payload keys:',
    payloadKeys,
    '',
    'Required AI output shape:',
    requiredOutput,
    '',
    'Quote / profile:',
    `${data.symbol}: ${quote.price.toFixed(2)} ${quote.currency}; change ${quote.change >= 0 ? '+' : ''}${quote.change.toFixed(2)} (${quote.changePct >= 0 ? '+' : ''}${quote.changePct.toFixed(2)}%); O/H/L/PC ${quote.open?.toFixed(2) ?? '--'}/${quote.high?.toFixed(2) ?? '--'}/${quote.low?.toFixed(2) ?? '--'}/${quote.previousClose?.toFixed(2) ?? '--'}; volume ${compactNumber(quote.volume)}.`,
    `Exchange ${data.profile.exchange}; sector ${data.profile.sector}; country ${data.profile.country}; IPO ${data.profile.ipo}; market cap ${compactNumber(data.profile.marketCapitalization)}; shares outstanding ${compactNumber(data.profile.shareOutstanding)}.`,
    '',
    'Daily price and volume:',
    latestFlowLine(data.flow),
    buildMarketFlowIntelSummary(data.flow || undefined, 12),
    '',
    'Observed Level 2 depth:',
    buildOrderFlowIntelSummary(data.orderFlow, 5),
    '',
    'Analyst and ownership:',
    buildMarketAnalysisIntelSummary(data.analysis),
    '',
    'Activity alerts:',
    alertRows || 'No participant-flow alerts are derived from daily bars.',
    '',
    'Alternative and social data:',
    `Counts: ${altCounts}. Samples are included in the JSON payload below.`,
    '',
    'Recent news and catalysts:',
    newsRows || 'No recent headlines loaded.',
    '',
    'Source/readiness manifest:',
    sourceRows,
    '',
    'Organized machine payload JSON:',
    'AI consumers should read data.modelInput.dynamicPayload first. Legacy compatibility fields remain at data.flow, data.orderFlow, data.analysis, and data.alternativeData for older routes.',
    JSON.stringify(data, null, 2),
  ].join('\n');
}

export function buildAlcoAssetIntelligencePacket(args: {
  data: AlcoAssetPacketData;
  packetText: string;
}) {
  return alcoMarketPacketToIntelligencePacket({
    title: args.data.title,
    symbols: [args.data.symbol],
    summary: args.packetText,
    sourceApp: '$ALCO Asset View',
    data: {
      packetVersion: args.data.version,
      generatedAt: args.data.generatedAt,
      symbol: args.data.symbol,
      quote: args.data.quote,
      profile: args.data.profile,
      newsCount: args.data.news.length,
      flow: args.data.flow,
      orderFlow: args.data.orderFlow,
      analysis: args.data.analysis,
      alternativeData: args.data.alternativeData,
      routing: args.data.routing,
      sections: args.data.sections,
      modelInput: args.data.modelInput,
      sourceManifest: args.data.sourceManifest,
      sourceReadiness: args.data.sourceReadiness,
      automationContract: args.data.automationContract,
    },
  });
}

export function buildAlcoPacket(args: {
  title: string;
  pulse: AlcoPulse;
  quotes: Record<string, Quote>;
  watchlist: string[];
  news?: NewsArticle[];
  routes?: AlcoRoute[];
  flowSnapshots?: Record<string, MarketFlowSnapshot> | MarketFlowSnapshot[];
  orderFlowSnapshots?: Record<string, OrderFlowMicrostructureSnapshot> | OrderFlowMicrostructureSnapshot[];
  analysisSnapshots?: Record<string, MarketAnalysisSnapshot> | MarketAnalysisSnapshot[];
  /** Official daily series (VIX close, yields, dollar, oil); dated observations, not quotes. */
  macro?: MacroSeries[];
}) {
  const flowBySymbol = Array.isArray(args.flowSnapshots)
    ? Object.fromEntries(args.flowSnapshots.map((snapshot) => [snapshot.symbol, snapshot]))
    : args.flowSnapshots || {};
  const analysisBySymbol = Array.isArray(args.analysisSnapshots)
    ? Object.fromEntries(args.analysisSnapshots.map((snapshot) => [snapshot.symbol, snapshot]))
    : args.analysisSnapshots || {};
  const suppliedOrderFlowBySymbol = Array.isArray(args.orderFlowSnapshots)
    ? Object.fromEntries(args.orderFlowSnapshots.map((snapshot) => [snapshot.symbol, snapshot]))
    : args.orderFlowSnapshots || {};
  const orderFlowBySymbol = Object.fromEntries(
    args.watchlist
      .map((symbol) => {
        const normalized = symbol.toUpperCase();
        const supplied = suppliedOrderFlowBySymbol[symbol] || suppliedOrderFlowBySymbol[normalized];
        if (supplied) return [normalized, supplied] as const;
        const flow = flowBySymbol[symbol] || flowBySymbol[normalized];
        if (!flow) return null;
        return [normalized, buildOrderFlowMicrostructureSnapshot({ symbol: normalized, flow, quote: args.quotes[normalized] || args.quotes[symbol] })] as const;
      })
      .filter((entry): entry is readonly [string, OrderFlowMicrostructureSnapshot] => Boolean(entry))
  );
  const rows = args.watchlist
    .map((symbol) => {
      const quote = args.quotes[symbol];
      if (!quote) return `${symbol}: quote pending`;
      return `${symbol}: ${quote.c.toFixed(2)} (${formatQuoteMove(quote.dp).label}), O/H/L/PC ${quote.o?.toFixed?.(2) || '--'}/${quote.h?.toFixed?.(2) || '--'}/${quote.l?.toFixed?.(2) || '--'}/${quote.pc?.toFixed?.(2) || '--'}, volume ${compactNumber(quote.v)}`;
    })
    .join('\n');
  const headlines = (args.news || [])
    .slice(0, 8)
    .map((item, index) => `${index + 1}. ${item.headline} (${item.source || 'Market Wire'})`)
    .join('\n');
  const routes = (args.routes || [])
    .map((route) => `- ${route.label}: ${route.payloadHint}; readiness ${route.readiness}%`)
    .join('\n');
  const risk = computePortfolioRiskSnapshot({
    quotes: args.quotes,
    watchlist: args.watchlist,
    news: args.news,
    macro: args.macro,
  });
  const alerts = risk.alerts
    .slice(0, 6)
    .map((alert) => `- ${alert.severity.toUpperCase()} ${alert.symbol}: ${alert.title}; ${alert.metric}`)
    .join('\n');
  const attribution = risk.attribution
    .slice(0, 6)
    .map((item) => `- ${item.symbol}: ${item.headline} (${item.source}; relevance ${Math.round(item.relevance * 100)}%; ${item.reason})`)
    .join('\n');
  const flowRows = args.watchlist
    .map((symbol) => {
      const flow = flowBySymbol[symbol] || flowBySymbol[symbol.toUpperCase()];
      const latest = flow ? marketFlowForEvidence(flow).latest : undefined;
      if (!latest) return null;
      return `${symbol}: ${latestFlowLine(flow)}`;
    })
    .filter((row): row is string => Boolean(row))
    .join('\n');
  const focusFlowSummary = buildMarketFlowIntelSummary(Object.values(flowBySymbol)[0], 5);
  const orderFlowRows = args.watchlist
    .map((symbol) => {
      const orderFlow = orderFlowBySymbol[symbol.toUpperCase()];
      if (!orderFlow) return null;
      return `${symbol}: ${buildOrderFlowIntelSummary(orderFlow)}`;
    })
    .filter((row): row is string => Boolean(row))
    .join('\n');
  const focusOrderFlowSummary = buildOrderFlowIntelSummary(Object.values(orderFlowBySymbol)[0], 5);
  const analysisRows = args.watchlist
    .map((symbol) => {
      const analysis = analysisBySymbol[symbol] || analysisBySymbol[symbol.toUpperCase()];
      if (!analysis) return null;
      const target = analysis.priceTargets.mean;
      const targetUpside = analysis.priceTargets.meanUpsidePct;
      const ownership = analysis.institutionalHoldings;
      const ownershipPct = normalizeRatioPercent(ownership.institutionsPercentHeld ?? ownership.institutionsFloatPercentHeld);
      return `${symbol}: consensus ${consensusLabel(analysis)} (${analysis.analystRatings.totalAnalysts || 'n/a'} analysts); mean target ${target ? `$${target.toFixed(2)}` : 'n/a'} (${formatAnalysisPct(targetUpside, { signed: true })}); institutional ownership ${formatAnalysisPct(ownershipPct)}; inst shares ${compactAnalysisNumber(ownership.institutionalHoldingsShares)}; top holders ${ownership.topHolders.slice(0, 3).map((holder) => holder.organization).join(', ') || 'n/a'}`;
    })
    .filter((row): row is string => Boolean(row))
    .join('\n');
  const focusAnalysisSummary = buildMarketAnalysisIntelSummary(Object.values(analysisBySymbol)[0]);

  return [
    `$ALCO MARKET PACKET: ${args.title}`,
    `Risk regime ${args.pulse.riskRegime} · ${args.pulse.volatilityLabel} · ${breadthText(args.pulse)}.`,
    `Rule-based regime: ${args.pulse.riskRegime} (${args.pulse.regimeRule})`,
    `Official daily context: ${risk.macroPressure.summary}`,
    args.pulse.strongest ? `Strongest: ${args.pulse.strongest.symbol} ${formatQuoteMove(args.pulse.strongest.quote.dp).label}.` : 'Strongest: pending.',
    args.pulse.weakest ? `Weakest: ${args.pulse.weakest.symbol} ${formatQuoteMove(args.pulse.weakest.quote.dp).label}.` : 'Weakest: pending.',
    '',
    'Quote matrix:',
    rows || 'No quote rows available.',
    '',
    'Latest market headlines:',
    headlines || 'No headlines loaded.',
    '',
    'Risk alerts:',
    alerts || 'No risk alerts triggered.',
    '',
    'Daily price and volume:',
    flowRows || 'No daily activity loaded.',
    '',
    'Observed order-book depth:',
    orderFlowRows || NO_OBSERVED_DEPTH,
    '',
    'Analyst / ownership analysis:',
    analysisRows || 'No analyst and holder snapshots loaded. Route to $ALCO analysis endpoint before thesis packaging.',
    '',
    'Event-to-price attribution candidates:',
    attribution || 'No direct symbol/headline attribution detected.',
    '',
    'App routes available:',
    routes || 'No routes computed.',
    '',
    'Primary flow package:',
    focusFlowSummary,
    '',
    'Primary observed depth:',
    focusOrderFlowSummary,
    '',
    'Primary analyst / ownership package:',
    focusAnalysisSummary,
  ].join('\n');
}

export function buildAlcoIntelligencePacket(args: {
  title: string;
  pulse: AlcoPulse;
  quotes: Record<string, Quote>;
  watchlist: string[];
  news?: NewsArticle[];
  routes?: AlcoRoute[];
  flowSnapshots?: Record<string, MarketFlowSnapshot> | MarketFlowSnapshot[];
  orderFlowSnapshots?: Record<string, OrderFlowMicrostructureSnapshot> | OrderFlowMicrostructureSnapshot[];
  analysisSnapshots?: Record<string, MarketAnalysisSnapshot> | MarketAnalysisSnapshot[];
}) {
  const packet = buildAlcoPacket(args);
  return alcoMarketPacketToIntelligencePacket({
    title: args.title,
    symbols: args.watchlist,
    summary: packet,
    data: {
      pulse: args.pulse,
      quoteCount: Object.keys(args.quotes).length,
      newsCount: args.news?.length || 0,
      routes: args.routes,
      flowSnapshots: Object.fromEntries(Object.entries(normalizeSnapshotRecord(args.flowSnapshots)).map(([symbol, flow]) => [symbol, marketFlowForEvidence(flow)])),
      orderFlowSnapshots: Object.fromEntries(Object.entries(normalizeSnapshotRecord(args.orderFlowSnapshots)).map(([symbol, flow]) => [symbol, orderFlowForEvidence(flow)])),
      analysisSnapshots: args.analysisSnapshots,
    },
  });
}
