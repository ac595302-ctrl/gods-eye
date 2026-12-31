import assert from 'node:assert/strict';
import { evaluateWorldMemoryRelationAdmission } from '../src/features/unified-memory/runtime/worldMemoryRelationGuard';

const structural = evaluateWorldMemoryRelationAdmission({
  requestedRelationType: 'contains',
  sourceKind: 'entity',
  targetKind: 'entity',
});
assert.equal(structural.disposition, 'allow');
assert.equal(structural.validationStatus, 'valid');
assert.equal(structural.epistemicStatus, 'observed');

const unsupported = evaluateWorldMemoryRelationAdmission({
  requestedRelationType: 'best_friends_with',
  sourceKind: 'entity',
  targetKind: 'entity',
});
assert.equal(unsupported.disposition, 'stage');
assert.equal(unsupported.validationStatus, 'unknown_relation_type');
assert.equal(unsupported.factualByDefault, false);

const invalidEndpoint = evaluateWorldMemoryRelationAdmission({
  requestedRelationType: 'causes',
  sourceKind: 'entity',
  targetKind: 'event',
  evidence: [{ text: 'A reviewed source explicitly supports this causal statement.' }],
});
assert.equal(invalidEndpoint.disposition, 'stage');
assert.equal(invalidEndpoint.validationStatus, 'invalid_source_kind');

const missingEvidence = evaluateWorldMemoryRelationAdmission({
  requestedRelationType: 'linked_to',
  sourceKind: 'entity',
  targetKind: 'entity',
});
assert.equal(missingEvidence.disposition, 'stage');
assert.equal(missingEvidence.validationStatus, 'evidence_required');

const supported = evaluateWorldMemoryRelationAdmission({
  requestedRelationType: 'linked_to',
  sourceKind: 'entity',
  targetKind: 'entity',
  evidence: [{ sourceId: 'source-1' }],
});
assert.equal(supported.disposition, 'allow');
assert.equal(supported.validationStatus, 'valid');

const reviewed = evaluateWorldMemoryRelationAdmission({
  requestedRelationType: 'linked_to',
  sourceKind: 'entity',
  targetKind: 'entity',
  operatorReviewed: true,
});
assert.equal(reviewed.disposition, 'allow');
