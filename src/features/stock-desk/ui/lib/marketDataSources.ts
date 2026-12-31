export type AlcoDataFreshness =
  | 'real-time'
  | 'near-real-time'
  | 'intraday-delayed'
  | 'daily-delayed'
  | 'quarterly-delayed'
  | 'on-demand'
  | 'planned';

export type AlcoDataSourceCategory =
  | 'quote'
  | 'chart'
  | 'flow'
  | 'microstructure'
  | 'analysis'
  | 'alternative'
  | 'automation';

export type AlcoDataSourceState = 'live' | 'ready' | 'partial' | 'planned' | 'paid-entitlement';

export type AlcoDataSourceStatus = {
  id: string;
  label: string;
  provider: string;
  category: AlcoDataSourceCategory;
  freshness: AlcoDataFreshness;
  state: AlcoDataSourceState;
  automationReady: boolean;
  visualReady: boolean;
  updateCadence: string;
  fields: string[];
  sourceUrl?: string;
  caveat: string;
};

export type AlcoDataSourceManifestArgs = {
  symbol?: string;
  hasQuote?: boolean;
  hasChart?: boolean;
  hasFlow?: boolean;
  hasOrderFlow?: boolean;
  hasAnalysis?: boolean;
  hasNews?: boolean;
  hasAltData?: boolean;
  hasOpenSecrets?: boolean;
  hasAutomationDataset?: boolean;
};

const SOURCE_REGISTRY: AlcoDataSourceStatus[] = [
  {
    id: 'realtime-quote',
    label: 'Real-time quotes',
    provider: 'Nasdaq Last Sale (US stocks and ETFs) · Coinbase Exchange (crypto)',
    category: 'quote',
    freshness: 'real-time',
    state: 'partial',
    automationReady: true,
    visualReady: true,
    updateCadence: 'request-time pull, 10 s server cache',
    fields: ['last sale', 'regular-session change', 'previous close', 'high', 'low', 'volume', 'bid/ask', 'pre-market and after-hours trade'],
    caveat: 'Real-time last sales from Nasdaq market centers can differ slightly from the consolidated tape. Indexes, futures, FX and yields have no free real-time source; their official daily values are in the macro cards.',
  },
  {
    id: 'tradingview-chart',
    label: 'Price chart',
    provider: 'Real-time intraday bars · daily price history · Lightweight Charts renderer',
    category: 'chart',
    freshness: 'on-demand',
    state: 'partial',
    automationReady: false,
    visualReady: true,
    updateCadence: 'on-demand source candle history',
    fields: ['candles', 'volume', 'crosshair', 'time ranges'],
    sourceUrl: 'https://tradingview.github.io/lightweight-charts/',
    caveat: 'Intraday bars are built from real-time minute last sales (no intraday volume is published) or the crypto exchange’s own candles. Longer ranges are daily price history.',
  },
  {
    id: 'alco-flow-estimator',
    label: 'Daily price and volume',
    provider: 'Yahoo Finance daily bars',
    category: 'flow',
    freshness: 'daily-delayed',
    state: 'partial',
    automationReady: true,
    visualReady: true,
    updateCadence: 'daily candles plus latest available short-volume files',
    fields: ['daily prices', 'daily volume', 'volume compared with prior sessions', 'FINRA short-sale volume when available'],
    caveat: 'Daily bars do not identify participants, aggressor side or order sizes.',
  },
  {
    id: 'alco-large-order-l2-package',
    label: 'Observed order-book depth',
    provider: 'Configured market-data source',
    category: 'microstructure',
    freshness: 'daily-delayed',
    state: 'partial',
    automationReady: true,
    visualReady: true,
    updateCadence: 'on-demand observed depth',
    fields: ['displayed bid and ask levels', 'calculated book imbalance'],
    caveat: 'Depth is available only when its source answers. Book imbalance is not auction NOII.',
  },
  {
    id: 'finra-short-volume',
    label: 'FINRA Short-Volume Context',
    provider: 'FINRA',
    category: 'flow',
    freshness: 'daily-delayed',
    state: 'ready',
    automationReady: true,
    visualReady: true,
    updateCadence: 'posted after each trading day',
    fields: ['short volume', 'short exempt volume', 'FINRA total volume', 'short-volume ratio'],
    sourceUrl: 'https://www.finra.org/finra-data/daily-short-sale-volume-transaction-data',
    caveat: 'Daily short-sale volume is not the same thing as short interest or live order-flow depth.',
  },
  {
    id: 'yahoo-ownership-analysis',
    label: 'Analyst & Holder Snapshot',
    provider: 'Yahoo Finance quoteSummary modules',
    category: 'analysis',
    freshness: 'intraday-delayed',
    state: 'ready',
    automationReady: true,
    visualReady: true,
    updateCadence: 'cached analysis pull; server TTL 10 minutes',
    fields: [
      'analyst consensus',
      'recommendation distribution',
      'price target upside',
      'institutional/fund holders',
      'top holders',
      'holder percent changes when exposed',
      'short float',
      'fundamental pulse',
      'analyst actions',
    ],
    sourceUrl: 'https://github.com/gadicc/node-yahoo-finance2/blob/devel/docs/modules/quoteSummary.md',
    caveat: 'Ready without keys through Yahoo quoteSummary. Ownership is delayed reported holdings; sold-out/exited holders require historical 13F/provider delta data.',
  },
  {
    id: 'sec-13f',
    label: 'SEC 13F Baseline',
    provider: 'SEC',
    category: 'analysis',
    freshness: 'quarterly-delayed',
    state: 'ready',
    automationReady: true,
    visualReady: true,
    updateCadence: 'quarterly institutional manager filings',
    fields: ['institutional holdings baseline', 'filing report dates', 'reported position changes'],
    sourceUrl: 'https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets',
    caveat: '13F is the authoritative public baseline, but it is delayed and long-only; it cannot detect same-day institutional buying.',
  },
  {
    id: 'alt-reddit-apps-patents-contracts',
    label: 'Alternative Catalyst Mesh',
    provider: 'Reddit, App Store, Wikipedia, USPTO, USAspending, SEC submissions',
    category: 'alternative',
    freshness: 'on-demand',
    state: 'partial',
    automationReady: true,
    visualReady: true,
    updateCadence: 'on-demand per symbol/company',
    fields: ['WSB mentions', 'app signals', 'pageviews', 'patents', 'government awards', 'SEC filing pulse'],
    caveat: 'Alternative data is mixed-latency and source-dependent; ALCO packages source labels with every automation packet.',
  },
  {
    id: 'opensecrets-money-politics',
    label: 'OpenSecrets Money Trail',
    provider: 'OpenSecrets official API + OpenSecrets-scoped news/search',
    category: 'alternative',
    freshness: 'on-demand',
    state: 'ready',
    automationReady: true,
    visualReady: true,
    updateCadence: 'on-demand per symbol/company; official orgSummary when OPENSECRETS_API_KEY and CRP org id are provided',
    fields: ['campaign finance', 'lobbying context', 'PAC/contribution links', 'outside spending links', 'policy-money relationship hints'],
    sourceUrl: 'https://www.opensecrets.org/api/',
    caveat: 'Company-name matching uses scoped search packets unless a CRP organization id is supplied for official API summary calls.',
  },
  {
    id: 'nasdaq-totalview-entitlement',
    label: 'Nasdaq TotalView / MBO Upgrade Path',
    provider: 'Nasdaq or broker-entitled market data',
    category: 'flow',
    freshness: 'real-time',
    state: 'paid-entitlement',
    automationReady: false,
    visualReady: false,
    updateCadence: 'streaming with paid entitlement',
    fields: ['full depth book', 'NOII imbalance', 'order-book liquidity', 'market-by-order events'],
    sourceUrl: 'https://www.nasdaq.com/solutions/data/equities/nasdaq-totalview',
    caveat: 'This is the true Webull-style depth feed path. ALCO marks it explicitly so estimated flow is not confused with exchange-level order book data.',
  },
  {
    id: 'webull-openapi-advanced-market-data',
    label: 'Webull Advanced Market Data Adapter',
    provider: 'Webull OpenAPI',
    category: 'microstructure',
    freshness: 'real-time',
    state: 'paid-entitlement',
    automationReady: false,
    visualReady: false,
    updateCadence: 'HTTP depth pulls through local SDK proxy; MQTT QUOTE stream supported by the same Webull entitlement path',
    fields: ['order book depth', 'order queues', 'tick-by-tick trades', 'time and sales', 'advanced quotes', 'normalized ALCO L2 packet'],
    sourceUrl: 'https://developer.webull.com/apis/docs/reference/quotes/',
    caveat: 'Ready for Webull OpenAPI keys through the local Level 2 proxy. Requires OpenAPI Advanced Quotes and US LV1/LV2 entitlements; normal Webull app quote subscriptions do not apply.',
  },
];

/** F-039: only a retrieved official record (the API org summary) is OpenSecrets data. Search
 * links are navigation and the scoped news is publisher reporting; neither is a record. */
export function openSecretsRecordCount(openSecrets: unknown) {
  return openSecrets && typeof openSecrets === 'object' && (openSecrets as { apiSummary?: unknown }).apiSummary ? 1 : 0;
}

function applyState(source: AlcoDataSourceStatus, ready: boolean | undefined): AlcoDataSourceStatus {
  if (source.state === 'paid-entitlement' || source.state === 'planned') return source;
  if (ready === true) return { ...source, state: 'live' };
  if (ready === false) return { ...source, state: source.state === 'ready' ? 'ready' : 'partial' };
  return source;
}

export function buildAlcoDataSourceManifest(args: AlcoDataSourceManifestArgs = {}): AlcoDataSourceStatus[] {
  return SOURCE_REGISTRY.map((source) => {
    if (source.id === 'realtime-quote') return applyState(source, args.hasQuote);
    if (source.id === 'tradingview-chart') return applyState(source, args.hasChart);
    if (source.id === 'alco-flow-estimator') return applyState(source, args.hasFlow);
    if (source.id === 'alco-large-order-l2-package') return applyState(source, args.hasOrderFlow);
    if (source.id === 'yahoo-ownership-analysis') return applyState(source, args.hasAnalysis);
    if (source.id === 'alt-reddit-apps-patents-contracts') return applyState(source, args.hasAltData || args.hasNews);
    if (source.id === 'opensecrets-money-politics') return applyState(source, args.hasOpenSecrets);
    return source;
  });
}

export function summarizeAlcoSourceReadiness(sources: AlcoDataSourceStatus[]) {
  const automationReady = sources.filter((source) => source.automationReady && source.state !== 'planned').length;
  const liveOrReady = sources.filter((source) => ['live', 'ready'].includes(source.state)).length;
  const paidEntitlements = sources.filter((source) => source.state === 'paid-entitlement').length;
  const visualReady = sources.filter((source) => source.visualReady && source.state !== 'planned').length;

  return {
    automationReady,
    visualReady,
    liveOrReady,
    paidEntitlements,
    total: sources.length,
  };
}

export function sourceStateLabel(state: AlcoDataSourceState) {
  if (state === 'paid-entitlement') return 'paid feed';
  return state;
}

/** Documented fallback chains for key ALCO market endpoints (shown in UI for feed honesty). */
export const ALCO_MARKET_FALLBACK_CHAINS: Array<{ id: string; label: string; chain: string[] }> = [
  {
    id: 'quotes',
    label: 'Batch quotes',
    chain: ['/api/alco/market/quotes (Nasdaq Last Sale or Coinbase, real-time)', 'symbols without a real-time source are absent, never delayed'],
  },
  {
    id: 'company-news',
    label: 'Company news',
    chain: ['/api/news?symbol=', '/api/news/feed topic search', '/api/news/feed FINANCE', '/api/news/search'],
  },
  {
    id: 'market-news',
    label: 'Market news',
    chain: ['/api/news', 'topic feed', 'finance feed', 'search fallback'],
  },
  {
    id: 'analysis',
    label: 'Analyst snapshot',
    chain: ['/api/analysis', '/api/analyses batch', 'Yahoo quoteSummary cache TTL 10m'],
  },
];
