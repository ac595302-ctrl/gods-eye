import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractReadableArticle } from '../src/features/article-reader/server/parse/readability';
import { ReaderParseService } from '../src/features/article-reader/server/parse/service';

// V8's process-wide heap flags override Worker.resourceLimits even with an
// empty worker execArgv. Run the entire test in a clean process when CI or a
// developer sets a heap override. Keep the real 64 MB failure and restart check.
const heapFlag = /--max[-_](?:old|semi)[-_]space[-_]size/;
if (heapFlag.test(process.env.NODE_OPTIONS ?? '') || process.execArgv.some(arg => heapFlag.test(arg))) {
  execFileSync(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url)], {
    env: { ...process.env, NODE_OPTIONS: '' }, stdio: 'inherit', timeout: 120_000,
  });
  process.exit(0);
}

const html = `<html><head><title>Fixture story</title><link rel="canonical" href="/video/harbor#chapter"></head><body><article><h1>Fixture story</h1>${'<p>Complete publisher reporting with original evidence and analysis. This paragraph must remain available.</p>'.repeat(100)}<img src="https://example.com/chart.png"><script>globalThis.executed = true</script></article></body></html>`;
const parser = new ReaderParseService();
try {
  const expected = extractReadableArticle(html, 'https://example.com/story');
  assert.equal(expected?.publisherCanonicalUrl, 'https://example.com/video/harbor');
  const crossPublisher = html.replace('/video/harbor#chapter', 'https://elsewhere.test/harbor');
  assert.equal(extractReadableArticle(crossPublisher, 'https://example.com/story')?.publisherCanonicalUrl, undefined);
  const conflicting = html.replace('</head>', '<link rel="canonical" href="/another-story"></head>');
  assert.equal(extractReadableArticle(conflicting, 'https://example.com/story')?.publisherCanonicalUrl, undefined);
  const first = parser.parse(html, 'https://example.com/story');
  assert.equal(parser.stats().retainedActiveInputBytes, 0, 'The worker receives exact HTML without retaining another active-job copy in the parent.');
  assert.deepEqual(await first, expected);
  const c = new AbortController(); c.abort(new Error('cancelled'));
  await assert.rejects(parser.parse(html, 'https://example.com', c.signal), /cancelled/);
  const results = await Promise.all(Array.from({ length: 5 }, () => parser.parse(html, 'https://example.com/story')));
  assert.ok(results.every(value => value?.textContent === expected?.textContent));
  assert.equal(parser.stats().queuedBytes, 0);
  const cancelled = new AbortController();
  const pending = parser.parse(html.repeat(50), 'https://example.com/story', cancelled.signal);
  cancelled.abort(new Error('stop active parse'));
  await assert.rejects(pending, /stop active/);
  assert.deepEqual(await parser.parse(html, 'https://example.com/story'), expected);
} finally { parser.close(); }
// A page that needs more than the parser's room: a clear answer, the server lives, and the next page is read.
const small = new ReaderParseService({ maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 4 });
try {
  const wide = html.replace('</article>', `${'<div><p>One more paragraph of a page without an end.</p><ul><li><a href="/x">Link</a></li></ul></div>'.repeat(20_000)}</article>`);
  await assert.rejects(small.parse(wide, 'https://example.com/wide'), (error: Error & { statusCode?: number }) => error.message === 'This page is too large to read.' && error.statusCode === 422);
  assert.match((await small.parse(html, 'https://example.com/story'))?.textContent || '', /Complete publisher reporting/);
  assert.ok(!process.getActiveResourcesInfo().includes('MessagePort'), 'a parser without a page does not keep the process alive');
} finally { small.close(); }
console.log('Worker Readability matches exact publisher fixture output, queues safely and recovers after cancellation.');
