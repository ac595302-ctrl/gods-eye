import type { WorldMemoryObjectKind } from '../../../types/worldMemory';
import {
  getWorldMemoryRelationDefinition,
  normalizeWorldMemoryRelationType,
  validateWorldMemoryRelationEndpoints,
  type WorldMemoryRelationDefinition,
} from './worldMemoryRelationOntology';

export interface WorldMemoryRelationAdmissionInput {
  requestedRelationType: string;
  sourceKind: WorldMemoryObjectKind;
  targetKind: WorldMemoryObjectKind;
  evidence?: Array<Record<string, unknown>>;
  operatorReviewed?: boolean;
}

export interface WorldMemoryRelationAdmission {
  disposition: 'allow' | 'stage';
  normalizedRelationType: string;
  definition: WorldMemoryRelationDefinition | null;
  validationStatus:
    | 'valid'
    | 'unknown_relation_type'
    | 'invalid_source_kind'
    | 'invalid_target_kind'
    | 'evidence_required';
  epistemicStatus: string;
  factualByDefault: boolean;
  reason: string | null;
}

function hasReviewableEvidence(evidence: Array<Record<string, unknown>> | undefined) {
  return Boolean(evidence?.some((entry) => {
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    const sourceId = typeof entry.sourceId === 'string' ? entry.sourceId.trim() : '';
    const evidenceRef = typeof entry.evidenceRef === 'string' ? entry.evidenceRef.trim() : '';
    return text.length >= 8 || Boolean(sourceId) || Boolean(evidenceRef);
  }));
}

/**
 * Deterministic admission check shared by staging and direct mutation adapters.
 * Invalid or unsupported relations are staged for review rather than silently
 * converted into a generic factual edge.
 */
export function evaluateWorldMemoryRelationAdmission(
  input: WorldMemoryRelationAdmissionInput,
): WorldMemoryRelationAdmission {
  const normalizedRelationType = normalizeWorldMemoryRelationType(input.requestedRelationType);
  const definition = getWorldMemoryRelationDefinition(normalizedRelationType);
  if (!definition) {
    return {
      disposition: 'stage',
      normalizedRelationType,
      definition: null,
      validationStatus: 'unknown_relation_type',
      epistemicStatus: 'provisional',
      factualByDefault: false,
      reason: 'The requested relation type is not part of the governed ontology.',
    };
  }

  const endpointValidation = validateWorldMemoryRelationEndpoints(
    normalizedRelationType,
    input.sourceKind,
    input.targetKind,
  );
  if (!endpointValidation.valid) {
    return {
      disposition: 'stage',
      normalizedRelationType,
      definition,
      validationStatus: endpointValidation.reason,
      epistemicStatus: 'provisional',
      factualByDefault: definition.factualByDefault,
      reason: `The ${normalizedRelationType} ontology does not permit ${input.sourceKind} → ${input.targetKind}.`,
    };
  }

  if (definition.evidenceRequired && !input.operatorReviewed && !hasReviewableEvidence(input.evidence)) {
    return {
      disposition: 'stage',
      normalizedRelationType,
      definition,
      validationStatus: 'evidence_required',
      epistemicStatus: 'provisional',
      factualByDefault: definition.factualByDefault,
      reason: `The ${normalizedRelationType} relation requires reviewable evidence or an explicit operator review.`,
    };
  }

  return {
    disposition: 'allow',
    normalizedRelationType,
    definition,
    validationStatus: 'valid',
    epistemicStatus: definition.defaultEpistemicStatus,
    factualByDefault: definition.factualByDefault,
    reason: null,
  };
}
