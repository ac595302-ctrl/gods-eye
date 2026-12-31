import {relationSupportMetadata} from '../features/unified-memory/runtime/relationSupportMetadata';
import { followOtherWindows } from '../platform/sessions/crossWindowStores';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createQuotaSafeStorage } from './safeStorage';
import type { WorldMemoryObject, WorldMemoryRelation, WorldMemorySensitivity } from '../types/worldMemory';
import { stableHash } from '../utils/stableHash';
import { intelRuntimeClient } from '../application/clients/intelRuntimeClient';
import { canonicalWorldMemoryObjectKey } from '../features/unified-memory/runtime/worldMemoryEngine';
import { notifyWorldMemoryRevoked } from '../features/unified-memory/runtime/worldMemoryInvalidation';
import { planEntityDraftCommit } from '../features/unified-memory/runtime/entityDraftCommit';
import { MEMORY_PERF_MARKS, markMemory } from '../utils/memoryPerfMarks';
import type { EntityMemoryChange, EntityMemoryDelivery } from '../features/unified-memory/runtime/entityMemoryDelivery';

// Monotonic token so overlapping merge-suggestion runs cannot apply stale results.
let mergeSuggestionGeneration = 0;
// Catalog hydration is intentionally serialized. Multiple UI surfaces attach
// to one owner; an overlapping freshness observation requests one bounded
// post-run probe rather than starting another multi-page read.
let entityCatalogHydrationPromise: Promise<void> | null = null;
let entityCatalogHydrationRequestVersion = 0;
let entityCatalogHydrationGeneration = 0;
let entityCatalogFollowUpProbeController: AbortController | null = null;

export const CATALOG_FIRST_OBJECT_PAGE = 120;
export const CATALOG_BACKGROUND_OBJECT_PAGE = 500;
export const CATALOG_MAX_BACKGROUND_OBJECT_PAGES = 4;
export const CATALOG_FIRST_RELATION_PAGE = 200;
export const CATALOG_BACKGROUND_RELATION_PAGE = 500;
export const CATALOG_MAX_RELATION_PAGES = 8;
export const CATALOG_HYDRATION_TIMEOUT_MS = 45_000;
export const CATALOG_MAX_HYDRATION_GENERATIONS = 2;

export class CatalogSnapshotChangedError extends Error {
  constructor(readonly firstRevision: number, readonly observedRevision: number) {
    super(`Unified Memory changed during catalog hydration (${firstRevision} -> ${observedRevision}).`);
    this.name = 'CatalogSnapshotChangedError';
  }
}

/**
 * Graph revisions are opaque identities. Never compare their magnitude: older
 * databases used a live-row checksum and v38+ uses a monotonic mutation epoch.
 */
export function observeCatalogGraphRevision(current: number | null, candidate: unknown): number {
  const revision = Number(candidate);
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Unified Memory returned an invalid graph revision.');
  }
  if (current != null && current !== revision) {
    throw new CatalogSnapshotChangedError(current, revision);
  }
  return revision;
}

function catalogPageExhausted(result: { length: number; total?: number; hasMore?: boolean }, pageSize: number, offset: number) {
  if (typeof result.hasMore === 'boolean') return !result.hasMore;
  if (result.length === 0 || result.length < pageSize) return true;
  if (Number.isFinite(result.total)) return offset + result.length >= Number(result.total);
  return false;
}

export type EntityType = 'person' | 'organization' | 'location' | 'event' | 'concept' | 'document' | 'instrument' | 'analysis' | 'other';

export interface Entity {
  id: string;
  name: string;
  type: EntityType;
  description: string;
  metadata?: Record<string, any>;
  createdAt: number;
  updatedAt: number;
  source?: string; // e.g., 'flash-wire', 'dossier', 'manual'
  aliases?: string[];
}

export interface Connection {
  id: string;
  source: string; // Entity ID
  target: string; // Entity ID
  label: string;
  strength?: number; // 0 to 1
  createdAt: number;
  evidence?: string;
  confidence?: number;
  status?: 'draft' | 'verified' | 'rejected';
  relationType?: string;
  direction?: 'directed' | 'symmetric';
  evidenceCount?: number;
  metadata?: Record<string, any>;
  updatedAt?: number;
}

export interface SuggestedMerge {
  candidateId?: string;
  primaryId: string;
  secondaryId: string;
  primaryLabel?: string;
  secondaryLabel?: string;
  score: number;
  basis?: string;
  calibratedProbability?: boolean;
}

const CATALOG_ENTITY_TYPES = new Set<EntityType>(['person', 'organization', 'location', 'event', 'concept', 'document', 'other']);

export function catalogEntitiesFromWorldMemory(objects: WorldMemoryObject[]): Entity[] {
  return objects.map((object) => {
    const subtype = object.subtype as EntityType;
    const type: EntityType = object.subtype === 'market_instrument' || object.subtype === 'market_symbol' ? 'instrument' : object.subtype === 'research_analysis' ? 'analysis' : CATALOG_ENTITY_TYPES.has(subtype)
      ? subtype
      : object.kind === 'event' || object.kind === 'location'
        ? object.kind
        : object.kind === 'source' || object.kind === 'evidence'
          ? 'document'
          : 'other';
    return {
      id: object.id,
      name: object.displayLabel,
      type,
      description: object.description,
      metadata: {
        ...object.metadata,
        canonicalKey: object.canonicalKey,
        sensitivity: object.sensitivity,
        recordType:object.kind,
        sourceCount: object.sourceCount,
        confidence: object.confidence,
        reviewStatus: object.reviewStatus,
      },
      aliases: object.aliases,
      source: typeof object.metadata.sourceApp === 'string' ? object.metadata.sourceApp : 'unified-memory',
      createdAt: Date.parse(object.createdAt) || Date.now(),
      updatedAt: Date.parse(object.updatedAt) || Date.now(),
    };
  });
}

export function catalogConnectionsFromWorldMemory(relations: WorldMemoryRelation[]): Connection[] {
  return relations.map((relation) => ({
    id: relation.id,
    source: relation.sourceObjectId,
    target: relation.targetObjectId,
    label: relation.label || relation.relationType.replace(/_/g, ' '),
    strength: relation.confidence,
    confidence:relationSupportMetadata(relation).confidence,
    status: relation.status,
    evidence: relation.description || relation.evidence.map((entry) => String(entry.text || '')).filter(Boolean).join('\n'),
    relationType: relation.relationType,
    direction: relation.direction,
    evidenceCount: relation.evidence.length,
    metadata: {...relation.metadata,...relationSupportMetadata(relation),canonicalRelationId:relation.id},
    createdAt: Date.parse(relation.createdAt) || Date.now(),
    updatedAt: Date.parse(relation.updatedAt) || Date.now(),
  }));
}

const WORLD_MEMORY_SENSITIVITIES = new Set<WorldMemorySensitivity>(['public', 'internal', 'sensitive', 'restricted']);
const WORLD_MEMORY_REVIEW_STATUSES = new Set(['unreviewed', 'verified', 'rejected', 'merged'] as const);

type WorldMemoryReviewStatus = 'unreviewed' | 'verified' | 'rejected' | 'merged';

function entityMemorySensitivity(value: unknown): WorldMemorySensitivity {
  return typeof value === 'string' && WORLD_MEMORY_SENSITIVITIES.has(value as WorldMemorySensitivity)
    ? value as WorldMemorySensitivity
    : 'internal';
}

function entityReviewStatus(value: unknown): WorldMemoryReviewStatus {
  return typeof value === 'string' && WORLD_MEMORY_REVIEW_STATUSES.has(value as WorldMemoryReviewStatus)
    ? value as WorldMemoryReviewStatus
    : 'unreviewed';
}

function entityCanonicalKey(entity: Entity) {
  const storedCanonicalKey = typeof entity.metadata?.canonicalKey === 'string' ? entity.metadata.canonicalKey.trim() : '';
  if (storedCanonicalKey && !/^(workspace-object|legacy:entity):/i.test(storedCanonicalKey)) return storedCanonicalKey;
  const kind = entity.type === 'event' || entity.type === 'location' ? entity.type : 'entity';
  if (kind !== 'event') return `workspace-object:${entity.id}`;
  const publishedAt = String(entity.metadata?.publishedAt || entity.metadata?.pubDate || '');
  const publishedDay = /^\d{4}-\d{2}-\d{2}/.exec(publishedAt)?.[0] || '';
  return canonicalWorldMemoryObjectKey({
    kind,
    label: entity.name,
    coverageClusterId: typeof entity.metadata?.coverageClusterId === 'string' ? entity.metadata.coverageClusterId : null,
    externalId: typeof entity.metadata?.url === 'string'
      ? entity.metadata.url
      : typeof entity.metadata?.sourceUrl === 'string' ? entity.metadata.sourceUrl : null,
    upstreamId: typeof entity.metadata?.canonicalEventKey === 'string' ? entity.metadata.canonicalEventKey : null,
    context: publishedDay,
  });
}

function remapConnectionEndpoint(connection: Connection, previousId: string, nextId: string): Connection | null {
  const source = connection.source === previousId ? nextId : connection.source;
  const target = connection.target === previousId ? nextId : connection.target;
  if (source === target) return null;
  return source === connection.source && target === connection.target
    ? connection
    : { ...connection, source, target };
}

function entityWorldMemoryInput(entity: Entity, action: 'created' | 'updated' | 'merged' = 'updated') {
  return {
    id: entity.id,
    canonicalKey: entityCanonicalKey(entity),
    kind: entity.type === 'analysis' ? 'claim' as const : entity.type === 'document' ? 'evidence' as const : entity.type === 'event' || entity.type === 'location' ? entity.type : 'entity' as const,
    subtype: entity.type==='instrument'?'market_instrument':entity.type==='analysis'?'research_analysis':entity.type,
    displayLabel: entity.name,
    description: entity.description,
    aliases: entity.aliases || [],
    metadata: { ...(entity.metadata || {}), sourceApp: entity.source || 'manual', action },
    projectId: typeof entity.metadata?.projectId === 'string' ? entity.metadata.projectId : null,
    datasetId: typeof entity.metadata?.datasetId === 'string' ? entity.metadata.datasetId : null,
    sensitivity: entityMemorySensitivity(entity.metadata?.sensitivity),
    confidence: Number(entity.metadata?.confidence ?? 0.75),
    reviewStatus: entityReviewStatus(entity.metadata?.reviewStatus),
  };
}

function remapEntityToCanonical(previousId: string, canonicalId: string) {
  const current = useEntityStore.getState().entities.find((item) => item.id === previousId);
  if (!current || canonicalId === current.id) return;
  useEntityStore.setState((state) => {
    const entitiesById = new Map(
      state.entities
        .map((item) => item.id === previousId ? { ...item, id: canonicalId } : item)
        .map((item) => [item.id, item]),
    );
    const connectionsByKey = new Map<string, Connection>();
    state.connections.forEach((connection) => {
      const remapped = remapConnectionEndpoint(connection, previousId, canonicalId);
      if (!remapped) return;
      const key = `${remapped.source}|${remapped.label.trim().toLowerCase()}|${remapped.target}`;
      if (!connectionsByKey.has(key)) connectionsByKey.set(key, remapped);
    });
    const draftConnectionsByKey = new Map<string, Connection>();
    state.draftConnections.forEach((connection) => {
      const remapped = remapConnectionEndpoint(connection, previousId, canonicalId);
      if (!remapped) return;
      const key = `${remapped.source}|${remapped.label.trim().toLowerCase()}|${remapped.target}`;
      if (!draftConnectionsByKey.has(key)) draftConnectionsByKey.set(key, remapped);
    });
    return {
      entities: Array.from(entitiesById.values()),
      connections: Array.from(connectionsByKey.values()),
      draftConnections: Array.from(draftConnectionsByKey.values()),
    };
  });
  // The local remap above is sufficient for subsequent writes. Reloading the
  // entire canonical catalog here turned routine background ingestion into
  // a multi-thousand-row route-blocking read. Operators can still request a
  // full catalog refresh explicitly when reviewing Unified Memory.
}

// Inspector edits are canonical writes held in the encrypted delivery journal
// until acknowledged (F-036); a failed request is retried, not only logged.
// Loaded on first use so routes that only read the store do not carry it.
let entityMemoryDelivery: Promise<EntityMemoryDelivery> | null = null;
export function getEntityMemoryDelivery() {
  entityMemoryDelivery ||= import('../features/unified-memory/runtime/worldMemoryIngestBridge').then(({ EntityMemoryDelivery, createEntityMemoryJournal, registerMemoryDeliveryParticipant }) => {
    const delivery = new EntityMemoryDelivery({
      upsertObject: (input) => intelRuntimeClient.upsertWorldMemoryObject(input),
      deleteObject: (objectId, reason) => intelRuntimeClient.deleteWorldMemoryObject(objectId, { reason }),
      upsertRelation: (input) => intelRuntimeClient.upsertWorldMemoryRelation(input),
      deleteRelation: (relationId, reason) => intelRuntimeClient.deleteWorldMemoryRelation(relationId, reason),
    }, createEntityMemoryJournal(), {
      currentEndpoints: (relationId) => {
        const connection = useEntityStore.getState().connections.find((item) => item.id === relationId);
        return connection ? { source: connection.source, target: connection.target } : null;
      },
      objectDelivered: remapEntityToCanonical,
      changed: () => { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('world-memory:delivery')); },
      delivered: (revoked) => {
        if (revoked) notifyWorldMemoryRevoked();
        else if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('world-memory:invalidated'));
      },
    });
    registerMemoryDeliveryParticipant({ status: () => delivery.status(), recover: () => delivery.resume(true) });
    if (typeof window !== 'undefined') window.addEventListener('online', () => void delivery.flush());
    return delivery;
  });
  return entityMemoryDelivery;
}

// Changes are handed over in call order (one shared module promise), so a later
// edit of the same target is staged after, and supersedes, an earlier one.
function enqueueEntityMemoryChange(change: EntityMemoryChange) {
  void getEntityMemoryDelivery().then((delivery) => delivery.enqueue(change)).catch((error) => {
    console.warn('Unified Memory edit could not be queued', { kind: change.kind, error });
  });
}

function queueEntityMemory(entity: Entity, action: 'created' | 'updated' | 'merged' = 'updated') {
  enqueueEntityMemoryChange({ kind: 'object-upsert', input: entityWorldMemoryInput(entity, action) });
}

function findConnectionEndpoints(connection: Connection, entities: Entity[]) {
  const sourceEntity = entities.find((entity) => entity.id === connection.source);
  const targetEntity = entities.find((entity) => entity.id === connection.target);
  return {
    sourceEntity,
    targetEntity,
    sourceName: sourceEntity?.name || connection.source,
    targetName: targetEntity?.name || connection.target,
  };
}

function bumpEntityTimestamps(entities: Entity[], entityIds: string[]) {
  const touched = new Set(entityIds.filter(Boolean));
  if (!touched.size) return entities;
  const now = Date.now();
  return entities.map((entity) => (
    touched.has(entity.id) ? { ...entity, updatedAt: now } : entity
  ));
}

function connectionWorldMemoryInput(connection: Connection, action: 'created' | 'updated' = 'created', entities: Entity[] = []) {
  const endpoints = findConnectionEndpoints(connection, entities);
  const relationType = connection.relationType
    || connection.label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    || 'linked_to';
  return {
    id: connection.id,
    relationType,
    direction: connection.direction || 'directed' as const,
    label: connection.label,
    description: connection.evidence || '',
    ...(typeof connection.confidence==='number'&&Number.isFinite(connection.confidence)?{confidence:connection.confidence}:{}),
    status: connection.status || 'draft' as const,
    evidence: connection.evidence ? [{ text: connection.evidence }] : [],
    metadata: { ...(connection.metadata || {}), action, sourceName: endpoints.sourceName, targetName: endpoints.targetName },
  };
}

function queueConnectionMemory(connection: Connection, action: 'created' | 'updated' | 'deleted' = 'created', entities: Entity[] = []) {
  if (action === 'deleted') {
    enqueueEntityMemoryChange({ kind: 'relation-delete', relationId: connection.id, reason: 'entity_connection_deleted' });
    return;
  }
  enqueueEntityMemoryChange({ kind: 'relation-upsert', input: {
    ...connectionWorldMemoryInput(connection, action, entities),
    sourceObjectId: connection.source,
    targetObjectId: connection.target,
  } });
}

function deleteEntityMemory(entityId: string, reason = 'entity_deleted') {
  enqueueEntityMemoryChange({ kind: 'object-delete', objectId: entityId, reason });
}

let entityWorldMemoryMigrationChain: Promise<unknown> = Promise.resolve();

/** Compatibility entrypoint. It now performs one idempotent canonical migration; no batch sources or manifests are created. */
export function syncEntityDatabaseToWorldMemory(entities: Entity[], connections: Connection[], reason = 'legacy_entity_store_v1') {
  void reason;
  const fingerprint = stableHash(JSON.stringify({
    entities: entities.map((entity) => [entity.id, entity.updatedAt]),
    connections: connections.map((connection) => [connection.id, connection.source, connection.label, connection.target]),
  }));
  const run = entityWorldMemoryMigrationChain.then(async () => {
    const { intelRuntimeClient } = await import('../application/clients/intelRuntimeClient');
    return intelRuntimeClient.migrateLegacyEntityStore({ entities, connections, fingerprint });
  });
  entityWorldMemoryMigrationChain = run.catch(() => undefined);
  return run;
}

/** Adds newly staged candidates to the drafts already awaiting review. Staging never
 * discards unreviewed drafts or truncates a packet; a later candidate with the same
 * ID replaces the earlier one in place (F-098). Entries without an ID are kept. */
export function mergeEntityDrafts<T extends { id?: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
  const merged = [...existing];
  const position = new Map<string, number>();
  merged.forEach((item, index) => { if (item?.id) position.set(item.id, index); });
  for (const item of incoming) {
    const at = item?.id ? position.get(item.id) : undefined;
    if (at === undefined) { if (item?.id) position.set(item.id, merged.length); merged.push(item); }
    else merged[at] = item;
  }
  return merged;
}

interface EntityState {
  entities: Entity[];
  connections: Connection[];
  draftEntities: Entity[];
  draftConnections: Connection[];
  suggestedMerges: SuggestedMerge[];
  rejectedMerges: Record<string, boolean>; // key: `${id1}-${id2}`
  isFrozen: boolean;
  isHydrating: boolean;
  objectsReady: boolean;
  relationsReady: boolean;
  hydrationError: string | null;
  lastHydratedAt: number | null;
  lastHydratedGraphRevision: number | null;
  hydrateFromUnifiedMemory: (request?: { observedRevision?: number }) => Promise<void>;
  applyLocalEntityPatches: (patches: Array<{ id: string } & Partial<Entity>>) => void;
  setFrozen: (frozen: boolean) => void;
  addEntity: (entity: Omit<Entity, 'id' | 'createdAt' | 'updatedAt'>, options?: { bypassFreeze?: boolean }) => Entity | null;
  updateEntity: (id: string, updates: Partial<Entity>) => void;
  deleteEntity: (id: string) => void;
  addConnection: (connection: Omit<Connection, 'id' | 'createdAt'>, options?: { bypassFreeze?: boolean }) => Connection | null;
  deleteConnection: (id: string) => void;
  clearAll: () => void;
  getRelatedEntities: (entityId: string) => { entity: Entity; connection: Connection }[];
  calculateSuggestedMerges: () => Promise<void>;
  approveMerge: (primaryId: string, secondaryId: string, candidateId?: string) => Promise<boolean>;
  rejectMerge: (primaryId: string, secondaryId: string, candidateId?: string) => Promise<boolean>;
  setDrafts: (entities: Entity[], connections: Connection[]) => void;
  stageDrafts: (entities: Entity[], connections: Connection[]) => void;
  commitDrafts: () => Promise<void>;
  clearDrafts: () => void;
}

export const useEntityStore = create<EntityState>()(
  persist(
    (set, get) => ({
      entities: [],
      connections: [],
      draftEntities: [],
      draftConnections: [],
      suggestedMerges: [],
      rejectedMerges: {},
      isFrozen: false,
      isHydrating: false,
      objectsReady: false,
      relationsReady: false,
      hydrationError: null,
      lastHydratedAt: null,
      lastHydratedGraphRevision: null,

      hydrateFromUnifiedMemory: async (request = {}) => {
        // Persist middleware also runs while Node-based contract tests import the
        // store. Relative API URLs are only meaningful in a browser session.
        if (typeof window === 'undefined') return;

        const callerRequestVersion = ++entityCatalogHydrationRequestVersion;
        if (entityCatalogHydrationPromise) {
          const observedRevision = Number.isFinite(request.observedRevision)
            ? Number(request.observedRevision)
            : null;
          // The caller's monotonic request token cannot be cleared by an older
          // owner while this caller waits in the final-probe/cleanup window.
          markMemory(MEMORY_PERF_MARKS.catalogObjectsRequest, {
            coalesced: true,
            endpoint: '/api/world-memory/objects',
            graphRevision: observedRevision ?? undefined,
          });
          await entityCatalogHydrationPromise;
          return;
        }

        let observedRequestVersion = callerRequestVersion;
        const run = (async () => {
          set({ isHydrating: true, hydrationError: null });
          const hadCoherentSnapshotAtStart = get().objectsReady
            && get().relationsReady
            && get().lastHydratedGraphRevision != null;
          const deadline = Date.now() + CATALOG_HYDRATION_TIMEOUT_MS;
          let successfulRevision: number | null = null;
          let lastError: unknown = null;

          for (let attempt = 0; attempt < CATALOG_MAX_HYDRATION_GENERATIONS; attempt += 1) {
            const attemptRequestVersion = entityCatalogHydrationRequestVersion;
            const generation = ++entityCatalogHydrationGeneration;
            const requestController = new AbortController();
            const { signal } = requestController;
            const remainingMs = Math.max(1, deadline - Date.now());
            const timeoutId = window.setTimeout(() => {
              requestController.abort(new DOMException('Unified Memory did not respond within 45 seconds.', 'TimeoutError'));
            }, remainingMs);
            const hadUsableSnapshot = get().objectsReady && get().relationsReady && get().lastHydratedGraphRevision != null;

            try {
              const { intelRuntimeClient } = await import('../application/clients/intelRuntimeClient');
              type CatalogObject = Awaited<ReturnType<typeof intelRuntimeClient.listWorldMemoryObjects>>['objects'][number];
              type CatalogRelation = Awaited<ReturnType<typeof intelRuntimeClient.listWorldMemoryRelations>>['relations'][number];
              const objectMap = new Map<string, CatalogObject>();
              const relationMap = new Map<string, CatalogRelation>();
              let generationRevision: number | null = null;
              const observeRevision = (candidate: unknown) => {
                generationRevision = observeCatalogGraphRevision(generationRevision, candidate);
              };
              const abortSiblingOnFailure = async <T,>(operation: () => Promise<T>): Promise<T> => {
                try {
                  return await operation();
                } catch (error) {
                  if (!signal.aborted) requestController.abort(error);
                  throw error;
                }
              };

              markMemory(MEMORY_PERF_MARKS.catalogObjectsRequest, {
                endpoint: '/api/world-memory/objects',
                limit: CATALOG_FIRST_OBJECT_PAGE,
                offset: 0,
                attempt: attempt + 1,
                graphRevision: request.observedRevision,
              });
              const firstObjects = await intelRuntimeClient.listWorldMemoryObjects({
                includeRelations: false,
                includeTotal: false,
                limit: CATALOG_FIRST_OBJECT_PAGE,
                offset: 0,
                signal,
              });
              observeRevision(firstObjects.graphRevision);
              firstObjects.objects.forEach((object) => objectMap.set(object.id, object));

              // A cold catalog paints useful rows immediately but remains
              // explicitly hydrating. A refresh keeps its last coherent snapshot
              // until the complete replacement generation has been verified.
              if (!hadUsableSnapshot && generation === entityCatalogHydrationGeneration) {
                set({
                  entities: catalogEntitiesFromWorldMemory(Array.from(objectMap.values())),
                  objectsReady: true,
                  relationsReady: false,
                  connections: get().connections.filter(
                    (relation) => objectMap.has(relation.source) && objectMap.has(relation.target),
                  ),
                  hydrationError: null,
                });
              }
              markMemory(MEMORY_PERF_MARKS.catalogObjectsReady, { rowCount: objectMap.size, attempt: attempt + 1 });
              markMemory(MEMORY_PERF_MARKS.firstRows, { rowCount: objectMap.size, endpoint: '/api/world-memory/objects', attempt: attempt + 1 });

              const hydrateRemainingObjects = () => abortSiblingOnFailure(async () => {
                if (catalogPageExhausted({ length: firstObjects.objects.length, total: firstObjects.total, hasMore: firstObjects.hasMore }, CATALOG_FIRST_OBJECT_PAGE, 0)) {
                  return;
                }
                // Background pages accumulate into the map and publish once.
                for (let page = 0, offset = CATALOG_FIRST_OBJECT_PAGE; page < CATALOG_MAX_BACKGROUND_OBJECT_PAGES; offset += CATALOG_BACKGROUND_OBJECT_PAGE, page += 1) {
                  if (signal.aborted) throw signal.reason;
                  const result = await intelRuntimeClient.listWorldMemoryObjects({
                    includeRelations: false,
                    includeTotal: false,
                    limit: CATALOG_BACKGROUND_OBJECT_PAGE,
                    offset,
                    signal,
                  });
                  observeRevision(result.graphRevision);
                  result.objects.forEach((object) => objectMap.set(object.id, object));
                  if (catalogPageExhausted({ length: result.objects.length, total: result.total, hasMore: result.hasMore }, CATALOG_BACKGROUND_OBJECT_PAGE, offset)) break;
                }
              });

              const hydrateRelations = () => abortSiblingOnFailure(async () => {
                markMemory(MEMORY_PERF_MARKS.catalogRelationsRequest, {
                  endpoint: '/api/world-memory/relations',
                  limit: CATALOG_FIRST_RELATION_PAGE,
                  offset: 0,
                  attempt: attempt + 1,
                });
                const firstRelations = await intelRuntimeClient.listWorldMemoryRelations({
                  includeTotal: false,
                  limit: CATALOG_FIRST_RELATION_PAGE,
                  offset: 0,
                  signal,
                });
                observeRevision(firstRelations.graphRevision);
                firstRelations.relations.forEach((relation) => relationMap.set(relation.id, relation));
                markMemory(MEMORY_PERF_MARKS.catalogRelationsReady, { rowCount: relationMap.size, attempt: attempt + 1 });
                if (catalogPageExhausted({ length: firstRelations.relations.length, total: firstRelations.total, hasMore: firstRelations.hasMore }, CATALOG_FIRST_RELATION_PAGE, 0)) {
                  return;
                }
                for (let page = 1, offset = CATALOG_FIRST_RELATION_PAGE; page < CATALOG_MAX_RELATION_PAGES; offset += CATALOG_BACKGROUND_RELATION_PAGE, page += 1) {
                  if (signal.aborted) throw signal.reason;
                  const result = await intelRuntimeClient.listWorldMemoryRelations({
                    includeTotal: false,
                    limit: CATALOG_BACKGROUND_RELATION_PAGE,
                    offset,
                    signal,
                  });
                  observeRevision(result.graphRevision);
                  result.relations.forEach((relation) => relationMap.set(relation.id, relation));
                  if (catalogPageExhausted({ length: result.relations.length, total: result.total, hasMore: result.hasMore }, CATALOG_BACKGROUND_RELATION_PAGE, offset)) break;
                }
              });

              const branches = await Promise.allSettled([hydrateRemainingObjects(), hydrateRelations()]);
              const rejected = branches.filter((branch): branch is PromiseRejectedResult => branch.status === 'rejected');
              if (rejected.length) {
                const snapshotChange = rejected.find((branch) => branch.reason instanceof CatalogSnapshotChangedError);
                throw snapshotChange?.reason || signal.reason || rejected[0].reason;
              }
              if (signal.aborted) throw signal.reason;

              const finalRevision = await intelRuntimeClient.getWorldMemoryRevision(signal);
              observeRevision(finalRevision.graphRevision);
              if (generation !== entityCatalogHydrationGeneration || generationRevision == null) {
                throw new Error('Unified Memory catalog hydration generation was superseded.');
              }

              const finalEntities = catalogEntitiesFromWorldMemory(Array.from(objectMap.values()));
              const finalConnections = catalogConnectionsFromWorldMemory(Array.from(relationMap.values()))
                .filter((relation) => objectMap.has(relation.source) && objectMap.has(relation.target));
              set({
                entities: finalEntities,
                connections: finalConnections,
                hydrationError: null,
                lastHydratedAt: Date.now(),
                lastHydratedGraphRevision: generationRevision,
                objectsReady: true,
                relationsReady: true,
              });
              successfulRevision = generationRevision;
              observedRequestVersion = attemptRequestVersion;
              lastError = null;
              markMemory(MEMORY_PERF_MARKS.hydrationComplete, {
                rowCount: objectMap.size,
                graphRevision: generationRevision,
                attempt: attempt + 1,
                retried: attempt > 0,
                aborted: false,
              });
            } catch (error) {
              lastError = signal.aborted && signal.reason ? signal.reason : error;
              const retryableSnapshotChange = lastError instanceof CatalogSnapshotChangedError;
              if (!retryableSnapshotChange || attempt + 1 >= CATALOG_MAX_HYDRATION_GENERATIONS || Date.now() >= deadline) {
                break;
              }
            } finally {
              window.clearTimeout(timeoutId);
            }

            if (successfulRevision != null) {
              if (entityCatalogHydrationRequestVersion === attemptRequestVersion) break;
              if (attempt + 1 >= CATALOG_MAX_HYDRATION_GENERATIONS) break;
              const probeRequestVersion = entityCatalogHydrationRequestVersion;
              entityCatalogFollowUpProbeController?.abort(new DOMException('Superseded by a newer catalog probe.', 'AbortError'));
              const probeController = new AbortController();
              entityCatalogFollowUpProbeController = probeController;
              const probeTimeoutId = window.setTimeout(() => {
                probeController.abort(new DOMException('Unified Memory revision probe timed out.', 'TimeoutError'));
              }, 8_000);
              try {
                const { graphRevision } = await intelRuntimeClient.getWorldMemoryRevision(probeController.signal);
                if (
                  entityCatalogHydrationRequestVersion === probeRequestVersion
                  && observeCatalogGraphRevision(null, graphRevision) === successfulRevision
                ) {
                  observedRequestVersion = probeRequestVersion;
                  break;
                }
                observedRequestVersion = probeRequestVersion;
                successfulRevision = null;
              } catch {
                // The completed coherent snapshot remains usable. The shared
                // freshness owner will retry a failed cheap probe later.
                break;
              } finally {
                window.clearTimeout(probeTimeoutId);
                if (entityCatalogFollowUpProbeController === probeController) entityCatalogFollowUpProbeController = null;
              }
            }
          }

          if (lastError) {
            const timeoutError = lastError instanceof DOMException && lastError.name === 'TimeoutError'
              ? lastError
              : null;
            const timedOut = timeoutError != null;
            const snapshotChanged = lastError instanceof CatalogSnapshotChangedError;
            const message = timeoutError
              ? timeoutError.message
              : snapshotChanged
                ? hadCoherentSnapshotAtStart
                  ? 'Unified Memory kept changing during refresh. Showing the last coherent catalog; retry when writes settle.'
                  : 'Unified Memory kept changing during initial load. The visible first page is partial; retry when writes settle to establish a coherent catalog.'
                : lastError instanceof Error ? lastError.message : 'Unified Memory could not be refreshed.';
            set({ hydrationError: message });
            if (!timedOut && !snapshotChanged) console.warn('Unified Memory catalog hydration failed', lastError);
            markMemory(MEMORY_PERF_MARKS.hydrationComplete, {
              rowCount: get().entities.length,
              aborted: timedOut,
              retried: true,
              errorCode: timedOut ? 'TimeoutError' : snapshotChanged ? 'SnapshotChanged' : 'HydrationError',
            });
          }
        })();

        entityCatalogHydrationPromise = run;
        try {
          await run;
        } finally {
          if (entityCatalogHydrationPromise === run) entityCatalogHydrationPromise = null;
          const requestArrivedAfterLastObservation = entityCatalogHydrationRequestVersion > observedRequestVersion;
          set({ isHydrating: false });
          if (requestArrivedAfterLastObservation) {
            queueMicrotask(() => void get().hydrateFromUnifiedMemory());
          }
        }
      },

      applyLocalEntityPatches: (patches) => {
        if (!patches.length) return;
        const byId = new Map(patches.map((patch) => [patch.id, patch]));
        set((state) => ({
          entities: state.entities.map((entity) => {
            const patch = byId.get(entity.id);
            return patch ? { ...entity, ...patch, id: entity.id, updatedAt: Date.now() } : entity;
          }),
        }));
      },

      setFrozen: (frozen) => set({ isFrozen: frozen }),

      addEntity: (entityData, options) => {
        const state = get();
        if (state.isFrozen && !options?.bypassFreeze) return null;

        // Smart deduplication on add: check exact name or aliases.
        const existing = state.entities.find((entity) => {
          const nameMatch = entity.name.toLowerCase() === entityData.name.toLowerCase();
          const aliasMatch = entity.aliases?.some((alias) => alias.toLowerCase() === entityData.name.toLowerCase());
          return (nameMatch || aliasMatch) && entity.type === entityData.type;
        });

        if (existing) {
          const newDesc = existing.description.includes(entityData.description)
            ? existing.description
            : `${existing.description}\n\n${entityData.description}`;
          state.updateEntity(existing.id, { description: newDesc, updatedAt: Date.now() });
          return existing;
        }

        const newEntity: Entity = {
          ...entityData,
          id: crypto.randomUUID(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
          aliases: entityData.aliases || [],
          metadata: {
            ...(entityData.metadata || {}),
            reviewStatus: entityReviewStatus(entityData.metadata?.reviewStatus),
          },
        };
        set((current) => ({ entities: [...current.entities, newEntity] }));
        queueEntityMemory(newEntity, 'created');
        return newEntity;
      },

      updateEntity: (id, updates) => {
        if (get().isFrozen) return;
        set((state) => {
          const entities = state.entities.map((entity) =>
            entity.id === id ? { ...entity, ...updates, updatedAt: Date.now() } : entity
          );
          const entity = entities.find((item) => item.id === id);
          if (entity) queueEntityMemory(entity, 'updated');
          return { entities };
        });
      },

      deleteEntity: (id) => {
        const state = get();
        if (state.isFrozen) return;
        state.connections
          .filter((connection) => connection.source === id || connection.target === id)
          .forEach((connection) => queueConnectionMemory(connection, 'deleted', state.entities));
        deleteEntityMemory(id);
        set((current) => ({
          entities: current.entities.filter((entity) => entity.id !== id),
          connections: current.connections.filter((connection) => connection.source !== id && connection.target !== id),
        }));
      },

      addConnection: (connectionData, options) => {
        const state = get();
        if (state.isFrozen && !options?.bypassFreeze) return null;

        const normalizedLabel = connectionData.label.trim().toLowerCase();
        const alreadyExists = state.connections.some((connection) => (
          connection.source === connectionData.source
          && connection.target === connectionData.target
          && connection.label.trim().toLowerCase() === normalizedLabel
        ));
        if (alreadyExists) return null;

        const newConnection: Connection = {
          ...connectionData,
          id: crypto.randomUUID(),
          createdAt: Date.now(),
          status: connectionData.status || 'draft',
        };
        set((current) => ({
          entities: bumpEntityTimestamps(current.entities, [connectionData.source, connectionData.target]),
          connections: [...current.connections, newConnection],
        }));
        queueConnectionMemory(newConnection, 'created', get().entities);
        return newConnection;
      },

      deleteConnection: (id) => {
        if (get().isFrozen) return;
        const existing = get().connections.find((connection) => connection.id === id);
        if (existing) queueConnectionMemory(existing, 'deleted');
        set((state) => ({
          entities: existing
            ? bumpEntityTimestamps(state.entities, [existing.source, existing.target])
            : state.entities,
          connections: state.connections.filter((connection) => connection.id !== id),
        }));
      },

      clearAll: () => {
        if (get().isFrozen) return;
        get().entities.forEach((entity) => deleteEntityMemory(entity.id, 'entity_database_cleared'));
        get().connections.forEach((connection) => queueConnectionMemory(connection, 'deleted', get().entities));
        set({ entities: [], connections: [] });
      },

      getRelatedEntities: (entityId) => {
        const state = get();
        const related: { entity: Entity; connection: Connection }[] = [];
        state.connections.forEach((connection) => {
          if (connection.source === entityId) {
            const targetEntity = state.entities.find((entity) => entity.id === connection.target);
            if (targetEntity) related.push({ entity: targetEntity, connection });
          } else if (connection.target === entityId) {
            const sourceEntity = state.entities.find((entity) => entity.id === connection.source);
            if (sourceEntity) related.push({ entity: sourceEntity, connection });
          }
        });
        return related;
      },

      calculateSuggestedMerges: async () => {
        const generation = ++mergeSuggestionGeneration;
        const state = get();
        try {
          const candidates = [] as Awaited<ReturnType<typeof intelRuntimeClient.listWorldMemoryIdentityCandidatePage>>['candidates'];
          let cursor: string | undefined;
          do {
            const page = await intelRuntimeClient.listWorldMemoryIdentityCandidatePage({ status: 'review', limit: 250, cursor });
            candidates.push(...page.candidates);
            cursor = page.hasNext && page.nextCursor ? page.nextCursor : undefined;
          } while (cursor);
          const suggestions: SuggestedMerge[] = candidates.flatMap((candidate) => {
            const rejectKey1 = `${candidate.leftObjectId}-${candidate.rightObjectId}`;
            const rejectKey2 = `${candidate.rightObjectId}-${candidate.leftObjectId}`;
            if (state.rejectedMerges[rejectKey1] || state.rejectedMerges[rejectKey2]) return [];
            return [{
              candidateId: candidate.id,
              primaryId: candidate.leftObjectId,
              secondaryId: candidate.rightObjectId,
              primaryLabel: candidate.leftLabel,
              secondaryLabel: candidate.rightLabel,
              score: candidate.candidateScore,
              basis: candidate.blockingMethod,
              calibratedProbability: candidate.calibratedProbability,
            }];
          });
          if (generation !== mergeSuggestionGeneration) return;
          set({ suggestedMerges: suggestions.sort((left, right) => right.score - left.score) });
        } catch (error) {
          console.warn('Unified Memory identity candidates could not be loaded:', error);
          if (generation !== mergeSuggestionGeneration) return;
          set({ suggestedMerges: [] });
        }
      },

      approveMerge: async (primaryId, secondaryId, candidateId) => {
        if (get().isFrozen || !primaryId || !secondaryId || primaryId === secondaryId) return false;
        const state = get();
        const reviewedCandidate = state.suggestedMerges.find((candidate) => candidate.candidateId === candidateId) || state.suggestedMerges.find((candidate) => (
          candidate.primaryId === primaryId && candidate.secondaryId === secondaryId
        ) || (
          candidate.primaryId === secondaryId && candidate.secondaryId === primaryId
        ));
        const authoritativeCandidateId = candidateId || reviewedCandidate?.candidateId;
        if (!authoritativeCandidateId && (!state.entities.some((entity) => entity.id === primaryId) || !state.entities.some((entity) => entity.id === secondaryId))) return false;
        try {
          if (authoritativeCandidateId) {
            // Candidate approval is one authoritative server transaction: it
            // resolves stale/transitive ids, rewires evidence/relationships,
            // records the redirect, and marks the candidate merged together.
            await intelRuntimeClient.mergeWorldMemoryIdentityCandidate(authoritativeCandidateId);
          } else {
            await intelRuntimeClient.mergeWorldMemoryObjects(primaryId, secondaryId);
          }
          set((current) => ({
            suggestedMerges: current.suggestedMerges.filter((candidate) => (
              candidate.primaryId !== secondaryId && candidate.secondaryId !== secondaryId
              && candidate.primaryId !== primaryId && candidate.secondaryId !== primaryId
            )),
          }));
          await get().hydrateFromUnifiedMemory();
          return true;
        } catch (error) {
          console.warn('Canonical object merge failed; authoritative Unified Memory state was retained.', error);
          await get().hydrateFromUnifiedMemory();
          return false;
        }
      },

      rejectMerge: async (primaryId, secondaryId, candidateId) => {
        const reviewedCandidate = get().suggestedMerges.find((candidate) => candidate.candidateId === candidateId) || get().suggestedMerges.find((candidate) => (
          candidate.primaryId === primaryId && candidate.secondaryId === secondaryId
        ) || (
          candidate.primaryId === secondaryId && candidate.secondaryId === primaryId
        ));
        try{
          if (reviewedCandidate?.candidateId) await intelRuntimeClient.reviewWorldMemoryIdentityCandidate(reviewedCandidate.candidateId, 'rejected');
          else await intelRuntimeClient.keepWorldMemoryEntitiesSeparate(primaryId,secondaryId,'Operator kept this suggested pair separate.');
        }catch(error){set({hydrationError:error instanceof Error?error.message:'The keep-separate decision could not be saved.'});return false;}
        set((state) => ({
          suggestedMerges: state.suggestedMerges.filter((merge) => !(merge.primaryId === primaryId && merge.secondaryId === secondaryId)),
          rejectedMerges: { ...state.rejectedMerges, [`${primaryId}-${secondaryId}`]: true },
        }));
        return true;
      },

      setDrafts: (entities, connections) => {
        set({ draftEntities: entities, draftConnections: connections });
      },

      stageDrafts: (entities, connections) => {
        set((state) => ({
          draftEntities: mergeEntityDrafts(state.draftEntities, entities),
          draftConnections: mergeEntityDrafts(state.draftConnections, connections),
        }));
      },

      commitDrafts: async () => {
        const state = get();
        const plan = planEntityDraftCommit({
          entities: state.entities,
          connections: state.connections,
          draftEntities: state.draftEntities,
          draftConnections: state.draftConnections,
        });
        const payloadIdentity = {
          objects: plan.entityUpserts.map(({ entity, action }) => [entity.id, entity.updatedAt, action]),
          relations: plan.connectionUpserts.map((connection) => [connection.id, connection.source, connection.relationType || connection.label, connection.target]),
        };
        try {
          const result = await intelRuntimeClient.commitWorldMemoryPromotionBatch({
            idempotencyKey: `entity-staging:${stableHash(JSON.stringify(payloadIdentity))}`,
            producerId: 'entity-staging-review',
            objects: plan.entityUpserts.map(({ entity, action }) => ({
              clientRef: entity.id,
              object: entityWorldMemoryInput(entity, action),
            })),
            relations: plan.connectionUpserts.map((connection) => ({
              clientRef: connection.id,
              sourceRef: connection.source,
              targetRef: connection.target,
              relation: (() => {
                const relation = connectionWorldMemoryInput(connection, 'created', plan.entities);
                return {
                  ...relation,
                  // Reaching commitDrafts requires an explicit operator click in
                  // the staging UI. Record that review without upgrading the
                  // relation beyond draft status.
                  metadata: { ...(relation.metadata || {}), operatorReviewed: true },
                };
              })(),
            })),
          });
          const canonicalIds = new Map(result.objects.map((entry) => [entry.clientRef, entry.object.id]));
          const canonicalRelationIds = new Map(result.relations.map((entry) => [entry.clientRef, entry.relation.id]));
          const remapEntity = (entity: Entity): Entity => canonicalIds.has(entity.id) ? { ...entity, id: canonicalIds.get(entity.id)! } : entity;
          const remapConnection = (connection: Connection): Connection | null => {
            const source = canonicalIds.get(connection.source) || connection.source;
            const target = canonicalIds.get(connection.target) || connection.target;
            if (source === target) return null;
            return { ...connection, id: canonicalRelationIds.get(connection.id) || connection.id, source, target };
          };
          const entities = plan.entities.map(remapEntity);
          const connections = plan.connections.map(remapConnection).filter((connection): connection is Connection => Boolean(connection));
          const serverStagedRefs = new Set(result.relationCandidates.map((candidate) => candidate.clientRef));
          const serverStaged = plan.connectionUpserts
            .filter((connection) => serverStagedRefs.has(connection.id))
            .map((connection) => remapConnection({ ...connection, status: 'draft', metadata: { ...(connection.metadata || {}), serverStaged: true } }))
            .filter((connection): connection is Connection => Boolean(connection));
          const retainedDrafts = [...plan.stagedConnections, ...serverStaged]
            .map(remapConnection)
            .filter((connection): connection is Connection => Boolean(connection));
          set({ entities, connections, draftEntities: [], draftConnections: retainedDrafts, hydrationError: null });
        } catch (error) {
          set({ hydrationError: error instanceof Error ? error.message : 'Staging commit failed.' });
          console.warn('Transactional Entity staging commit failed; drafts were retained.', error);
          throw error;
        }
      },

      clearDrafts: () => {
        set({ draftEntities: [], draftConnections: [] });
      },
    }),
    {
      name: 'entity-storage',
      storage: createJSONStorage(() => createQuotaSafeStorage()),
      version: 2,
      migrate: (persistedState) => persistedState as EntityState,
      partialize: (state) => ({
        draftEntities: state.draftEntities,
        draftConnections: state.draftConnections,
        suggestedMerges: state.suggestedMerges,
        rejectedMerges: state.rejectedMerges,
        isFrozen: state.isFrozen,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        if (typeof window === 'undefined') return;
        // Deliver inspector edits a previous session could not (local server writes only; no model calls).
        void getEntityMemoryDelivery().then((delivery) => delivery.resume()).then((delivered) => {
          if (delivered) window.dispatchEvent(new CustomEvent('world-memory:invalidated'));
        }).catch((error) => console.warn('Pending Unified Memory edits could not be resumed; they remain saved locally.', error));
        const legacyEntities = Array.isArray(state.entities) ? state.entities : [];
        const legacyConnections = Array.isArray(state.connections) ? state.connections : [];
        if (legacyEntities.length || legacyConnections.length) {
          void syncEntityDatabaseToWorldMemory(legacyEntities, legacyConnections, 'legacy_entity_store_v1')
            .catch((error) => console.warn('Legacy Entity Database migration failed; the local snapshot remains available for retry.', error))
            .finally(() => void useEntityStore.getState().hydrateFromUnifiedMemory());
        }
      },
    },
  ),
);

// Two sessions at once: read another window's save before the next one (platform/sessions/crossWindowStores.ts).
followOtherWindows(useEntityStore);
