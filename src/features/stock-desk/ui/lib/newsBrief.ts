import type { NewsArticle } from './api';

/** A cited news brief for one instrument (adaptation plan §4 #6). The instrument's articles from the last seven days are
 * grouped into stories by shared headline words, newest story first. Every line is a publisher's own headline or
 * summary with numbered citations; nothing here is written by a model. Codex writes a prose brief only when asked,
 * through the existing Ask AI handoff, and cites the same numbers. */
export type BriefCitation = { n: number; title: string; source: string; url: string; at: number; memoryId?: string; article: NewsArticle };
export type BriefStory = { headline: string; summary: string; summaryCitation: number; citations: BriefCitation[]; firstAt: number; lastAt: number };
/** `leftOut`: articles in the window that neither Memory links to the company nor name it or its ticker. */
export type NewsBrief = { stories: BriefStory[]; articleCount: number; storyCount: number; leftOut: number; from: number; to: number };

const STOP = new Set(('the a an and or of to in on for with at by from as is are was were be been it its this that these those after before over under '
  + 'into about than more most new says said say will would could may might has have had not but up down out amid against vs why how what who '
  + 'stock stocks shares share market markets price prices today week report reports inc corp corporation company holdings group common class ltd plc').split(' '));

const tokens = (text: string, exclude: Set<string>) => new Set(text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')
  .filter((word) => word.length > 2 && !STOP.has(word) && !exclude.has(word)));

const firstSentence = (text: string) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  const end = clean.search(/[.!?](\s|$)/);
  const sentence = end > 40 ? clean.slice(0, end + 1) : clean;
  return sentence; // the whole first sentence: no cut text (owner, 4 Dec 2026)
};

const LEGAL = /\b(incorporated|inc|corporation|corp|company|co|ltd|limited|plc|holdings?|group|common stock|class [a-c]|ordinary shares?|sa|ag|nv|se)\b\.?/gi;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whether an article is about the company: Memory links it to the issuer or instrument, or its headline or summary names
 * the company (without legal suffixes) or the ticker ($NVDA, (NVDA), NASDAQ: NVDA, or NVDA in capitals when it has three or
 * more letters). The provider's company-news list also carries articles about other companies (found natively 24 Nov 2026). */
export function aboutCompany(item: NewsArticle, symbol: string, name = '') {
  if (item.memory?.match === 'recorded') return true;
  const text = `${item.headline} ${item.summary || ''}`, short = name.replace(LEGAL, ' ').replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim();
  // The name without legal words, and its first word when that is distinctive ("Northwind" for "Northwind Semiconductor").
  const first = short.split(' ')[0] || '';
  const names = [short, ...(short.includes(' ') && first.length >= 5 && !GENERIC.has(first.toLowerCase()) ? [first] : [])].filter((value) => value.replace(/[^A-Za-z0-9]/g, '').length >= 3);
  if (names.some((value) => new RegExp(`\\b${escapeRegex(value)}\\b`, 'i').test(text))) return true;
  const ticker = escapeRegex(symbol.toUpperCase());
  return new RegExp(`(\\$${ticker}\\b|\\(${ticker}\\)|\\b(?:NASDAQ|NYSE|NYSEARCA|AMEX)\\s*:\\s*${ticker}\\b)`, 'i').test(text)
    || (symbol.length >= 3 && new RegExp(`(^|[^A-Za-z0-9$])${ticker}([^A-Za-z0-9]|$)`).test(text));
}
/** First words too common to name one company on their own. */
const GENERIC = new Set(['american', 'general', 'united', 'international', 'national', 'global', 'first', 'advanced', 'applied', 'digital', 'energy', 'pacific',
  'western', 'eastern', 'southern', 'northern', 'royal', 'capital', 'standard', 'public', 'health', 'healthcare', 'financial', 'world', 'new', 'great', 'mutual']);
const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** `name` is the company's name; it and the ticker never join two stories, since every article shares them. */
export function buildNewsBrief(news: NewsArticle[], symbol: string, name = '', now = Date.now(), days = 7, maxStories = 5): NewsBrief {
  const from = now - days * 86_400_000;
  const exclude = new Set([symbol, name].flatMap((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')).filter(Boolean));
  const inWindow = news.filter((item) => item.headline?.trim() && Number.isFinite(item.datetime) && item.datetime * 1000 >= from && item.datetime * 1000 <= now + 3_600_000);
  const recent = inWindow.filter((item) => aboutCompany(item, symbol, name)).sort((a, b) => b.datetime - a.datetime);
  const groups: Array<{ words: Set<string>; items: NewsArticle[] }> = [];
  for (const item of recent) {
    const words = tokens(item.headline, exclude);
    // Same story: at least two shared headline words and at least a third of the shorter headline's words.
    const group = groups.find((candidate) => {
      let shared = 0;
      for (const word of words) if (candidate.words.has(word)) shared += 1;
      return shared >= 2 && shared / Math.max(1, Math.min(words.size, candidate.words.size)) >= 1 / 3;
    });
    if (group) { group.items.push(item); for (const word of words) group.words.add(word); }
    else groups.push({ words, items: [item] });
  }
  let n = 0;
  const stories = groups.slice(0, maxStories).map((group): BriefStory => {
    const citations = group.items.map((item): BriefCitation => ({ n: ++n, title: item.headline.trim(), source: item.source || 'Unknown publisher', url: item.url,
      at: item.datetime * 1000, ...(item.memory?.objectId ? { memoryId: item.memory.objectId } : {}), article: item }));
    // The lead is the earliest article that carries its own summary: usually the original report.
    // A summary that only repeats its headline says nothing more, so it is not quoted.
    const withSummary = group.items.map((item, index) => ({ item, citation: citations[index] }))
      .filter(({ item }) => item.summary?.trim().length > 40 && !normal(item.summary).startsWith(normal(item.headline)));
    const lead = withSummary.sort((a, b) => a.item.datetime - b.item.datetime)[0];
    return {
      headline: (lead?.item ?? group.items[group.items.length - 1]).headline.trim(),
      summary: lead ? firstSentence(lead.item.summary) : '',
      summaryCitation: lead ? lead.citation.n : citations[citations.length - 1].n,
      citations,
      firstAt: Math.min(...citations.map((citation) => citation.at)),
      lastAt: Math.max(...citations.map((citation) => citation.at)),
    };
  });
  return { stories, articleCount: recent.length, storyCount: groups.length, leftOut: inWindow.length - recent.length, from, to: now };
}
