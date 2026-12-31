import { performance } from 'node:perf_hooks';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from '../tests/fixtures/canonicalNewsV5Corpus.ts';
import { createCanonicalNewsV5AnnotationExport } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5AnnotationProtocol.ts';
import { evaluateCanonicalNewsV5Corpus } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5Evaluation.ts';

const bytes = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');
global.gc?.();
const heapBefore = process.memoryUsage().heapUsed;
const started = performance.now();
const evaluation = evaluateCanonicalNewsV5Corpus(CANONICAL_NEWS_V5_CORPUS_VERSION, CANONICAL_NEWS_V5_CORPUS);
const elapsedMs = performance.now() - started;
const heapAfter = process.memoryUsage().heapUsed;
const pages = [];
for (let offset = 0; offset < CANONICAL_NEWS_V5_CORPUS.length; offset += 100) {
  const artifact = createCanonicalNewsV5AnnotationExport(
    CANONICAL_NEWS_V5_CORPUS_VERSION,
    CANONICAL_NEWS_V5_CORPUS,
    { offset, limit: 100 },
  );
  pages.push({
    offset,
    count: artifact.blindDocument.count,
    blindBytes: bytes(artifact.blindDocument),
    coordinatorBytes: bytes(artifact.coordinatorManifest),
  });
}

process.stdout.write(`${JSON.stringify({
  measurementMode: 'read-only-disposable-fixture',
  corpusVersion: CANONICAL_NEWS_V5_CORPUS_VERSION,
  cases: CANONICAL_NEWS_V5_CORPUS.length,
  corpusBytes: bytes(CANONICAL_NEWS_V5_CORPUS),
  evaluationBytes: bytes(evaluation),
  evaluationElapsedMs: Number(elapsedMs.toFixed(3)),
  heapDeltaBytes: heapAfter - heapBefore,
  processMaxRssBytes: process.resourceUsage().maxRSS * 1024,
  annotationPages: pages,
}, null, 2)}\n`);
