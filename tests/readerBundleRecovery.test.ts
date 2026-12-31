import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { registerReaderBundleRoute } from '../src/features/article-reader/server/bundleRoute';
import { clearReaderFetchCachesForTests } from '../src/features/article-reader/server/fetchCache';
const app = express();
app.use(express.json());
const calls: string[] = [];
registerReaderBundleRoute(app, { guards: [], origin: 'http://127.0.0.1:9999', headers: () => ({}),
    frame: ({ parsedArticle }) => ({ text: parsedArticle.content, html: parsedArticle.htmlContent, extractionMethod: parsedArticle.extractionMethod }), decorate: p => p,
    fetch: (async (url, init) => {
        const body = JSON.parse(String(init?.body));
        calls.push(String(url));
        if (String(url).endsWith('/parse'))
            return new Response(JSON.stringify({ content: 'A long feed preview. '.repeat(80), htmlContent: '<p>Preview</p>', sourceUrl: body.url, extractionMethod: body.kind === 'unresolved' ? 'google-news-unresolved-fallback' : 'fallback' }));
        if (body.kind === 'failed')
            return new Response('{}', { status: 503 });
        return new Response(JSON.stringify({ text: 'Complete official publisher text with an original ending. '.repeat(100), html: '<article>Publisher recovery</article>', url: body.url, iframeAvailable: true, extractionMethod: body.kind === 'help' ? 'source-frame-page-snapshot' : 'npr-text-source-frame' }));
    }) as typeof fetch });
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const send = async (kind: string) => { const response = await fetch(`http://127.0.0.1:${address.port}/api/news/reader-bundle`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: `https://publisher.test/${kind}`, kind }) }); assert.equal(response.status, 200); return response.json(); };
try {
    const recovered = await send('recover');
    assert.equal(recovered.blocked, false);
    assert.ok(recovered.frame.text.includes('original ending'));
    assert.ok(recovered.parsed.content.includes('original ending'), 'analysis and parsed view receive recovered full text');
    assert.doesNotMatch(recovered.parsed.extractionMethod, /fallback/);
    assert.equal(recovered.parsed.length,recovered.parsed.content.length);assert.equal(recovered.parsed.excerpt,recovered.parsed.content.slice(0,320));assert.equal(recovered.parsed.diagnostics.fallback,false);
    assert.equal(calls.length, 2, 'preview invokes real bounded frame recovery');
    const failed = await send('failed');
    assert.equal(failed.blocked, true, 'long preview is still incomplete');
    assert.ok(failed.parsed.content.includes('feed preview'), 'failed rescue does not discard usable preview');
    assert.equal(calls.length, 4);
    const unresolved = await send('unresolved');
    assert.equal(unresolved.blocked, true);
    assert.equal(calls.length, 5, 'unresolved Google wrapper is not resolved twice in one bundle');
    assert.equal((await send('help')).blocked, true, 'generic help/login/navigation snapshots are not articles');
}
finally {
    clearReaderFetchCachesForTests();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
}
console.log('Reader preview recovery, full snapshot, failed rescue preservation and unresolved ownership passed.');
