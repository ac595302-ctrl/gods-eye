/** Looks for the present feed address of news sources that do not answer, or answer with old reports only (22 Dec 2026),
 * only among addresses that the publisher's own site names: the feeds its front page declares, the feeds on the RSS page
 * it links to, and the news sitemaps in its robots.txt. An address is taken only when the app's own reader gets dated reports of the last two
 * weeks from it.
 *
 *   node --import tsx scripts/findPublisherFeeds.ts --rows=<file of checkMediaSources> --out=<file.ndjson> [--ids=a,b]
 *
 * Six publishers at a time, one request at a time for each, the app's own name, and a stop at 401, 403 and 429. */
import fs from 'node:fs';
import * as cheerio from 'cheerio';
import { UNIFIED_NEWS_SOURCES, fetchUnifiedRssFeed } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import { safeExternalFetch } from '../src/features/global-feed/server/ingestion/network/feedExternalFetch';
import { discardNewsResponse, readLimitedNewsText } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';
import { newsSitemapItems, newsSitemapsIn, publisherFeedLinks, publisherSitemaps } from '../src/features/global-feed/server/ingestion/sources/publisherDiscovery';

const flag = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || '';
const rows = new Map<string, any>(), out = flag('out');
for (const line of fs.readFileSync(flag('rows'), 'utf8').split('\n')) { try { const row = JSON.parse(line); if (row.part === 'news') rows.set(row.id, row); } catch { /* an unfinished line */ } }
const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).id) : []);
const ids = flag('ids') ? new Set(flag('ids').split(',')) : null;
/** A feed that answers with old or undated reports only: the publisher has moved on. */
const stale = (row: any) => !(Date.now() - Date.parse(row.newest || '') < 30 * 86_400_000);
const refused = /HTTP (?:401|403|429)|answered (?:401|403|429)/;
const sources = UNIFIED_NEWS_SOURCES.filter((source) => ids ? ids.has(source.id) : !done.has(source.id) && rows.has(source.id) && (rows.get(source.id).failure ? !refused.test(rows.get(source.id).failure) : stale(rows.get(source.id))));

class Refused extends Error {}
async function read(url: string) {
  const { response, finalUrl } = await safeExternalFetch(url, { headers: { 'User-Agent': 'GodsEyeUnifiedNews/1.0 (+local server aggregator)', Accept: 'text/html,application/xml;q=0.9,*/*;q=0.8' } }, { timeoutMs: 12_000, maxRedirects: 4 });
  if ([401, 403, 429].includes(response.status)) { discardNewsResponse(response); throw new Refused(`HTTP ${response.status}`); }
  if (!response.ok) { discardNewsResponse(response); throw Error(`HTTP ${response.status}`); }
  return { text: await readLimitedNewsText(response, 2_500_000, 15_000), url: finalUrl || url };
}
/** The RSS page a front page links to: a link whose words or address say RSS or feeds. */
const rssPages = (html: string, base: string) => {
  const $ = cheerio.load(html), urls: string[] = [];
  $('a[href]').each((_, node) => { const href = $(node).attr('href') || '', words = $(node).text().trim();
    if (!/^(?:rss|rss feeds?|feeds?)$/i.test(words) && !/\/(?:rss|rss-feeds?|feeds?)(?:\/|\.html?)?$/i.test(href)) return;
    try { const url = new URL(href, base); if (/^https?:$/.test(url.protocol)) urls.push(url.href.replace(/^http:/, 'https:')); } catch { /* not an address */ } });
  return [...new Set(urls)].slice(0, 2);
};
/** Feeds listed on an RSS page; those of the wanted section first, then news in general. */
const feedsOn = (html: string, base: string, words: string[]) => {
  const $ = cheerio.load(html), urls: string[] = [];
  $('a[href],link[href]').each((_, node) => { try { const url = new URL($(node).attr('href') || '', base); if (/^https?:$/.test(url.protocol) && /rss|feed|\.xml/i.test(url.href) && url.href !== base && !/feedly|google|yahoo|facebook|comment/i.test(url.href)) urls.push(url.href.replace(/^http:/, 'https:')); } catch { /* not an address */ } });
  const score = (url: string) => words.filter((word) => url.toLowerCase().includes(word)).length * 10 + Number(/news|local|top/i.test(url));
  return [...new Set(urls)].sort((a, b) => score(b) - score(a)).slice(0, 3);
};

async function find(source: typeof UNIFIED_NEWS_SOURCES[number]) {
  const answer: any = { id: source.id, name: source.name, was: source.url, failure: rows.get(source.id)?.failure, checkedAt: new Date().toISOString(), asked: [] as string[] };
  const save = (more: object) => { Object.assign(answer, more); fs.appendFileSync(out, JSON.stringify(answer) + '\n'); console.log(source.id, answer.url || '-', answer.items || '', answer.newest || '', answer.reason || ''); };
  const words = source.name.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 3);
  const ask = async (url: string) => { answer.asked.push(url); return read(url); };
  const works = async (url: string, from: string) => {
    if (answer.asked.length > 12) return false;
    answer.asked.push(url);
    try {
      const articles = await fetchUnifiedRssFeed({ ...source, id: `find-${source.id}`, url, transport: 'rss' });
      const dates = articles.map((article) => Date.parse(article.pubDate)).filter(Number.isFinite).filter((at) => at < Date.now() + 86_400_000), newest = Math.max(0, ...dates);
      if (!articles.length || Date.now() - newest > 14 * 86_400_000) return false;
      save({ url, from, items: articles.length, newest: new Date(newest).toISOString(), photos: articles.filter((article) => article.image).length });
      return true;
    } catch (error) { if (refused.test((error as Error).message)) throw new Refused((error as Error).message); return false; }
  };
  try {
    const origin = new URL(source.url).origin.replace(/^https:\/\/(?!www\.)([^.]+\.[a-z]{2,})$/, 'https://$1');
    let page: Awaited<ReturnType<typeof read>> | null = null;
    // A registered address without "www." that does not connect: the site's own address with it.
    for (const url of [source.url, origin + '/', origin.replace(/^https:\/\/(?!www\.)/, 'https://www.') + '/'].filter((url, index, list) => list.indexOf(url) === index)) {
      try { page = await ask(url); if (/<html|<!doctype html/i.test(page.text.slice(0, 5000))) break; page = null; } catch (error) { if (error instanceof Refused) throw error; answer.reason = (error as Error).message.slice(0, 120); }
    }
    if (page) {
      for (const url of publisherFeedLinks(page.text, page.url)) if (await works(url.replace(/^http:/, 'https:'), 'front page')) return answer;
      for (const list of rssPages(page.text, page.url)) {
        if (await works(list, 'front page link')) return answer;
        const lists = await ask(list).catch((error) => { if (error instanceof Refused) throw error; return null; });
        if (lists) for (const url of feedsOn(lists.text, lists.url, words)) if (await works(url, `RSS page ${list}`)) return answer;
      }
      const robots = await ask(new URL('/robots.txt', page.url).href).catch((error) => { if (error instanceof Refused) throw error; return null; });
      for (const url of publisherSitemaps(robots?.text || '', page.url).slice(0, 3)) {
        const map = await ask(url).catch((error) => { if (error instanceof Refused) throw error; return null; });
        if (!map) continue;
        for (const address of newsSitemapItems(map.text).length ? [url] : newsSitemapsIn(map.text, page.url)) if (await works(address, 'robots.txt')) return answer;
      }
      save({ reason: 'The site names no feed or news sitemap that answers with reports of the last two weeks.' });
    } else save({ reason: answer.reason || 'No page' });
  } catch (error) { save({ reason: (error as Error).message.slice(0, 120) }); }
  return answer;
}

const waiting = [...sources]; console.log(`${waiting.length} sources to look at.`);
// Sources of one site wait for each other, and a page asked for one of them answers for the others with the same address.
const lines = new Map<string, Promise<unknown>>(), site = (url: string) => new URL(url).hostname.split('.').slice(-2).join('.');
const answers = new Map<string, any>();
await Promise.all(Array.from({ length: 6 }, async () => {
  while (waiting.length) {
    const source = waiting.shift()!, key = site(source.url), before = lines.get(key);
    const run = (async () => {
      await before;
      const same = answers.get(source.url);
      if (same) { fs.appendFileSync(out, JSON.stringify({ ...same, id: source.id, name: source.name, sameAs: same.id }) + '\n'); return; }
      answers.set(source.url, await find(source));
    })();
    lines.set(key, run); await run;
  }
}));
process.exit(0);
