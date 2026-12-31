import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_PROTOCOL,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from '../tests/fixtures/canonicalNewsV5Corpus';
import {
  CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  createCanonicalNewsV5AnnotationExport,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5AnnotationProtocol';

const argumentValue = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const requestedLimit = Number.parseInt(argumentValue('--limit') || '100', 10);
const requestedOffset = Number.parseInt(argumentValue('--offset') || '0', 10);
const artifacts = createCanonicalNewsV5AnnotationExport(
  CANONICAL_NEWS_V5_CORPUS_VERSION,
  CANONICAL_NEWS_V5_CORPUS,
  { offset: requestedOffset, limit: requestedLimit },
);
const document = {
  ...artifacts.blindDocument,
  protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  targetCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetCases,
  targetHeldOutCases: CANONICAL_NEWS_V5_CORPUS_PROTOCOL.targetHeldOutCases,
};
const output = JSON.stringify(document, null, 2) + '\n';
const outputPath = argumentValue('--output');
const manifestPath = argumentValue('--manifest-output');
if (outputPath && !manifestPath) throw new Error('--manifest-output is required whenever blind packets are written to disk.');
if (outputPath) {
  writeFileSync(resolve(outputPath), output, 'utf8');
  writeFileSync(resolve(manifestPath!), JSON.stringify(artifacts.coordinatorManifest, null, 2) + '\n', 'utf8');
} else {
  // The private coordinator mapping is never emitted to the reviewer stream.
  process.stdout.write(output);
}
