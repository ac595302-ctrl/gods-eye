// Run: npm run news:benchmark-v5
//
// Synthetic, network-free V5 classifier benchmark. It deliberately measures
// the production classifier against the repository-safe corpus rather than a
// lookalike implementation. It reports cold first-pass and warm repeated
// classification timing, serialized input/envelope sizes, and an optional
// post-GC heap delta. The heap number is diagnostic only: it is not a claim
// about browser RSS or retained application memory.
import { performance } from 'node:perf_hooks';
import {
  CANONICAL_NEWS_V5_CORPUS,
  CANONICAL_NEWS_V5_CORPUS_VERSION,
} from '../tests/fixtures/canonicalNewsV5Corpus.ts';
import {
  ARTICLE_TOPIC_CLASSIFIER_VERSION,
  ARTICLE_TOPIC_SCHEMA_VERSION,
  classifyArticleTopics,
} from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics.ts';

const encoder = new TextEncoder();
const warmIterations = Math.min(100, Math.max(5, Number.parseInt(process.env.NEWS_V5_BENCHMARK_WARM_ITERS || '20', 10) || 20));
const gc = typeof globalThis.gc === 'function' ? globalThis.gc : undefined;

const percentile = (values, quantile) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(quantile * sorted.length) - 1));
  return sorted[index];
};

const summarizeTimings = (values) => ({
  samples: values.length,
  p50Ms: Number(percentile(values, 0.5).toFixed(4)),
  p95Ms: Number(percentile(values, 0.95).toFixed(4)),
  maxMs: Number(Math.max(...values, 0).toFixed(4)),
  totalMs: Number(values.reduce((sum, value) => sum + value, 0).toFixed(4)),
});

const inputBytes = CANONICAL_NEWS_V5_CORPUS.reduce((sum, item) => sum + encoder.encode(JSON.stringify(item.input)).byteLength, 0);
const coldTimings = [];
const envelopes = [];
for (const item of CANONICAL_NEWS_V5_CORPUS) {
  const started = performance.now();
  const result = classifyArticleTopics(item.input);
  coldTimings.push(performance.now() - started);
  envelopes.push(result);
}

// Warm samples are collected per case so one large case cannot hide slow
// tails in a single batch measurement.
const warmTimings = [];
for (let iteration = 0; iteration < warmIterations; iteration += 1) {
  for (const item of CANONICAL_NEWS_V5_CORPUS) {
    const started = performance.now();
    classifyArticleTopics(item.input);
    warmTimings.push(performance.now() - started);
  }
}

const envelopeBytes = envelopes.reduce((sum, envelope) => sum + encoder.encode(JSON.stringify(envelope)).byteLength, 0);
const assignmentCount = envelopes.reduce((sum, envelope) => sum + envelope.assignments.length, 0);
const displayCount = envelopes.reduce((sum, envelope) => sum + envelope.displayConceptUris.length, 0);
let heapBeforeBytes = null;
let heapAfterBytes = null;
if (gc) {
  gc();
  heapBeforeBytes = process.memoryUsage().heapUsed;
  for (const item of CANONICAL_NEWS_V5_CORPUS) classifyArticleTopics(item.input);
  gc();
  heapAfterBytes = process.memoryUsage().heapUsed;
}

process.stdout.write(JSON.stringify({
  benchmark: 'canonical-news-v5-classifier',
  measurement: 'current-runtime-only',
  comparison: 'none',
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  corpusVersion: CANONICAL_NEWS_V5_CORPUS_VERSION,
  classifierVersion: ARTICLE_TOPIC_CLASSIFIER_VERSION,
  schemaVersion: ARTICLE_TOPIC_SCHEMA_VERSION,
  cases: CANONICAL_NEWS_V5_CORPUS.length,
  warmIterations,
  inputBytes,
  envelopeBytes,
  averageInputBytes: Math.round(inputBytes / CANONICAL_NEWS_V5_CORPUS.length),
  averageEnvelopeBytes: Math.round(envelopeBytes / CANONICAL_NEWS_V5_CORPUS.length),
  assignmentCount,
  displayCount,
  cold: summarizeTimings(coldTimings),
  warm: summarizeTimings(warmTimings),
  heap: {
    gcAvailable: Boolean(gc),
    beforeBytes: heapBeforeBytes,
    afterBytes: heapAfterBytes,
    postGcDeltaBytes: heapBeforeBytes === null || heapAfterBytes === null ? null : heapAfterBytes - heapBeforeBytes,
  },
  caveats: [
    'No network, browser rendering, provider latency, SQLite, or user data is used.',
    'Timing is local-process diagnostic evidence and is not an app SLO.',
    'Post-GC heap delta is not browser RSS, peak heap, or retained application memory.',
    'A before/after claim requires rerunning this exact script against a separately frozen runtime and recording both SHAs.',
  ],
}, null, 2) + '\n');
