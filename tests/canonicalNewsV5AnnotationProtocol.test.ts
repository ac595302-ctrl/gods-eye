import assert from 'node:assert/strict';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_PROTOCOL,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from './fixtures/canonicalNewsV5Corpus';
import {
  CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE,
  createBlindCanonicalNewsV5AnnotationPacket,
  createCanonicalNewsV5AnnotationExport,
  createCanonicalNewsV5CorpusFreezeManifest,
  createSingleReviewerAnnotationRecord,
  applyCanonicalNewsV5Adjudication,
  applyCanonicalNewsV5AdjudicationSubmissions,
  compareCanonicalNewsV5ReviewerDecisions,
  importCanonicalNewsV5ReviewerSubmissions,
  materializeReviewedCanonicalNewsV5Corpus,
  summarizeCanonicalNewsV5Annotation,
  validateBlindCanonicalNewsV5AnnotationPacket,
  validateCanonicalNewsV5CorpusProtocol,
  validateCanonicalNewsV5ReviewerDecision,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5AnnotationProtocol';

const summary = validateCanonicalNewsV5CorpusProtocol(CANONICAL_NEWS_V5_CORPUS, {
  targetCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetCases,
  targetHeldOutCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetHeldOutCases,
  samplingMatrix: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.samplingMatrix,
});
assert.equal(summary.cases, 100);
assert.equal(summary.heldOutCases, 0);
assert.equal(summary.targetReached, false, 'the baseline must not masquerade as the 600-case target');
assert.equal(summary.compositionComplete, false);
assert.equal(summary.independentAnnotationComplete, false, 'the baseline must remain blocked until a second reviewer exists');
assert.equal(summary.provenanceByKind['screenshot-derived'], 7);
assert.equal(summary.reviewerCountDistribution['1'], 100);
assert.equal(summary.agreement.overall.rate, null, 'single-reviewer material has no agreement denominator');
const freezeManifest = createCanonicalNewsV5CorpusFreezeManifest(CANONICAL_NEWS_V5_CORPUS_VERSION, CANONICAL_NEWS_V5_CORPUS);
assert.equal(freezeManifest.entries.length, 100);
assert.equal(freezeManifest.entries.every((entry) => entry.split === 'regression'), true);
assert.equal(freezeManifest.digest.length, 16);

const firstCase = CANONICAL_NEWS_V5_CORPUS[0]!;
const packet = createBlindCanonicalNewsV5AnnotationPacket(firstCase);
assert.deepEqual(Object.keys(packet).sort(), ['input', 'inputIdentity', 'packetId', 'protocolVersion']);
assert.equal('gold' in packet, false);
assert.equal('prediction' in packet, false);
assert.equal('providerChecks' in packet, false);
assert.equal(JSON.stringify(packet).includes(firstCase.id), false, 'blind packets must not expose descriptive corpus case IDs');
assert.equal(JSON.stringify(packet).includes(firstCase.sourceFamily), false, 'blind packets must not expose source-family labels');
assert.deepEqual(validateBlindCanonicalNewsV5AnnotationPacket(packet), packet);
assert.throws(() => validateBlindCanonicalNewsV5AnnotationPacket({ ...packet, gold: [] }), /unsupported field/);
const artifacts = createCanonicalNewsV5AnnotationExport(CANONICAL_NEWS_V5_CORPUS_PROTOCOL.version, CANONICAL_NEWS_V5_CORPUS, { limit: 2 });
assert.equal(artifacts.blindDocument.packets.length, 2);
assert.equal(artifacts.coordinatorManifest.entries[0]!.caseId, firstCase.id);
assert.throws(() => createCanonicalNewsV5AnnotationExport(CANONICAL_NEWS_V5_CORPUS_PROTOCOL.version, CANONICAL_NEWS_V5_CORPUS, { limit: 101 }), /between 1 and 100/);
const missingTitlePacket = createBlindCanonicalNewsV5AnnotationPacket({
  ...firstCase,
  id: 'missing-title-valid-snippet',
  input: { title: '', snippet: 'Climate briefing', body: '' },
});
assert.equal(validateBlindCanonicalNewsV5AnnotationPacket(missingTitlePacket).input.title, '');
assert.equal('body' in missingTitlePacket.input, false, 'empty optional text is normalized away consistently');

const baseline = firstCase.annotationRecord!.originalDecisions[0]!;
const independent = validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-two',
  reviewContext: { method: 'human', independent: true, predictionExposure: 'none' },
  display: [...baseline.display].reverse(),
});
const comparison = compareCanonicalNewsV5ReviewerDecisions(baseline, independent);
assert.equal(comparison.agreement, false);
assert.equal(comparison.displayDisagreement, true);
const evidenceOrderVariant = validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-three',
  assignments: baseline.assignments.map((assignment) => ({
    ...assignment,
    evidenceMethods: [...(assignment.evidenceMethods || [])].reverse(),
    evidenceFields: [...(assignment.evidenceFields || [])].reverse(),
  })),
});
assert.equal(compareCanonicalNewsV5ReviewerDecisions(baseline, evidenceOrderVariant).agreement, true, 'evidence ordering is not a semantic disagreement');

const firstAssignment = baseline.assignments[0]!;
const bandVariant = validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-band-variant',
  assignments: [{
    ...firstAssignment,
    centralityBand: firstAssignment.centralityBand === 'high' ? 'medium' : 'high',
  }, ...baseline.assignments.slice(1)],
});
assert.equal(compareCanonicalNewsV5ReviewerDecisions(baseline, bandVariant).agreement, false, 'band-only changes are semantic disagreements');
assert.equal(compareCanonicalNewsV5ReviewerDecisions(baseline, bandVariant).annotationDisagreements.length, 1);

const scoreVariant = validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-score-variant',
  assignments: [{ ...firstAssignment, centrality: 0.71 }, ...baseline.assignments.slice(1)],
});
assert.equal(compareCanonicalNewsV5ReviewerDecisions(baseline, scoreVariant).agreement, false, 'score-only changes are semantic disagreements');

assert.throws(() => validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-missing-bands',
  assignments: baseline.assignments.map(({ centralityBand: _centralityBand, ...assignment }) => assignment),
}), /centralityBand is required/);
assert.throws(() => validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-contradictory-abstention',
  validAbstention: true,
}), /cannot be true/);
assert.throws(() => validateCanonicalNewsV5ReviewerDecision({
  reviewerId: 'reviewer-missing-abstention',
  reviewContext: { method: 'human', independent: true, predictionExposure: 'none' },
  assignments: [],
  display: [],
  validAbstention: false,
}), /must be true/);
assert.throws(() => validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-false-independence',
  reviewContext: { method: 'human', independent: true, predictionExposure: 'possible' },
}), /no prediction exposure/);

const alternateRelation = validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-multiple-relations',
  assignments: [...baseline.assignments, { ...firstAssignment, relation: 'mentions' }],
});
assert.equal(alternateRelation.assignments.length, baseline.assignments.length + 1, 'the same concept may have distinct reviewed relations');

const tamperedGold = CANONICAL_NEWS_V5_CORPUS.map((item, index) => index === 0 ? {
  ...item,
  gold: {
    ...item.gold,
    assignments: item.gold.assignments.map((assignment, assignmentIndex) => assignmentIndex === 0
      ? { ...assignment, relevanceBand: assignment.relevanceBand === 'high' ? 'medium' as const : 'high' as const }
      : assignment),
  },
} : item);
assert.throws(() => validateCanonicalNewsV5CorpusProtocol(tamperedGold, {
  targetCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetCases,
  targetHeldOutCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetHeldOutCases,
  samplingMatrix: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.samplingMatrix,
}), /gold does not equal/);

const manifest = createCanonicalNewsV5AnnotationExport(
  CANONICAL_NEWS_V5_CORPUS_PROTOCOL.version,
  CANONICAL_NEWS_V5_CORPUS,
  { limit: CANONICAL_NEWS_V5_CORPUS.length },
).coordinatorManifest;
const firstEntry = manifest.entries.find((entry) => entry.caseId === firstCase.id)!;
const imported = importCanonicalNewsV5ReviewerSubmissions(CANONICAL_NEWS_V5_CORPUS, manifest, [
  { packetId: firstEntry.packetId, inputIdentity: firstEntry.inputIdentity, decision: baseline },
  { packetId: firstEntry.packetId, inputIdentity: firstEntry.inputIdentity, decision: independent },
  { packetId: firstEntry.packetId, inputIdentity: 'stale-input', decision: independent },
  { packetId: firstEntry.packetId, decision: independent },
  { packetId: firstEntry.packetId, inputIdentity: firstEntry.inputIdentity, decision: { ...independent, prediction: [] } },
]);
assert.equal(imported.accepted.length, 2);
assert.equal(imported.accepted[0]!.status, 'reused', 'replaying an already stored reviewer decision is idempotent');
assert.equal(imported.accepted[1]!.status, 'created');
assert.equal(imported.accepted[0]!.inputIdentity, firstEntry.inputIdentity);
assert.equal(imported.rejected.length, 3);
assert.equal(imported.adjudicationQueue.length, 1);
assert.match(imported.rejected[0]!.reason, /inputIdentity/);
assert.match(imported.rejected[1]!.reason, /inputIdentity/);
assert.match(imported.rejected[2]!.reason, /unsupported field/);
assert.equal(CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE, 'canonical-news-v5-reviewer-submissions');
assert.throws(() => importCanonicalNewsV5ReviewerSubmissions(
  CANONICAL_NEWS_V5_CORPUS,
  manifest,
  Array.from({ length: 1_001 }, () => ({})),
), /1000-submission bound/);
assert.throws(() => materializeReviewedCanonicalNewsV5Corpus(CANONICAL_NEWS_V5_CORPUS, imported.records), /requires adjudication/);

const conflict = importCanonicalNewsV5ReviewerSubmissions(CANONICAL_NEWS_V5_CORPUS, manifest, [{
  packetId: firstEntry.packetId,
  inputIdentity: firstEntry.inputIdentity,
  decision: { ...baseline, notes: 'Changing notes alone does not change reviewed semantics.' },
}]);
assert.equal(conflict.accepted[0]!.status, 'reused', 'non-semantic notes do not create a conflicting decision');
const semanticConflict = importCanonicalNewsV5ReviewerSubmissions(CANONICAL_NEWS_V5_CORPUS, manifest, [{
  packetId: firstEntry.packetId,
  inputIdentity: firstEntry.inputIdentity,
  decision: { ...baseline, assignments: bandVariant.assignments },
}]);
assert.equal(semanticConflict.rejected.length, 1);
assert.match(semanticConflict.rejected[0]!.reason, /conflicting resubmission/);

const firstIndependentAgreement = validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-independent-one',
  reviewContext: { method: 'human', independent: true, predictionExposure: 'none' },
});
const firstReview = importCanonicalNewsV5ReviewerSubmissions(CANONICAL_NEWS_V5_CORPUS, manifest, [{
  packetId: firstEntry.packetId,
  inputIdentity: firstEntry.inputIdentity,
  decision: firstIndependentAgreement,
}]);
const afterFirstReview = materializeReviewedCanonicalNewsV5Corpus(CANONICAL_NEWS_V5_CORPUS, firstReview.records);
const restartedCorpus = JSON.parse(JSON.stringify(afterFirstReview)) as typeof CANONICAL_NEWS_V5_CORPUS;
const secondIndependentAgreement = validateCanonicalNewsV5ReviewerDecision({
  ...baseline,
  reviewerId: 'reviewer-independent-two',
  reviewContext: { method: 'human', independent: true, predictionExposure: 'none' },
});
const afterRestart = importCanonicalNewsV5ReviewerSubmissions(restartedCorpus, manifest, [{
  packetId: firstEntry.packetId,
  inputIdentity: firstEntry.inputIdentity,
  decision: secondIndependentAgreement,
}]);
assert.equal(afterRestart.accepted[0]!.status, 'created');
assert.equal(summarizeCanonicalNewsV5Annotation(afterRestart.records.get(firstCase.id)!).independent, true, 'two independently attested human decisions survive a process/artifact round trip');

assert.throws(() => validateCanonicalNewsV5CorpusProtocol([
  { ...CANONICAL_NEWS_V5_CORPUS[0]!, split: 'regression', storyGroupId: 'same-story' },
  { ...CANONICAL_NEWS_V5_CORPUS[1]!, split: 'held-out', storyGroupId: 'same-story' },
], { targetCases: 2, targetHeldOutCases: 1 }), /crosses corpus splits/);

const disputedRecord = {
  protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  originalDecisions: [baseline, independent],
};
assert.equal(summarizeCanonicalNewsV5Annotation(disputedRecord).unresolved, true);
const adjudicated = applyCanonicalNewsV5Adjudication(
  disputedRecord,
  'review-adjudicator',
  { ...independent, reviewerId: 'ignored-and-replaced' },
  'The second display order is selected after review of the article evidence.',
);
assert.equal(summarizeCanonicalNewsV5Annotation(adjudicated).status, 'adjudicated');
assert.equal(summarizeCanonicalNewsV5Annotation(adjudicated).unresolved, false);
assert.equal(adjudicated.originalDecisions[0]!.reviewerId, baseline.reviewerId, 'original decisions must remain immutable');
assert.equal(adjudicated.originalDecisions[1]!.reviewerId, independent.reviewerId, 'original decisions must remain immutable');
assert.equal(adjudicated.adjudication?.decision.reviewerId, 'review-adjudicator');

const adjudicationImport = applyCanonicalNewsV5AdjudicationSubmissions(
  CANONICAL_NEWS_V5_CORPUS,
  manifest,
  imported.records,
  [{
    packetId: firstEntry.packetId,
    inputIdentity: firstEntry.inputIdentity,
    adjudicatorId: 'review-adjudicator',
    decision: independent,
    rationale: 'The second display order is selected after review of the article evidence.',
  }],
);
assert.equal(adjudicationImport.rejected.length, 0);
assert.equal(adjudicationImport.accepted[0]?.status, 'created');
assert.equal(summarizeCanonicalNewsV5Annotation(adjudicationImport.records.get(firstCase.id)!).unresolved, false);
const replayedAdjudication = applyCanonicalNewsV5AdjudicationSubmissions(
  CANONICAL_NEWS_V5_CORPUS,
  manifest,
  adjudicationImport.records,
  [{
    packetId: firstEntry.packetId,
    inputIdentity: firstEntry.inputIdentity,
    adjudicatorId: 'review-adjudicator',
    decision: independent,
    rationale: 'The second display order is selected after review of the article evidence.',
  }],
);
assert.equal(replayedAdjudication.accepted[0]?.status, 'reused');
const conflictingAdjudication = applyCanonicalNewsV5AdjudicationSubmissions(
  CANONICAL_NEWS_V5_CORPUS,
  manifest,
  adjudicationImport.records,
  [{
    packetId: firstEntry.packetId,
    inputIdentity: firstEntry.inputIdentity,
    adjudicatorId: 'review-adjudicator',
    decision: independent,
    rationale: 'A conflicting rationale must not rewrite accepted adjudication state.',
  }],
);
assert.match(conflictingAdjudication.rejected[0]?.reason || '', /conflicting adjudication/);

assert.throws(() => createSingleReviewerAnnotationRecord({
  ...baseline,
  reviewerId: 'bad reviewer name',
}), /opaque stable identifier/);

console.log('Canonical News V5 annotation protocol tests passed.');
