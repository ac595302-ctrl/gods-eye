/** The confidence a record starts with, before any evidence is linked to it.
 *
 * A starting confidence is a fact about one record, so it is kept on that record: two columns, written with the row that
 * is being written anyway. It used to be a row of the contribution ledger with a dependency group of its own, six random
 * index pages for every object and every relation of every article, to hold one number nothing else shares (measured
 * 1 Dec 2026: 34 of the 122 pages an article writes; 325,000 such pairs, about 380 MB, on the operator's store).
 *
 * Readers see the same contribution as before: `startingContribution` builds it from the row. A change that edits the
 * ledger itself (a merge, a split, a withdrawal, an operator's deletion) first calls the store's
 * `keepStartingConfidenceInLedger`, so that the history of that change stays whole. Records written before this keep
 * their ledger row and are read from it. */
import crypto from 'node:crypto';
import type { WorldMemoryConfidenceContributionInput, WorldMemoryConfidenceTargetType } from '../../../../types/worldMemory';

export const STARTING_CONFIDENCE_TYPE = 'legacy_baseline' as const;
const ID_PREFIX = 'wmstart';

export type StartingConfidenceRow = {
  id: string; starting_confidence: number | null; starting_direction: number | null;
  /** Relations only. */
  relation_key?: string; relation_type?: string;
  created_at: string; updated_at: string;
};

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
export const startingGroupKey = (type: WorldMemoryConfidenceTargetType, id: string) => `manual:${type}:${id}:${STARTING_CONFIDENCE_TYPE}`;
export const dependencyGroupId = (groupKey: string) => `wmdep_${sha256(groupKey).slice(0, 24)}`;

/** The parts of a starting confidence that follow from the record itself. */
function recordDefaults(type: WorldMemoryConfidenceTargetType, row: Pick<StartingConfidenceRow, 'relation_key' | 'relation_type'>, confidence: number) {
  return type === 'object'
    ? { extractionScore: 0.5, identityResolutionScore: 0.8, relationshipSupportScore: 0.5, evidenceHash: 'object-upsert:manual:direct', metadata: { role: 'direct', extractionMethod: 'operator' } }
    : { extractionScore: 0.5, identityResolutionScore: 0.7, relationshipSupportScore: confidence, evidenceHash: `relation-upsert:${row.relation_key}`, metadata: { relationType: row.relation_type } };
}

/** True when a contribution is a plain starting confidence: everything but its number follows from the record. Anything
 * else (a source, a role, another weight) belongs in the ledger. */
export function isPlainStartingConfidence(input: WorldMemoryConfidenceContributionInput, record: Pick<StartingConfidenceRow, 'relation_key' | 'relation_type'>) {
  if (input.contributionType !== STARTING_CONFIDENCE_TYPE || input.sourceId || input.id || input.dependencyGroupKey || input.dependencyGroupType || input.isActive === false || (input.weight ?? 1) !== 1) return false;
  const confidence = Number(input.sourceReliabilityScore);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return false;
  const expected = recordDefaults(input.targetType, record, confidence);
  return input.extractionScore === expected.extractionScore && input.identityResolutionScore === expected.identityResolutionScore
    && input.relationshipSupportScore === expected.relationshipSupportScore && input.evidenceHash === expected.evidenceHash
    && JSON.stringify(input.metadata || {}) === JSON.stringify(expected.metadata);
}

/** The contribution a record's starting confidence stands for, as the ledger would return it; null when it has none. */
export function startingContribution(type: WorldMemoryConfidenceTargetType, row: StartingConfidenceRow | undefined) {
  if (!row || row.starting_confidence == null) return null;
  const confidence = Number(row.starting_confidence), defaults = recordDefaults(type, row, confidence), groupKey = startingGroupKey(type, row.id);
  return {
    id: `${ID_PREFIX}:${type}:${row.id}`, targetType: type, targetId: row.id, sourceId: null,
    dependencyGroupId: dependencyGroupId(groupKey), dependencyGroupKey: groupKey, dependencyGroupType: 'manual',
    contributionType: STARTING_CONFIDENCE_TYPE, direction: (Number(row.starting_direction) < 0 ? -1 : 1) as 1 | -1, weight: 1,
    ...defaults, sourceReliabilityScore: confidence, isActive: true, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** The record named by a starting contribution's id, or null for a ledger id. */
export function startingContributionTarget(contributionId: string): { type: WorldMemoryConfidenceTargetType; id: string } | null {
  const match = /^wmstart:(object|relation):(.+)$/.exec(contributionId);
  return match ? { type: match[1] as WorldMemoryConfidenceTargetType, id: match[2] } : null;
}
