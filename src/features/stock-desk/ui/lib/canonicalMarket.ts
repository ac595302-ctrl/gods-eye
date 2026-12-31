import { noJson } from '../../../../shared/noJson';
import type {
  AlcoAssetClass,
  AlcoInstrumentInput,
  AlcoMarketPacket,
  AlcoObservationInput,
  AlcoSourceQuality,
  InstrumentIdentity,
  VersionedObservation,
} from '../../../../types/alcoMarket';
import type { NeuralContextPacket, NeuralContextRequest } from '../../../../types/neuralContext';

const API_ROOT = '/api';
const DEFAULT_TIMEOUT_MS = 3_500;
const WORKSPACE_ID = 'local-workspace';

export const CANONICAL_QUALITY_CAVEATS: Record<AlcoSourceQuality, string> = {
  observed: 'Directly observed from the named source; freshness and entitlement still apply.',
  estimated: 'Estimated by ALCO from observed inputs; this is not an exchange-reported value.',
  delayed: 'Observed from a delayed or publication-lagged source; do not treat as a live quote.',
  fallback: 'Fallback or degraded-path data; verify against a primary source before acting.',
  'entitlement-required': 'Live values are unavailable without the stated paid data entitlement.',
};

export type CanonicalAlcoRefs = {
  instrumentId?: string;
  observationIds: string[];
  createdObservationIds: string[];
  reusedObservationIds: string[];
  marketPacketId?: string;
  marketPacketRevision?: number;
  marketPacketCreated?: boolean;
  marketRevision?: number;
  contextPacketId?: string;
  contextGraphRevision?: number;
  qualityBreakdown: Partial<Record<AlcoSourceQuality, number>>;
  warnings: string[];
};

export type CanonicalObservationPlan = {
  symbol: string;
  exchange?: string;
  mic?: string;
  assetClass?: AlcoAssetClass;
  currency?: string;
  name?: string;
  sector?: string;
  industry?: string;
  country?: string;
  kind: string;
  observedAt?: string | number;
  provider: string;
  sourceQuality: AlcoSourceQuality | string;
  value: unknown;
  caveat?: string;
  freshnessMs?: number | null;
  modelVersion?: string | null;
  provenance?: Record<string, unknown>;
  entitlement?: Record<string, unknown> | null;
  license?: Record<string, unknown> | null;
};

export type CanonicalPacketPlan = {
  kind: string;
  symbol?: string;
  instrument?: Partial<AlcoInstrumentInput>;
  observations?: CanonicalObservationPlan[];
  sourceObservationIds?: string[];
  sourceQualityBreakdown?: Partial<Record<AlcoSourceQuality, number>>;
  payload: unknown;
  provenance?: Record<string, unknown>;
  requestContext?: boolean;
  contextQuery?: string;
};

function toIso(value?: string | number) {
  if (typeof value === 'number') {
    const millis = value < 10_000_000_000 ? value * 1_000 : value;
    return new Date(millis).toISOString();
  }
  if (value) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.valueOf())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

function canonicalSymbol(symbol: string) {
  return symbol.trim().toUpperCase().replace(/[^A-Z0-9.^=_-]/g, '').slice(0, 32);
}

export function inferAlcoMic(exchange?: string, symbol?: string) {
  const normalized = String(exchange || '').trim().toUpperCase();
  const exact: Record<string, string> = {
    NASDAQ: 'XNAS', NMS: 'XNAS', NGM: 'XNAS', NCM: 'XNAS',
    NYSE: 'XNYS', NYQ: 'XNYS',
    ARCA: 'ARCX', PCX: 'ARCX',
    AMEX: 'XASE', ASE: 'XASE',
    CBOE: 'XCBO', BATS: 'BATS',
    CME: 'XCME', CBOT: 'XCBT', COMEX: 'XCEC', NYMEX: 'XNYM',
    LSE: 'XLON', TSX: 'XTSE',
  };
  if (exact[normalized]) return exact[normalized];
  if (String(symbol || '').startsWith('^')) return 'XXXX';
  return 'XXXX'; // An arbitrary four-letter exchange label is not an asserted MIC.
}

export function normalizeAlcoSourceQuality(value: unknown): AlcoSourceQuality {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'observed' || normalized === 'estimated' || normalized === 'delayed'
    || normalized === 'fallback' || normalized === 'entitlement-required') return normalized;
  if (normalized.includes('entitlement') || normalized.includes('paid') || normalized.includes('key-required')) return 'entitlement-required';
  if (normalized.includes('delay') || normalized === 'partial' || normalized === 'ready') return 'delayed';
  if (normalized.includes('estimate') || normalized.includes('model')) return 'estimated';
  if (normalized.includes('live') || normalized.includes('public') || normalized.includes('observ')) return 'observed';
  return 'fallback';
}

export function canonicalSourceDisclosure(quality: AlcoSourceQuality, caveat?: string) {
  return `${quality.toUpperCase()}: ${caveat?.trim() || CANONICAL_QUALITY_CAVEATS[quality]}`;
}

function inferAssetClass(symbol: string, requested?: AlcoAssetClass): AlcoAssetClass {
  if (requested) return requested;
  if (symbol.startsWith('^')) return 'index';
  if (symbol.includes('=F')) return 'future';
  if (symbol.endsWith('-USD')) return 'crypto';
  return 'equity';
}

async function requestJson<T>(path: string, init?: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const callerSignal = init?.signal || undefined;
  callerSignal?.throwIfAborted();
  const controller = new AbortController();
  const abortForCaller = () => controller.abort(callerSignal?.reason);
  callerSignal?.addEventListener('abort', abortForCaller, { once: true });
  const timer = globalThis.setTimeout(() => {
    controller.abort(new DOMException(`Canonical ALCO request exceeded ${timeoutMs}ms.`, 'TimeoutError'));
  }, timeoutMs);
  try {
    const response = await fetch(`${API_ROOT}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
      signal: controller.signal,
    });
    const body = await response.json().catch(noJson);
    if (!response.ok) throw new Error(String((body as { error?: unknown })?.error || `HTTP ${response.status}`));
    return body as T;
  } finally {
    globalThis.clearTimeout(timer);
    callerSignal?.removeEventListener('abort', abortForCaller);
  }
}

export async function ensureCanonicalInstrument(input: Partial<AlcoInstrumentInput> & { symbol: string; provider?:string }, signal?: AbortSignal): Promise<InstrumentIdentity> {
  const symbol = canonicalSymbol(input.symbol);
  if (!symbol) throw new Error('A valid instrument symbol is required.');
  const mic = input.mic || inferAlcoMic(input.exchange, symbol);
  const assetClass = inferAssetClass(symbol, input.assetClass);
  const currency = String(input.currency || 'USD').toUpperCase();
  const result = await requestJson<{ instrument: InstrumentIdentity }>('/alco/market/instruments', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      symbol,
      exchange: input.exchange || '',
      mic,
      assetClass,
      currency,
      name: input.name,
      sector: input.sector,
      industry: input.industry,
      country: input.country,
      identifiers: { ...input.identifiers, ...(mic==='XXXX'?{providerNamespace:input.identifiers?.providerNamespace||input.provider||'application:stock-desk',listingIdentity:'unresolved'}:{}) },
      listingStatus: input.listingStatus || 'unknown',
      aliases: input.aliases || [],
    } satisfies AlcoInstrumentInput),
  });
  return result.instrument;
}

function qualityBreakdown(observations: VersionedObservation[]) {
  return observations.reduce<Partial<Record<AlcoSourceQuality, number>>>((result, observation) => {
    result[observation.sourceQuality] = (result[observation.sourceQuality] || 0) + 1;
    return result;
  }, {});
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
) {
  const results = new Array<R>(items.length);
  let cursor = 0;
  let failed = false;
  let firstError: unknown;
  const run = async () => {
    while (cursor < items.length && !failed) {
      try {
        signal?.throwIfAborted();
      } catch (error) {
        if (!failed) firstError = error;
        failed = true;
        break;
      }
      const index = cursor++;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        if (!failed) firstError = error;
        failed = true;
        break;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  if (failed) throw firstError;
  return results;
}

export function buildAlcoNeuralContextRequest(args: {
  instrumentIds?: string[];
  packetIds?: string[];
  query?: string;
  tokenBudget?: number;
}): NeuralContextRequest {
  return {
    workspaceId: WORKSPACE_ID,
    view: 'knowledge',
    selection: {
      featureIds: ['alco-market'],
      instrumentIds: [...new Set(args.instrumentIds || [])],
      packetIds: [...new Set(args.packetIds || [])],
    },
    query: args.query,
    expansion: { depth: 1, maxNodes: 80, maxEdges: 160 },
    includeEvidence: true,
    includeRawSamples: false,
    includeVisualState: false,
    tokenBudget: Math.max(1_000, Math.min(8_000, args.tokenBudget || 4_000)),
  };
}

export async function queryAlcoNeuralContext(args: {
  instrumentIds?: string[];
  packetIds?: string[];
  query?: string;
  signal?: AbortSignal;
}): Promise<NeuralContextPacket> {
  const result = await requestJson<{ packet: NeuralContextPacket }>('/neural-context/alco-market', {
    method: 'POST',
    signal: args.signal,
    body: JSON.stringify(buildAlcoNeuralContextRequest(args)),
  }, 5_000);
  return result.packet;
}

/**
 * Best-effort bridge into the durable market blackboard. A canonical outage is reported
 * in `warnings` and never prevents the existing ALCO feature from returning its legacy data.
 */
export async function syncCanonicalAlcoPacket(plan: CanonicalPacketPlan, options: { signal?: AbortSignal } = {}): Promise<CanonicalAlcoRefs> {
  const { signal } = options;
  signal?.throwIfAborted();
  const refs: CanonicalAlcoRefs = {
    observationIds: [],
    createdObservationIds: [],
    reusedObservationIds: [],
    qualityBreakdown: {},
    warnings: [],
  };
  try {
    const first = plan.observations?.[0];
    const symbol = canonicalSymbol(plan.symbol || first?.symbol || plan.instrument?.symbol || '');
    const instrument = symbol
      ? await ensureCanonicalInstrument({ ...plan.instrument, ...first, symbol }, signal)
      : undefined;
    const plannedObservations = plan.observations || [];
    const instrumentRequests = new Map<string, Promise<InstrumentIdentity>>();
    const prepared = await mapWithConcurrency(plannedObservations, 6, async (item) => {
      const itemSymbol = canonicalSymbol(item.symbol);
      let itemInstrument: InstrumentIdentity;
      if (instrument && itemSymbol === instrument.normalizedSymbol) {
        itemInstrument = instrument;
      } else {
        const key = `${item.provider}:${itemSymbol}:${item.mic || inferAlcoMic(item.exchange, itemSymbol)}:${item.assetClass || inferAssetClass(itemSymbol)}:${String(item.currency || 'USD').toUpperCase()}`;
        let request = instrumentRequests.get(key);
        if (!request) {
          request = ensureCanonicalInstrument(item, signal);
          instrumentRequests.set(key, request);
        }
        itemInstrument = await request;
      }
      const quality = normalizeAlcoSourceQuality(item.sourceQuality);
      const observedAt = toIso(item.observedAt);
      const input: AlcoObservationInput = {
        instrumentId: itemInstrument.id,
        kind: item.kind,
        observedAt,
        provider: item.provider,
        sourceQuality: quality,
        freshnessMs: item.freshnessMs,
        modelVersion: item.modelVersion,
        provenance: {
          featureId: 'alco-market',
          sourceDisclosure: canonicalSourceDisclosure(quality, item.caveat),
          caveat: item.caveat || CANONICAL_QUALITY_CAVEATS[quality],
          ...item.provenance,
        },
        entitlement: item.entitlement,
        license: item.license,
        sensitivity: 'internal',
        value: item.value,
      };
      return { item, itemInstrument, input, quality };
    }, signal);

    const observationResults = prepared.length > 1
      ? (await requestJson<{
          results: Array<{ observation: VersionedObservation; created: boolean; marketRevision: number }>;
        }>('/alco/market/observations/batch', {
          method: 'POST',
          signal,
          body: JSON.stringify({ observations: prepared.map(({ input }) => input) }),
        })).results
      : prepared.length === 1
        ? [await requestJson<{ observation: VersionedObservation; created: boolean; marketRevision: number }>('/alco/market/observations', {
            method: 'POST',
            signal,
            body: JSON.stringify(prepared[0].input),
          })]
        : [];

    const observations: VersionedObservation[] = [];
    observationResults.forEach((response) => {
      observations.push(response.observation);
      (response.created ? refs.createdObservationIds : refs.reusedObservationIds).push(response.observation.id);
      refs.marketRevision = Math.max(refs.marketRevision || 0, response.marketRevision || 0);
    });

    await mapWithConcurrency(prepared, 6, async ({ item, itemInstrument, quality }) => {
      const isUnavailable = quality === 'entitlement-required' || quality === 'fallback';
      await requestJson('/alco/market/source-health', {
        method: 'POST',
        signal,
        body: JSON.stringify({
          provider: item.provider,
          instrumentId: itemInstrument.id,
          kind: item.kind,
          status: quality === 'entitlement-required' ? 'entitlement-required' : isUnavailable ? 'degraded' : item.provenance?.stale===true ? 'stale' : 'healthy',
          sourceQuality: quality,
          lastAttemptAt: new Date().toISOString(),
          lastSuccessAt: isUnavailable ? null : new Date().toISOString(),
          staleAfterMs: item.freshnessMs ?? null,
          latencyMs: null,
          consecutiveFailures: isUnavailable ? 1 : 0,
          schemaVersion: 'alco-market/v1',
          detail: { caveat: item.caveat || CANONICAL_QUALITY_CAVEATS[quality], featureId: 'alco-market' },
        }),
      }).catch((error) => {
        if (signal?.aborted) throw signal.reason;
        refs.warnings.push(`Source-health write failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }, signal);

    const instrumentIds = [...new Set([
      ...(instrument ? [instrument.id] : []),
      ...prepared.map(({ itemInstrument }) => itemInstrument.id),
    ])];
    const packetInstrumentId = instrumentIds.length === 1 ? instrumentIds[0] : null;
    refs.instrumentId = packetInstrumentId || undefined;

    refs.observationIds = [...new Set([
      ...observations.map((observation) => observation.id),
      ...(plan.sourceObservationIds || []),
    ])];
    refs.qualityBreakdown = plan.sourceQualityBreakdown || qualityBreakdown(observations);
    const packetResult = await requestJson<{ packet: AlcoMarketPacket; created: boolean }>('/alco/market/packets', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        // A packet may be attached to one instrument only when all of its evidence
        // belongs to that instrument. Multi-symbol sweeps are workspace-scoped.
        instrumentId: packetInstrumentId,
        kind: plan.kind,
        sourceObservationIds: refs.observationIds,
        sourceQualityBreakdown: refs.qualityBreakdown,
        provenance: {
          featureId: 'alco-market',
          compatibility: 'legacy-alco-adapter',
          sourceDisclosures: observations.map((observation) => canonicalSourceDisclosure(observation.sourceQuality)),
          ...plan.provenance,
        },
        payload: plan.payload,
      }),
    });
    refs.marketPacketId = packetResult.packet.id;
    refs.marketPacketRevision = packetResult.packet.revision;
    refs.marketPacketCreated = packetResult.created;

    if (plan.requestContext !== false) {
      const context = await queryAlcoNeuralContext({
        instrumentIds,
        packetIds: [packetResult.packet.id],
        query: plan.contextQuery,
        signal,
      });
      refs.contextPacketId = context.id;
      refs.contextGraphRevision = context.graphRevision;
      refs.marketRevision = Math.max(refs.marketRevision || 0, context.marketRevision || 0);
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    refs.warnings.push(`Canonical ALCO sync unavailable; legacy result retained: ${error instanceof Error ? error.message : String(error)}`);
  }
  return refs;
}
