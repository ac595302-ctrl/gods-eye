export const ALCO_MARKET_SCHEMA_VERSION = 'alco-market/v1';

export const ALCO_SOURCE_QUALITIES = [
  'observed',
  'estimated',
  'delayed',
  'fallback',
  'entitlement-required',
] as const;

export type AlcoSourceQuality = typeof ALCO_SOURCE_QUALITIES[number];

export type AlcoAssetClass =
  | 'equity'
  | 'etf'
  | 'fund'
  | 'index'
  | 'option'
  | 'future'
  | 'forex'
  | 'crypto'
  | 'bond'
  | 'commodity'
  | 'other';

export type AlcoListingStatus = 'active' | 'inactive' | 'delisted' | 'unknown';
export type AlcoSensitivity = 'public' | 'internal' | 'confidential' | 'restricted';

export interface InstrumentAlias {
  id: string;
  instrumentId: string;
  alias: string;
  normalizedAlias: string;
  aliasType: 'symbol' | 'prior-symbol' | 'name' | 'provider' | 'other';
  validFrom?: string | null;
  validTo?: string | null;
  createdAt: string;
}

export interface InstrumentIdentity {
  id: string;
  canonicalKey: string;
  symbol: string;
  normalizedSymbol: string;
  exchange: string;
  mic: string;
  assetClass: AlcoAssetClass;
  currency: string;
  name?: string;
  sector?: string;
  industry?: string;
  country?: string;
  identifiers: Record<string, string>;
  aliases: InstrumentAlias[];
  listingStatus: AlcoListingStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderInstrumentMapping {
  id: string;
  provider: string;
  providerSymbol: string;
  providerExchange: string;
  instrumentId: string;
  metadata: Record<string, unknown>;
  validFrom?: string | null;
  validTo?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VersionedObservation<T = unknown> {
  id: string;
  instrumentId: string;
  kind: string;
  observedAt: string;
  receivedAt: string;
  provider: string;
  sourceQuality: AlcoSourceQuality;
  freshnessMs?: number | null;
  modelVersion?: string | null;
  schemaVersion: string;
  contentHash: string;
  idempotencyKey: string;
  provenance: Record<string, unknown>;
  entitlement?: Record<string, unknown> | null;
  license?: Record<string, unknown> | null;
  sensitivity: AlcoSensitivity;
  value: T;
  createdAt: string;
}

export interface AlcoInstrumentState {
  instrumentId: string;
  identity: InstrumentIdentity;
  observations: Record<string, VersionedObservation>;
  stateRevision: number;
  latestPacketIds: string[];
  sourceHealth: AlcoSourceHealthRecord[];
  updatedAt: string;
}

export interface AlcoSourceHealthRecord {
  id: string;
  scopeKey: string;
  provider: string;
  instrumentId?: string | null;
  kind?: string | null;
  status: 'healthy' | 'degraded' | 'stale' | 'unavailable' | 'entitlement-required';
  sourceQuality: AlcoSourceQuality;
  lastAttemptAt?: string | null;
  lastSuccessAt?: string | null;
  staleAfterMs?: number | null;
  latencyMs?: number | null;
  consecutiveFailures: number;
  schemaVersion?: string | null;
  detail: Record<string, unknown>;
  updatedAt: string;
}

export interface AlcoMarketPacket<T = unknown> {
  id: string;
  instrumentId?: string | null;
  kind: string;
  revision: number;
  schemaVersion: string;
  contentHash: string;
  sourceObservationIds: string[];
  sourceQualityBreakdown: Partial<Record<AlcoSourceQuality, number>>;
  provenance: Record<string, unknown>;
  payload: T;
  createdAt: string;
}

export interface AlcoDerivedRecord<T = unknown> {
  id: string;
  instrumentId?: string | null;
  kind: string;
  sourcePacketId?: string | null;
  contextPacketId?: string | null;
  model?: string | null;
  modelVersion?: string | null;
  sourceQualityBreakdown: Partial<Record<AlcoSourceQuality, number>>;
  provenance: Record<string, unknown>;
  value: T;
  createdAt: string;
}

export interface AlcoMemoryOutboxRecord {
  id: string;
  eventKey: string;
  instrumentId?: string | null;
  kind: string;
  title: string;
  summary: string;
  recordRefs: string[];
  payload: Record<string, unknown>;
  status: 'pending' | 'published' | 'failed';
  attempts: number;
  createdAt: string;
  publishedAt?: string | null;
  lastError?: string | null;
}

export interface AlcoObservationCursorPage<T = unknown> {
  observations: VersionedObservation<T>[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface AlcoMarketAggregateRow {
  key: string;
  instrumentCount: number;
  observationCount: number;
  latestObservedAt?: string | null;
  sourceQualityBreakdown: Partial<Record<AlcoSourceQuality, number>>;
}

export interface AlcoMarketAggregateResult {
  groupBy: 'sector' | 'industry' | 'exchange' | 'mic' | 'assetClass' | 'currency' | 'sourceQuality';
  generatedAt: string;
  rows: AlcoMarketAggregateRow[];
}

export interface AlcoObservationInput<T = unknown> {
  id?: string;
  instrumentId: string;
  kind: string;
  observedAt: string;
  receivedAt?: string;
  provider: string;
  sourceQuality: AlcoSourceQuality;
  freshnessMs?: number | null;
  modelVersion?: string | null;
  schemaVersion?: string;
  idempotencyKey?: string;
  provenance?: Record<string, unknown>;
  entitlement?: Record<string, unknown> | null;
  license?: Record<string, unknown> | null;
  sensitivity?: AlcoSensitivity;
  value: T;
}

export interface AlcoInstrumentInput {
  id?: string;
  symbol: string;
  exchange?: string;
  mic: string;
  assetClass: AlcoAssetClass;
  currency: string;
  name?: string;
  sector?: string;
  industry?: string;
  country?: string;
  identifiers?: Record<string, string>;
  aliases?: Array<{ alias: string; aliasType?: InstrumentAlias['aliasType']; validFrom?: string | null; validTo?: string | null }>;
  listingStatus?: AlcoListingStatus;
}
