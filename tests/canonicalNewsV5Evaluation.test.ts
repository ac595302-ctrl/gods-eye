import assert from 'node:assert/strict';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from './fixtures/canonicalNewsV5Corpus';
import { assessCanonicalNewsV5Qualification, evaluateCanonicalNewsV5Corpus } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5Evaluation';

const first = evaluateCanonicalNewsV5Corpus(CANONICAL_NEWS_V5_CORPUS_VERSION, CANONICAL_NEWS_V5_CORPUS);
const second = evaluateCanonicalNewsV5Corpus(CANONICAL_NEWS_V5_CORPUS_VERSION, CANONICAL_NEWS_V5_CORPUS);

assert.equal(first.evaluatorVersion, 5);
assert.equal(first.corpusVersion, '2026-09-14-r5');
assert.equal(first.count, 100);
assert.deepEqual(first.overall, second.overall, 'the frozen corpus metrics must be deterministic');
assert.deepEqual(first.byLanguage, second.byLanguage);
assert.equal(first.overall.providerMappingAccuracy, 1);
assert.equal(first.byProvider['notnyt'], undefined);
assert.deepEqual(
  Object.fromEntries(Object.entries(first.bySplit).map(([split, summary]) => [split, summary.cases])),
  { regression: 100 },
);
assert.equal(first.overall.provenanceCompletenessRate, 1);
assert.ok(first.byEvidenceMethod.none);
assert.ok(first.byRelation.about);
assert.equal(first.byProvenanceKind['screenshot-derived']?.cases, 7);
assert.ok(first.cases
  .flatMap((item) => item.goldAssignments)
  .every((assignment) => (
    assignment.conceptUri
    && assignment.centralityBand
    && assignment.relevanceBand
    && assignment.evidenceMethods?.length
    && assignment.evidenceFields?.length
  )), 'every non-empty authored case must carry explicit annotation metadata');
assert.ok(first.overall.genericDisplayAssignments > 0, 'generic concepts may be measured when directly evidenced');
assert.ok(first.overall.genericDisplayRate < 0.25, 'generic display concepts must remain a minority, not filler');
assert.equal(first.overall.unsupportedGenericAssignments, 0, 'directly evidenced generic concepts must not be mislabeled as filler');
assert.ok(Number.isFinite(first.overall.unsupportedLocationRate));
assert.ok(Number.isFinite(first.overall.ancestorLocationRedundancyRate));

const byId = new Map(first.cases.map((item) => [item.id, item]));
assert.deepEqual(byId.get('unknown-vocabulary-location-rejected')?.predictedAssignments, []);
assert.ok(byId.has('spanish-locale-variance'), 'language variance must remain represented without locking in a known failure');
assert.ok(byId.get('schema-content-location-relation')?.predictedAssignments.some((item) => item.relation === 'located-at'));
assert.ok(byId.get('dateline-origin-relation')?.predictedAssignments.some((item) => item.relation === 'originated-from'));
assert.ok(Array.isArray(byId.get('screenshot-yemen-houthis-red-sea')?.relationMismatches));
assert.ok(first.cases.every((item) => item.predictedDisplay.length <= 3));

const abstention = evaluateCanonicalNewsV5Corpus('abstention-proof', [{
  id: 'correct-abstention',
  sourceFamily: 'metric-proof',
  input: { title: 'A new development', snippet: 'No supported vocabulary here.', language: 'en' },
  gold: { assignments: [], display: [] },
}]);
assert.equal(abstention.overall.correctAbstentionRate, 1);
assert.equal(abstention.overall.falsePositiveOnAbstentionRate, 0);
assert.equal(abstention.overall.displayEligibleCases, 0);
assert.equal(abstention.overall.exactDisplayMatchRate, 0, 'correct abstention must not inflate exact display order');
assert.equal(abstention.overall.zeroDisplayCoverageRate, 0, 'correct abstention is not a display coverage failure');

const relationOnly = evaluateCanonicalNewsV5Corpus('relation-only', [{
  id: 'relation-only-case',
  sourceFamily: 'metric-proof',
  input: { title: 'A new development', dateline: 'Yemen' },
  gold: {
    assignments: [{ slug: 'yemen', facet: 'place', relation: 'originated-from' }],
    display: [],
    validAbstention: false,
  },
}]);
assert.equal(relationOnly.overall.abstentionCases, 0, 'relation-only gold is not an abstention case');
assert.equal(relationOnly.overall.displayEligibleCases, 0);
assert.equal(relationOnly.overall.exactDisplayMatchRate, 0, 'relation-only cases must not inflate exact display order');

const multipleRelations = evaluateCanonicalNewsV5Corpus('multiple-relations-proof', [{
  id: 'multiple-relations-case',
  sourceFamily: 'metric-proof',
  input: { title: 'Yemen briefing', dateline: 'Yemen' },
  gold: {
    assignments: [
      { slug: 'yemen', facet: 'place', relation: 'about' },
      { slug: 'yemen', facet: 'place', relation: 'originated-from' },
    ],
    display: ['yemen'],
    validAbstention: false,
  },
}]);
assert.equal(multipleRelations.overall.goldAssignments, 2);
assert.equal(multipleRelations.byRelation.about?.goldAssignments, 1);
assert.equal(multipleRelations.byRelation['originated-from']?.goldAssignments, 1, 'relation slices must not collapse two gold relations for one concept');

assert.throws(() => evaluateCanonicalNewsV5Corpus('duplicate-input', [
  {
    id: 'duplicate-a',
    sourceFamily: 'metric-proof',
    input: { title: 'Duplicate title', snippet: 'Same input', language: 'en', provider: 'wire' },
    gold: { assignments: [], display: [] },
  },
  {
    id: 'duplicate-b',
    sourceFamily: 'metric-proof',
    input: { title: '  Duplicate   title ', snippet: 'Same input', language: 'EN', provider: 'WIRE' },
    gold: { assignments: [], display: [] },
  },
]), /duplicate normalized article input/);

const highPrecisionLowRecall = evaluateCanonicalNewsV5Corpus('recall-proof', [{
  id: 'recall-proof-case',
  sourceFamily: 'metric-proof',
  split: 'held-out',
  input: { title: 'Climate briefing', language: 'en' },
  gold: {
    assignments: [
      { slug: 'climate', facet: 'subject', relation: 'about' },
      { slug: 'health', facet: 'subject', relation: 'about' },
    ],
    display: ['climate', 'health'],
    validAbstention: false,
  },
}]);
const recallAssessment = assessCanonicalNewsV5Qualification(highPrecisionLowRecall, {
  thresholdsFrozen: true,
  minimumCases: 1,
  minimumHeldOutCases: 1,
  targetCases: 1,
  targetHeldOutCases: 1,
  independentAnnotationComplete: true,
  compositionComplete: true,
});
assert.equal(recallAssessment.checks.find((check) => check.name === 'assignment recall')?.passed, false, 'high precision must not hide low recall');
assert.equal(recallAssessment.checks.find((check) => check.name === 'correct abstention rate')?.eligible, false, 'zero-denominator checks must be explicitly ineligible');

console.log('Canonical News V5 evaluation tests passed.');
