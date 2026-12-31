import type { CanonicalAlcoRefs } from './canonicalMarket';

export type MarketAnalysisSourceQuality = 'observed' | 'estimated' | 'delayed' | 'partial' | 'entitlement-required' | 'fallback';

export type AnalystRatingBucketKey = 'strongBuy' | 'buy' | 'hold' | 'underperform' | 'sell';

export type AnalystRatingBucket = {
  key: AnalystRatingBucketKey;
  label: string;
  count: number;
  percent: number;
};

export type AnalystRatingSnapshot = {
  totalAnalysts: number;
  consensusKey?: string;
  recommendationMean?: number;
  period?: string;
  buckets: AnalystRatingBucket[];
};

export type PriceTargetSnapshot = {
  currentPrice?: number;
  high?: number;
  mean?: number;
  median?: number;
  low?: number;
  highUpsidePct?: number;
  meanUpsidePct?: number;
  medianUpsidePct?: number;
  lowUpsidePct?: number;
  analystCount?: number;
};

export type MarketAnalysisHolder = {
  organization: string;
  reportDate?: string;
  pctHeld?: number;
  position?: number;
  value?: number;
  pctChange?: number;
  holderType: 'institution' | 'fund';
};

export type HolderActivityRow = {
  key: 'increased' | 'new' | 'decreased' | 'soldOut';
  label: string;
  institutions?: number;
  shares?: number;
  value?: number;
  averagePctChange?: number;
  sourceQuality: MarketAnalysisSourceQuality;
  note?: string;
};

export type InstitutionalHoldingsSnapshot = {
  institutionsCount?: number;
  institutionsPercentHeld?: number;
  institutionsFloatPercentHeld?: number;
  insidersPercentHeld?: number;
  institutionalHoldingsShares?: number;
  sharesOutstanding?: number;
  floatShares?: number;
  sharesShort?: number;
  shortPercentOfFloat?: number;
  latestReportDate?: string;
  sourceQuality: MarketAnalysisSourceQuality;
  rows: HolderActivityRow[];
  topHolders: MarketAnalysisHolder[];
};

export type FundamentalMetric = {
  key: string;
  label: string;
  value?: number;
  display: string;
  kind: 'money' | 'number' | 'percent' | 'ratio';
};

export type AnalystAction = {
  firm?: string;
  action?: string;
  fromGrade?: string;
  toGrade?: string;
  date?: string;
};

export type MarketAnalysisSnapshot = {
  symbol: string;
  generatedAt: number;
  sourceSummary: string;
  sourceQuality: MarketAnalysisSourceQuality;
  analystRatings: AnalystRatingSnapshot;
  priceTargets: PriceTargetSnapshot;
  institutionalHoldings: InstitutionalHoldingsSnapshot;
  fundamentals: FundamentalMetric[];
  analystActions: AnalystAction[];
  /** Reported EPS against the consensus estimate for recent quarters (provider earnings history); optional so older
   * retained snapshots still read. */
  earningsSurprises?: EarningsSurprise[];
  diagnostics: {
    modulesLoaded: string[];
    caveat: string;
    modelVersion: string;
  };
  canonical?: CanonicalAlcoRefs;
};

/** A reply the asset page can draw: the objects and lists the views read without a check. Anything else (an error
 * body, a partial or older shape) is refused at the boundary, so one bad reply cannot crash the whole desk. */
export function isMarketAnalysisSnapshot(value: unknown): value is MarketAnalysisSnapshot {
  const item = value as Partial<MarketAnalysisSnapshot> | null;
  const object = (part: unknown) => Boolean(part) && typeof part === 'object' && !Array.isArray(part);
  return object(item) && typeof item!.symbol === 'string' && object(item!.analystRatings) && Array.isArray(item!.analystRatings!.buckets)
    && object(item!.priceTargets) && object(item!.institutionalHoldings) && Array.isArray(item!.fundamentals) && Array.isArray(item!.analystActions)
    && object(item!.diagnostics) && Array.isArray(item!.diagnostics!.modulesLoaded);
}

/** One quarter: the reported EPS and the consensus estimate as the provider lists them; the surprise is our calculation
 * ((reported − estimate) / |estimate|), never the provider's percentage field, whose unit is not stated. */
export type EarningsSurprise = { quarterEnd: string; epsActual: number; epsEstimate: number; surprisePct: number | null };

const providerNumber = (value: unknown) => { const raw = value && typeof value === 'object' && 'raw' in (value as object) ? (value as { raw: unknown }).raw : value; const number = Number(raw); return raw !== null && raw !== undefined && raw !== '' && Number.isFinite(number) ? number : undefined; };
const providerDay = (value: unknown) => {
  const raw = value && typeof value === 'object' && !(value instanceof Date) && 'raw' in (value as object) ? (value as { raw: unknown }).raw : value;
  const time = raw instanceof Date ? raw.getTime() : typeof raw === 'number' ? (raw < 1e11 ? raw * 1000 : raw) : typeof raw === 'string' ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : undefined;
};
/** Recent quarters, oldest first; a quarter missing either figure is left out rather than filled. Exported for tests. */
export function buildEarningsSurprises(module: unknown): EarningsSurprise[] {
  const history = module && typeof module === 'object' && Array.isArray((module as { history?: unknown }).history) ? (module as { history: unknown[] }).history : [];
  return history.slice(0, 8).flatMap((row): EarningsSurprise[] => {
    const record = row && typeof row === 'object' ? row as Record<string, unknown> : {};
    const quarterEnd = providerDay(record.quarter), epsActual = providerNumber(record.epsActual), epsEstimate = providerNumber(record.epsEstimate);
    if (!quarterEnd || epsActual === undefined || epsEstimate === undefined) return [];
    return [{ quarterEnd, epsActual, epsEstimate, surprisePct: epsEstimate !== 0 ? Math.round(((epsActual - epsEstimate) / Math.abs(epsEstimate)) * 10000) / 100 : null }];
  }).sort((a, b) => a.quarterEnd.localeCompare(b.quarterEnd));
}

const MODEL_VERSION = 'alco-analysis-v1';

const BUCKET_META: Array<{ key: AnalystRatingBucketKey; label: string }> = [
  { key: 'strongBuy', label: 'Strong Buy' },
  { key: 'buy', label: 'Buy' },
  { key: 'hold', label: 'Hold' },
  { key: 'underperform', label: 'Under-perform' },
  { key: 'sell', label: 'Sell' },
];

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function analysisNumber(value: unknown, fallback?: number): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (value && typeof value === 'object') {
    const raw = (value as { raw?: unknown }).raw;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    const fmt = (value as { fmt?: unknown }).fmt;
    if (typeof fmt === 'string') {
      const parsed = Number(fmt.replace(/[$,%\s,]/g, ''));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/[$,%\s,]/g, ''));
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function analysisInt(value: unknown, fallback = 0) {
  const parsed = analysisNumber(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed as number)) : fallback;
}

function pctChange(current?: number, previous?: number) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || !previous) return undefined;
  return (((current as number) - (previous as number)) / (previous as number)) * 100;
}

function normalizePercent(value: unknown): number | undefined {
  const parsed = analysisNumber(value);
  if (!Number.isFinite(parsed)) return undefined;
  return parsed as number;
}

function normalizeHolderRows(rows: unknown, holderType: MarketAnalysisHolder['holderType']): MarketAnalysisHolder[] {
  return (Array.isArray(rows) ? rows : [])
    .map((row: any) => {
      const reportDate = row?.reportDate ? new Date(row.reportDate).toISOString() : undefined;
      return {
        organization: String(row?.organization || row?.holder || '').trim(),
        reportDate,
        pctHeld: normalizePercent(row?.pctHeld),
        position: analysisNumber(row?.position),
        value: analysisNumber(row?.value),
        pctChange: normalizePercent(row?.pctChange),
        holderType,
      };
    })
    .filter((row) => row.organization)
    .sort((left, right) => (right.position || 0) - (left.position || 0))
    .slice(0, 32);
}

function latestTrendRow(recommendationTrend: any) {
  const rows = Array.isArray(recommendationTrend?.trend) ? recommendationTrend.trend : [];
  return rows.find((row: any) => row?.period === '0m') || rows[0] || {};
}

function buildAnalystRatings(input: {
  financialData?: any;
  recommendationTrend?: any;
}): AnalystRatingSnapshot {
  const trend = latestTrendRow(input.recommendationTrend);
  const counts: Record<AnalystRatingBucketKey, number> = {
    strongBuy: analysisInt(trend.strongBuy),
    buy: analysisInt(trend.buy),
    hold: analysisInt(trend.hold),
    underperform: analysisInt(trend.underperform),
    sell: analysisInt(trend.sell) + analysisInt(trend.strongSell),
  };
  const inferredTotal = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const explicitTotal = analysisInt(input.financialData?.numberOfAnalystOpinions);
  const total = inferredTotal || explicitTotal;

  return {
    totalAnalysts: total,
    consensusKey: typeof input.financialData?.recommendationKey === 'string' ? input.financialData.recommendationKey : undefined,
    recommendationMean: analysisNumber(input.financialData?.recommendationMean),
    period: typeof trend.period === 'string' ? trend.period : undefined,
    buckets: BUCKET_META.map(({ key, label }) => ({
      key,
      label,
      count: counts[key],
      percent: total ? (counts[key] / total) * 100 : 0,
    })),
  };
}

function buildPriceTargets(input: {
  financialData?: any;
  price?: any;
  quote?: { c?: number };
}): PriceTargetSnapshot {
  const currentPrice = analysisNumber(
    input.price?.regularMarketPrice ?? input.price?.postMarketPrice ?? input.price?.preMarketPrice ?? input.financialData?.currentPrice,
    input.quote?.c
  );
  const high = analysisNumber(input.financialData?.targetHighPrice);
  const mean = analysisNumber(input.financialData?.targetMeanPrice);
  const median = analysisNumber(input.financialData?.targetMedianPrice);
  const low = analysisNumber(input.financialData?.targetLowPrice);

  return {
    currentPrice,
    high,
    mean,
    median,
    low,
    highUpsidePct: pctChange(high, currentPrice),
    meanUpsidePct: pctChange(mean, currentPrice),
    medianUpsidePct: pctChange(median, currentPrice),
    lowUpsidePct: pctChange(low, currentPrice),
    analystCount: analysisNumber(input.financialData?.numberOfAnalystOpinions),
  };
}

function aggregateActivityRow(
  key: HolderActivityRow['key'],
  label: string,
  holders: MarketAnalysisHolder[],
  sourceQuality: MarketAnalysisSourceQuality,
  note?: string
): HolderActivityRow {
  const changes = holders
    .map((holder) => holder.pctChange)
    .filter((value): value is number => Number.isFinite(value));
  return {
    key,
    label,
    institutions: holders.length || undefined,
    shares: holders.reduce((sum, holder) => sum + (holder.position || 0), 0) || undefined,
    value: holders.reduce((sum, holder) => sum + (holder.value || 0), 0) || undefined,
    averagePctChange: changes.length ? changes.reduce((sum, value) => sum + value, 0) / changes.length : undefined,
    sourceQuality,
    note,
  };
}

function buildInstitutionalHoldings(input: {
  majorHoldersBreakdown?: any;
  institutionOwnership?: any;
  fundOwnership?: any;
  defaultKeyStatistics?: any;
  price?: any;
}): InstitutionalHoldingsSnapshot {
  const breakdown = input.majorHoldersBreakdown || {};
  const stats = input.defaultKeyStatistics || {};
  const institutionsPercentHeld = normalizePercent(
    breakdown.institutionsPercentHeld ?? stats.heldPercentInstitutions
  );
  const institutionsFloatPercentHeld = normalizePercent(breakdown.institutionsFloatPercentHeld);
  const insidersPercentHeld = normalizePercent(breakdown.insidersPercentHeld ?? stats.heldPercentInsiders);
  const sharesOutstanding = analysisNumber(stats.sharesOutstanding ?? input.price?.sharesOutstanding);
  const floatShares = analysisNumber(stats.floatShares);
  const topHolders = [
    ...normalizeHolderRows(input.institutionOwnership?.ownershipList, 'institution'),
    ...normalizeHolderRows(input.fundOwnership?.ownershipList, 'fund'),
  ]
    .sort((left, right) => (right.position || 0) - (left.position || 0))
    .slice(0, 24);

  const latestReportDate = topHolders
    .map((holder) => holder.reportDate)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  const topHolderPositionSum = topHolders.reduce((sum, holder) => sum + (holder.position || 0), 0);
  const institutionalHoldingsShares = sharesOutstanding && institutionsPercentHeld
    ? sharesOutstanding * (institutionsPercentHeld > 1 ? institutionsPercentHeld / 100 : institutionsPercentHeld)
    : topHolderPositionSum || undefined;

  const changed = topHolders.filter((holder) => Number.isFinite(holder.pctChange));
  const newHolders = changed.filter((holder) => (holder.pctChange || 0) >= 0.95);
  const increased = changed.filter((holder) => (holder.pctChange || 0) > 0.001 && (holder.pctChange || 0) < 0.95);
  const decreased = changed.filter((holder) => (holder.pctChange || 0) < -0.001);
  const rows: HolderActivityRow[] = [
    aggregateActivityRow('increased', 'Increased', increased, changed.length ? 'observed' : 'partial'),
    aggregateActivityRow('new', 'New', newHolders, changed.length ? 'observed' : 'partial'),
    aggregateActivityRow('decreased', 'Decreased', decreased, changed.length ? 'observed' : 'partial'),
    {
      key: 'soldOut',
      label: 'Sold Out',
      sourceQuality: 'partial' as const,
      note: 'Current Yahoo ownership list does not expose exited holders; route 13F history provider here when enabled.',
    },
  ];

  return {
    institutionsCount: analysisNumber(breakdown.institutionsCount),
    institutionsPercentHeld,
    institutionsFloatPercentHeld,
    insidersPercentHeld,
    institutionalHoldingsShares,
    sharesOutstanding,
    floatShares,
    sharesShort: analysisNumber(stats.sharesShort),
    shortPercentOfFloat: normalizePercent(stats.shortPercentOfFloat),
    latestReportDate,
    sourceQuality: topHolders.length || institutionsPercentHeld ? 'observed' : 'partial',
    rows,
    topHolders,
  };
}

function metric(key: string, label: string, value: unknown, kind: FundamentalMetric['kind']): FundamentalMetric {
  const numeric = analysisNumber(value);
  return {
    key,
    label,
    value: numeric,
    kind,
    display: formatMetricValue(numeric, kind),
  };
}

function buildFundamentals(input: { financialData?: any; defaultKeyStatistics?: any }) {
  const financial = input.financialData || {};
  const stats = input.defaultKeyStatistics || {};
  return [
    metric('revenueGrowth', 'Revenue Growth', financial.revenueGrowth, 'percent'),
    metric('grossMargins', 'Gross Margin', financial.grossMargins, 'percent'),
    metric('operatingMargins', 'Operating Margin', financial.operatingMargins, 'percent'),
    metric('profitMargins', 'Profit Margin', financial.profitMargins, 'percent'),
    metric('currentRatio', 'Current Ratio', financial.currentRatio, 'ratio'),
    metric('debtToEquity', 'Debt / Equity', financial.debtToEquity, 'ratio'),
    metric('freeCashflow', 'Free Cash Flow', financial.freeCashflow, 'money'),
    metric('totalCash', 'Total Cash', financial.totalCash, 'money'),
    metric('totalDebt', 'Total Debt', financial.totalDebt, 'money'),
    metric('beta', 'Beta', stats.beta, 'ratio'),
    metric('trailingEps', 'Trailing EPS', stats.trailingEps, 'number'),
    metric('forwardEps', 'Forward EPS', stats.forwardEps, 'number'),
  ];
}

function buildAnalystActions(upgradeDowngradeHistory: any): AnalystAction[] {
  const history = Array.isArray(upgradeDowngradeHistory?.history) ? upgradeDowngradeHistory.history : [];
  return history
    .map((item: any) => {
      const timestamp = analysisNumber(item?.epochGradeDate);
      return {
        firm: typeof item?.firm === 'string' ? item.firm : undefined,
        action: typeof item?.action === 'string' ? item.action : undefined,
        fromGrade: typeof item?.fromGrade === 'string' ? item.fromGrade : undefined,
        toGrade: typeof item?.toGrade === 'string' ? item.toGrade : undefined,
        date: timestamp ? new Date(timestamp * 1000).toISOString() : undefined,
      };
    })
    .filter((item) => item.firm || item.toGrade || item.action)
    .slice(0, 10);
}

export function buildMarketAnalysisSnapshot(args: {
  symbol: string;
  generatedAt?: number;
  sourceSummary?: string;
  quoteSummary?: any;
  quote?: { c?: number };
}): MarketAnalysisSnapshot {
  const result = args.quoteSummary || {};
  const modulesLoaded = [
    'financialData',
    'recommendationTrend',
    'upgradeDowngradeHistory',
    'majorHoldersBreakdown',
    'institutionOwnership',
    'fundOwnership',
    'defaultKeyStatistics',
    'price',
    'earningsHistory',
  ].filter((key) => Boolean(result[key]));
  const analystRatings = buildAnalystRatings({
    financialData: result.financialData,
    recommendationTrend: result.recommendationTrend,
  });
  const institutionalHoldings = buildInstitutionalHoldings({
    majorHoldersBreakdown: result.majorHoldersBreakdown,
    institutionOwnership: result.institutionOwnership,
    fundOwnership: result.fundOwnership,
    defaultKeyStatistics: result.defaultKeyStatistics,
    price: result.price,
  });
  const priceTargets = buildPriceTargets({
    financialData: result.financialData,
    price: result.price,
    quote: args.quote,
  });
  const sourceQuality: MarketAnalysisSourceQuality = modulesLoaded.length >= 5
    ? 'observed'
    : modulesLoaded.length
      ? 'partial'
      : 'fallback';

  return {
    symbol: args.symbol.trim().toUpperCase(),
    generatedAt: args.generatedAt || Date.now(),
    sourceSummary: args.sourceSummary || 'Yahoo Finance quoteSummary analyst, target, and ownership modules',
    sourceQuality,
    analystRatings,
    priceTargets,
    institutionalHoldings,
    fundamentals: buildFundamentals({
      financialData: result.financialData,
      defaultKeyStatistics: result.defaultKeyStatistics,
    }),
    analystActions: buildAnalystActions(result.upgradeDowngradeHistory),
    earningsSurprises: buildEarningsSurprises(result.earningsHistory),
    diagnostics: {
      modulesLoaded,
      caveat: 'Institutional holder activity is based on delayed reported holdings. Sold-out rows require historical 13F delta data and are marked partial when unavailable.',
      modelVersion: MODEL_VERSION,
    },
  };
}

export function compactAnalysisNumber(value?: number) {
  if (!Number.isFinite(value)) return '--';
  const numeric = value as number;
  const abs = Math.abs(numeric);
  if (abs >= 1_000_000_000_000) return `${(numeric / 1_000_000_000_000).toFixed(1)}T`;
  if (abs >= 1_000_000_000) return `${(numeric / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(numeric / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(numeric / 1_000).toFixed(1)}K`;
  return numeric.toFixed(abs >= 100 ? 0 : 2);
}

export function formatAnalysisPct(value?: number, options: { signed?: boolean; decimals?: number } = {}) {
  if (!Number.isFinite(value)) return '--';
  const decimals = options.decimals ?? 1;
  const prefix = options.signed && (value as number) > 0 ? '+' : '';
  return `${prefix}${(value as number).toFixed(decimals)}%`;
}

export function normalizeRatioPercent(value?: number) {
  if (!Number.isFinite(value)) return undefined;
  const numeric = value as number;
  // This contract carries provider ratios. Magnitude cannot identify units: a
  // short ratio above 1 is valid, and negative profitability must stay negative.
  return numeric * 100;
}

export function formatMetricValue(value: number | undefined, kind: FundamentalMetric['kind']) {
  if (!Number.isFinite(value)) return '--';
  const numeric = value as number;
  if (kind === 'money') return `$${compactAnalysisNumber(numeric)}`;
  if (kind === 'percent') return `${formatAnalysisPct(normalizeRatioPercent(numeric), { signed: true })}`;
  if (kind === 'ratio') return numeric >= 20 ? numeric.toFixed(0) : numeric.toFixed(2);
  return numeric.toFixed(Math.abs(numeric) >= 100 ? 0 : 2);
}

const UNRATED_INSTRUMENTS = new Set(['ETF', 'MUTUALFUND', 'INDEX', 'CRYPTOCURRENCY', 'CURRENCY', 'FUTURE']);
/** Analyst ratings cover companies, so a fund or an index has none to wait for. */
export function ratingsApply(instrumentType?: string) {
  return !UNRATED_INSTRUMENTS.has(String(instrumentType || '').toUpperCase());
}

export function consensusLabel(snapshot?: MarketAnalysisSnapshot | null, instrumentType?: string) {
  const key = snapshot?.analystRatings.consensusKey;
  if (!key && !ratingsApply(instrumentType)) return 'Not rated';
  if (!key) return snapshot ? 'No ratings' : 'Pending';
  return key
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function buildMarketAnalysisIntelSummary(snapshot?: MarketAnalysisSnapshot | null) {
  if (!snapshot) return 'Analyst and ownership analysis package: not loaded.';
  const ratings = snapshot.analystRatings;
  const targets = snapshot.priceTargets;
  const ownership = snapshot.institutionalHoldings;
  const targetLine = targets.mean
    ? `Mean target ${targets.mean.toFixed(2)} (${formatAnalysisPct(targets.meanUpsidePct, { signed: true })} vs current).`
    : 'Mean target unavailable.';
  const ownershipPct = normalizeRatioPercent(ownership.institutionsPercentHeld ?? ownership.institutionsFloatPercentHeld);
  const holders = ownership.topHolders
    .slice(0, 6)
    .map((holder) => `${holder.organization}: ${formatAnalysisPct(normalizeRatioPercent(holder.pctHeld), { decimals: 2 })} held, ${compactAnalysisNumber(holder.position)} shares, pct change ${formatAnalysisPct(normalizeRatioPercent(holder.pctChange), { signed: true })}`)
    .join('\n');
  const activity = ownership.rows
    .map((row) => `${row.label}: ${row.institutions ?? 'n/a'} holder(s), ${compactAnalysisNumber(row.shares)} shares, ${row.note || row.sourceQuality}`)
    .join('\n');

  return [
    `$ALCO ANALYST / OWNERSHIP PACKAGE: ${snapshot.symbol}`,
    `Consensus: ${consensusLabel(snapshot)}; analysts ${ratings.totalAnalysts || 'n/a'}; mean score ${ratings.recommendationMean?.toFixed(2) || 'n/a'}.`,
    targetLine,
    `Institutional ownership: ${formatAnalysisPct(ownershipPct)}; institutions ${ownership.institutionsCount || 'n/a'}; institutional shares ${compactAnalysisNumber(ownership.institutionalHoldingsShares)}; float ${compactAnalysisNumber(ownership.floatShares)}; short float ${formatAnalysisPct(normalizeRatioPercent(ownership.shortPercentOfFloat))}.`,
    'Holder activity rows:',
    activity || 'No holder activity rows.',
    'Top holders:',
    holders || 'No top holders loaded.',
    `Source: ${snapshot.sourceSummary}; quality ${snapshot.sourceQuality}; caveat ${snapshot.diagnostics.caveat}`,
  ].join('\n');
}
