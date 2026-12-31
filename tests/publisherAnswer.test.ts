import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { registerReaderBundleRoute } from '../src/features/article-reader/server/bundleRoute';
import { publisherAnswerReason, publisherRefused } from '../src/features/article-reader/server/publisherAnswer';

// Why an article shows only its preview (22 Dec 2026): the publisher's own answer, in one sentence with a next step.
for (const [status, says] of [[401, /account/], [402, /pay/], [403, /only in a browser/], [404, /removed/], [410, /removed/], [429, /fewer requests/], [451, /region/], [503, /problem now/]] as const) {
  const reason = publisherAnswerReason({ status });
  assert.match(reason || '', says, String(status)); assert.match(reason || '', /open Source/i, `${status} says what to do`);
}
assert.match(publisherAnswerReason({ failed: true }) || '', /did not answer in time/);
assert.match(publisherAnswerReason({ status: 200, html: '<title>Just a moment...</title>' }) || '', /only in a browser/, 'a robot check is named, never answered');
assert.equal(publisherAnswerReason({ status: 200, html: '<article>Harbour works end</article>' }), null, 'no guess without a known reason');

// A refusal ends the bundle: the page is not asked for again through the source frame.
const app = express(), calls: string[] = []; app.use(express.json());
registerReaderBundleRoute(app, { guards: [], origin: 'http://127.0.0.1:9999', headers: () => ({}), decorate: (value) => value,
  frame: ({ parsedArticle }) => ({ text: parsedArticle.content, html: parsedArticle.htmlContent, extractionMethod: parsedArticle.extractionMethod }),
  fetch: (async (url, init) => { calls.push(String(url).split('/').pop()!); const body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ content: 'Preview', htmlContent: '<p>Preview</p>', sourceUrl: body.url, extractionMethod: 'fallback', diagnostics: { publisherStatus: body.status } })); }) as typeof fetch });
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
try {
  for (const status of [401, 402, 403, 404, 410, 429, 451, 503]) {
    calls.length = 0;
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/news/reader-bundle`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: `https://publisher.example/${status}`, status }) });
    assert.equal(response.status, 200); assert.equal((await response.json()).blocked, true);
    assert.deepEqual(calls, publisherRefused(status) ? ['parse'] : ['parse', 'source-frame'], `HTTP ${status}`);
  }
} finally { server.close(); }
console.log('Publisher answer: one plain reason per known answer, and a refusal is not asked for again.');
