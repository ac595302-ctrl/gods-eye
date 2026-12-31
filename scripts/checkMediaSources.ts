/** Every news source, video channel and default radio station, read once through the app's own functions (22 Dec 2026).
 *
 *   node --max-old-space-size=600 --import tsx scripts/checkMediaSources.ts --out=<file.ndjson> [--part=news,video,radio] [--ids=a,b] [--again]
 *
 * One small process: no page server, no browser, no app profile, no database. News: `fetchUnifiedRssFeed` reads the feed,
 * the newest article goes through the Reader's own route and parser, and the card's photo is asked for (first bytes only).
 * Video: the channel's public feed and parser. Radio: the app's station routes, then the first bytes of each stream.
 * Polite: at most six requests at once, one at a time per site, and no further request in this run to a site that
 * answered 401, 402, 403 or 429. Every request carries the app's own name: the Reader's transport in the app retries a
 * refusal under browser names, and this check deliberately does not use it. No key and no cookie. Rows are appended, so
 * a stopped run goes on (`--again` reads the rows that were not good once more); `writeMediaSourceReport.ts` makes the table. */
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { UNIFIED_NEWS_SOURCES, feedPhotoFor, fetchUnifiedRssFeed, type UnifiedNewsArticle } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import { assertSafeExternalUrl, safeExternalFetch } from '../src/features/global-feed/server/ingestion/network/feedExternalFetch';
import { discardNewsResponse } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';
import { CURATED_CHANNELS } from '../src/features/global-feed/shared/videoFeed';
import { parseYoutubeFeed } from '../src/features/global-feed/server/video/youtubeRss';
import { registerRadioRoutes } from '../src/features/global-feed/server/radio/radioRoutes';
import { registerReaderRoutes } from '../src/features/article-reader/server/legacyRoutes';
import { ReaderParseService } from '../src/features/article-reader/server/ReaderParseService';
import { createReaderHtmlHelpers } from '../src/features/article-reader/server/htmlHelpers';
import { readLimitedJson, readLimitedText } from '../src/features/article-reader/server/networkHelpers';

const flag = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || '';
const out = flag('out'), parts = (flag('part') || 'news,video,radio').split(','), ids = flag('ids') ? new Set(flag('ids').split(',')) : null;
if (!out) throw Error('Give --out=<file>.');
const OWN_NAME = 'GodsEyeArticleReader/1.0';
export type SourceRow = {
  part: 'news' | 'video' | 'radio'; id: string; name: string; url: string; checkedAt: string; group?: string;
  ms?: number; tries?: number; items?: number; undated?: number; newest?: string; unlinked?: number; oddText?: number; photos?: number; failure?: string;
  /** Asked under the app's own name (rows without it are from a first run through the app's Reader transport). */
  ownName?: true;
  article?: { url: string; ms: number; method: string; characters: number; status?: number; reason?: string; videos?: number };
  photo?: { ok: boolean; type?: string; status?: number; failure?: string; own: boolean };
  play?: { ok: boolean; type?: string; status?: number; failure?: string; hls?: boolean };
};
const kept = new Map<string, SourceRow>();
if (fs.existsSync(out)) for (const line of fs.readFileSync(out, 'utf8').split('\n').filter(Boolean)) { try { const row = JSON.parse(line) as SourceRow; kept.set(`${row.part}:${row.id}`, row); } catch { /* a line cut by a full disk */ } }
const good = (row: SourceRow) => !row.failure && (row.part !== 'news' || Boolean(row.article && !/fallback|unresolved/.test(row.article.method))) && row.play?.ok !== false;
const wanted = (part: string, id: string) => parts.includes(part) && (!ids || ids.has(id)) && (ids || !kept.has(`${part}:${id}`) || (part === 'news' && !kept.get(`${part}:${id}`)!.ownName && good(kept.get(`${part}:${id}`)!)) || (process.argv.includes('--again') && !good(kept.get(`${part}:${id}`)!)));

/** One request at a time per site; a site that refused is not asked again. */
const lines = new Map<string, Promise<unknown>>(), refused = new Map<string, string>();
const site = (url: string) => { try { return new URL(url).hostname.replace(/^(?:www|feeds?|rss|api|media|news)\./, ''); } catch { return url; } };
/** A refusal belongs to the host that gave it: a publisher whose pages refuse still offers its feed on the feed host. */
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
async function polite<T>(url: string, work: () => Promise<T>): Promise<T> {
  const key = site(url), name = host(url), before = lines.get(key) || Promise.resolve();
  const run = before.catch(() => undefined).then(() => { if (refused.has(name)) throw Error(`Not asked again: ${name} answered ${refused.get(name)} before`); return work(); });
  lines.set(key, run.catch(() => undefined));
  try { return await run; } catch (error) { const status = /HTTP (401|402|403|429)/.exec(String((error as Error).message))?.[1]; if (status) refused.set(name, status); throw error; }
}
for (const row of kept.values()) { const status = row.article?.status || Number(/HTTP (401|402|403|429)/.exec(row.failure || '')?.[1]); if (status && [401, 402, 403, 429].includes(status)) refused.set(host(row.article?.status ? row.article.url : row.url), String(status)); }
const said = (error: unknown) => { const e = error as Error & { cause?: { code?: string; message?: string } }; return [e?.message, e?.cause?.code || e?.cause?.message].filter(Boolean).join(': ').slice(0, 220) || 'no reason given'; };
/** A row that only says that the check kept its distance never replaces what a source really answered. */
const save = (row: SourceRow) => { if (/^Not asked again/.test(row.failure || '') && kept.has(`${row.part}:${row.id}`)) return; kept.set(`${row.part}:${row.id}`, row); fs.appendFileSync(out, JSON.stringify(row) + '\n'); console.log(row.part, row.id, row.failure || `${row.items ?? ''} items`, row.article ? `${row.article.method} ${row.article.characters}` : '', row.photo ? `photo ${row.photo.ok}` : '', row.play ? `plays ${row.play.ok}` : ''); };
/** The Reader's route and parser in this process, with one request per article under the app's own name. */
const app = express(); app.use(express.json({ limit: '2mb' }));
const open: express.RequestHandler = (_req, _res, next) => next(), parser = new ReaderParseService(), html = createReaderHtmlHelpers();
const listener = app.listen(0, '127.0.0.1'); await new Promise((resolve) => listener.once('listening', resolve));
const port = (listener.address() as AddressInfo).port, server = `http://127.0.0.1:${port}`;
const named = (url: string, init: RequestInit = {}, options = {}) => { const headers = new Headers(init.headers); headers.set('User-Agent', OWN_NAME); return safeExternalFetch(url, { ...init, headers }, options); };
registerReaderRoutes(app, { readerApiLimiter: open, requireSensitiveRead: open, serverPort: port, getEnv: () => '', ...html, assertSafeExternalUrl: ((url: string) => assertSafeExternalUrl(url)) as never, safeExternalFetch: named as never, readerSafeExternalFetch: named as never,
  readLimitedText, readLimitedJson, readerParseService: parser, isGoogleNewsArticleUrl: (url) => /^https?:\/\/news\.google\.com\//.test(url), resolveGoogleNewsArticleUrl: async (url) => url, resolveSportsLeague: (() => null) as never,
  resolveReaderFetchUrl: async (url) => ({ safeUrl: await assertSafeExternalUrl(url), inputUrl: url, resolvedVia: 'direct', unresolvedGoogleNews: false }) });
registerRadioRoutes(app, { read: open, mutate: open, safeFetch: safeExternalFetch as never, logoWaitMs: 12_000 } as never);
const post = async (path: string, body: unknown) => (await fetch(server + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) })).json() as Promise<any>;
const picture = async (url: string) => {
  const { response } = await polite(url, () => safeExternalFetch(url, { headers: { 'User-Agent': OWN_NAME, Accept: 'image/avif,image/webp,image/*;q=0.8,*/*;q=0.5', Range: 'bytes=0-2047' } }, { timeoutMs: 12_000, maxRedirects: 3 }));
  const type = response.headers.get('content-type') || ''; discardNewsResponse(response);
  return { ok: response.ok && /^image\//.test(type), type, status: response.status };
};

async function news(source: typeof UNIFIED_NEWS_SOURCES[number]) {
  const row: SourceRow = { part: 'news', id: source.id, name: source.name, url: source.url, group: source.transport === 'publisher-index' ? 'page' : 'feed', ownName: true, checkedAt: new Date().toISOString() };
  let articles: UnifiedNewsArticle[] = [];
  let started = Date.now();
  try { articles = await polite(source.url, () => { started = Date.now(); return fetchUnifiedRssFeed(source); }); row.ms = Date.now() - started; }
  catch (error) { row.ms = Date.now() - started; row.failure = said(error); return save(row); }
  const dates = articles.map((article) => Date.parse(String(article.pubDate || ''))).filter(Number.isFinite);
  Object.assign(row, { items: articles.length, undated: articles.length - dates.length, unlinked: articles.filter((article) => !/^https?:\/\//.test(article.link)).length,
    oddText: articles.filter((article) => /Ã.|â€|ï¿½|\uFFFD|&(?:amp|nbsp|quot|#\d+);/.test(article.title + ' ' + article.contentSnippet)).length, photos: articles.filter((article) => article.image).length,
    ...(dates.length ? { newest: new Date(Math.max(...dates)).toISOString() } : {}) });
  if (!articles.length) { row.failure = 'The feed answered without articles'; return save(row); }
  const newest = [...articles].filter((article) => /^https?:\/\//.test(article.link)).sort((a, b) => (Date.parse(b.pubDate || '') || 0) - (Date.parse(a.pubDate || '') || 0))[0];
  if (!newest) { row.failure = 'No article has an address'; return save(row); }
  try {
    const at = Date.now(), parsed = await polite(newest.link, () => post('/api/news/parse', { url: newest.link, fallbackTitle: newest.title, fallbackContent: newest.contentSnippet, source: newest.source }));
    const method = String(parsed.extractionMethod || 'none'), status = Number(parsed.diagnostics?.publisherStatus) || undefined;
    row.article = { url: newest.link, ms: Date.now() - at, method, characters: String(parsed.content || '').length, ...(status ? { status } : {}), videos: parsed.media?.videos?.length || 0,
      ...(/fallback|unresolved/.test(method) ? { reason: (String(parsed.htmlContent || '').match(/<span>([^<]+)<\/span>/)?.[1] || '').slice(0, 200) } : {}) };
    if (status && [401, 402, 403, 429].includes(status)) refused.set(host(newest.link), String(status));
  } catch (error) { row.article = { url: newest.link, ms: 0, method: 'none', characters: 0, reason: said(error) }; }
  try {
    const own = Boolean(newest.image), address = refused.has(host(newest.link)) ? newest.image || '' : await polite(newest.link, () => feedPhotoFor(newest));
    row.photo = address ? { ...await picture(address), own } : { ok: false, own, failure: 'The article has no photo' };
  } catch (error) { row.photo = { ok: false, own: Boolean(newest.image), failure: said(error) }; }
  save(row);
}

const jobs: Array<() => Promise<unknown>> = UNIFIED_NEWS_SOURCES.filter((source) => wanted('news', source.id)).map((source) => () => news(source));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
if (parts.includes('video')) for (const channel of CURATED_CHANNELS.filter((entry) => wanted('video', entry.id))) jobs.push(async () => {
  const row: SourceRow = { part: 'video', id: channel.id, name: channel.name, url: `https://www.youtube.com/feeds/videos.xml?channel_id=${channel.id}`, group: channel.categories.join(', '), checkedAt: new Date().toISOString() };
  let started = Date.now(), tries = 0;
  try {
    const videos = await polite(row.url, async () => {
      started = Date.now();
      // The public feeds answer 503 now and then; the app asks again with growing waits, and so does this check.
      for (;;) {
        const { response } = await safeExternalFetch(row.url, { headers: { 'User-Agent': 'GodsEye-desktop/1.0 (news reader)', Accept: 'application/atom+xml' } }, { timeoutMs: 10_000, maxRedirects: 1 });
        if (response.ok) return parseYoutubeFeed(await response.text(), channel, row.checkedAt);
        discardNewsResponse(response); if (response.status < 500 || (tries += 1) > 3) throw Error(`HTTP ${response.status}`);
        await pause(1500 * 2 ** tries);
      }
    });
    Object.assign(row, { ms: Date.now() - started, tries: tries + 1, items: videos.length, ...(videos.length ? { newest: videos.map((item) => item.publishedAt).sort().at(-1) } : {}) });
    if (!videos.length) { row.failure = 'The channel feed has no videos'; return save(row); }
    // The public oEmbed answer says whether a video may be shown on another page (401 or 403: only on its own page).
    const latest = [...videos].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0];
    const { response } = await polite(row.url, () => safeExternalFetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(latest.url)}`, { headers: { 'User-Agent': OWN_NAME, Accept: 'application/json' } }, { timeoutMs: 12_000, maxRedirects: 2 }));
    discardNewsResponse(response); row.play = { ok: response.ok, status: response.status };
    row.photo = { ...await picture(latest.thumbnail || ''), own: true };
  } catch (error) { row.failure ??= row.items ? undefined : said(error); if (row.items) row.play ??= { ok: false, failure: said(error) }; row.ms ??= Date.now() - started; }
  save(row);
});
if (parts.includes('radio')) for (const tag of (flag('tags') || 'news,talk,politics,business,sports,technology,science').split(',')) {
  const list = await fetch(`${server}/api/radio/stations?tag=${encodeURIComponent(tag)}&limit=${flag('stations') || 12}`, { signal: AbortSignal.timeout(60_000) }).then((response) => response.json() as any).catch((error) => ({ error: said(error) }));
  if (!list.stations) { save({ part: 'radio', id: `list:${tag}`, name: `List: ${tag}`, url: '', group: tag, checkedAt: new Date().toISOString(), failure: list.error || 'No list' }); continue; }
  for (const station of list.stations.filter((entry: any) => wanted('radio', entry.id))) jobs.push(async () => {
    const row: SourceRow = { part: 'radio', id: station.id, name: station.name, url: station.stream, group: tag, checkedAt: new Date().toISOString() }, started = Date.now();
    try {
      const { response } = await polite(station.stream, () => safeExternalFetch(station.stream, { headers: { 'User-Agent': 'GodsEye-desktop/1.0 (news reader; radio directory client)', Accept: '*/*' } }, { timeoutMs: 15_000, maxRedirects: 4 }));
      const type = response.headers.get('content-type') || ''; discardNewsResponse(response);
      row.play = { ok: response.ok && /audio|mpegurl|ogg|octet-stream|video\/mp2t/i.test(type), type, status: response.status, hls: /mpegurl/i.test(type) };
    } catch (error) { row.play = { ok: false, failure: said(error) }; }
    row.ms = Date.now() - started; save(row);
  });
}

let next = 0; const total = jobs.length;
await Promise.all(Array.from({ length: 6 }, async () => { while (next < total) await jobs[next++](); }));
parser.close(); listener.close();
console.log(`Checked ${total}. Rows: ${kept.size}.`);
process.exit(0);
