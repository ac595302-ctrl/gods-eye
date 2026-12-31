import { readFileSync, statSync } from 'node:fs';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_PROTOCOL,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from '../tests/fixtures/canonicalNewsV5Corpus';
import {
  CANONICAL_NEWS_V5_THRESHOLDS,
  assessCanonicalNewsV5Qualification,
  evaluateCanonicalNewsV5Corpus,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5Evaluation';
import {
  materializeReviewedCanonicalNewsV5Corpus,
  parseCanonicalNewsV5AcceptedAnnotationArtifact,
  validateCanonicalNewsV5CorpusProtocol,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5AnnotationProtocol';

const argumentValue = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const acceptedRecordsPath = argumentValue('--accepted-records');
const requireReleasePass = process.argv.includes('--require-release-pass');
let acceptedRecordsDigest: string | null = null;
const corpus = (() => {
  if (!acceptedRecordsPath) return CANONICAL_NEWS_V5_CORPUS;
  const size = statSync(acceptedRecordsPath).size;
  if (size > 16 * 1024 * 1024) throw new Error('Accepted annotation artifact exceeds the 16 MiB qualification input bound.');
  const document = JSON.parse(readFileSync(acceptedRecordsPath, 'utf8')) as unknown;
  if (document && typeof document === 'object' && !Array.isArray(document)) {
    const digest = (document as Record<string, unknown>).recordsDigest;
    acceptedRecordsDigest = typeof digest === 'string' ? digest : null;
  }
  const records = parseCanonicalNewsV5AcceptedAnnotationArtifact(
    document,
    CANONICAL_NEWS_V5_CORPUS_VERSION,
    CANONICAL_NEWS_V5_CORPUS,
  );
  return materializeReviewedCanonicalNewsV5Corpus(CANONICAL_NEWS_V5_CORPUS, records);
})();

const corpusProtocolSummary = validateCanonicalNewsV5CorpusProtocol(corpus, {
  targetCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetCases,
  targetHeldOutCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetHeldOutCases,
  samplingMatrix: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.samplingMatrix,
});

const evaluation = evaluateCanonicalNewsV5Corpus(
  CANONICAL_NEWS_V5_CORPUS_VERSION,
  corpus,
);
const assessment = assessCanonicalNewsV5Qualification(evaluation, {
  thresholdsFrozen: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.thresholdsFrozen,
  minimumCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.minimumCases,
  minimumHeldOutCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.minimumHeldOutCases,
  targetCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetCases,
  targetHeldOutCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetHeldOutCases,
  independentAnnotationComplete: corpusProtocolSummary.independentAnnotationComplete,
  compositionComplete: corpusProtocolSummary.compositionComplete,
});

const weakCases = evaluation.cases
  .filter((item) => (
    item.assignmentMatches.length !== item.goldAssignments.length
    || !item.exactDisplayMatch
    || item.providerChecks.some((check) => !check.passed)
  ))
  .map((item) => ({
    id: item.id,
    assignmentMatches: item.assignmentMatches.length,
    goldAssignments: item.goldAssignments.length,
    predictedDisplay: item.predictedDisplay,
    goldDisplay: item.goldDisplay,
    relationMismatches: item.relationMismatches,
    providerChecks: item.providerChecks,
  }));

// This command is intentionally measurement-only. It emits evidence for
// threshold review; it does not tune the classifier, mutate a database, or
// claim that the corpus is a release gate before thresholds are frozen.
process.stdout.write(JSON.stringify({
  qualificationMode: 'measurement-only',
  corpusInputMode: acceptedRecordsPath ? 'validated-accepted-annotations' : 'repository-baseline',
  acceptedRecordsDigest,
  thresholds: CANONICAL_NEWS_V5_THRESHOLDS,
  qualificationAssessment: assessment,
  corpusProtocol: CANONICAL_NEWS_V5_CORPUS_PROTOCOL,
  corpusProtocolSummary,
  ...evaluation,
  weakCases,
}, null, 2) + '\n');

// Keep the default command useful for measurement while providing an explicit
// fail-closed release gate. A green repository test run must not accidentally
// turn an insufficient or unreviewed corpus into a successful V5 release.
if (requireReleasePass && !assessment.passed) process.exitCode = 1;
