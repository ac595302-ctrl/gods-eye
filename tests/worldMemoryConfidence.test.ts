import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aggregateWorldMemoryConfidence } from '../src/features/unified-memory/runtime/worldMemoryConfidence';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import type { WorldMemoryConfidenceContribution } from '../src/types/worldMemory';

function contribution(
  input: Partial<WorldMemoryConfidenceContribution>
    & Pick<WorldMemoryConfidenceContribution, 'id' | 'dependencyGroupId'>,
): WorldMemoryConfidenceContribution {
  return {
    targetType: 'object',
    targetId: 'pure-target',
    contributionType: 'source_support',
    direction: 1,
    weight: 1,
    extractionScore: 0.8,
    identityResolutionScore: 0.8,
    relationshipSupportScore: 0.8,
    sourceReliabilityScore: 0.8,
    evidenceHash: input.id,
    metadata: {},
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    dependencyGroupKey: input.dependencyGroupId,
    dependencyGroupType: 'test',
    sourceId: null,
    ...input,
  };
}

const oneGroup = aggregateWorldMemoryConfidence({
  targetType: 'object',
  targetId: 'pure-target',
  contributions: [contribution({ id: 'a', dependencyGroupId: 'group-a' })],
});
const duplicateSameGroup = aggregateWorldMemoryConfidence({
  targetType: 'object',
  targetId: 'pure-target',
  contributions: [
    contribution({ id: 'a', dependencyGroupId: 'group-a' }),
    contribution({ id: 'a-duplicate', dependencyGroupId: 'group-a', weight: 0.6 }),
  ],
});
assert.equal(
  duplicateSameGroup.finalConfidence,
  oneGroup.finalConfidence,
  'dependent duplicate support must not amplify confidence',
);
assert.equal(
  duplicateSameGroup.sourceReliabilityScore,
  oneGroup.sourceReliabilityScore,
  'dependent duplicates must not skew component scorecards',
);

const twoIndependentGroups = aggregateWorldMemoryConfidence({
  targetType: 'object',
  targetId: 'pure-target',
  contributions: [
    contribution({ id: 'a', dependencyGroupId: 'group-a' }),
    contribution({ id: 'b', dependencyGroupId: 'group-b' }),
  ],
});
assert.ok(twoIndependentGroups.finalConfidence > oneGroup.finalConfidence);

const contradicted = aggregateWorldMemoryConfidence({
  targetType: 'object',
  targetId: 'pure-target',
  contributions: [
    contribution({ id: 'a', dependencyGroupId: 'group-a' }),
    contribution({ id: 'b', dependencyGroupId: 'group-b' }),
    contribution({
      id: 'c',
      dependencyGroupId: 'group-c',
      direction: -1,
      contributionType: 'source_contradiction',
      weight: 1.2,
    }),
  ],
});
assert.ok(contradicted.finalConfidence < twoIndependentGroups.finalConfidence);
assert.equal(contradicted.calibratedProbability, false);
assert.equal(
  aggregateWorldMemoryConfidence({
    targetType: 'object',
    targetId: 'pure-target',
    contributions: [
      contribution({ id: 'a', dependencyGroupId: 'group-a' }),
      contribution({ id: 'b', dependencyGroupId: 'group-b' }),
    ],
  }).finalConfidence,
  aggregateWorldMemoryConfidence({
    targetType: 'object',
    targetId: 'pure-target',
    contributions: [
      contribution({ id: 'b', dependencyGroupId: 'group-b' }),
      contribution({ id: 'a', dependencyGroupId: 'group-a' }),
    ],
  }).finalConfidence,
  'confidence aggregation must be order independent',
);

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-confidence-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
process.env.GODS_EYE_WORLD_MEMORY_CONFIDENCE_MODE = 'active';
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
try {
  const object = store.upsertWorldMemoryObject({
    id: 'confidence-object',
    kind: 'entity',
    subtype: 'organization',
    displayLabel: 'Confidence Object',
    confidence: 0.5,
    reviewStatus: 'unreviewed',
    epistemicClass: 'asserted_claim',
    quarantineStatus: 'clear',
  });
  const first = store.upsertWorldMemoryConfidenceContribution({
    targetType: 'object',
    targetId: object.id,
    contributionType: 'source_support',
    dependencyGroupKey: 'publisher:a',
    direction: 1,
    weight: 1,
    extractionScore: 0.8,
    identityResolutionScore: 0.8,
    relationshipSupportScore: 0.8,
    sourceReliabilityScore: 0.8,
    evidenceHash: 'evidence-a',
  });
  const afterFirst = first.scorecard!.finalConfidence;
  const duplicate = store.upsertWorldMemoryConfidenceContribution({
    targetType: 'object',
    targetId: object.id,
    contributionType: 'source_support',
    dependencyGroupKey: 'publisher:a',
    direction: 1,
    weight: 0.5,
    extractionScore: 0.5,
    identityResolutionScore: 0.5,
    relationshipSupportScore: 0.5,
    sourceReliabilityScore: 0.5,
    evidenceHash: 'evidence-a-duplicate',
  });
  assert.equal(
    duplicate.scorecard!.finalConfidence,
    afterFirst,
    'same dependency group must remain one independent support group',
  );
  const second = store.upsertWorldMemoryConfidenceContribution({
    targetType: 'object',
    targetId: object.id,
    contributionType: 'source_support',
    dependencyGroupKey: 'publisher:b',
    direction: 1,
    weight: 1,
    extractionScore: 0.9,
    identityResolutionScore: 0.9,
    relationshipSupportScore: 0.9,
    sourceReliabilityScore: 0.9,
    evidenceHash: 'evidence-b',
  });
  assert.ok(second.scorecard!.finalConfidence > afterFirst);
  const contradiction = store.upsertWorldMemoryConfidenceContribution({
    targetType: 'object',
    targetId: object.id,
    contributionType: 'source_contradiction',
    dependencyGroupKey: 'publisher:c',
    direction: -1,
    weight: 1.3,
    extractionScore: 0.9,
    identityResolutionScore: 0.9,
    relationshipSupportScore: 0.9,
    sourceReliabilityScore: 0.9,
    evidenceHash: 'contradiction-c',
  });
  assert.ok(contradiction.scorecard!.finalConfidence < second.scorecard!.finalConfidence);
  assert.equal(
    store.getWorldMemoryObject(object.id, true)?.confidence,
    contradiction.scorecard!.finalConfidence,
    'active mode must publish computed confidence',
  );
  assert.equal(store.getWorldMemoryObject(object.id, true)?.calibratedProbability, false);
  assert.equal(store.deleteWorldMemoryConfidenceContribution(second.contribution.id), true);
  const afterDelete = store.getWorldMemoryConfidenceScorecard('object', object.id);
  assert.ok(
    afterDelete.scorecard.finalConfidence < contradiction.scorecard!.finalConfidence,
    'removing an independent support contribution must lower confidence',
  );

  const source = store.ingestWorldMemoryPacket({
    id: 'confidence-source',
    title: 'Confidence source',
    sourceApp: 'confidence-test',
    sourceKind: 'app_data',
    text: 'Confidence evidence source.',
  }, { materializeCanonical: false });
  const sourced = store.upsertWorldMemoryConfidenceContribution({
    targetType: 'object',
    targetId: object.id,
    sourceId: source.source.id,
    contributionType: 'source_support',
    direction: 1,
    weight: 1,
    extractionScore: 0.9,
    identityResolutionScore: 0.9,
    relationshipSupportScore: 0.9,
    sourceReliabilityScore: 0.9,
    evidenceHash: 'source-evidence',
  });
  const beforeSourceDelete = sourced.scorecard!.finalConfidence;
  store.deleteWorldMemorySource(source.source.id, { reason: 'confidence_test' });
  const afterSourceDelete = store.getWorldMemoryConfidenceScorecard('object', object.id);
  assert.ok(
    afterSourceDelete.scorecard.finalConfidence < beforeSourceDelete,
    'deleting a supporting source must deactivate its contribution and lower confidence',
  );


  const replacementSourceId = 'confidence-replacement-source';
  store.ingestWorldMemoryPacket({
    id: replacementSourceId,
    title: 'Alderstone observation',
    sourceApp: 'confidence-test',
    sourceKind: 'app_data',
    text: 'Alderstone Holdings appeared in the first observation.',
    entities: ['Alderstone Holdings'],
  });
  const alderstone = store.listWorldMemoryObjects({
    query: 'Alderstone Holdings',
    includeDeleted: true,
    limit: 20,
  }).objects.find((candidate) => candidate.displayLabel === 'Alderstone Holdings');
  assert.ok(alderstone, 'first source projection must create the original object');
  assert.equal(
    store.listWorldMemoryConfidenceContributions('object', alderstone.id)
      .some((entry) => entry.sourceId === replacementSourceId && entry.isActive),
    true,
  );

  store.ingestWorldMemoryPacket({
    id: replacementSourceId,
    title: 'Briarstone observation',
    sourceApp: 'confidence-test',
    sourceKind: 'app_data',
    text: 'Briarstone Logistics appeared in the replacement observation.',
    entities: ['Briarstone Logistics'],
  });
  const staleContributions = store.listWorldMemoryConfidenceContributions('object', alderstone.id)
    .filter((entry) => entry.sourceId === replacementSourceId);
  assert.ok(staleContributions.length > 0);
  assert.equal(
    staleContributions.every((entry) => entry.isActive === false),
    true,
    'replacing a source projection must deactivate contributions for objects no longer present',
  );
  const briarstone = store.listWorldMemoryObjects({
    query: 'Briarstone Logistics',
    includeDeleted: true,
    limit: 20,
  }).objects.find((candidate) => candidate.displayLabel === 'Briarstone Logistics');
  assert.ok(briarstone, 'replacement source projection must create the new object');
  assert.equal(
    store.listWorldMemoryConfidenceContributions('object', briarstone.id)
      .some((entry) => entry.sourceId === replacementSourceId && entry.isActive),
    true,
    'replacement source projection must activate only current object contributions',
  );
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
  delete process.env.GODS_EYE_WORLD_MEMORY_CONFIDENCE_MODE;
}

const shadowDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-confidence-shadow-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(shadowDirectory, 'world-memory');
const shadowStore = new IntelRuntimeStore(path.join(shadowDirectory, 'runtime.sqlite'));
try {
  const object = shadowStore.upsertWorldMemoryObject({
    id: 'shadow-confidence-object',
    kind: 'entity',
    subtype: 'organization',
    displayLabel: 'Shadow Confidence Object',
    confidence: 0.42,
  });
  const revisionBeforeShadowContribution = shadowStore.getWorldMemoryGraphRevision();
  shadowStore.upsertWorldMemoryConfidenceContribution({
    targetType: 'object',
    targetId: object.id,
    contributionType: 'source_support',
    dependencyGroupKey: 'shadow-independent',
    direction: 1,
    weight: 1,
    extractionScore: 0.95,
    identityResolutionScore: 0.95,
    relationshipSupportScore: 0.95,
    sourceReliabilityScore: 0.95,
    evidenceHash: 'shadow-support',
  });
  const result = shadowStore.getWorldMemoryConfidenceScorecard('object', object.id);
  assert.equal(result.mode, 'shadow');
  assert.notEqual(result.computedConfidence, null);
  assert.equal(
    shadowStore.getWorldMemoryObject(object.id, true)?.confidence,
    0.5,
    'shadow mode must not replace legacy confidence',
  );
  assert.equal(
    shadowStore.getWorldMemoryGraphRevision(),
    revisionBeforeShadowContribution,
    'shadow scorecard updates must not invalidate graph revisions',
  );
  assert.throws(
    () => shadowStore.upsertWorldMemoryConfidenceContribution({
      targetType: 'object',
      targetId: object.id,
      contributionType: 'invalid' as never,
      direction: 1,
    }),
    /type is invalid/i,
  );
} finally {
  shadowStore.close();
  fs.rmSync(shadowDirectory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('World Memory confidence contribution tests passed.');
