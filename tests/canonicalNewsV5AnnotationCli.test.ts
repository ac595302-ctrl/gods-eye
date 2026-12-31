import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from './fixtures/canonicalNewsV5Corpus';
import {
  CANONICAL_NEWS_V5_ADJUDICATION_PACKET_TYPE,
  CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE,
  createCanonicalNewsV5AnnotationExport,
  parseCanonicalNewsV5AcceptedAnnotationArtifact,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5AnnotationProtocol';

const directory = mkdtempSync(join(tmpdir(), 'news-v5-annotation-cli-'));
const artifacts = createCanonicalNewsV5AnnotationExport(
  CANONICAL_NEWS_V5_CORPUS_VERSION,
  CANONICAL_NEWS_V5_CORPUS,
  { limit: 1 },
);
const entry = artifacts.coordinatorManifest.entries[0]!;
const baseline = CANONICAL_NEWS_V5_CORPUS[0]!.annotationRecord!.originalDecisions[0]!;
const manifestPath = join(directory, 'manifest.json');
const submissionsPath = join(directory, 'submissions.json');
const adjudicationsPath = join(directory, 'adjudications.json');
const acceptedPath = join(directory, 'accepted.json');
writeFileSync(manifestPath, JSON.stringify(artifacts.coordinatorManifest), 'utf8');

const run = (extraArguments: string[] = []) => spawnSync(process.execPath, [
  '--import', 'tsx', 'scripts/validateCanonicalNewsV5Annotations.ts',
  '--input', submissionsPath,
  '--manifest', manifestPath,
  '--accepted-output', acceptedPath,
  ...extraArguments,
], { cwd: process.cwd(), encoding: 'utf8' });

writeFileSync(submissionsPath, JSON.stringify({
  packetType: CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE,
  protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  corpusVersion: CANONICAL_NEWS_V5_CORPUS_VERSION,
  submissions: [{ packetId: entry.packetId, inputIdentity: entry.inputIdentity, decision: baseline }],
}), 'utf8');
const accepted = run();
assert.equal(accepted.status, 0, accepted.stderr);
assert.equal(JSON.parse(accepted.stdout).acceptedCount, 1);
assert.equal(JSON.parse(accepted.stdout).importMode, 'validated-artifact-output');
assert.equal(JSON.parse(readFileSync(acceptedPath, 'utf8')).records.length, CANONICAL_NEWS_V5_CORPUS.length);

const independentDecision = (reviewerId: string) => ({
  ...baseline,
  reviewerId,
  reviewContext: { method: 'human' as const, independent: true, predictionExposure: 'none' as const },
});
for (const reviewerId of ['cli-independent-one', 'cli-independent-two']) {
  const decision = independentDecision(reviewerId);
  writeFileSync(submissionsPath, JSON.stringify({
    packetType: CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE,
    protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
    corpusVersion: CANONICAL_NEWS_V5_CORPUS_VERSION,
    submissions: [{
      packetId: entry.packetId,
      inputIdentity: entry.inputIdentity,
      decision: reviewerId === 'cli-independent-two' ? { ...decision, display: [...decision.display].reverse() } : decision,
    }],
  }), 'utf8');
  const resumed = run(['--existing-records', acceptedPath]);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.equal(JSON.parse(resumed.stdout).resumedFromAcceptedArtifact, true);
}
const restored = parseCanonicalNewsV5AcceptedAnnotationArtifact(
  JSON.parse(readFileSync(acceptedPath, 'utf8')),
  CANONICAL_NEWS_V5_CORPUS_VERSION,
  CANONICAL_NEWS_V5_CORPUS,
);
assert.deepEqual(
  restored.get(CANONICAL_NEWS_V5_CORPUS[0]!.id)?.originalDecisions.map((decision) => decision.reviewerId),
  [baseline.reviewerId, 'cli-independent-one', 'cli-independent-two'],
  'separate reviewer CLI runs must append to the validated restart artifact',
);
assert.equal(restored.get(CANONICAL_NEWS_V5_CORPUS[0]!.id)?.adjudication, undefined);

writeFileSync(adjudicationsPath, JSON.stringify({
  packetType: CANONICAL_NEWS_V5_ADJUDICATION_PACKET_TYPE,
  protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  corpusVersion: CANONICAL_NEWS_V5_CORPUS_VERSION,
  adjudications: [{
    packetId: entry.packetId,
    inputIdentity: entry.inputIdentity,
    adjudicatorId: 'cli-adjudicator',
    decision: independentDecision('decision-author-overridden-by-adjudicator'),
    rationale: 'The first reviewed display order is supported by the article evidence.',
  }],
}), 'utf8');
const adjudicated = spawnSync(process.execPath, [
  '--import', 'tsx', 'scripts/adjudicateCanonicalNewsV5Annotations.ts',
  '--input', adjudicationsPath,
  '--manifest', manifestPath,
  '--existing-records', acceptedPath,
  '--accepted-output', acceptedPath,
], { cwd: process.cwd(), encoding: 'utf8' });
assert.equal(adjudicated.status, 0, adjudicated.stderr);
assert.equal(JSON.parse(adjudicated.stdout).accepted[0].status, 'created');
const adjudicatedRecords = parseCanonicalNewsV5AcceptedAnnotationArtifact(
  JSON.parse(readFileSync(acceptedPath, 'utf8')),
  CANONICAL_NEWS_V5_CORPUS_VERSION,
  CANONICAL_NEWS_V5_CORPUS,
);
assert.equal(adjudicatedRecords.get(CANONICAL_NEWS_V5_CORPUS[0]!.id)?.adjudication?.adjudicatorId, 'cli-adjudicator');

const qualified = spawnSync(process.execPath, [
  '--import', 'tsx', 'scripts/qualifyCanonicalNewsV5.ts',
  '--accepted-records', acceptedPath,
], { cwd: process.cwd(), encoding: 'utf8' });
assert.equal(qualified.status, 0, qualified.stderr);
const qualificationOutput = JSON.parse(qualified.stdout);
assert.equal(qualificationOutput.corpusInputMode, 'validated-accepted-annotations');
assert.equal(qualificationOutput.acceptedRecordsDigest, JSON.parse(readFileSync(acceptedPath, 'utf8')).recordsDigest);
assert.equal(qualificationOutput.count, CANONICAL_NEWS_V5_CORPUS.length);

const blockedRelease = spawnSync(process.execPath, [
  '--import', 'tsx', 'scripts/qualifyCanonicalNewsV5.ts', '--require-release-pass',
], { cwd: process.cwd(), encoding: 'utf8' });
assert.equal(blockedRelease.status, 1, 'the release gate must fail closed while corpus requirements remain unmet');
const blockedReleaseOutput = JSON.parse(blockedRelease.stdout);
assert.equal(blockedReleaseOutput.qualificationAssessment.passed, false);
assert.ok(blockedReleaseOutput.qualificationAssessment.blockingReasons.length > 0);

const tamperedArtifact = JSON.parse(readFileSync(acceptedPath, 'utf8'));
const frozenAssignment = tamperedArtifact.records[0][1].originalDecisions[0].assignments[0];
frozenAssignment.centralityBand = frozenAssignment.centralityBand === 'high' ? 'medium' : 'high';
assert.throws(() => parseCanonicalNewsV5AcceptedAnnotationArtifact(
  tamperedArtifact,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
  CANONICAL_NEWS_V5_CORPUS,
), /rewrote a frozen reviewer decision|record digest is invalid/);

writeFileSync(submissionsPath, JSON.stringify({
  packetType: CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE,
  protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  corpusVersion: CANONICAL_NEWS_V5_CORPUS_VERSION,
  submissions: [{ packetId: entry.packetId, inputIdentity: 'stale-input', decision: baseline }],
}), 'utf8');
const rejected = run();
assert.equal(rejected.status, 1, 'a rejected submission must be observable as a failing command');
assert.equal(JSON.parse(rejected.stdout).rejectedCount, 1);

writeFileSync(submissionsPath, JSON.stringify({ payload: 'x'.repeat(4 * 1024 * 1024) }), 'utf8');
const oversized = run();
assert.notEqual(oversized.status, 0);
assert.match(oversized.stderr, /4 MiB input bound/);

console.log('Canonical News V5 annotation CLI tests passed.');
