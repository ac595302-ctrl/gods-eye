import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from '../tests/fixtures/canonicalNewsV5Corpus';
import {
  createCanonicalNewsV5AcceptedAnnotationArtifact,
  CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE,
  importCanonicalNewsV5ReviewerSubmissions,
  parseCanonicalNewsV5AcceptedAnnotationArtifact,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5AnnotationProtocol';

const argumentValue = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const readBoundedJson = (path: string, label: string) => {
  const size = statSync(path).size;
  if (size > 4 * 1024 * 1024) throw new Error(`${label} exceeds the 4 MiB input bound.`);
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
};

const inputPath = argumentValue('--input');
const manifestPath = argumentValue('--manifest');
if (!inputPath || !manifestPath) throw new Error('Usage: npm run news:annotations:validate -- --input <reviewer-submissions.json> --manifest <coordinator-manifest.json> [--existing-records <accepted-records.json>] [--accepted-output <accepted-records.json>]');
const document = readBoundedJson(inputPath, 'Reviewer import');
const manifestDocument = readBoundedJson(manifestPath, 'Coordinator manifest');
if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('Reviewer import document must be an object.');
const record = document as Record<string, unknown>;
const unexpectedKeys = Object.keys(record).filter((key) => !['packetType', 'protocolVersion', 'corpusVersion', 'submissions'].includes(key));
if (unexpectedKeys.length) throw new Error(`Reviewer import contains unsupported field(s): ${unexpectedKeys.join(', ')}.`);
if (record.packetType !== CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE) throw new Error('Reviewer import packet type is unsupported.');
if (record.protocolVersion !== CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION) throw new Error('Reviewer import protocol version is unsupported.');
if (record.corpusVersion !== CANONICAL_NEWS_V5_CORPUS_VERSION) throw new Error('Reviewer import corpus version does not match the frozen corpus.');
if (!Array.isArray(record.submissions)) throw new Error('Reviewer import document must contain a submissions array.');
if (!manifestDocument || typeof manifestDocument !== 'object' || Array.isArray(manifestDocument)) throw new Error('Coordinator manifest must be an object.');
if ((manifestDocument as Record<string, unknown>).corpusVersion !== CANONICAL_NEWS_V5_CORPUS_VERSION) {
  throw new Error('Coordinator manifest corpus version does not match the frozen corpus.');
}
const existingRecordsPath = argumentValue('--existing-records');
const existingRecords = existingRecordsPath
  ? parseCanonicalNewsV5AcceptedAnnotationArtifact(
    readBoundedJson(existingRecordsPath, 'Accepted annotation artifact'),
    CANONICAL_NEWS_V5_CORPUS_VERSION,
    CANONICAL_NEWS_V5_CORPUS,
  )
  : null;
const corpus = existingRecords
  ? CANONICAL_NEWS_V5_CORPUS.map((caseCase) => ({
    ...caseCase,
    annotationRecord: existingRecords.get(caseCase.id),
  }))
  : CANONICAL_NEWS_V5_CORPUS;
const result = importCanonicalNewsV5ReviewerSubmissions(
  corpus,
  manifestDocument as Parameters<typeof importCanonicalNewsV5ReviewerSubmissions>[1],
  record.submissions,
);
const acceptedOutputPath = argumentValue('--accepted-output');
if (acceptedOutputPath) {
  const artifact = createCanonicalNewsV5AcceptedAnnotationArtifact(
    CANONICAL_NEWS_V5_CORPUS_VERSION,
    CANONICAL_NEWS_V5_CORPUS,
    result.records,
  );
  writeFileSync(resolve(acceptedOutputPath), JSON.stringify(artifact, null, 2) + '\n', 'utf8');
}
process.stdout.write(JSON.stringify({
  importMode: acceptedOutputPath ? 'validated-artifact-output' : 'validation-only',
  resumedFromAcceptedArtifact: Boolean(existingRecords),
  corpusVersion: CANONICAL_NEWS_V5_CORPUS_VERSION,
  acceptedCount: result.accepted.length,
  rejectedCount: result.rejected.length,
  adjudicationQueueCount: result.adjudicationQueue.length,
  rejected: result.rejected,
  adjudicationQueue: result.adjudicationQueue,
}, null, 2) + '\n');
if (result.rejected.length > 0) process.exitCode = 1;
