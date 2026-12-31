import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from '../tests/fixtures/canonicalNewsV5Corpus';
import {
  applyCanonicalNewsV5AdjudicationSubmissions,
  CANONICAL_NEWS_V5_ADJUDICATION_PACKET_TYPE,
  CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  createCanonicalNewsV5AcceptedAnnotationArtifact,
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
const existingRecordsPath = argumentValue('--existing-records');
const acceptedOutputPath = argumentValue('--accepted-output');
if (!inputPath || !manifestPath || !existingRecordsPath || !acceptedOutputPath) {
  throw new Error('Usage: npm run news:annotations:adjudicate -- --input <adjudications.json> --manifest <coordinator-manifest.json> --existing-records <accepted-records.json> --accepted-output <accepted-records.json>');
}

const document = readBoundedJson(inputPath, 'Adjudication import');
const manifestDocument = readBoundedJson(manifestPath, 'Coordinator manifest');
const existingDocument = readBoundedJson(existingRecordsPath, 'Accepted annotation artifact');
if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('Adjudication import document must be an object.');
const record = document as Record<string, unknown>;
const unexpectedKeys = Object.keys(record).filter((key) => !['packetType', 'protocolVersion', 'corpusVersion', 'adjudications'].includes(key));
if (unexpectedKeys.length) throw new Error(`Adjudication import contains unsupported field(s): ${unexpectedKeys.join(', ')}.`);
if (record.packetType !== CANONICAL_NEWS_V5_ADJUDICATION_PACKET_TYPE) throw new Error('Adjudication import packet type is unsupported.');
if (record.protocolVersion !== CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION) throw new Error('Adjudication import protocol version is unsupported.');
if (record.corpusVersion !== CANONICAL_NEWS_V5_CORPUS_VERSION) throw new Error('Adjudication import corpus version does not match the frozen corpus.');
if (!Array.isArray(record.adjudications)) throw new Error('Adjudication import document must contain an adjudications array.');
if (!manifestDocument || typeof manifestDocument !== 'object' || Array.isArray(manifestDocument)) throw new Error('Coordinator manifest must be an object.');
const existingRecords = parseCanonicalNewsV5AcceptedAnnotationArtifact(
  existingDocument,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
  CANONICAL_NEWS_V5_CORPUS,
);
const result = applyCanonicalNewsV5AdjudicationSubmissions(
  CANONICAL_NEWS_V5_CORPUS,
  manifestDocument as Parameters<typeof applyCanonicalNewsV5AdjudicationSubmissions>[1],
  existingRecords,
  record.adjudications,
);
const artifact = createCanonicalNewsV5AcceptedAnnotationArtifact(
  CANONICAL_NEWS_V5_CORPUS_VERSION,
  CANONICAL_NEWS_V5_CORPUS,
  result.records,
);
writeFileSync(resolve(acceptedOutputPath), JSON.stringify(artifact, null, 2) + '\n', 'utf8');
process.stdout.write(JSON.stringify({
  corpusVersion: CANONICAL_NEWS_V5_CORPUS_VERSION,
  acceptedCount: result.accepted.length,
  rejectedCount: result.rejected.length,
  accepted: result.accepted.map(({ packetId, caseId, status }) => ({ packetId, caseId, status })),
  rejected: result.rejected,
}, null, 2) + '\n');
if (result.rejected.length > 0) process.exitCode = 1;
