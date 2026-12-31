import { stableHash } from '../../../utils/stableHash';
import {
  worldMemoryContentHash,
  worldMemoryPolicyRevision,
} from './worldMemoryEngine';
import type {
  WorldMemoryDeliveryIdentity,
  WorldMemoryIngestRequest,
  WorldMemoryIngressEnvelopeV2,
} from '../../../types/worldMemory';
import type {
  WorldMemoryOriginClass,
  WorldMemoryProjectionPolicy,
} from './worldMemoryWritePolicy';

export interface WorldMemoryIngressIdentityOptions {
  producerId: string;
  originClass: WorldMemoryOriginClass;
  projectionPolicy: WorldMemoryProjectionPolicy;
  sourceRevision?: string | null;
  sourceRevisionNumber?: number | null;
  generation?: number;
}
export interface WorldMemoryIngressEnvelopeOptions {
  producerId?: string;
  originClass?: WorldMemoryOriginClass;
  requestedProjectionPolicy?: WorldMemoryProjectionPolicy;
  idempotencyKey?: string;
  sourceRevision?: string | null;
  sourceRevisionNumber?: number | null;
  generation?: number;
}

function recordMetadata(packet: WorldMemoryIngestRequest) {
  return packet.metadata && typeof packet.metadata === 'object' && !Array.isArray(packet.metadata)
    ? packet.metadata as Record<string, unknown>
    : {};
}

function optionalString(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized ? normalized.slice(0, 240) : null;
}

function optionalInteger(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return null;
}

/**
 * Revision hints are only read from explicitly named producer metadata. We
 * never treat an observation timestamp, retry counter, or transport id as a
 * source ordering signal.
 */
export function readWorldMemoryRevisionHints(packet: WorldMemoryIngestRequest) {
  const metadata = recordMetadata(packet);
  const sourceRevision = [
    metadata.sourceRevision,
    metadata.sourceRevisionId,
    metadata.canonicalRevisionId,
    metadata.revisionId,
  ].map(optionalString).find(Boolean) || null;
  const sourceRevisionNumber = [
    metadata.sourceRevisionNumber,
    metadata.canonicalRevisionNumber,
    metadata.revisionNumber,
  ].map(optionalInteger).find((value): value is number => value != null) ?? null;
  const generation = [
    metadata.worldMemoryGeneration,
    metadata.lifecycleGeneration,
  ].map(optionalInteger).find((value): value is number => value != null) ?? 0;
  return { sourceRevision, sourceRevisionNumber, generation };
}

/**
 * A missing packet id is given a deterministic source-local identity so a
 * retry cannot create a second source. The value is deliberately namespaced
 * as a World Memory source id; it is never used as a canonical object id.
 */
export function deriveWorldMemorySourceId(packet: WorldMemoryIngestRequest) {
  const explicit = typeof packet.id === 'string' ? packet.id.trim() : '';
  if (explicit) return explicit;
  return `wm_src_auto_${stableHash({
    sourceApp: packet.sourceApp,
    sourceKind: packet.sourceKind,
    scopeKey: packet.scopeKey || null,
    projectId: packet.projectId || null,
    datasetId: packet.datasetId || null,
    contentRevision: worldMemoryContentHash(packet),
  }).slice(0, 32)}`;
}

export function createWorldMemoryDeliveryIdentity(
  packet: WorldMemoryIngestRequest,
  options: WorldMemoryIngressIdentityOptions,
): WorldMemoryDeliveryIdentity {
  const hints = readWorldMemoryRevisionHints(packet);
  const sourceRevision = options.sourceRevision === undefined ? hints.sourceRevision : optionalString(options.sourceRevision);
  const sourceRevisionNumber = options.sourceRevisionNumber === undefined
    ? hints.sourceRevisionNumber
    : optionalInteger(options.sourceRevisionNumber);
  const generation = options.generation === undefined
    ? hints.generation
    : optionalInteger(options.generation) ?? 0;
  const sourceId = deriveWorldMemorySourceId(packet);
  const normalizedPacket = packet.id === sourceId ? packet : { ...packet, id: sourceId };
  const contentRevision = worldMemoryContentHash(normalizedPacket);
  const policyRevision = worldMemoryPolicyRevision(normalizedPacket);
  const deliveryKey = `wm-delivery-v1:${stableHash({
    schemaVersion: 1,
    sourceId,
    contentRevision,
    policyRevision,
    producerId: options.producerId,
    originClass: options.originClass,
    projectionPolicy: options.projectionPolicy,
    sourceRevision,
    sourceRevisionNumber,
    generation,
  })}`;
  return {
    schemaVersion: 1,
    sourceId,
    contentRevision,
    policyRevision,
    producerId: options.producerId,
    originClass: options.originClass,
    projectionPolicy: options.projectionPolicy,
    sourceRevision,
    sourceRevisionNumber,
    generation,
    deliveryKey,
  };
}

export function createWorldMemoryIngressEnvelope(
  packet: WorldMemoryIngestRequest,
  options: WorldMemoryIngressEnvelopeOptions = {},
): WorldMemoryIngressEnvelopeV2 {
  const producerId = options.producerId || 'legacy-client-bridge';
  const originClass = options.originClass || 'app_snapshot';
  const projectionPolicy = options.requestedProjectionPolicy || 'observations_only';
  const delivery = createWorldMemoryDeliveryIdentity(packet, {
    producerId,
    originClass,
    projectionPolicy,
    sourceRevision: options.sourceRevision,
    sourceRevisionNumber: options.sourceRevisionNumber,
    generation: options.generation,
  });
  const normalizedPacket = packet.id === delivery.sourceId ? packet : { ...packet, id: delivery.sourceId };
  return {
    schemaVersion: 2,
    idempotencyKey: options.idempotencyKey || `wm-idempotency-v1:${delivery.deliveryKey}`,
    producerId,
    originClass,
    requestedProjectionPolicy: options.requestedProjectionPolicy,
    delivery,
    packet: normalizedPacket,
  };
}
