import type { Database } from 'better-sqlite3';
import type { ConfidenceEvidence } from '../../../../features/unified-memory/runtime/worldMemoryConfidence';
import { dependencyGroupId, startingGroupKey } from './startingConfidence';

type Evidence = Array<ConfidenceEvidence & { isActive: number }>;
export type GroupChange = { before: Evidence; after: Evidence; checkRowCount?: boolean };

/** During one source write, take the before/after rows of just the affected group
 * on busy objects. Sources sharing a group still compete for its strongest piece
 * of evidence. Never carry a score or a ledger row beyond this transaction.
 *
 * Small targets, mixed groups, an unusually large group or a starting contribution
 * that may live on the object itself go through the existing full read. */
export function sourceObjectChanges(
  db: Database,
  sourceId: string,
  minRows: number,
  readGroup: (objectId: string, groupId: string) => Evidence,
): (objectId: string) => GroupChange | undefined {
  const pending = new Map<string, { groupId: string; before: Evidence }>();
  if (!db.inTransaction) return () => undefined;
  // Before ANALYZE, SQLite may walk every object to satisfy GROUP BY.
  // Restrict the first lookup to this source with the index from migration 32.
  const affected = db.prepare(`
    SELECT c.target_id AS objectId, MIN(c.dependency_group_id) AS groupId
    FROM intel_world_memory_confidence_contributions c INDEXED BY idx_wm_confidence_source
    WHERE c.source_id = ? AND c.target_type = 'object'
    GROUP BY c.target_id
    HAVING MIN(c.dependency_group_id) = MAX(c.dependency_group_id)
      AND EXISTS (
        SELECT 1 FROM intel_world_memory_confidence_contributions other
        WHERE other.target_type = 'object' AND other.target_id = c.target_id LIMIT 1 OFFSET ?
      )
      AND NOT EXISTS (
        SELECT 1 FROM intel_world_memory_confidence_contributions sibling
        WHERE sibling.dependency_group_id = c.dependency_group_id
          AND sibling.target_type = 'object' AND sibling.target_id = c.target_id LIMIT 1 OFFSET 64
      )
  `).all(sourceId, minRows - 1) as { objectId: string; groupId: string }[];
  for (const { objectId, groupId } of affected) {
    if (!groupId || groupId === dependencyGroupId(startingGroupKey('object', objectId))) continue;
    pending.set(objectId, { groupId, before: readGroup(objectId, groupId) });
  }
  return objectId => {
    const previous = pending.get(objectId);
    if (!previous) return;
    pending.delete(objectId); // Two roles for the same object must never subtract the same evidence twice.
    return { before: previous.before, after: readGroup(objectId, previous.groupId), checkRowCount: true };
  };
}
