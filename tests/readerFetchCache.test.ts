import assert from 'node:assert/strict';
import {
  clearReaderFetchCachesForTests,
  coalesceReaderBundle,
  coalesceReaderParse,
  getReaderFetchCacheStatsForTests,
  MAX_READER_FETCHED_HTML_BYTES,
  MAX_READER_FETCHED_HTML_ENTRIES,
  recallReaderFetchedHtml,
  rememberReaderFetchedHtml,
} from '../src/features/article-reader/server/fetchCache';

clearReaderFetchCachesForTests();

for (let index = 0; index < MAX_READER_FETCHED_HTML_ENTRIES; index += 1) {
  rememberReaderFetchedHtml(`key-${index}`, {
    html: `<article>${index}</article>`,
    fetchedUrl: `https://example.test/${index}`,
    status: 200,
  });
}

assert.equal(getReaderFetchCacheStatsForTests().htmlEntries, MAX_READER_FETCHED_HTML_ENTRIES);
assert.ok(recallReaderFetchedHtml('key-0'));
rememberReaderFetchedHtml('key-overflow', {
  html: '<article>overflow</article>',
  fetchedUrl: 'https://example.test/overflow',
  status: 200,
});
assert.equal(getReaderFetchCacheStatsForTests().htmlEntries, MAX_READER_FETCHED_HTML_ENTRIES);
assert.equal(recallReaderFetchedHtml('key-1'), null, 'least-recently-used HTML must be evicted first');
assert.ok(recallReaderFetchedHtml('key-0'), 'recently used HTML must remain available');

clearReaderFetchCachesForTests();
const largeHtml = 'x'.repeat(Math.ceil(MAX_READER_FETCHED_HTML_BYTES / 2) + 1);
rememberReaderFetchedHtml('large-a', {
  html: largeHtml,
  fetchedUrl: 'https://example.test/large-a',
  status: 200,
});
rememberReaderFetchedHtml('large-b', {
  html: largeHtml,
  fetchedUrl: 'https://example.test/large-b',
  status: 200,
});
assert.ok(getReaderFetchCacheStatsForTests().htmlBytes <= MAX_READER_FETCHED_HTML_BYTES || getReaderFetchCacheStatsForTests().htmlEntries === 1);
assert.ok(getReaderFetchCacheStatsForTests().htmlEntries <= 1, 'aggregate HTML cache bytes must be bounded');

clearReaderFetchCachesForTests();
rememberReaderFetchedHtml('too-large', {
  html: 'x'.repeat(MAX_READER_FETCHED_HTML_BYTES + 1),
  fetchedUrl: 'https://example.test/too-large',
  status: 200,
});
assert.deepEqual(getReaderFetchCacheStatsForTests(), {
  htmlEntries: 0,
  htmlBytes: 0,
  bundleInFlight: 0,
  parseInFlight: 0,
}, 'one oversized response must not bypass the aggregate cache limit');

clearReaderFetchCachesForTests();
rememberReaderFetchedHtml('expired', {
  html: '<article>expired</article>',
  fetchedUrl: 'https://example.test/expired',
  status: 200,
}, -1);
assert.equal(recallReaderFetchedHtml('expired'), null);

clearReaderFetchCachesForTests();
let bundleExecutions = 0;
let finishBundle: ((value: string) => void) | undefined;
const firstBundle = coalesceReaderBundle('shared-bundle', () => {
  bundleExecutions += 1;
  return new Promise<string>((resolve) => { finishBundle = resolve; });
});
const secondBundle = coalesceReaderBundle('shared-bundle', () => {
  bundleExecutions += 1;
  return Promise.resolve('duplicate');
});
await Promise.resolve();
assert.equal(bundleExecutions, 1, 'same-key reader bundles must share the server request');
finishBundle?.('shared');
assert.equal(await firstBundle, 'shared');
assert.equal(await secondBundle, 'shared');
assert.equal(getReaderFetchCacheStatsForTests().bundleInFlight, 0, 'settled bundles must leave the registry');

let parseExecutions = 0;
const failedParse = coalesceReaderParse('retryable-parse', async () => {
  parseExecutions += 1;
  throw new Error('expected parse failure');
});
await assert.rejects(failedParse, /expected parse failure/);
assert.equal(getReaderFetchCacheStatsForTests().parseInFlight, 0, 'failed parses must leave the registry');
assert.equal(await coalesceReaderParse('retryable-parse', async () => {
  parseExecutions += 1;
  return 'retried';
}), 'retried');
assert.equal(parseExecutions, 2, 'a failed parse must be retryable');

console.log('readerFetchCache.test.ts passed');
