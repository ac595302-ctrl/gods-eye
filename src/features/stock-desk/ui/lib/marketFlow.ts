import type { CanonicalAlcoRefs } from './canonicalMarket';

export type MarketFlowSourceQuality = 'observed' | 'estimated' | 'delayed' | 'entitlement-required' | 'fallback';
export type MarketFlowCandle = { timestamp: number; open: number; high: number; low: number; close: number; volume: number };
export type MarketFlowOwnership = {
  source: string; capturedAt: number; institutionsPercentHeld?: number; institutionsFloatPercentHeld?: number;
  insidersPercentHeld?: number; institutionsCount?: number; latestReportDate?: string;
  topHolders: Array<{ organization: string; reportDate?: string; pctHeld?: number; position?: number; value?: number;
    pctChange?: number; holderType: 'institution' | 'fund' }>;
  netReportedHolderChangePct?: number;
};
export type MarketFlowFinraShortVolume = { date: string; symbol: string; shortVolume: number; shortExemptVolume: number; totalVolume: number; source: string };

/** Source OHLCV and arithmetic on prior available sessions. No participant, order-size,
 * aggressor-side, confidence or auction information can be derived from these bars. */
export type MarketFlowDay = MarketFlowCandle & {
  date: string;
  /** Human-readable arithmetic only; never a participant or order-flow inference. */
  rationale: string[];
  averageVolume20?: number;
  volumeVsAverage?: number;
  volumeBaselineSessions?: number;
  priceChangePct?: number;
  intradayMovePct?: number;
  closeLocationPct?: number;
  shortVolume?: number;
  shortExemptVolume?: number;
  finraTotalVolume?: number;
  shortVolumeRatioPct?: number;
  shortVolumeSource?: string;
};
/** Kept for older view props; the OHLCV reader no longer generates participant alerts. */
export type MarketFlowAlertCandidate = { id: string; symbol: string; date: string; severity: 'watch' | 'risk' | 'critical';
  type: string; title: string; metric: string; rationale: string; routeTargets: Array<'intel-search' | 'alerts' | 'market-catalyst-watch'> };
export type MarketFlowSnapshot = {
  symbol: string; generatedAt: number; lookbackDays: number; sourceQuality: MarketFlowSourceQuality; sourceSummary: string;
  exactInstitutionalTapeAvailable: false; ownership?: MarketFlowOwnership; latest?: MarketFlowDay; days: MarketFlowDay[];
  alertCandidates: MarketFlowAlertCandidate[];
  diagnostics: { candleCount: number; finraRows: number; modelVersion: string; caveat: string };
  canonical?: CanonicalAlcoRefs;
};

const CAVEAT = 'Daily price and volume cannot identify buyers, sellers, participant type or large orders. FINRA short-sale volume is limited to its reporting facilities and is not short interest.';
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const finraSource = (value: unknown): value is string => typeof value === 'string' && /\bFINRA\b/i.test(value);
const dateOf = (timestamp: number) => new Date(timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp).toISOString().slice(0, 10);

function measuredDays(rows: readonly MarketFlowCandle[]): MarketFlowDay[] {
  const sorted = rows.filter(row => finite(row.timestamp) && Number.isFinite(new Date(row.timestamp < 10_000_000_000 ? row.timestamp * 1000 : row.timestamp).getTime()) && finite(row.open) && row.open > 0 && finite(row.high) && row.high > 0 &&
    finite(row.low) && row.low > 0 && finite(row.close) && row.close > 0 && finite(row.volume) && row.volume >= 0)
    .slice().sort((a, b) => a.timestamp - b.timestamp);
  return sorted.map((row, index) => {
    const previous = sorted[index - 1], volumes = sorted.slice(Math.max(0, index - 20), index).map(item => item.volume);
    const average = volumes.length ? volumes.reduce((a, b) => a + b, 0) / volumes.length : undefined;
    return { timestamp: row.timestamp, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume, date: dateOf(row.timestamp),
      rationale: average && average > 0 ? ['Volume compared with the mean of ' + volumes.length + ' prior available sessions.'] : ['No prior-session volume baseline is available.'],
      ...(average !== undefined ? { averageVolume20: average, volumeBaselineSessions: volumes.length } : {}),
      ...(average && average > 0 ? { volumeVsAverage: row.volume / average } : {}),
      ...(previous?.close ? { priceChangePct: (row.close / previous.close - 1) * 100 } : {}),
      intradayMovePct: (row.close / row.open - 1) * 100,
      ...(row.high > row.low && row.close >= row.low && row.close <= row.high ? { closeLocationPct: (row.close - row.low) / (row.high - row.low) * 100 } : {}),
    };
  });
}

export function buildMarketFlowSnapshot(args: { symbol: string; candles: MarketFlowCandle[]; ownership?: MarketFlowOwnership;
  lookbackDays?: number; generatedAt?: number }): MarketFlowSnapshot {
  const lookbackDays = Math.max(5, Math.min(120, Math.round(args.lookbackDays || 30)));
  const days = measuredDays(args.candles).slice(-lookbackDays);
  return { symbol: args.symbol.trim().toUpperCase(), generatedAt: args.generatedAt || Date.now(), lookbackDays,
    sourceQuality: days.length ? 'delayed' : 'fallback', sourceSummary: 'Yahoo Finance daily price and volume',
    exactInstitutionalTapeAvailable: false, ...(args.ownership?.source ? { ownership: args.ownership } : {}),
    latest: days.at(-1), days, alertCandidates: [], diagnostics: { candleCount: args.candles.length, finraRows: 0,
      modelVersion: 'market-activity-v2', caveat: CAVEAT } };
}

export function mergeFinraShortVolume(snapshot: MarketFlowSnapshot, rows: MarketFlowFinraShortVolume[]): MarketFlowSnapshot {
  const byDate = new Map(rows.filter(row => typeof row.symbol === 'string' && row.symbol.toUpperCase() === snapshot.symbol.toUpperCase() && finraSource(row.source) && finite(row.shortVolume) && row.shortVolume >= 0 &&
    finite(row.totalVolume) && row.totalVolume > 0 && row.shortVolume <= row.totalVolume).map(row => [row.date, row]));
  const days = snapshot.days.map(day => {
    const row = byDate.get(day.date);
    return row ? { ...day, shortVolume: row.shortVolume, ...(finite(row.shortExemptVolume) ? { shortExemptVolume: row.shortExemptVolume } : {}),
      finraTotalVolume: row.totalVolume, shortVolumeRatioPct: 100 * row.shortVolume / row.totalVolume, shortVolumeSource: row.source } : day;
  });
  return { ...snapshot, days, latest: days.at(-1), sourceSummary: byDate.size ? snapshot.sourceSummary + '; FINRA-reported daily short-sale volume where available' : snapshot.sourceSummary,
    diagnostics: { ...snapshot.diagnostics, finraRows: byDate.size } };
}

/** Read boundary for older snapshots: retain only measured bars and explicitly sourced
 * FINRA rows. Historical synthetic fields remain in their original record, not in this view. */
export function marketFlowForEvidence(snapshot: MarketFlowSnapshot): MarketFlowSnapshot {
  const existing = Array.isArray(snapshot.days) ? snapshot.days : [];
  const byTime = new Map(existing.map(row => [row.timestamp, row]));
  const days = measuredDays(existing).map(day => {
    const old = byTime.get(day.timestamp);
    return old && finraSource(old.shortVolumeSource) && finite(old.shortVolume) && finite(old.finraTotalVolume) && old.finraTotalVolume > 0 && old.shortVolume >= 0 && old.shortVolume <= old.finraTotalVolume
      ? { ...day, shortVolume: old.shortVolume, ...(finite(old.shortExemptVolume) ? { shortExemptVolume: old.shortExemptVolume } : {}),
        finraTotalVolume: old.finraTotalVolume, shortVolumeRatioPct: old.shortVolume / old.finraTotalVolume * 100, shortVolumeSource: old.shortVolumeSource } : day;
  });
  const source = /^Yahoo Finance daily (?:OHLCV|price and volume)/i.test(snapshot.sourceSummary || '')
    ? 'Yahoo Finance daily price and volume' : 'Daily price and volume (source not established)';
  return { symbol: snapshot.symbol, generatedAt: snapshot.generatedAt, lookbackDays: snapshot.lookbackDays || days.length,
    sourceQuality: days.length ? 'delayed' : 'fallback', sourceSummary: source + (days.some(day => day.shortVolumeSource) ? '; separately sourced FINRA short-sale volume' : ''),
    exactInstitutionalTapeAvailable: false, latest: days.at(-1), days, alertCandidates: [],
    diagnostics: { candleCount: days.length, finraRows: days.filter(day => day.shortVolumeSource).length, modelVersion: 'market-activity-v2', caveat: CAVEAT } };
}

export function compactFlowNumber(value?: number) {
  if (value == null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '−' : '', abs = Math.abs(value);
  if (abs >= 1_000_000_000) return sign + (abs / 1_000_000_000).toFixed(1) + 'B';
  if (abs >= 1_000_000) return sign + (abs / 1_000_000).toFixed(1) + 'M';
  if (abs >= 1_000) return sign + (abs / 1_000).toFixed(1) + 'K';
  return sign + abs.toFixed(0);
}
export function buildMarketFlowIntelSummary(snapshot?: MarketFlowSnapshot, maxDays = 10) {
  if (!snapshot) return 'Daily price and volume: not loaded.';
  const view = marketFlowForEvidence(snapshot);
  const rows = view.days.slice(-maxDays).map(day => [day.date, 'close ' + day.close, 'volume ' + compactFlowNumber(day.volume),
    day.volumeVsAverage === undefined ? 'prior-volume average unavailable' : 'volume ' + day.volumeVsAverage.toFixed(2) + '× average of ' + day.volumeBaselineSessions + ' prior sessions',
    ...(day.shortVolumeRatioPct === undefined ? [] : [day.shortVolumeSource + ': short-sale volume ' + day.shortVolumeRatioPct.toFixed(1) + '% of reported volume'])].join(' | '));
  return ['Daily price and volume: ' + view.symbol, CAVEAT, ...rows].join('\n');
}
