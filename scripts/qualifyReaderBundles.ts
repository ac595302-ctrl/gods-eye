import express from 'express';
import * as cheerio from 'cheerio';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { UNIFIED_NEWS_SOURCES, fetchUnifiedRssFeed } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import { safeExternalFetch, assertSafeExternalUrl, closeSafeExternalFetch } from '../src/platform/network/server/safeExternalFetch';
import { readBoundedResponseBody } from '../src/platform/network/server/boundedResponseBody';
import { registerReaderRoutes } from '../src/features/article-reader/server/legacyRoutes';
import { registerReaderMediaRoutes } from '../src/features/article-reader/server/mediaRoutes';
import { createGoogleNewsResolver } from '../src/features/article-reader/server/googleNewsResolver';
import { currentReaderSignal } from '../src/features/article-reader/server/requestScope';
import { ReaderParseService } from '../src/features/article-reader/server/ReaderParseService';
import { clearReaderFetchCachesForTests } from '../src/features/article-reader/server/fetchCache';
import { BoundedRetentionCache } from '../src/platform/cache/server/boundedRetentionCache';
import { createLegacySearchRuntime } from '../src/features/intel-search/server/legacyProviders';
// Actual resolver + registered bundle + CPU parser + two decoded photo samples.
// Ephemeral loopback only, synthetic operator capability, no app DB/accounts,
// provider keys, model calls or browser profile. Do not import booting server.ts.
const flag = (name: string, fallback = '') => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const output = path.resolve(flag('output', '/tmp/gods-eye-reader-bundles.ndjson'));
const input = flag('input'), sourceId = flag('source'), limit = Number(flag('limit', '0'));
if (!sourceId && !limit && !process.argv.includes('--all') && !input)
    throw Error('Choose --all, --source=ID, --limit=N or a frozen --input=NDJSON explicitly.');
if (!Number.isSafeInteger(limit) || limit < 0)
    throw Error('Invalid limit.');
let sources = UNIFIED_NEWS_SOURCES.filter(source => (!sourceId || source.id === sourceId) && (!process.argv.includes('--google-only') || new URL(source.url).hostname === 'news.google.com'));
if (limit)
    sources = sources.slice(0, limit);
if (!sources.length)
    throw Error('No registry sources selected.');
const frozen = new Map<string, any>();
if (input) {
    const text = await readFile(path.resolve(input), 'utf8');
    if (Buffer.byteLength(text) > 25 * 1024 * 1024)
        throw Error('Frozen payload file is too large.');
    for (const line of text.split('\n').filter(Boolean)) {
        const row = JSON.parse(line);
        if (row.readerInput && sources.some(source => source.id === row.sourceId))
            frozen.set(row.sourceId, row.readerInput);
    }
    sources = sources.filter(source => frozen.has(source.id));
    if (!sources.length)
        throw Error('Input has no frozen reader payloads for selected registry IDs.');
}
await mkdir(path.dirname(output), { recursive: true });
const previous = process.argv.includes('--resume') ? await readFile(output, 'utf8').catch(error => { if (error.code === 'ENOENT')
    return ''; throw error; }) : '';
if (!process.argv.includes('--resume'))
    await writeFile(output, '');
const complete = new Set(previous.split('\n').filter(Boolean).map(line => JSON.parse(line).sourceId));
const parser = new ReaderParseService();
const token = randomUUID();
const app = express();
app.use(express.json({ limit: '2mb' }));
const guard: express.RequestHandler = (req, res, next) => req.get('x-gods-eye-admin-token') === token ? next() : void res.status(403).end();
const limiter: express.RequestHandler = (_req, _res, next) => next();
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (!address || typeof address === 'string')
    throw Error('No fixture port.');
const origin = `http://127.0.0.1:${address.port}`;
const readBytes = (response: Response, max: number, signal?: AbortSignal) => readBoundedResponseBody(response, max, { signal: signal || currentReaderSignal() });
const readText = async (response: Response, max: number, signal?: AbortSignal) => new TextDecoder().decode(await readBytes(response, max, signal));
const legacy = createLegacySearchRuntime({ getEnv: () => '', safeExternalFetch, readLimitedText: readText, readLimitedJson: async (response: Response, max: number) => JSON.parse(await readText(response, max)),
    getUnifiedNewsFeed: async () => { throw Error('Indexed news forbidden in public reader qualification'); }, searchUnifiedNews: async () => { throw Error('Indexed news forbidden'); }, toLegacyGlobalArticle: (value: any) => value,
    activeAIProviderCooldown: () => null, bridgeIntelSearchCooldownToAI: () => { }, getXSearchAccessToken: async () => { throw Error('Account access forbidden'); }, xApiJson: async () => { throw Error('Account access forbidden'); }, xIncludes: () => ({ users: new Map(), tweets: new Map(), media: new Map() }), compactTweetText: String, headlineFromTweet: String, X_MEDIA_FIELDS: '', X_TWEET_EXPANSIONS: '', X_TWEET_FIELDS: '', X_USER_FIELDS: '' });
const cache = new BoundedRetentionCache<{
    expires: number;
    value: string;
    via?: string;
}>({ maxEntries: 500, maxBytes: 1024 * 1024 }, value => value.expires);
const resolver = createGoogleNewsResolver({ assertSafeExternalUrl, safeExternalFetch, readLimitedText: readText, searchDuckDuckGoProvider: legacy.searchDuckDuckGoProvider, searchBingProvider: legacy.searchBingProvider, searchYahooProvider: legacy.searchYahooProvider, googleNewsResolvedUrlCache: cache, publisherArticleResolvedUrlCache: cache, userAgents: ['GodsEyeReaderQualification/1.0'] });
registerReaderRoutes(app, { readerApiLimiter: limiter, requireSensitiveRead: guard, serverPort: address.port, getEnv: (...keys) => keys.includes('GODS_EYE_ADMIN_TOKEN') ? token : '',
    escapeArticleHtml: value => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), textFromHtml: value => cheerio.load(String(value || ''))('body').text(),
    assertSafeExternalUrl, safeExternalFetch, readerSafeExternalFetch: (url, init = {}, options = {}) => safeExternalFetch(url, { ...init, signal: init.signal || currentReaderSignal() }, { ...options, signal: init.signal || currentReaderSignal(), retries: 0 }),
    readLimitedText: readText, readLimitedJson: async (response, max) => JSON.parse(await readText(response, max)), readerParseService: parser, ...resolver, resolveSportsLeague: () => null });
registerReaderMediaRoutes(app, { expensiveApiLimiter: limiter, requireSensitiveRead: guard, safeExternalFetch, assertSafeExternalUrl, readLimitedArrayBuffer: readBytes });
app.get('/qualification', guard, (_req, res) => res.type('html').send('<html><body style="background:#06101d;color:#d3deed"></body></html>'));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const controllers = new Set<AbortController>();
let stopped = false, cursor = 0, count = complete.size;
const stop = () => { stopped = true; controllers.forEach(controller => controller.abort()); };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
async function qualify(source: typeof sources[number]) {
    const controller = new AbortController();
    controllers.add(controller);
    const timer = setTimeout(() => controller.abort(Error('Qualification timed out')), 65000);
    const started = Date.now();
    const row: any = { schemaVersion: 2, sourceId: source.id, name: source.name, feedUrl: source.url, observedAt: new Date().toISOString(), qualification: 'one public article + full registered bundle + at most two decoded images; full-body completeness not independently certified' };
    let page;
    try {
        let payload = frozen.get(source.id);
        if (!payload) {
            const articles = await fetchUnifiedRssFeed(source, controller.signal);
            const article = articles.find(item => /^https?:\/\//.test(item.link));
            if (!article) {
                row.outcome = 'no-feed-article';
                return row;
            }
            payload = { url: article.link, fallbackTitle: article.title, fallbackContent: article.contentSnippet, source: article.source, sourceUrl: article.sourceUrl };
        }
        row.readerInput = payload;
        const response = await fetch(origin + '/api/news/reader-bundle', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gods-eye-admin-token': token }, body: JSON.stringify(payload), signal: controller.signal });
        row.bundleStatus = response.status;
        const bundle = await response.json();
        if (!response.ok) {
            row.outcome = 'bundle-failed';
            row.failure = String(bundle.error || 'Reader failed').slice(0, 300);
            return row;
        }
        row.resolvedUrl = bundle.parsed?.diagnostics?.resolvedUrl || bundle.frame?.diagnostics?.resolvedUrl || bundle.resolvedUrl;
        row.resolutionMethod = bundle.parsed?.diagnostics?.resolvedVia;
        row.publisherStatus = /source-frame$/.test(String(bundle.frame?.extractionMethod)) && !bundle.frame?.articleVerified ? null : bundle.frame?.status ?? null;
        row.publisherStatusNote = row.publisherStatus === null ? 'unknown; synthetic frame status is not a publisher response' : 'observed reader transport status';
        row.extractionMethod = bundle.parsed?.extractionMethod;
        row.frameMethod = bundle.frame?.extractionMethod;
        row.wordCount = bundle.wordCount;
        row.blocked = bundle.blocked;
        row.outcome = bundle.blocked ? 'preview-only' : 'extracted-content';
        row.diagnostics = { parse: bundle.parsed?.diagnostics, frame: bundle.frame?.diagnostics };
        const html = !bundle.blocked && /fallback/.test(String(bundle.parsed?.extractionMethod)) ? bundle.frame?.html || '' : bundle.parsed?.htmlContent || bundle.frame?.html || '';
        const $ = cheerio.load(html);
        row.readerNote = $('strong').filter((_, node) => $(node).text() === 'Reader note:').first().parent().text().slice(0, 600);
        const images = [...new Set($('img[src]').map((_, image) => $(image).attr('src') || '').get())];
        row.imagesDeclared = images.length;
        if (images.length) {
            page = await browser.newPage();
            await page.route(origin + '/**', route => route.continue({ headers: { ...route.request().headers(), 'x-gods-eye-admin-token': token } }));
            await page.goto(origin + '/qualification');
            const media = images.slice(0, 2).map(image => `${origin}/api/news/reader-media?url=${encodeURIComponent(image)}&source=${encodeURIComponent(bundle.resolvedUrl || payload.url)}`);
            await page.setContent(media.map(url => `<figure><img style="max-width:100%;height:auto;object-fit:contain" src="${url.replace(/&/g, '&amp;')}" alt="Publisher photo qualification"></figure>`).join(''));
            await page.waitForFunction(() => Array.from(document.images).every(image => image.complete), undefined, { timeout: 12000 }).catch(() => { });
            row.decodedMediaSample = await page.evaluate(() => Array.from(document.images).map(image => ({ loaded: image.complete && image.naturalWidth > 0, width: image.naturalWidth, height: image.naturalHeight })));
        }
    }
    catch (error) {
        row.outcome = 'qualification-failed';
        row.failure = error instanceof Error ? error.message.slice(0, 300) : 'Read failed';
    }
    finally {
        clearTimeout(timer);
        controllers.delete(controller);
        await page?.close();
        row.elapsedMs = Date.now() - started;
    }
    return row;
}
try {
    await Promise.all(Array.from({ length: 2 }, async () => { while (cursor < sources.length && !stopped) {
        const source = sources[cursor++];
        if (complete.has(source.id))
            continue;
        const row = await qualify(source);
        await appendFile(output, JSON.stringify(row) + '\n');
        count++;
        console.log(JSON.stringify({ completed: count, total: sources.length, sourceId: source.id, outcome: row.outcome, method: row.extractionMethod, images: row.imagesDeclared, decoded: row.decodedMediaSample?.filter((image: any) => image.loaded).length }));
    } }));
    console.log(JSON.stringify({ output, total: sources.length, completed: count, stopped }));
}
finally {
    stop();
    await browser.close();
    parser.close();
    cache.clear();
    clearReaderFetchCachesForTests();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    void closeSafeExternalFetch().catch(() => { });
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
}
