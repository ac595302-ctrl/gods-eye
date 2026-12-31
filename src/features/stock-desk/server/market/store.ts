import crypto from 'node:crypto';
import { instrumentKey } from '../../shared/instrumentKey';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { smallPageCache } from '../../../../platform/process/server/pageCaches';
import {
  ALCO_MARKET_SCHEMA_VERSION,
  ALCO_SOURCE_QUALITIES,
  type AlcoInstrumentInput,
  type AlcoInstrumentState,
  type AlcoMarketAggregateResult,
  type AlcoMarketPacket,
  type AlcoMemoryOutboxRecord,
  type AlcoObservationCursorPage,
  type AlcoObservationInput,
  type AlcoSensitivity,
  type AlcoSourceHealthRecord,
  type AlcoSourceQuality,
  type InstrumentAlias,
  type InstrumentIdentity,
  type ProviderInstrumentMapping,
  type VersionedObservation,
} from '../../../../types/alcoMarket';
import type { NeuralContextAuditEvent, NeuralContextPacket } from '../../../../types/neuralContext';
import { runAlcoMarketMigrations } from './migrations';
import { godsEyeDataDirectory } from '../../../../server/dataDirectory';

type Sqlite = Database.Database;

export const PROVIDER_PACKET_KIND = 'stock-desk-source-response';

type PacketInput<T> = {
  id?: string;
  instrumentId?: string | null;
  kind: string;
  schemaVersion?: string;
  sourceObservationIds?: string[];
  sourceQualityBreakdown?: Partial<Record<AlcoSourceQuality, number>>;
  provenance?: Record<string, unknown>;
  payload: T;
};

export function claimsProviderReceipt({ id, kind, provenance }: PacketInput<unknown>) {
  return /^alco_source_/i.test(id?.trim() || '') || kind === PROVIDER_PACKET_KIND ||
    provenance?.basis === 'application_provider_response' || provenance?.basis === 'retained_provider_response';
}

const DATA_DIR = godsEyeDataDirectory();
const DEFAULT_DB_PATH = process.env.GODS_EYE_ALCO_MARKET_DB || path.join(DATA_DIR, 'alco-market.sqlite');
const MAX_JSON_CHARS = 8 * 1024 * 1024;
const SIGNIFICANT_OUTBOX_KINDS = new Set([
  'alert',
  'evidence-gap',
  'strategy',
  'backtest',
  'saved-screen',
  'source-health-change',
  'significant-market-change',
  'operator-snapshot',
]);

function nowIso() {
  return new Date().toISOString();
}

function id(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function normalizeSymbol(value: string) {
  return value.trim().toUpperCase().replace(/\s+/g, '');
}

function normalizeToken(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9.^=_-]+/g, '-').replace(/^-+|-+$/g, '');
}

function normalizeMic(value: string) {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized)) throw badRequest('MIC must be a four-character ISO 10383 code.');
  return normalized;
}

function requireText(value: unknown, label: string, max = 240) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw badRequest(`${label} is required.`);
  if (text.length > max) throw badRequest(`${label} exceeds ${max} characters.`);
  return text;
}

function normalizeIso(value: unknown, label: string) {
  const raw = requireText(value, label, 80);
  const timestamp = Date.parse(raw);
  if (!Number.isFinite(timestamp)) throw badRequest(`${label} must be an ISO timestamp.`);
  return new Date(timestamp).toISOString();
}

function json(value: unknown) {
  const serialized = JSON.stringify(value ?? null);
  if (serialized.length > MAX_JSON_CHARS) throw payloadTooLarge(`ALCO market JSON payload exceeds ${MAX_JSON_CHARS} characters.`);
  return serialized;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => [key, stableValue(item)]));
}

function digest(value: unknown) {
  return crypto.createHash('sha256').update(JSON.stringify(stableValue(value) ?? null)).digest('hex');
}

/** Historical market packets predate request-scoped content hashes. Both
 * formats bind the full original, including its receipt timestamps. */
export function providerContentMatches(packet: AlcoMarketPacket, payload: unknown, legacy: boolean) {
  const { instrumentId, kind, schemaVersion, sourceObservationIds } = packet;
  if (kind !== PROVIDER_PACKET_KIND || instrumentId != null || schemaVersion !== ALCO_MARKET_SCHEMA_VERSION ||
    !Array.isArray(sourceObservationIds) || sourceObservationIds.length || Object.keys(packet.sourceQualityBreakdown || {}).length ||
    packet.provenance?.basis !== 'application_provider_response') return false;
  const content = { instrumentId: null, kind, schemaVersion, sourceObservationIds, payload };
  return packet.contentHash === digest(legacy ? content : { ...content, id: packet.id });
}

function routeError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

function badRequest(message: string) {
  return routeError(message, 400);
}

function notFound(message: string) {
  return routeError(message, 404);
}

function conflict(message: string) {
  return routeError(message, 409);
}

function payloadTooLarge(message: string) {
  return routeError(message, 413);
}

function assertSourceQuality(value: unknown): AlcoSourceQuality {
  if (!ALCO_SOURCE_QUALITIES.includes(value as AlcoSourceQuality)) {
    throw badRequest(`sourceQuality must be one of: ${ALCO_SOURCE_QUALITIES.join(', ')}.`);
  }
  return value as AlcoSourceQuality;
}

function assertEnum<T extends string>(value: unknown, label: string, values: readonly T[]): T {
  if (!values.includes(value as T)) throw badRequest(`${label} must be one of: ${values.join(', ')}.`);
  return value as T;
}

function canonicalInstrumentKey(input: Pick<AlcoInstrumentInput, 'symbol' | 'mic' | 'assetClass' | 'currency' | 'identifiers'>) {
  try {
    return instrumentKey({ symbol: input.symbol, mic: normalizeMic(input.mic), assetClass: input.assetClass, currency: input.currency, providerNamespace: input.identifiers?.providerNamespace });
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : 'Invalid instrument identity.');
  }
}

function aliasFromRow(row: any): InstrumentAlias {
  return {
    id: row.id,
    instrumentId: row.instrument_id,
    alias: row.alias,
    normalizedAlias: row.normalized_alias,
    aliasType: row.alias_type,
    validFrom: row.valid_from || null,
    validTo: row.valid_to || null,
    createdAt: row.created_at,
  };
}

function observationFromRow<T = unknown>(row: any): VersionedObservation<T> {
  return {
    id: row.id,
    instrumentId: row.instrument_id,
    kind: row.kind,
    observedAt: row.observed_at,
    receivedAt: row.received_at,
    provider: row.provider,
    sourceQuality: row.source_quality,
    freshnessMs: row.freshness_ms ?? null,
    modelVersion: row.model_version || null,
    schemaVersion: row.schema_version,
    contentHash: row.content_hash,
    idempotencyKey: row.idempotency_key,
    provenance: parseJson(row.provenance_json, {}),
    entitlement: parseJson(row.entitlement_json, null),
    license: parseJson(row.license_json, null),
    sensitivity: row.sensitivity,
    value: parseJson<T>(row.value_json, null as T),
    createdAt: row.created_at,
  };
}

function sourceHealthFromRow(row: any): AlcoSourceHealthRecord {
  return {
    id: row.id,
    scopeKey: row.scope_key,
    provider: row.provider,
    instrumentId: row.instrument_id || null,
    kind: row.kind || null,
    status: row.status,
    sourceQuality: row.source_quality,
    lastAttemptAt: row.last_attempt_at || null,
    lastSuccessAt: row.last_success_at || null,
    staleAfterMs: row.stale_after_ms ?? null,
    latencyMs: row.latency_ms ?? null,
    consecutiveFailures: Number(row.consecutive_failures || 0),
    schemaVersion: row.schema_version || null,
    detail: parseJson(row.detail_json, {}),
    updatedAt: row.updated_at,
  };
}

function packetFromRow<T = unknown>(row: any): AlcoMarketPacket<T> {
  return {
    id: row.id,
    instrumentId: row.instrument_id || null,
    kind: row.kind,
    revision: Number(row.revision),
    schemaVersion: row.schema_version,
    contentHash: row.content_hash,
    sourceObservationIds: parseJson(row.source_observation_ids_json, []),
    sourceQualityBreakdown: parseJson(row.source_quality_breakdown_json, {}),
    provenance: parseJson(row.provenance_json, {}),
    payload: parseJson<T>(row.payload_json, null as T),
    createdAt: row.created_at,
  };
}

function outboxFromRow(row: any): AlcoMemoryOutboxRecord {
  return {
    id: row.id,
    eventKey: row.event_key,
    instrumentId: row.instrument_id || null,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    recordRefs: parseJson(row.record_refs_json, []),
    payload: parseJson(row.payload_json, {}),
    status: row.status,
    attempts: Number(row.attempts || 0),
    createdAt: row.created_at,
    publishedAt: row.published_at || null,
    lastError: row.last_error || null,
  };
}

function encodeCursor(observedAt: string, idValue: string) {
  return Buffer.from(JSON.stringify({ observedAt, id: idValue }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string) {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { observedAt?: unknown; id?: unknown };
    return { observedAt: normalizeIso(parsed.observedAt, 'cursor observedAt'), id: requireText(parsed.id, 'cursor id', 200) };
  } catch (error) {
    if ((error as { statusCode?: number })?.statusCode) throw error;
    throw badRequest('Invalid observation cursor.');
  }
}

export class AlcoMarketStore {
  readonly path: string;
  readonly db: Sqlite;

  constructor(dbPath = DEFAULT_DB_PATH) {
    this.path = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(this.path), { recursive: true, mode: 0o700 });
    this.db = smallPageCache(new Database(this.path), 4);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    runAlcoMarketMigrations(this.db);
  }

  close() {
    if (this.db.open) this.db.close();
  }

  getMarketRevision() {
    return Number((this.db.prepare(`SELECT value FROM alco_market_meta WHERE key = 'market_revision'`).get() as { value?: string } | undefined)?.value || 0);
  }

  private bumpMarketRevision(at = nowIso()) {
    this.db.prepare(`
      INSERT INTO alco_market_meta(key, value, updated_at) VALUES ('market_revision', '1', ?)
      ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(alco_market_meta.value AS INTEGER) + 1 AS TEXT), updated_at = excluded.updated_at
    `).run(at);
    return this.getMarketRevision();
  }

  private instrumentFromRow(row: any): InstrumentIdentity {
    const aliases = (this.db.prepare('SELECT * FROM alco_instrument_aliases WHERE instrument_id = ? ORDER BY created_at, id').all(row.id) as any[]).map(aliasFromRow);
    return {
      id: row.id,
      canonicalKey: row.canonical_key,
      symbol: row.symbol,
      normalizedSymbol: row.normalized_symbol,
      exchange: row.exchange,
      mic: row.mic,
      assetClass: row.asset_class,
      currency: row.currency,
      name: row.name || undefined,
      sector: row.sector || undefined,
      industry: row.industry || undefined,
      country: row.country || undefined,
      identifiers: parseJson(row.identifiers_json, {}),
      aliases,
      listingStatus: row.listing_status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /** A reviewed decision that an unresolved provider instrument is a specific listing
   * (exchange MIC and currency). Two providers' symbols reviewed to one listing then
   * resolve to the same instrument. A name or symbol match never does this by
   * itself, and the decision is recorded and reversible. */
  reviewInstrumentListing(input: { instrumentId: string; mic: string; currency?: string; decision?: 'resolve' | 'reject'; reason: string; actor?: string }) {
    const instrument = this.getInstrument(input.instrumentId);
    if (instrument.mic !== 'XXXX') throw badRequest('This instrument already names its listing; review applies to unresolved provider instruments.');
    const mic = normalizeMic(requireText(input.mic, 'mic', 12));
    if (mic === 'XXXX') throw badRequest('Choose the exact listing MIC.');
    const reason = requireText(input.reason, 'reason', 500);
    const decision = input.decision === 'reject' ? 'reject' as const : 'resolve' as const;
    const at = nowIso();
    const listing = this.upsertInstrument({ symbol: instrument.symbol, mic, assetClass: instrument.assetClass, currency: (input.currency || instrument.currency).toUpperCase(), name: instrument.name || undefined });
    const run = this.db.transaction(() => {
      // One active decision per instrument: a new review supersedes the previous one.
      this.db.prepare(`UPDATE alco_instrument_listing_reviews SET reversed_at = ?, reversed_reason = 'superseded' WHERE instrument_id = ? AND reversed_at IS NULL`).run(at, instrument.id);
      const reviewId = id('alcolr');
      this.db.prepare(`INSERT INTO alco_instrument_listing_reviews(id, instrument_id, listing_instrument_id, decision, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(reviewId, instrument.id, listing.id, decision, reason, String(input.actor || 'operator').slice(0, 120), at);
      this.bumpMarketRevision(at);
      return reviewId;
    });
    return { reviewId: run(), decision, instrument, listing };
  }

  /** The one active listing decision behind a research symbol, for consumers outside Stock
   * Desk (Predictions Bind). Unresolved provider instruments with this symbol are checked;
   * reviewed means every active decision resolves them to the same listing. No decision,
   * a rejection, or two different listings is not reviewed. */
  listingDecisionForSymbol(symbol: string): { status: 'reviewed'; reviewId: string; listingInstrumentId: string; mic: string; currency: string } | { status: 'unreviewed' | 'rejected' | 'ambiguous'; reviewIds: string[] } {
    const normalized = normalizeSymbol(String(symbol || ''));
    const rows = this.db.prepare(`SELECT r.id, r.decision, r.listing_instrument_id FROM alco_instrument_listing_reviews r JOIN alco_instruments i ON i.id = r.instrument_id
      WHERE i.normalized_symbol = ? AND i.mic = 'XXXX' AND r.reversed_at IS NULL ORDER BY r.created_at DESC, r.rowid DESC`).all(normalized) as Array<{ id: string; decision: 'resolve' | 'reject'; listing_instrument_id: string }>;
    if (!rows.length) return { status: 'unreviewed', reviewIds: [] };
    if (rows.some((row) => row.decision === 'reject')) return { status: 'rejected', reviewIds: rows.map((row) => row.id) };
    const listings = new Set(rows.map((row) => row.listing_instrument_id));
    if (listings.size !== 1) return { status: 'ambiguous', reviewIds: rows.map((row) => row.id) };
    const listing = this.getInstrument(rows[0].listing_instrument_id);
    return { status: 'reviewed', reviewId: rows[0].id, listingInstrumentId: listing.id, mic: listing.mic, currency: listing.currency };
  }

  /** The reviewed listing this instrument resolves to, or the instrument itself. */
  resolveInstrument(instrumentId: string) {
    const instrument = this.getInstrument(instrumentId);
    const review = this.db.prepare(`SELECT * FROM alco_instrument_listing_reviews WHERE instrument_id = ? AND reversed_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(instrument.id) as any;
    if (!review || review.decision !== 'resolve') return { instrument, resolved: false as const, reviewId: review?.id || null, decision: review?.decision || null };
    return { instrument: this.getInstrument(review.listing_instrument_id), resolved: true as const, reviewId: review.id as string, decision: 'resolve' as const, from: instrument.id };
  }

  reverseInstrumentListingReview(reviewId: string, reason: string) {
    const review = this.db.prepare('SELECT * FROM alco_instrument_listing_reviews WHERE id = ?').get(requireText(reviewId, 'review id', 200)) as any;
    if (!review) throw notFound('Listing review not found.');
    if (review.reversed_at) throw badRequest('This listing review was already reversed.');
    const at = nowIso();
    this.db.prepare('UPDATE alco_instrument_listing_reviews SET reversed_at = ?, reversed_reason = ? WHERE id = ?').run(at, requireText(reason, 'reason', 500), review.id);
    this.bumpMarketRevision(at);
    return this.resolveInstrument(review.instrument_id);
  }

  listInstrumentListingReviews(instrumentId: string) {
    return (this.db.prepare('SELECT * FROM alco_instrument_listing_reviews WHERE instrument_id = ? ORDER BY created_at, rowid').all(requireText(instrumentId, 'instrument id', 200)) as any[])
      .map(row => ({ id: row.id as string, listingInstrumentId: row.listing_instrument_id as string, decision: row.decision as 'resolve' | 'reject', reason: row.reason as string, actor: row.actor as string, createdAt: row.created_at as string, reversedAt: row.reversed_at as string | null, reversedReason: row.reversed_reason as string | null }));
  }

  getInstrument(instrumentId: string) {
    const row = this.db.prepare('SELECT * FROM alco_instruments WHERE id = ?').get(requireText(instrumentId, 'instrument id', 200));
    if (!row) throw notFound('ALCO instrument not found.');
    return this.instrumentFromRow(row);
  }

  upsertInstrument(input: AlcoInstrumentInput) {
    const symbol = normalizeSymbol(requireText(input.symbol, 'symbol', 40));
    if (!/^[A-Z0-9.^=_-]{1,32}$/.test(symbol)) throw badRequest('Instrument symbol contains unsupported characters.');
    const mic = normalizeMic(input.mic);
    const currency = requireText(input.currency, 'currency', 12).toUpperCase();
    const exchange = String(input.exchange || '').trim().toUpperCase();
    const assetClass = assertEnum(input.assetClass, 'assetClass', ['equity', 'etf', 'fund', 'index', 'option', 'future', 'forex', 'crypto', 'bond', 'commodity', 'other'] as const);
    const requestedListingStatus = input.listingStatus
      ? assertEnum(input.listingStatus, 'listingStatus', ['active', 'inactive', 'delisted', 'unknown'] as const)
      : undefined;
    const canonicalKey = canonicalInstrumentKey({ ...input, assetClass, symbol, mic, currency });
    const existing = this.db.prepare('SELECT * FROM alco_instruments WHERE canonical_key = ?').get(canonicalKey) as any;
    const listingStatus = requestedListingStatus || existing?.listing_status || 'unknown';
    const at = nowIso();
    const instrumentId = existing?.id || input.id || id('alcoi');

    const save = this.db.transaction(() => {
      if (existing) {
        this.db.prepare(`
          UPDATE alco_instruments SET exchange = ?, name = ?, sector = ?, industry = ?, country = ?, identifiers_json = ?, listing_status = ?, updated_at = ?
          WHERE id = ?
        `).run(exchange, input.name?.trim() || null, input.sector?.trim() || null, input.industry?.trim() || null, input.country?.trim() || null,
          json(input.identifiers || parseJson(existing.identifiers_json, {})), listingStatus, at, instrumentId);
      } else {
        this.db.prepare(`
          INSERT INTO alco_instruments(id, canonical_key, symbol, normalized_symbol, exchange, mic, asset_class, currency, name, sector, industry, country, identifiers_json, listing_status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(instrumentId, canonicalKey, symbol, symbol, exchange, mic, assetClass, currency, input.name?.trim() || null,
          input.sector?.trim() || null, input.industry?.trim() || null, input.country?.trim() || null, json(input.identifiers || {}), listingStatus, at, at);
      }
      this.addAliasInternal(instrumentId, { alias: symbol, aliasType: 'symbol' }, at);
      for (const alias of input.aliases || []) this.addAliasInternal(instrumentId, alias, at);
      this.bumpMarketRevision(at);
    });
    save();
    return this.getInstrument(instrumentId);
  }

  private addAliasInternal(instrumentId: string, input: { alias: string; aliasType?: InstrumentAlias['aliasType']; validFrom?: string | null; validTo?: string | null }, at: string) {
    const alias = requireText(input.alias, 'alias', 240);
    const normalizedAlias = normalizeToken(alias);
    if (!normalizedAlias) throw badRequest('Alias must contain searchable characters.');
    const validFrom = input.validFrom ? normalizeIso(input.validFrom, 'alias validFrom') : '';
    const validTo = input.validTo ? normalizeIso(input.validTo, 'alias validTo') : null;
    this.db.prepare(`
      INSERT OR IGNORE INTO alco_instrument_aliases(id, instrument_id, alias, normalized_alias, alias_type, valid_from, valid_to, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id('alcoa'), instrumentId, alias, normalizedAlias, input.aliasType || 'other', validFrom, validTo, at);
  }

  addInstrumentAlias(instrumentId: string, input: { alias: string; aliasType?: InstrumentAlias['aliasType']; validFrom?: string | null; validTo?: string | null }) {
    this.getInstrument(instrumentId);
    const at = nowIso();
    this.addAliasInternal(instrumentId, input, at);
    this.bumpMarketRevision(at);
    const row = this.db.prepare('SELECT * FROM alco_instrument_aliases WHERE instrument_id = ? AND normalized_alias = ? ORDER BY created_at DESC LIMIT 1')
      .get(instrumentId, normalizeToken(input.alias));
    return aliasFromRow(row);
  }

  searchInstruments(input: { query?: string; mic?: string; assetClass?: string; limit?: number; offset?: number } = {}) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (input.query?.trim()) {
      const rawQuery = `%${input.query.trim().toLowerCase()}%`;
      const normalizedQuery = `%${normalizeToken(input.query)}%`;
      clauses.push(`(LOWER(i.symbol) LIKE ? OR LOWER(COALESCE(i.name, '')) LIKE ? OR EXISTS (SELECT 1 FROM alco_instrument_aliases a WHERE a.instrument_id = i.id AND a.normalized_alias LIKE ?))`);
      params.push(rawQuery, rawQuery, normalizedQuery);
    }
    if (input.mic) {
      clauses.push('i.mic = ?');
      params.push(normalizeMic(input.mic));
    }
    if (input.assetClass) {
      clauses.push('i.asset_class = ?');
      params.push(input.assetClass);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(250, Number(input.limit || 50)));
    const offset = Math.max(0, Number(input.offset || 0));
    const rows = this.db.prepare(`SELECT i.* FROM alco_instruments i ${where} ORDER BY i.normalized_symbol, i.mic LIMIT ? OFFSET ?`).all(...params, limit, offset) as any[];
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS count FROM alco_instruments i ${where}`).get(...params) as { count: number }).count);
    return { instruments: rows.map((row) => this.instrumentFromRow(row)), total, limit, offset };
  }

  upsertProviderMapping(input: { provider: string; providerSymbol: string; providerExchange?: string; instrumentId: string; metadata?: Record<string, unknown>; validFrom?: string | null; validTo?: string | null }) {
    this.getInstrument(input.instrumentId);
    const provider = normalizeToken(requireText(input.provider, 'provider', 120));
    const providerSymbol = requireText(input.providerSymbol, 'provider symbol', 120).toUpperCase();
    const providerExchange = String(input.providerExchange || '').trim().toUpperCase();
    const validFrom = input.validFrom ? normalizeIso(input.validFrom, 'mapping validFrom') : '';
    const validTo = input.validTo ? normalizeIso(input.validTo, 'mapping validTo') : null;
    const existing = this.db.prepare(`SELECT * FROM alco_provider_mappings WHERE provider = ? AND provider_symbol = ? AND provider_exchange = ? AND valid_from = ?`)
      .get(provider, providerSymbol, providerExchange, validFrom) as any;
    if (existing && existing.instrument_id !== input.instrumentId) {
      throw conflict(`Provider mapping already belongs to instrument ${existing.instrument_id}.`);
    }
    const at = nowIso();
    const mappingId = existing?.id || id('alcomap');
    this.db.prepare(`
      INSERT INTO alco_provider_mappings(id, provider, provider_symbol, provider_exchange, instrument_id, metadata_json, valid_from, valid_to, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, provider_symbol, provider_exchange, valid_from) DO UPDATE SET metadata_json = excluded.metadata_json, valid_to = excluded.valid_to, updated_at = excluded.updated_at
    `).run(mappingId, provider, providerSymbol, providerExchange, input.instrumentId, json(input.metadata || {}), validFrom, validTo, existing?.created_at || at, at);
    this.bumpMarketRevision(at);
    return this.providerMappingFromRow(this.db.prepare('SELECT * FROM alco_provider_mappings WHERE id = ?').get(mappingId));
  }

  private providerMappingFromRow(row: any): ProviderInstrumentMapping {
    return {
      id: row.id,
      provider: row.provider,
      providerSymbol: row.provider_symbol,
      providerExchange: row.provider_exchange,
      instrumentId: row.instrument_id,
      metadata: parseJson(row.metadata_json, {}),
      validFrom: row.valid_from || null,
      validTo: row.valid_to || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  resolveProviderInstrument(provider: string, providerSymbol: string, providerExchange = '', at = nowIso()) {
    const row = this.db.prepare(`
      SELECT * FROM alco_provider_mappings
      WHERE provider = ? AND provider_symbol = ? AND provider_exchange = ?
        AND (valid_from = '' OR valid_from <= ?) AND (valid_to IS NULL OR valid_to > ?)
      ORDER BY valid_from DESC LIMIT 1
    `).get(normalizeToken(provider), providerSymbol.trim().toUpperCase(), providerExchange.trim().toUpperCase(), at, at);
    return row ? this.providerMappingFromRow(row) : null;
  }

  appendObservation<T = unknown>(input: AlcoObservationInput<T>): { observation: VersionedObservation<T>; created: boolean; marketRevision: number } {
    this.getInstrument(input.instrumentId);
    const kind = normalizeToken(requireText(input.kind, 'observation kind', 120));
    const provider = normalizeToken(requireText(input.provider, 'observation provider', 120));
    const observedAt = normalizeIso(input.observedAt, 'observedAt');
    const receivedAt = input.receivedAt ? normalizeIso(input.receivedAt, 'receivedAt') : nowIso();
    const sourceQuality = assertSourceQuality(input.sourceQuality);
    const schemaVersion = input.schemaVersion?.trim() || ALCO_MARKET_SCHEMA_VERSION;
    const contentHash = digest(input.value);
    const idempotencyKey = input.idempotencyKey?.trim() || digest({ instrumentId: input.instrumentId, kind, provider, observedAt, contentHash, schemaVersion });
    const observationId = input.id || id('alcoobs');
    const createdAt = nowIso();
    let created = false;
    let marketRevision = this.getMarketRevision();

    const save = this.db.transaction(() => {
      const result = this.db.prepare(`
        INSERT OR IGNORE INTO alco_observations(
          id, instrument_id, kind, observed_at, received_at, provider, source_quality, freshness_ms, model_version, schema_version,
          content_hash, idempotency_key, provenance_json, entitlement_json, license_json, sensitivity, value_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(observationId, input.instrumentId, kind, observedAt, receivedAt, provider, sourceQuality, input.freshnessMs ?? null,
        input.modelVersion || null, schemaVersion, contentHash, idempotencyKey, json(input.provenance || {}),
        input.entitlement == null ? null : json(input.entitlement), input.license == null ? null : json(input.license),
        assertEnum(input.sensitivity || 'internal', 'sensitivity', ['public', 'internal', 'confidential', 'restricted'] as const), json(input.value), createdAt);
      created = result.changes === 1;
      if (!created) return;

      const current = this.db.prepare('SELECT * FROM alco_instrument_state WHERE instrument_id = ? AND kind = ?').get(input.instrumentId, kind) as any;
      if (!current || observedAt > current.observed_at || (observedAt === current.observed_at && receivedAt >= (this.getObservation(current.observation_id).receivedAt))) {
        this.db.prepare(`
          INSERT INTO alco_instrument_state(instrument_id, kind, observation_id, revision, observed_at, updated_at)
          VALUES (?, ?, ?, 1, ?, ?)
          ON CONFLICT(instrument_id, kind) DO UPDATE SET observation_id = excluded.observation_id, revision = alco_instrument_state.revision + 1, observed_at = excluded.observed_at, updated_at = excluded.updated_at
        `).run(input.instrumentId, kind, observationId, observedAt, createdAt);
      }
      marketRevision = this.bumpMarketRevision(createdAt);
    });
    save();
    const row = this.db.prepare('SELECT * FROM alco_observations WHERE idempotency_key = ?').get(idempotencyKey);
    return { observation: observationFromRow<T>(row), created, marketRevision };
  }

  appendObservations(inputs: AlcoObservationInput[]) {
    if (!Array.isArray(inputs) || inputs.length === 0) throw badRequest('At least one observation is required.');
    if (inputs.length > 500) throw payloadTooLarge('Observation batches are capped at 500 rows.');
    const append = this.db.transaction((rows: AlcoObservationInput[]) => rows.map((row) => this.appendObservation(row)));
    return append(inputs);
  }

  getObservation<T = unknown>(observationId: string) {
    const row = this.db.prepare('SELECT * FROM alco_observations WHERE id = ?').get(requireText(observationId, 'observation id', 200));
    if (!row) throw notFound('ALCO observation not found.');
    return observationFromRow<T>(row);
  }

  listObservations<T = unknown>(input: {
    instrumentId: string;
    kind?: string;
    provider?: string;
    sourceQuality?: AlcoSourceQuality;
    from?: string;
    to?: string;
    cursor?: string;
    limit?: number;
    maxSensitivity?: AlcoSensitivity;
  }): AlcoObservationCursorPage<T> {
    this.getInstrument(input.instrumentId);
    const clauses = ['instrument_id = ?'];
    const params: unknown[] = [input.instrumentId];
    if (input.kind) { clauses.push('kind = ?'); params.push(normalizeToken(input.kind)); }
    if (input.provider) { clauses.push('provider = ?'); params.push(normalizeToken(input.provider)); }
    if (input.sourceQuality) { clauses.push('source_quality = ?'); params.push(assertSourceQuality(input.sourceQuality)); }
    if (input.from) { clauses.push('observed_at >= ?'); params.push(normalizeIso(input.from, 'from')); }
    if (input.to) { clauses.push('observed_at <= ?'); params.push(normalizeIso(input.to, 'to')); }
    if (input.cursor) {
      const cursor = decodeCursor(input.cursor);
      clauses.push('(observed_at < ? OR (observed_at = ? AND id < ?))');
      params.push(cursor.observedAt, cursor.observedAt, cursor.id);
    }
    const sensitivityRank: Record<AlcoSensitivity, number> = { public: 0, internal: 1, confidential: 2, restricted: 3 };
    const maxSensitivity = input.maxSensitivity || 'restricted';
    const allowed = Object.entries(sensitivityRank).filter(([, rank]) => rank <= sensitivityRank[maxSensitivity]).map(([key]) => key);
    clauses.push(`sensitivity IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
    const limit = Math.max(1, Math.min(500, Number(input.limit || 100)));
    const rows = this.db.prepare(`SELECT * FROM alco_observations WHERE ${clauses.join(' AND ')} ORDER BY observed_at DESC, id DESC LIMIT ?`)
      .all(...params, limit + 1) as any[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).map(observationFromRow<T>);
    const last = page.at(-1);
    return { observations: page, hasMore, nextCursor: hasMore && last ? encodeCursor(last.observedAt, last.id) : null };
  }

  getInstrumentState(instrumentId: string, maxSensitivity: AlcoSensitivity = 'restricted'): AlcoInstrumentState {
    const identity = this.getInstrument(instrumentId);
    assertEnum(maxSensitivity, 'maxSensitivity', ['public', 'internal', 'confidential', 'restricted'] as const);
    const sensitivityRank: Record<AlcoSensitivity, number> = { public: 0, internal: 1, confidential: 2, restricted: 3 };
    const allowed = Object.entries(sensitivityRank).filter(([, rank]) => rank <= sensitivityRank[maxSensitivity]).map(([key]) => key);
    const stateRows = this.db.prepare('SELECT kind, revision, updated_at AS state_updated_at FROM alco_instrument_state WHERE instrument_id = ? ORDER BY kind')
      .all(instrumentId) as Array<{ kind: string; revision: number; state_updated_at: string }>;
    const latestVisible = this.db.prepare(`
      SELECT * FROM alco_observations
      WHERE instrument_id = ? AND kind = ? AND sensitivity IN (${allowed.map(() => '?').join(',')})
      ORDER BY observed_at DESC, received_at DESC, id DESC LIMIT 1
    `);
    const visibleRows = stateRows.flatMap((stateRow) => {
      const observation = latestVisible.get(instrumentId, stateRow.kind, ...allowed) as any;
      return observation ? [{ ...observation, revision: stateRow.revision, state_updated_at: stateRow.state_updated_at }] : [];
    });
    const observations = Object.fromEntries(visibleRows.map((row) => [row.kind, observationFromRow(row)]));
    const packetIds = (this.db.prepare('SELECT id FROM alco_market_packets WHERE instrument_id = ? ORDER BY created_at DESC LIMIT 20').all(instrumentId) as Array<{ id: string }>).map((row) => row.id);
    const sourceHealth = this.listSourceHealth({ instrumentId, limit: 100 }).records;
    return {
      instrumentId,
      identity,
      observations,
      stateRevision: Math.max(0, ...visibleRows.map((row) => Number(row.revision || 0))),
      latestPacketIds: packetIds,
      sourceHealth,
      updatedAt: visibleRows.map((row) => row.state_updated_at).sort().at(-1) || identity.updatedAt,
    };
  }

  createPacket<T = unknown>(input: PacketInput<T>) {
    const kind = normalizeToken(requireText(input.kind, 'packet kind', 120));
    const explicit = input.id == null ? undefined : requireText(input.id, 'packet id', 180);
    const packet = { ...input, id: explicit, kind };
    if (claimsProviderReceipt(packet)) {
      throw badRequest('Only retained Stock Desk reads can create provider receipts.');
    }
    return this.writePacket(packet, false);
  }

  /** Only called by the retained-read owner after deriving the request ID. */
  createProviderPacket(input: Required<Pick<PacketInput<unknown>, 'id' | 'payload' | 'provenance'>>) {
    if (!/^alco_source_[a-f0-9]{64}$/.test(input.id) || input.provenance.basis !== 'application_provider_response') {
      throw badRequest('Invalid provider receipt.');
    }
    return this.writePacket({ id: input.id, kind: PROVIDER_PACKET_KIND, payload: input.payload, provenance: input.provenance }, true);
  }

  private writePacket<T>(input: PacketInput<T>, scoped: boolean): { packet: AlcoMarketPacket<T>; created: boolean } {
    if (input.instrumentId) this.getInstrument(input.instrumentId);
    const kind = normalizeToken(requireText(input.kind, 'packet kind', 120));
    const schemaVersion = input.schemaVersion?.trim() || ALCO_MARKET_SCHEMA_VERSION;
    const sourceObservationIds = [...new Set(input.sourceObservationIds || [])];
    const observations = sourceObservationIds.map((observationId) => this.getObservation(observationId));
    if (input.instrumentId && observations.some((observation) => observation.instrumentId !== input.instrumentId)) {
      throw badRequest('Packet source observations must belong to the packet instrument.');
    }
    const sourceQualityBreakdown = input.sourceQualityBreakdown || observations.reduce<Partial<Record<AlcoSourceQuality, number>>>((result, observation) => {
      result[observation.sourceQuality] = (result[observation.sourceQuality] || 0) + 1;
      return result;
    }, {});
    // Explicit, content-addressed provider reads include the request scope. Identical bytes returned for
    // different periods must never acquire one another's provenance or force a scan over every earlier read.
    const contentHash = digest({ instrumentId: input.instrumentId || null, kind, schemaVersion, sourceObservationIds, payload: input.payload,
      ...(scoped ? {id:input.id} : {}) });
    const existing = scoped ? this.db.prepare('SELECT * FROM alco_market_packets WHERE id=?').get(input.id) as any
      : this.db.prepare(`SELECT * FROM alco_market_packets WHERE ${input.instrumentId ? 'instrument_id = ?' : 'instrument_id IS NULL'} AND kind = ? AND content_hash = ?`)
      .get(...(input.instrumentId ? [input.instrumentId, kind, contentHash] : [kind, contentHash])) as any;
    if (existing) {
      const packet = packetFromRow<T>(existing);
      const matches = scoped
        ? packet.contentHash === contentHash && providerContentMatches(packet, packet.payload, false) &&
          digest(packet.provenance) === digest(input.provenance)
        : !claimsProviderReceipt(packet);
      if (!matches) {
        throw conflict('The packet ID already belongs to a different response.');
      }
      return { packet, created: false };
    }
    const revision = Number((this.db.prepare(`SELECT COALESCE(MAX(revision), 0) AS revision FROM alco_market_packets WHERE ${input.instrumentId ? 'instrument_id = ?' : 'instrument_id IS NULL'} AND kind = ?`)
      .get(...(input.instrumentId ? [input.instrumentId, kind] : [kind])) as { revision: number }).revision) + 1;
    const packetId = input.id || id('alcopkt');
    const at = nowIso();
    this.db.prepare(`
      INSERT INTO alco_market_packets(id, instrument_id, kind, revision, schema_version, content_hash, source_observation_ids_json, source_quality_breakdown_json, provenance_json, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(packetId, input.instrumentId || null, kind, revision, schemaVersion, contentHash, json(sourceObservationIds), json(sourceQualityBreakdown), json(input.provenance || {}), json(input.payload), at);
    this.bumpMarketRevision(at);
    return { packet: this.getPacket<T>(packetId), created: true };
  }

  getPacket<T = unknown>(packetId: string) {
    const row = this.db.prepare('SELECT * FROM alco_market_packets WHERE id = ?').get(requireText(packetId, 'packet id', 200));
    if (!row) throw notFound('ALCO market packet not found.');
    return packetFromRow<T>(row);
  }

  upsertSourceHealth(input: Omit<AlcoSourceHealthRecord, 'id' | 'scopeKey' | 'updatedAt'> & { id?: string; scopeKey?: string }) {
    if (input.instrumentId) this.getInstrument(input.instrumentId);
    const provider = normalizeToken(requireText(input.provider, 'health provider', 120));
    const kind = input.kind ? normalizeToken(input.kind) : null;
    const scopeKey = input.scopeKey?.trim() || [provider, input.instrumentId || '*', kind || '*'].join(':');
    const existing = this.db.prepare('SELECT * FROM alco_source_health WHERE scope_key = ?').get(scopeKey) as any;
    const at = nowIso();
    const status = assertEnum(input.status, 'health status', ['healthy', 'degraded', 'stale', 'unavailable', 'entitlement-required'] as const);
    this.db.prepare(`
      INSERT INTO alco_source_health(id, scope_key, provider, instrument_id, kind, status, source_quality, last_attempt_at, last_success_at, stale_after_ms, latency_ms, consecutive_failures, schema_version, detail_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scope_key) DO UPDATE SET status = excluded.status, source_quality = excluded.source_quality, last_attempt_at = excluded.last_attempt_at,
        last_success_at = excluded.last_success_at, stale_after_ms = excluded.stale_after_ms, latency_ms = excluded.latency_ms,
        consecutive_failures = excluded.consecutive_failures, schema_version = excluded.schema_version, detail_json = excluded.detail_json, updated_at = excluded.updated_at
    `).run(existing?.id || input.id || id('alcohealth'), scopeKey, provider, input.instrumentId || null, kind, status, assertSourceQuality(input.sourceQuality),
      input.lastAttemptAt ? normalizeIso(input.lastAttemptAt, 'lastAttemptAt') : null, input.lastSuccessAt ? normalizeIso(input.lastSuccessAt, 'lastSuccessAt') : null,
      input.staleAfterMs ?? null, input.latencyMs ?? null, Math.max(0, Math.floor(input.consecutiveFailures || 0)), input.schemaVersion || null, json(input.detail || {}), at);
    this.bumpMarketRevision(at);
    return sourceHealthFromRow(this.db.prepare('SELECT * FROM alco_source_health WHERE scope_key = ?').get(scopeKey));
  }

  listSourceHealth(input: { provider?: string; instrumentId?: string; status?: string; limit?: number } = {}) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (input.provider) { clauses.push('provider = ?'); params.push(normalizeToken(input.provider)); }
    if (input.instrumentId) { clauses.push('instrument_id = ?'); params.push(input.instrumentId); }
    if (input.status) { clauses.push('status = ?'); params.push(input.status); }
    const limit = Math.max(1, Math.min(500, Number(input.limit || 100)));
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db.prepare(`SELECT * FROM alco_source_health ${where} ORDER BY updated_at DESC LIMIT ?`).all(...params, limit) as any[];
    return { records: rows.map(sourceHealthFromRow), marketRevision: this.getMarketRevision() };
  }

  aggregate(input: { groupBy?: AlcoMarketAggregateResult['groupBy']; kind?: string; from?: string; to?: string; limit?: number } = {}): AlcoMarketAggregateResult {
    const groupBy = assertEnum(input.groupBy || 'sector', 'groupBy', ['sector', 'industry', 'exchange', 'mic', 'assetClass', 'currency', 'sourceQuality'] as const);
    const columns: Record<Exclude<AlcoMarketAggregateResult['groupBy'], 'sourceQuality'>, string> = {
      sector: 'i.sector', industry: 'i.industry', exchange: 'i.exchange', mic: 'i.mic', assetClass: 'i.asset_class', currency: 'i.currency',
    };
    const groupExpression = groupBy === 'sourceQuality' ? 'o.source_quality' : columns[groupBy];
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (input.kind) { clauses.push('o.kind = ?'); params.push(normalizeToken(input.kind)); }
    if (input.from) { clauses.push('o.observed_at >= ?'); params.push(normalizeIso(input.from, 'from')); }
    if (input.to) { clauses.push('o.observed_at <= ?'); params.push(normalizeIso(input.to, 'to')); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(500, Number(input.limit || 100)));
    const rows = this.db.prepare(`
      SELECT COALESCE(NULLIF(${groupExpression}, ''), 'unknown') AS group_key, o.source_quality,
        COUNT(DISTINCT i.id) AS instrument_count, COUNT(o.id) AS observation_count, MAX(o.observed_at) AS latest_observed_at
      FROM alco_instruments i LEFT JOIN alco_observations o ON o.instrument_id = i.id
      ${where}
      GROUP BY group_key, o.source_quality
      ORDER BY observation_count DESC
    `).all(...params) as any[];
    const grouped = new Map<string, { key: string; instrumentCount: number; observationCount: number; latestObservedAt: string | null; sourceQualityBreakdown: Partial<Record<AlcoSourceQuality, number>> }>();
    for (const row of rows) {
      const current = grouped.get(row.group_key) || { key: row.group_key, instrumentCount: 0, observationCount: 0, latestObservedAt: null, sourceQualityBreakdown: {} };
      current.instrumentCount = Math.max(current.instrumentCount, Number(row.instrument_count || 0));
      current.observationCount += Number(row.observation_count || 0);
      if (row.latest_observed_at && (!current.latestObservedAt || row.latest_observed_at > current.latestObservedAt)) current.latestObservedAt = row.latest_observed_at;
      if (row.source_quality) current.sourceQualityBreakdown[row.source_quality as AlcoSourceQuality] = Number(row.observation_count || 0);
      grouped.set(row.group_key, current);
    }
    return { groupBy, generatedAt: nowIso(), rows: [...grouped.values()].slice(0, limit) };
  }

  enqueueMemoryReference(input: { eventKey: string; instrumentId?: string | null; kind: string; title: string; summary: string; recordRefs: string[]; payload?: Record<string, unknown> }) {
    const kind = normalizeToken(requireText(input.kind, 'outbox kind', 120));
    if (!SIGNIFICANT_OUTBOX_KINDS.has(kind)) throw badRequest(`Raw/high-volume kind "${kind}" is not eligible for the Unified Memory outbox.`);
    if (input.instrumentId) this.getInstrument(input.instrumentId);
    const eventKey = requireText(input.eventKey, 'event key', 300);
    const at = nowIso();
    this.db.prepare(`
      INSERT OR IGNORE INTO alco_memory_outbox(id, event_key, instrument_id, kind, title, summary, record_refs_json, payload_json, status, attempts, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)
    `).run(id('alcoout'), eventKey, input.instrumentId || null, kind, requireText(input.title, 'outbox title', 300), requireText(input.summary, 'outbox summary', 4000),
      json([...new Set(input.recordRefs)]), json(input.payload || {}), at);
    return outboxFromRow(this.db.prepare('SELECT * FROM alco_memory_outbox WHERE event_key = ?').get(eventKey));
  }

  listMemoryOutbox(input: { status?: AlcoMemoryOutboxRecord['status']; limit?: number } = {}) {
    const limit = Math.max(1, Math.min(250, Number(input.limit || 50)));
    const rows = input.status
      ? this.db.prepare('SELECT * FROM alco_memory_outbox WHERE status = ? ORDER BY created_at LIMIT ?').all(input.status, limit)
      : this.db.prepare('SELECT * FROM alco_memory_outbox ORDER BY created_at LIMIT ?').all(limit);
    return (rows as any[]).map(outboxFromRow);
  }

  markMemoryOutbox(idValue: string, input: { status: AlcoMemoryOutboxRecord['status']; error?: string | null }) {
    const status = assertEnum(input.status, 'outbox status', ['pending', 'published', 'failed'] as const);
    const result = this.db.prepare(`
      UPDATE alco_memory_outbox SET status = ?, attempts = attempts + 1, published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END, last_error = ? WHERE id = ?
    `).run(status, status, nowIso(), input.error || null, requireText(idValue, 'outbox id', 200));
    if (!result.changes) throw notFound('ALCO outbox record not found.');
    return outboxFromRow(this.db.prepare('SELECT * FROM alco_memory_outbox WHERE id = ?').get(idValue));
  }

  saveNeuralContextPacket(packet: NeuralContextPacket, authorizationId: string) {
    this.db.prepare(`
      INSERT OR IGNORE INTO neural_context_packets(id, workspace_id, view, authorization_id, graph_revision, market_revision, digest, packet_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(packet.id, packet.workspaceId, packet.view, authorizationId, packet.graphRevision, packet.marketRevision, packet.digest, json(packet), packet.createdAt);
    return this.getNeuralContextPacket(packet.id);
  }

  getNeuralContextPacket(packetId: string): NeuralContextPacket {
    const row = this.db.prepare('SELECT packet_json FROM neural_context_packets WHERE id = ?').get(requireText(packetId, 'context packet id', 200)) as { packet_json?: string } | undefined;
    if (!row) throw notFound('Neural Context packet not found.');
    return parseJson<NeuralContextPacket>(row.packet_json, null as never);
  }

  recordNeuralContextAudit(event: NeuralContextAuditEvent) {
    this.db.prepare(`
      INSERT INTO neural_context_audit(id, authorization_id, actor_id, workspace_id, session_id, operation, request_digest, packet_id, status, reason, metrics_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(event.id, event.authorizationId, event.actorId, event.workspaceId, event.sessionId, event.operation, event.requestDigest,
      event.packetId || null, event.status, event.reason || null, json(event.metrics), event.createdAt);
    return event;
  }

  listNeuralContextAudit(input: { workspaceId?: string; limit?: number } = {}) {
    const limit = Math.max(1, Math.min(500, Number(input.limit || 100)));
    const rows = input.workspaceId
      ? this.db.prepare('SELECT * FROM neural_context_audit WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(input.workspaceId, limit)
      : this.db.prepare('SELECT * FROM neural_context_audit ORDER BY created_at DESC LIMIT ?').all(limit);
    return (rows as any[]).map((row): NeuralContextAuditEvent => ({
      id: row.id,
      authorizationId: row.authorization_id,
      actorId: row.actor_id,
      workspaceId: row.workspace_id,
      sessionId: row.session_id,
      operation: row.operation,
      requestDigest: row.request_digest,
      packetId: row.packet_id || null,
      status: row.status,
      reason: row.reason || null,
      metrics: parseJson(row.metrics_json, {}),
      createdAt: row.created_at,
    }));
  }

  getStatus() {
    return {
      ok: true,
      schemaVersion: ALCO_MARKET_SCHEMA_VERSION,
      databasePath: this.path,
      marketRevision: this.getMarketRevision(),
      instruments: Number((this.db.prepare('SELECT COUNT(*) AS count FROM alco_instruments').get() as { count: number }).count),
      observations: Number((this.db.prepare('SELECT COUNT(*) AS count FROM alco_observations').get() as { count: number }).count),
      packets: Number((this.db.prepare('SELECT COUNT(*) AS count FROM alco_market_packets').get() as { count: number }).count),
      pendingMemoryReferences: Number((this.db.prepare(`SELECT COUNT(*) AS count FROM alco_memory_outbox WHERE status = 'pending'`).get() as { count: number }).count),
    };
  }
}

let singleton: AlcoMarketStore | null = null;

export function getAlcoMarketStore() {
  if (!singleton) singleton = new AlcoMarketStore();
  return singleton;
}
