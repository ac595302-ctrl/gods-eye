import Parser from 'rss-parser';
import { coverageOf, namesIn, normalizeName } from '../../../../shared/questionCoverage';
import { gdeltArticles } from '../ingestion/gdeltDiscovery';
import type { UnifiedNewsArticle } from '../ingestion/unifiedNewsService';

/** Current reports about a question (1 Dec 2026): one keyless news index, two requests, no model. The web search that
 * the feed also has returns pages of any age (a 2024 article first for a question about this month), so it does not
 * serve here. Each report states its own publication date and publisher; one without a date is left out.
 * Nothing is kept: a report enters Unified Memory when someone opens or uses it, through the normal Reader path. */
const INDEX = 'https://www.bing.com/news/search';
const DAY = 86_400_000, OLDEST_DAYS = 45, CACHE_MS = 120_000, CACHED_QUERIES = 40;
export const NEW_REPORT_LIMIT = 24;

type Item = { title?: string; link?: string; pubDate?: string; isoDate?: string; contentSnippet?: string; newsSource?: string; newsImage?: string };
const parser = new Parser<Record<string, never>, Item>({ customFields: { item: [['News:Source', 'newsSource'], ['News:Image', 'newsImage']] } });

/** The publisher's own address, out of the index's redirect link. */
export function publisherUrl(link: string): string {
  try {
    const url = new URL(link), target = /(^|\.)bing\.com$/i.test(url.hostname) ? new URL(url.searchParams.get('url') || '') : url;
    if (!/^https?:$/.test(target.protocol) || /(^|\.)bing\.com$/i.test(target.hostname)) return '';
    // MSN copies carry the publisher's text but need a script to read; the publisher's own page comes first when both are found.
    target.hash = '';
    return target.href;
  } catch { return ''; }
}

const publisher = (value: string | undefined, url: string) => (value || '').replace(/\s+on MSN(?:\.com)?$/i, '').trim() || new URL(url).hostname.replace(/^www\./, '');

export function readNewReports(items: Item[], query: string, now: number): UnifiedNewsArticle[] {
  return items.flatMap((item, index) => {
    const title = String(item.title || '').trim(), url = publisherUrl(String(item.link || '')), at = Date.parse(String(item.isoDate || item.pubDate || ''));
    if (!title || !url || !Number.isFinite(at) || at > now + DAY || now - at > OLDEST_DAYS * DAY) return [];
    const image = String(item.newsImage || '').replace(/^http:/, 'https:'), source = publisher(item.newsSource, url);
    return [{ id: 'new-report:' + normalizeName(title).replace(/ /g, '-').slice(0, 90), title, link: url, url, pubDate: new Date(at).toISOString(), source, sourceId: new URL(url).hostname.replace(/^www\./, ''),
      rawSourceLabel: source, contentSnippet: String(item.contentSnippet || '').trim(), image: /^https:\/\//.test(image) ? image : '', category: 'world', tags: [], provider: 'web-discovery' as const,
      sourceUrl: new URL(url).origin, rank: index } as UnifiedNewsArticle & { rank: number }];
  });
}

/** Best first: how much of the question the report covers, the index's own order, and how recent it is. */
export function orderNewReports(reports: UnifiedNewsArticle[], query: string, now: number, limit = NEW_REPORT_LIMIT): UnifiedNewsArticle[] {
  const best = new Map<string, { article: UnifiedNewsArticle; score: number }>();
  for (const article of reports) {
    const share = coverageOf(`${article.title} ${article.contentSnippet}`, query).share, rank = (article as { rank?: number }).rank ?? 20;
    // The index reads meaning ("Fed" for "Federal Reserve"); its first few answers stay even when the words differ.
    if (share < 0.34 && rank > 3) continue;
    const age = (now - Date.parse(article.pubDate)) / DAY, score = share * 2 + Math.max(0, 1 - rank / 12) + Math.max(0, 1 - age / 14) - (/(^|\.)msn\.com$/.test(article.sourceId || '') ? 0.3 : 0);
    const key = normalizeName(article.title), held = best.get(key);
    if (!held || score > held.score) best.set(key, { article, score });
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit).map(({ article }) => { const { rank: _rank, ...rest } = article as UnifiedNewsArticle & { rank?: number }; return rest as UnifiedNewsArticle; });
}

const held = new Map<string, { at: number; value: Promise<UnifiedNewsArticle[]> }>();
export function findNewReports(query: string, options: { fetcher?: typeof fetch; now?: number; waitMs?: number; besideMs?: number; secondMs?: number } = {}): Promise<UnifiedNewsArticle[]> {
  const question = query.replace(/\s+/g, ' ').trim().slice(0, 160), key = normalizeName(question), now = options.now ?? Date.now();
  if (!key || (process.env.GODS_EYE_NEWS_INDEX === 'off' && !options.fetcher)) return Promise.resolve([]);
  const kept = held.get(key);
  if (kept && now - kept.at < CACHE_MS) return kept.value;
  const fetcher = options.fetcher || fetch;
  const wait = options.waitMs ?? 250, beside = options.besideMs ?? 1_500, second = options.secondMs ?? 1_200;
  // The index answers four requests in ten with an empty page (measured 1 Dec 2026); the same request a moment later is
  // answered. Asked up to four times, a read fails once in forty. An answer that takes long is not waited for alone: the
  // next request starts beside it, and the first list counts. One after the other, a look took 10 to 25 s (23 Dec 2026).
  const read = (filter: string) => new Promise<any[]>((resolve, reject) => {
    const stop = new AbortController();
    let asked = 0, open = 0, last: unknown, next: ReturnType<typeof setTimeout> | undefined;
    const end = (finish: () => void) => { clearTimeout(next); next = undefined; asked = 4; stop.abort(); finish(); };
    const later = (ms: number) => { clearTimeout(next); next = asked < 4 ? setTimeout(() => void ask(), ms) : undefined; };
    const ask = async () => {
      asked++; open++;
      later(beside);
      try {
        const response = await fetcher(`${INDEX}?q=${encodeURIComponent(question)}&format=rss${filter}`, { headers: { Accept: 'application/rss+xml, application/xml' }, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(6_000)]) });
        const text = response.ok ? (await response.text()).slice(0, 600_000) : '';
        if (/<rss[\s>]/i.test(text.slice(0, 2_000))) { const items = (await parser.parseString(text)).items || []; return end(() => resolve(items)); }
        last = Error(`The news index gave no list (${response.status}).`);
        if (!response.ok && response.status !== 429 && response.status < 500) return end(() => reject(last));
      } catch (error) { last ??= error; } finally { open--; }
      if (stop.signal.aborted) return;
      if (asked < 4) later(wait * asked); else if (!open) end(() => reject(last));
    };
    void ask();
  });
  // The last seven days by relevance, and the index's own mix (older, but still inside the limit). When one list is here,
  // the other has a short time left.
  const lists = [read('&qft=interval%3d%228%22'), read('')];
  const settled = lists.map((list) => list.then((items) => ({ items }), (reason: unknown) => ({ reason })));
  const value = Promise.any(lists).then(() => Promise.all(settled.map((list) => Promise.race([list, new Promise<{ reason: unknown }>((resolve) => setTimeout(resolve, second, { reason: 'late' }).unref?.())]))),
    () => Promise.all(settled)).then((results) => {
    const found = results.flatMap((result) => 'items' in result ? [result.items] : []);
    if (!found.length) throw (results[0] as { reason: unknown }).reason;
    return orderNewReports(found.flatMap((items) => readNewReports(items, question, now)), question, now);
  });
  held.set(key, { at: now, value });
  value.catch(() => held.delete(key));
  if (held.size > CACHED_QUERIES) held.delete(held.keys().next().value!);
  return value;
}

/** A story's other publishers (16 Dec 2026). The first index answers with about twenty reports, so a story looked like
 * one or two publishers where other readers see dozens. The wide read adds GDELT's article list (free, no key, updated
 * every 15 minutes): the words that the first index's headlines share with the story, each required, last seven days,
 * English sources, most relevant first. GDELT's turns are kept in gdeltArticles; a story that would wait more than
 * three turns gets the quick index alone. No model; nothing is kept. The person never waits for the slow index (23 Dec
 * 2026: 10 to 25 s for each story): the answer goes out with what the first one found, and `whole` waits for both. */
export const WIDE_REPORT_LIMIT = 60;
const COMMON = new Set('the and for with from that this after over into about says said will what when have has new its his her their are was were been amid how why who not but than more could would before while under live update updates news report reports video watch'.split(' '));
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3 && !COMMON.has(word));

/** The story's own words that at least two other headlines repeat: the event, not one outlet's wording. */
export function sharedStoryWords(title: string, headlines: string[]): string[] {
  const texts = headlines.map((headline) => new Set(words(headline)));
  return [...new Set(words(title))].map((word) => ({ word, count: texts.filter((text) => text.has(word)).length }))
    .filter((entry) => entry.count >= 2).sort((a, b) => b.count - a.count || b.word.length - a.word.length).slice(0, 3).map((entry) => entry.word);
}

/** `value` is what is here soon; `whole` also has the slow index's answer; `waiting` says that one is still to come. */
type WideLook = { at: number; value: Promise<UnifiedNewsArticle[]>; whole: Promise<UnifiedNewsArticle[]>; waiting: boolean };
const wideHeld = new Map<string, WideLook>();
/** True while a second look at this story (`whole`) can still find more. */
export const wideReportsWaiting = (query: string) => wideHeld.get(normalizeName(query.replace(/\s+/g, ' ').trim().slice(0, 160)))?.waiting === true;
export function findWideReports(query: string, options: { fetcher?: typeof fetch; wideFetcher?: typeof fetch; now?: number; waitMs?: number; gapMs?: number; soonMs?: number; whole?: boolean } = {}): Promise<UnifiedNewsArticle[]> {
  const question = query.replace(/\s+/g, ' ').trim().slice(0, 160), key = normalizeName(question), now = options.now ?? Date.now();
  if (!key) return Promise.resolve([]);
  const kept = wideHeld.get(key);
  if (kept && now - kept.at < CACHE_MS) return options.whole ? kept.whole : kept.value;
  const look: WideLook = { at: now, waiting: true, value: Promise.resolve([]), whole: Promise.resolve([]) };
  const quick = findNewReports(question, options).catch((): UnifiedNewsArticle[] => []);
  const parts = quick.then((near) => {
    if (process.env.GODS_EYE_NEWS_INDEX === 'off' && !options.wideFetcher) return null;
    let shared = sharedStoryWords(question, near.map((article) => article.title));
    if (shared.length < 2) shared = namesIn(question).flatMap((name) => words(name)).slice(0, 3);
    if (shared.length < 2) return null;
    // The first index again with the story's shared words and its names (16 Dec 2026, native check: GDELT answered in
    // 9.9 s with 429 from this address, so it cannot be the only widening). Each variant finds other publishers' wording.
    const names = namesIn(question).flatMap((name) => words(name)).slice(0, 3);
    const variants = [...new Set([shared.join(' '), names.join(' ')])].filter((variant) => variant.split(' ').length >= 2 && normalizeName(variant) !== key);
    return {
      slow: gdeltArticles(question, 'world', AbortSignal.timeout(30_000), options.wideFetcher || fetch,
        { built: `${shared.join(' ')} sourcelang:english`, maxrecords: 150, timespan: '7d', sort: 'HybridRel', gapMs: options.gapMs, maxWaitMs: 16_500 })
        .catch((): UnifiedNewsArticle[] => []),
      more: Promise.all(variants.map((variant) => findNewReports(variant, options).catch((): UnifiedNewsArticle[] => []))),
    };
  });
  const merge = async (slow: UnifiedNewsArticle[]) => {
    const near = await quick, more = (await (await parts)?.more) || [];
    const reports = slow.flatMap((article, index) => {
      const at = Date.parse(article.pubDate);
      let host = '';
      try { host = new URL(article.link).hostname.replace(/^www\./, ''); } catch { return []; }
      if (!Number.isFinite(at) || at > now + DAY || now - at > OLDEST_DAYS * DAY) return [];
      return [{ ...article, id: 'new-report:' + normalizeName(article.title).replace(/ /g, '-').slice(0, 90), source: host, rawSourceLabel: host, sourceId: host,
        sourceUrl: new URL(article.link).origin, rank: 4 + index } as UnifiedNewsArticle & { rank: number }];
    });
    const titles = new Set<string>(), merged: UnifiedNewsArticle[] = [];
    for (const article of [...near, ...more.flat(), ...orderNewReports(reports, question, now, WIDE_REPORT_LIMIT)]) {
      const title = normalizeName(article.title);
      if (titles.has(title)) continue;
      titles.add(title); merged.push(article);
    }
    return merged.slice(0, near.length + WIDE_REPORT_LIMIT);
  };
  look.whole = parts.then(async (running) => merge(running ? await running.slow : [])).finally(() => { look.waiting = false; });
  // The first index answers in one or two seconds. The slow one gets a short time after it; then what is here goes out.
  look.value = parts.then(async (running) => {
    if (!running) return look.whole;
    await running.more;
    return Promise.race([look.whole, new Promise<null>((resolve) => { setTimeout(resolve, options.soonMs ?? 700, null); })]).then((all) => all || merge([]));
  });
  wideHeld.set(key, look);
  if (wideHeld.size > CACHED_QUERIES) wideHeld.delete(wideHeld.keys().next().value!);
  return options.whole ? look.whole : look.value;
}
