import assert from 'node:assert/strict';
import {
  assertWorldMemoryProducerMaySubmitFromClient,
  assertWorldMemoryWriteEffectsWithinBudget,
  getWorldMemoryProducerPolicy,
  resolveWorldMemoryProjectionPolicy,
} from '../src/features/unified-memory/runtime/worldMemoryWritePolicy';
import {
  resolveWorldMemoryReadPolicy,
  worldMemoryReadPolicyFingerprint,
} from '../src/features/unified-memory/runtime/worldMemoryReadPolicy';

const reviewedPackets = getWorldMemoryProducerPolicy('intelligence-packet-reviewed');
for (const producerId of ['research-source-retain', 'research-analysis-retain', 'research-retention-project']) {
  assert.throws(() => assertWorldMemoryProducerMaySubmitFromClient(producerId), /server-only/);
}
assert.throws(() => assertWorldMemoryWriteEffectsWithinBudget(getWorldMemoryProducerPolicy('research-retention-project'), { sources: 0, candidateObjects: 2, candidateRelations: 0 }), /write-effect budget exceeded/);
assert.equal(reviewedPackets.originClass, 'operator_assertion');
assert.equal(reviewedPackets.projectionPolicy, 'stage_candidates');
assert.equal(assertWorldMemoryProducerMaySubmitFromClient('entity-staging-review').allowClientSubmission, true);
assert.throws(
  () => assertWorldMemoryProducerMaySubmitFromClient('canonical-news-ingest'),
  /server-only/,
);
assert.throws(
  () => assertWorldMemoryProducerMaySubmitFromClient('canonical-news-promote'),
  /server-only/,
);
const newsPromote = getWorldMemoryProducerPolicy('canonical-news-promote');
assert.equal(newsPromote.allowClientSubmission, false);
assert.equal(newsPromote.projectionPolicy, 'promote_reviewed');
assert.equal(newsPromote.maxCandidateObjectsPerRequest, 14);
assert.equal(newsPromote.maxCandidateRelationsPerRequest, 13);
assert.throws(
  () => getWorldMemoryProducerPolicy('unknown-producer'),
  /Unknown World Memory producer/,
);

assert.equal(
  resolveWorldMemoryProjectionPolicy('stage_candidates', 'observations_only'),
  'observations_only',
);
assert.equal(
  resolveWorldMemoryProjectionPolicy('promote_reviewed', 'stage_candidates'),
  'stage_candidates',
);
assert.throws(
  () => resolveWorldMemoryProjectionPolicy('observations_only', 'promote_reviewed'),
  /cannot be elevated/,
);
assert.throws(
  () => resolveWorldMemoryProjectionPolicy('scenario_only', 'observations_only'),
  /Scenario output cannot be projected into factual memory/,
);
assert.throws(
  () => resolveWorldMemoryProjectionPolicy('stage_candidates', 'scenario_only'),
  /cannot relabel writes as scenario output/,
);

assert.doesNotThrow(() => assertWorldMemoryWriteEffectsWithinBudget(
  getWorldMemoryProducerPolicy('entity-staging-review'),
  { sources: 1, candidateObjects: 500, candidateRelations: 1_000 },
));
assert.throws(
  () => assertWorldMemoryWriteEffectsWithinBudget(
    getWorldMemoryProducerPolicy('entity-staging-review'),
    { sources: 1, candidateObjects: 501, candidateRelations: 1_000 },
  ),
  /write-effect budget exceeded/,
);

for(const producerId of ['canonical-news-promote','canonical-news-auto-promote']){
 const policy=getWorldMemoryProducerPolicy(producerId);
 assert.equal(policy.allowClientSubmission,false);assert.equal(policy.maxSourcesPerRequest,0);
 assert.doesNotThrow(()=>assertWorldMemoryWriteEffectsWithinBudget(policy,{sources:0,candidateObjects:14,candidateRelations:13}));
 assert.throws(()=>assertWorldMemoryWriteEffectsWithinBudget(policy,{sources:0,candidateObjects:15,candidateRelations:13}),/write-effect budget exceeded/);
 assert.throws(()=>assertWorldMemoryWriteEffectsWithinBudget(policy,{sources:0,candidateObjects:14,candidateRelations:14}),/write-effect budget exceeded/);
}

const factual = resolveWorldMemoryReadPolicy('factual-default');
const scenario = resolveWorldMemoryReadPolicy('scenario');
assert.deepEqual(scenario.objectEpistemicClasses, ['hypothesis', 'assumption']);
assert.deepEqual(scenario.relationEpistemicStatuses, ['hypothetical', 'assumed']);
assert.equal(factual.objectEpistemicClasses.includes('hypothesis'), false);
assert.notEqual(
  worldMemoryReadPolicyFingerprint(factual),
  worldMemoryReadPolicyFingerprint(scenario),
);
assert.equal(
  worldMemoryReadPolicyFingerprint(factual),
  worldMemoryReadPolicyFingerprint(resolveWorldMemoryReadPolicy('factual-default')),
);
