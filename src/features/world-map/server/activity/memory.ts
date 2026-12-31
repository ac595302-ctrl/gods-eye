import { createHash } from 'node:crypto';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryReadService } from '../../../../platform/memory/server/worldMemoryReadService';
import type { MemoryRecord } from '../../../../platform/memory/server/recordDetail';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { sourcePolicyExpiry } from '../../../../platform/memory/adapter/sourcePolicy';
import type { WorldMemoryObject, WorldMemoryPolicyEnvelope } from '../../../../types/worldMemory';
import { isNoticeLayer, NOTICE_FRESH_MS } from '../../contracts/restrictions';
import { mapActivityRecord, type ActivityKind, type MapActivityRecord, type MapActivityReceipt } from '../../contracts/worldActivity';
import { datasetRevisionKey } from '../worldBankMemory';
import type { ActivityCapture } from './providers';

const pack = promisify(gzip);
export const ACTIVITY_CONTRACT = 'gods-eye.world-activity/v1';
const NORMAL = 'large-world-activity-v1', ORIGINAL = 'large-world-activity-original-v1';
const identity = (kind: ActivityKind) => 'world-map-activity-' + kind;
const mobile = (kind: ActivityKind) => kind === 'baltic' || kind === 'air';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
type Reads = Pick<WorldMemoryReadService, 'catalog' | 'record'>;
type Store = Pick<IntelRuntimeStore, 'getWorldMemoryObject' | 'ingestWorldMemoryEnvelopeV2'
  | 'commitWorldMemoryPromotionBatch' | 'retainLargeMemoryPayload' | 'memoryPayloadBytes'>;

function outline({ snapshot }: MapActivityRecord) {
  switch (snapshot.kind) {
    case 'air': case 'baltic': {
      const groups = new Map<string, number>();
      for (const { group } of snapshot.data.rows) groups.set(group, 1 + (groups.get(group) || 0));
      return [snapshot.data.rows.length + ' transmitters with positions at ' + snapshot.data.updated,
        ...Array.from(groups, ([label, count]) => label + ': ' + count)].join(' · ');
    }
    case 'airRestrictions': case 'seaRestrictions': {
      const rows = snapshot.data.rows;
      // The full source, scopes and geometry are retained in the canonical payload.
      // Keep the compact catalog projection searchable without expanding the raw bulletin.
      const index = rows.map(row => [row.id, row.area, row.wholeFir, row.title].filter(Boolean).join(' · '));
      return [rows.length + ' notices in the source reading. Coverage is partial. Check time and applicability.',
        ...index].join('\n').slice(0, 3700);
    }
    case 'passages': return snapshot.data.map(p => p.name + ' · ' + p.flows[5] + ' million barrels per day, first half of 2025').join('\n');
    case 'europe': return snapshot.data.ports.map(p => {
      const period = p.periods.find(q => q.quarter === p.latestQuarter);
      return p.name + (period ? ' · ' + period.quarter + ' · ' + (period.arrivals.value == null ? 'calls unavailable' : period.arrivals.value + ' calls') : ' · quarter unavailable');
    }).join('\n');
    case 'singapore': {
      const { total, breakdown } = snapshot.data;
      const period = total.periods.find(p => p.month === total.latestMonth);
      return 'Singapore · ' + (period ? period.month + ' · ' + (period.arrivals.value == null ? 'arrivals unavailable' : period.arrivals.value + ' arrivals') +
        (period.preliminary ? ' (preliminary)' : '') : 'total unavailable') + ' · by vessel type ' + (breakdown.latestMonth || 'unavailable');
    }
  }
}

export class ActivityWithheld extends Error {
  constructor() { super('This observation is no longer available in Unified Memory.'); }
}

// A transport hit never grants access. Require the promoted object, its exact public source
// and the server's still-valid application grant even to include a historic sample in a trend.
function admissible(read: MemoryRecord | null, kind: ActivityKind, id: string, sourceId: string, now: number) {
  const source = read?.selectedSourceRecord, object = read?.object, version = object?.metadata?.versionId;
  const dataset = identity(kind);
  if (!source || !object || typeof version !== 'string' || !/^[0-9a-f]{64}$/.test(version) ||
      source.id !== sourceId || read?.selectedSource !== sourceId || read.sourceHasMore ||
      read.sources.length !== 1 || read.sources[0]?.source?.id !== sourceId || source.deletedAt ||
      source.sourceApp !== 'world-map' || source.sourceKind !== 'dataset_import' || source.datasetId !== dataset ||
      source.quarantineStatus !== 'clear' || source.sensitivity !== 'public' ||
      source.metadata?.recordContract !== ACTIVITY_CONTRACT || source.metadata.versionId !== version ||
      source.metadata.activityKind !== kind || source.metadata.privateTurn === true ||
      !['unreviewed', 'verified'].includes(object.reviewStatus) || object.deletedAt || object.quarantineStatus !== 'clear' ||
      object.id !== id || object.datasetId !== dataset || object.sensitivity !== 'public' ||
      object.kind !== 'dataset' || object.subtype !== 'dataset_revision' || object.metadata.recordContract !== ACTIVITY_CONTRACT ||
      object.metadata.sourceApp !== 'world-map' || object.metadata.activityKind !== kind || object.metadata.originSourceId !== sourceId ||
      object.metadata.payloadNamespace !== NORMAL || object.canonicalKey !== datasetRevisionKey(dataset, version) ||
      canonicalObjectId(object.canonicalKey) !== id) return null;
  const policy = source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope | undefined;
  if (!policy || policy.version !== 1 || policy.approvedBy !== 'server_policy_v1' || policy.sensitivity !== 'public' ||
      !Array.isArray(policy.allowedApplications) || !policy.allowedApplications.includes('world-map') ||
      !Number.isFinite(Date.parse(policy.approvedAt)) || !['30_days', '1_year', 'indefinite'].includes(policy.retention) ||
      policy.expiresAt != null && !Number.isFinite(Date.parse(policy.expiresAt))) return null;
  const expiresAt = sourcePolicyExpiry(policy);
  if (expiresAt && Date.parse(expiresAt) <= now) return null;
  return { version, expiresAt, object, source };
}

async function exact(reads: Reads, kind: ActivityKind, id: string, sourceId: string, now: number, signal: AbortSignal,
  stale: boolean): Promise<MapActivityReceipt | null> {
  signal.throwIfAborted();
  const read = await reads.record({ id, sourceId, payloadNamespace: NORMAL }, signal);
  signal.throwIfAborted();
  const checked = admissible(read, kind, id, sourceId, now);
  if (!checked || !read?.sourceDataAvailable) return null;
  const parsed = mapActivityRecord.safeParse(read.sourceData);
  if (!parsed.success || parsed.data.digest !== checked.version || parsed.data.snapshot.kind !== kind ||
      parsed.data.readAt !== checked.source.metadata.readAt || sha256(JSON.stringify(parsed.data)) !== checked.source.metadata.recordDigest)
    return null;
  const data = parsed.data, snapshot = data.snapshot;
  const live = snapshot.kind === 'air' || snapshot.kind === 'baltic';
  const notices = snapshot.kind === 'airRestrictions' || snapshot.kind === 'seaRestrictions';
  const age = now - Date.parse(data.readAt);
  const old = stale || (notices && (snapshot.data.stale || age < -60_000 || age >= NOTICE_FRESH_MS)) || (live && now - Date.parse(snapshot.data.updated) > 15 * 60_000) ||
    (!live && kind !== 'passages' && now - Date.parse(data.readAt) > 7 * 86_400_000);
  return { ...data, objectId: id, sourceId, versionId: checked.version, history: [],
    ...(checked.expiresAt ? { expiresAt: checked.expiresAt } : {}),
    state: kind === 'passages' ? 'historical' : old ? 'saved' : 'current',
    ...(old && kind !== 'passages' ? { note: 'Showing an earlier observation from Unified Memory.' } : {}) };
}

function sample(object: WorldMemoryObject) {
  const { summaryAt, observationCount } = object.metadata;
  return typeof summaryAt === 'string' && Number.isFinite(Date.parse(summaryAt)) &&
    typeof observationCount === 'number' && Number.isInteger(observationCount) && observationCount > 0
    ? { at: summaryAt, count: observationCount } : null;
}

async function revisions(reads: Reads, kind: ActivityKind, signal: AbortSignal) {
  const result = await reads.catalog({ datasetId: identity(kind), subtypes: ['dataset_revision'], policyProfile: 'operator-catalog',
    includeTotal: false, includeRelations: false, limit: mobile(kind) ? 24 : 4 }, signal);
  signal.throwIfAborted();
  return result.objects.filter(o => o.metadata?.recordContract === ACTIVITY_CONTRACT && o.metadata.activityKind === kind)
    .sort((a, b) => String(b.metadata.readAt).localeCompare(String(a.metadata.readAt)));
}

// Irregular observations are not candles. At most one real point per four-hour bin,
// never a backfill, and every selected parent gets its own fresh policy check.
async function withHistory(reads: Reads, receipt: MapActivityReceipt, candidates: WorldMemoryObject[],
  now: number, signal: AbortSignal) {
  const snapshot = receipt.snapshot;
  if (snapshot.kind !== 'air' && snapshot.kind !== 'baltic') return receipt;
  const at = snapshot.data.updated, bins = new Set<number>();
  const points = [{ at, count: snapshot.data.rows.length, sourceId: receipt.sourceId }];
  for (const candidate of candidates) {
    const point = sample(candidate), sourceId = candidate.metadata.originSourceId;
    if (!point || candidate.id === receipt.objectId || typeof sourceId !== 'string') continue;
    const diff = Date.parse(at) - Date.parse(point.at);
    const bin = Math.floor(diff / 14_400_000);
    if (diff <= 0 || bin < 0 || bin >= 12 || bins.has(bin)) continue;
    const read = await reads.record({id: candidate.id, sourceId}, signal);
    signal.throwIfAborted();
    const admitted = admissible(read, snapshot.kind, candidate.id, sourceId, now);
    if (admitted?.source.metadata.summaryAt !== point.at || admitted.source.metadata.observationCount !== point.count) continue;
    bins.add(bin);
    points.push({...point, sourceId});
  }
  return { ...receipt, history: points.sort((a, b) => a.at.localeCompare(b.at)) };
}

export async function savedActivity(reads: Reads, kind: ActivityKind, signal: AbortSignal, now = Date.now()) {
  const candidates = await revisions(reads, kind, signal);
  const top = candidates[0], sourceId = top?.metadata.originSourceId;
  if (!top || typeof sourceId !== 'string') return null;
  const receipt = await exact(reads, kind, top.id, sourceId, now, signal, false);
  return receipt ? withHistory(reads, receipt, candidates, now, signal) : null;
}

/** Store one edition per provider body, then serve only the canonical readback. No pin or chart
 * consumes a provider response. The original and the projection share expiry and withdrawal. */
export async function keepActivity(store: Store, reads: Reads, capture: ActivityCapture, signal: AbortSignal,
  now = Date.now(), history = true): Promise<MapActivityReceipt> {
  signal.throwIfAborted();
  const record = mapActivityRecord.parse(capture.record);
  const { snapshot, digest, readAt } = record, { kind } = snapshot;
  if (digest !== sha256(capture.originalBody)) throw Error('Activity source integrity mismatch.');
  const datasetId = identity(kind), key = datasetRevisionKey(datasetId, digest), id = canonicalObjectId(key);
  let object = store.getWorldMemoryObject(id, true);
  if (!object) {
    // Compression is off the main JS thread. Check again after yielding in case another
    // window committed the same revision while the captured source was being compressed.
    const original = await pack(capture.originalBody, { level: 3 });
    signal.throwIfAborted();
    object = store.getWorldMemoryObject(id, true);
    if (!object) {
      const text = JSON.stringify(record);
      // Do not crowd out user originals. Each manifest and escaping overhead is bounded.
      if (store.memoryPayloadBytes() + 2 * (Buffer.byteLength(text) + original.byteLength) > 216 * 1024 * 1024)
        throw Error('Unified Memory has no space for another observation.');
      const title = record.name + ' · ' + (kind === 'passages' ? 'March 2026 edition' : readAt);
      const summary = outline(record), observed = snapshot.kind === 'air' || snapshot.kind === 'baltic'
        ? { summaryAt: snapshot.data.updated, observationCount: snapshot.data.rows.length } : {};
      const metadata = { schemaVersion: 1, recordContract: ACTIVITY_CONTRACT, activityKind: kind, versionId: digest,
        recordDigest: sha256(text), readAt, attribution: record.credit, sourceUrl: record.source, termsUrl: record.terms, ...observed };
      const ingress = store.ingestWorldMemoryEnvelopeV2({
        schemaVersion: 2, producerId: 'world-dataset-intake', originClass: 'raw_observation', idempotencyKey: 'activity:' + key,
        packet: { id: key, title, sourceApp: 'world-map', sourceKind: 'dataset_import', scopeKey: datasetId, datasetId,
          sensitivity: 'public', text: [title, summary, record.credit, record.source, record.terms, record.coverage,
            record.method, 'Source SHA-256: ' + digest].join('\n'),
          tags: ['world-dataset', 'world-activity', kind], labels: ['World Map', 'Dataset revision', record.name],
          metadata: { ...metadata, publishedAt: observed.summaryAt ?? (kind === 'passages' ? '2026-03-03' : readAt) },
          policy: { retention: mobile(kind) || isNoticeLayer(kind) ? '30_days' : 'indefinite', exportPolicy: 'allowed',
            modelProcessing: 'allowed', piiClassification: 'none' } },
      }, {clientSubmission: false});
      const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
      if (!sourceId) throw new ActivityWithheld();
      store.retainLargeMemoryPayload(sourceId, ORIGINAL, { format: 'gzip+base64', bytes: Buffer.byteLength(capture.originalBody),
        sha256: digest, data: original.toString('base64') });
      store.retainLargeMemoryPayload(sourceId, NORMAL, record);
      const promotion = store.commitWorldMemoryPromotionBatch({
        producerId: 'world-dataset-project', originSourceId: sourceId, idempotencyKey: 'activity-project:' + key,
        objects: [{ clientRef: 'revision', object: {
          canonicalKey: key, datasetId, kind: 'dataset', subtype: 'dataset_revision', displayLabel: title, description: summary,
          sensitivity: 'public', epistemicClass: 'source_observation', identifiers: { activity: kind, edition: digest },
          metadata: { ...metadata, originSourceId: sourceId, sourceApp: 'world-map', payloadNamespace: NORMAL, originalNamespace: ORIGINAL },
        } }], relations: [],
      }, { clientSubmission: false });
      object = promotion.objects.find(o => o.clientRef === 'revision')?.object || null;
    }
  }
  const sourceId = object?.metadata?.originSourceId;
  if (!object || object.deletedAt || object.id !== id || typeof sourceId !== 'string') throw new ActivityWithheld();
  const receipt = await exact(reads, kind, id, sourceId, now, signal, capture.stale);
  if (!receipt) throw new ActivityWithheld();
  return history && mobile(kind) ? withHistory(reads, receipt, await revisions(reads, kind, signal), now, signal) : receipt;
}
