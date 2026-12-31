import type { WorldMemoryObjectKind } from '../../../types/worldMemory';
import type { Connection, Entity, EntityType } from '../../../store/useEntityStore';
import { evaluateWorldMemoryRelationAdmission } from './worldMemoryRelationGuard';

export interface PlannedEntityUpsert {
  entity: Entity;
  action: 'created' | 'updated';
}

export interface EntityDraftCommitPlan {
  entities: Entity[];
  connections: Connection[];
  entityUpserts: PlannedEntityUpsert[];
  connectionUpserts: Connection[];
  stagedConnections: Connection[];
  idMap: Map<string, string>;
  skippedConnectionIds: string[];
  stagedConnectionIds: string[];
}

export interface EntityDraftCommitInput {
  entities: Entity[];
  connections: Connection[];
  draftEntities: Entity[];
  draftConnections: Connection[];
  createId?: () => string;
  now?: () => number;
}

function normalized(value: unknown) {
  return String(value || '').normalize('NFKC').trim().toLowerCase();
}

function entityMatchesDraft(entity: Entity, draft: Entity) {
  if (entity.type !== draft.type) return false;
  const draftName = normalized(draft.name);
  if (!draftName) return false;
  if (normalized(entity.name) === draftName) return true;
  return Boolean(entity.aliases?.some((alias) => normalized(alias) === draftName));
}

function mergeDescription(current: string, incoming: string) {
  const existing = String(current || '').trim();
  const next = String(incoming || '').trim();
  if (!next || existing.includes(next)) return existing;
  return existing ? `${existing}\n\n${next}` : next;
}

function connectionIdentity(connection: Pick<Connection, 'source' | 'target' | 'label' | 'relationType'>) {
  const relation = normalized(connection.relationType || connection.label) || 'linked_to';
  return `${connection.source}|${relation}|${connection.target}`;
}

function entityTypeToWorldMemoryKind(type: EntityType): WorldMemoryObjectKind {
  if (type === 'event' || type === 'location') return type;
  return 'entity';
}

function relationEvidence(connection: Connection) {
  const text = String(connection.evidence || '').trim();
  return text ? [{ text }] : [];
}

/**
 * Plans one staging commit without touching persistence. Only newly-created or
 * materially-changed records are returned as upserts, preventing a small import
 * from rewriting the entire hydrated catalog. Unsupported relations remain in
 * the draft queue with canonical endpoint remaps and validation diagnostics.
 */
export function planEntityDraftCommit(input: EntityDraftCommitInput): EntityDraftCommitPlan {
  const createId = input.createId || (() => crypto.randomUUID());
  const now = input.now || Date.now;
  const entities = [...input.entities];
  const connections = [...input.connections];
  const idMap = new Map<string, string>();
  const entityUpsertsById = new Map<string, PlannedEntityUpsert>();
  const connectionUpserts: Connection[] = [];
  const stagedConnections: Connection[] = [];
  const skippedConnectionIds: string[] = [];
  const stagedConnectionIds: string[] = [];

  for (const draft of input.draftEntities) {
    const existingIndex = entities.findIndex((entity) => entityMatchesDraft(entity, draft));
    if (existingIndex >= 0) {
      const existing = entities[existingIndex];
      idMap.set(draft.id, existing.id);
      const description = mergeDescription(existing.description, draft.description);
      const incomingAliases = (draft.aliases || []).map(String).filter(Boolean);
      const aliases = Array.from(new Set([...(existing.aliases || []), ...incomingAliases]));
      const changed = description !== existing.description
        || aliases.length !== (existing.aliases || []).length;
      if (changed) {
        const updated: Entity = {
          ...existing,
          description,
          aliases,
          updatedAt: now(),
        };
        entities[existingIndex] = updated;
        entityUpsertsById.set(updated.id, { entity: updated, action: 'updated' });
      }
      continue;
    }

    const realId = createId();
    idMap.set(draft.id, realId);
    const createdAt = now();
    const created: Entity = {
      ...draft,
      id: realId,
      aliases: draft.aliases || [],
      metadata: {
        ...(draft.metadata || {}),
        reviewStatus: 'unreviewed',
        reviewSource: 'staging_import',
      },
      createdAt,
      updatedAt: createdAt,
    };
    entities.push(created);
    entityUpsertsById.set(created.id, { entity: created, action: 'created' });
  }

  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  const existingConnectionKeys = new Set(connections.map(connectionIdentity));

  for (const draft of input.draftConnections) {
    const sourceId = idMap.get(draft.source) || draft.source;
    const targetId = idMap.get(draft.target) || draft.target;
    const sourceEntity = entityById.get(sourceId);
    const targetEntity = entityById.get(targetId);
    if (!sourceEntity || !targetEntity || sourceId === targetId) {
      skippedConnectionIds.push(draft.id);
      continue;
    }

    const admission = evaluateWorldMemoryRelationAdmission({
      requestedRelationType: draft.relationType || draft.label,
      sourceKind: entityTypeToWorldMemoryKind(sourceEntity.type),
      targetKind: entityTypeToWorldMemoryKind(targetEntity.type),
      evidence: relationEvidence(draft),
      operatorReviewed: draft.metadata?.operatorReviewed === true,
    });
    const candidateMetadata = {
      ...(draft.metadata || {}),
      reviewSource: 'staging_import',
      extractionConfidence: draft.confidence ?? draft.strength,
      validationStatus: admission.validationStatus,
      validationReason: admission.reason,
      epistemicStatus: admission.epistemicStatus,
      factualByDefault: admission.factualByDefault,
      persistenceDisposition: admission.disposition,
    };

    if (admission.disposition === 'stage') {
      const staged: Connection = {
        ...draft,
        source: sourceId,
        target: targetId,
        relationType: admission.normalizedRelationType || draft.relationType,
        direction: admission.definition?.direction || draft.direction || 'directed',
        updatedAt: now(),
        status: 'draft',
        metadata: candidateMetadata,
      };
      stagedConnections.push(staged);
      stagedConnectionIds.push(staged.id);
      continue;
    }

    const candidate: Connection = {
      ...draft,
      id: createId(),
      source: sourceId,
      target: targetId,
      relationType: admission.normalizedRelationType || draft.relationType,
      direction: admission.definition?.direction || draft.direction || 'directed',
      createdAt: now(),
      updatedAt: now(),
      status: 'draft',
      metadata: candidateMetadata,
    };
    const key = connectionIdentity(candidate);
    if (existingConnectionKeys.has(key)) {
      skippedConnectionIds.push(draft.id);
      continue;
    }
    existingConnectionKeys.add(key);
    connections.push(candidate);
    connectionUpserts.push(candidate);
  }

  return {
    entities,
    connections,
    entityUpserts: Array.from(entityUpsertsById.values()),
    connectionUpserts,
    stagedConnections,
    idMap,
    skippedConnectionIds,
    stagedConnectionIds,
  };
}
