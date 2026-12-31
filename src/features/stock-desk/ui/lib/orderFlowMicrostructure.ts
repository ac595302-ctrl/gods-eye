import type { Quote } from './api';
import type { MarketFlowSnapshot } from './marketFlow';
import type { CanonicalAlcoRefs } from './canonicalMarket';

export type OrderFlowSourceQuality = 'observed' | 'estimated' | 'entitlement-required' | 'fallback';
export type Level2DepthLevel = { level: number; bidPrice: number; bidSize: number; askPrice: number; askSize: number;
  /** Legacy provider display helpers, excluded from evidence output. */
  bidValueUsd?: number; askValueUsd?: number; bidPct?: number; askPct?: number };
export type Level2DepthSnapshot = {
  symbol: string; generatedAt: number; sourceQuality: OrderFlowSourceQuality; provider: string;
  /** Set only when the current provider response is read, not on legacy mixed snapshots. */
  evidenceBasis?: 'provider-depth/v1';
  bestBid: number | null; bestAsk: number | null; midpoint: number | null; spread: number | null; spreadPct: number | null;
  totalBidSize: number; totalAskSize: number; imbalancePct: number | null; levels: Level2DepthLevel[]; caveat: string;
  /** Legacy field had no source identity. It is never accepted as auction evidence. */
  noii?: { imbalanceSide: 'buy' | 'sell' | 'neutral'; pairedShares: number; imbalanceShares: number; indicativePrice: number };
};
export type OrderFlowMicrostructureSnapshot = {
  symbol: string; generatedAt: number; sourceQuality: OrderFlowSourceQuality; sourceSummary: string;
  level2: Level2DepthSnapshot | null;
  providerUpgradePath: { recommendedPrimary: string; fallback: string; requiredEntitlements: string[]; adapterStatus: 'ready-for-keys' | 'estimated-only' };
  canonical?: CanonicalAlcoRefs;
};
export type OrderFlowEvidence = OrderFlowMicrostructureSnapshot;
export const NO_OBSERVED_DEPTH = 'No observed Level 2 depth is connected, so no order-book figures are available.';
const CALCULATION_NOTE = 'Spread is best ask minus best bid. Displayed-book imbalance is (bid size − ask size) / (bid size + ask size) × 100 across displayed levels; it is not an auction imbalance.';

/** Daily bars do not contain a book. Keep an empty state until an observed depth source answers. */
export function buildOrderFlowMicrostructureSnapshot(args: { symbol: string; flow?: MarketFlowSnapshot | null;
  quote?: Quote | null; generatedAt?: number }): OrderFlowMicrostructureSnapshot {
  return { symbol: args.symbol.trim().toUpperCase(), generatedAt: args.generatedAt || Date.now(),
    sourceQuality: 'entitlement-required', sourceSummary: NO_OBSERVED_DEPTH, level2: null,
    providerUpgradePath: { recommendedPrimary: 'Webull OpenAPI Advanced Market Data or an entitled depth source',
      fallback: 'Daily price and volume', requiredEntitlements: ['US stock Level 2/depth'],
      adapterStatus: 'ready-for-keys' } };
}

/** The existing depth source has no auction field contract. A generic depth imbalance
 * is not NOII; remove legacy/synthetic NOII even when the surrounding book is observed. */
export function observedLevel2(snapshot?: Pick<OrderFlowEvidence, 'level2'> | null): Omit<Level2DepthSnapshot, 'noii'> | null {
  const book = snapshot?.level2;
  if (book?.sourceQuality !== 'observed' || book.evidenceBasis !== 'provider-depth/v1' || !book.provider ||
      !Array.isArray(book.levels) || !book.levels.length) return null;
  const levels = book.levels.filter(level => [level.level, level.bidPrice, level.bidSize, level.askPrice, level.askSize].every(Number.isFinite) &&
    level.bidPrice >= 0 && level.bidSize >= 0 && level.askPrice >= 0 && level.askSize >= 0);
  if (!levels.some(level => level.bidPrice > 0 && level.bidSize > 0 || level.askPrice > 0 && level.askSize > 0)) return null;
  const bids = levels.filter(level => level.bidPrice > 0 && level.bidSize > 0), asks = levels.filter(level => level.askPrice > 0 && level.askSize > 0);
  const bestBid = bids.length ? Math.max(...bids.map(level => level.bidPrice)) : null;
  const bestAsk = asks.length ? Math.min(...asks.map(level => level.askPrice)) : null;
  const totalBidSize = bids.reduce((sum, level) => sum + level.bidSize, 0), totalAskSize = asks.reduce((sum, level) => sum + level.askSize, 0);
  const both = bestBid !== null && bestAsk !== null, midpoint = both ? (bestBid + bestAsk) / 2 : null;
  // Explicit fields only: older mixed payloads may contain invented or unlabelled extras.
  return { symbol: book.symbol, generatedAt: book.generatedAt, sourceQuality: book.sourceQuality,
    evidenceBasis: book.evidenceBasis, provider: book.provider, bestBid, bestAsk, midpoint,
    spread: both ? bestAsk - bestBid : null, spreadPct: both && midpoint ? (bestAsk - bestBid) / midpoint * 100 : null,
    totalBidSize, totalAskSize, imbalancePct: both && totalBidSize + totalAskSize ? (totalBidSize - totalAskSize) / (totalBidSize + totalAskSize) * 100 : null,
    caveat: book.caveat?.includes(CALCULATION_NOTE) ? book.caveat : [book.caveat, CALCULATION_NOTE].filter(Boolean).join(' '),
    levels: levels.map(({ level, bidPrice, bidSize, askPrice, askSize }) => ({ level, bidPrice, bidSize, askPrice, askSize })) };
}
export function orderFlowForEvidence(snapshot: OrderFlowMicrostructureSnapshot | OrderFlowEvidence): OrderFlowEvidence {
  const level2 = observedLevel2(snapshot);
  return { symbol: snapshot.symbol, generatedAt: snapshot.generatedAt,
    sourceQuality: level2 ? 'observed' : 'entitlement-required',
    sourceSummary: level2 ? 'Observed order-book depth; calculated book imbalance is not auction imbalance.' : NO_OBSERVED_DEPTH,
    level2, providerUpgradePath: snapshot.providerUpgradePath };
}
export function formatOrderFlowUsd(value?: number) {
  if (value == null || !Number.isFinite(value)) return '—';
  return (value < 0 ? '−' : '') + '$' + Math.abs(value).toFixed(0);
}
export function buildOrderFlowIntelSummary(snapshot?: OrderFlowMicrostructureSnapshot | OrderFlowEvidence, _maxDays = 5) {
  if (!snapshot) return NO_OBSERVED_DEPTH;
  const book = observedLevel2(snapshot);
  if (!book) return NO_OBSERVED_DEPTH;
  const both = book.bestBid !== null && book.bestAsk !== null && book.spreadPct !== null;
  return ['Observed depth: ' + book.symbol + ' (' + book.provider + ')',
    both ? 'Best bid ' + book.bestBid!.toFixed(2) + ', best ask ' + book.bestAsk!.toFixed(2) +
      ', calculated spread ' + book.spreadPct!.toFixed(3) + '%.' : 'Best bid or ask is unavailable.',
    book.imbalancePct === null ? 'Displayed-book imbalance is unavailable.' :
      'Calculated displayed-book size imbalance: ' + book.imbalancePct.toFixed(1) + '%. This is not an auction imbalance.',
    book.caveat].join('\n');
}
