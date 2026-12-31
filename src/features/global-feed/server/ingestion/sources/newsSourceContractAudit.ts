import * as cheerio from 'cheerio';
import type { UnifiedNewsArticle, UnifiedNewsSource } from '../unifiedNewsService';

export type ArticleAccessClass = 'open' | 'metered-or-paywalled' | 'login-required' | 'bot-challenged' | 'unavailable' | 'unknown';

export type NewsSourceContractResult = {
  sourceId: string;
  sourceName: string;
  topic: string;
  feedUrl: string;
  finalFeedUrl?: string;
  feedRedirectChain: string[];
  feedAvailable: boolean;
  feedArticleCount: number;
  articleUrl?: string;
  finalArticleUrl?: string;
  articleRedirectChain: string[];
  redirectCount: number;
  articleStatus?: number;
  articleAccess: ArticleAccessClass;
  renderedArticleAccess: boolean;
  thumbnailUrl?: string;
  thumbnailAvailable: boolean;
  failure?: string;
};

const PAYWALL_MARKERS = [
  /subscribe to (?:continue|read|unlock)/iu,
  /subscription required/iu,
  /already a subscriber/iu,
  /remaining article/iu,
  /metered paywall/iu,
];
const LOGIN_MARKERS = [/sign in to (?:continue|read)/iu, /log in to (?:continue|read)/iu, /account required/iu];
const BOT_MARKERS = [/verify you are human/iu, /checking your browser/iu, /captcha/iu, /access denied/iu];

export const classifyArticleAccess = (status: number, html: string): ArticleAccessClass => {
  if (status === 401) return 'login-required';
  if (status === 402) return 'metered-or-paywalled';
  if (status === 403 || status === 429) return 'bot-challenged';
  if (status < 200 || status >= 400) return 'unavailable';
  const $ = cheerio.load(html);
  $('script, style, noscript, template').remove();
  const articleText = $('article').text().replace(/\s+/gu, ' ').trim();
  const bodyText = $('body').text().replace(/\s+/gu, ' ').trim();
  if (LOGIN_MARKERS.some((marker) => marker.test(bodyText))) return 'login-required';
  if (PAYWALL_MARKERS.some((marker) => marker.test(bodyText))) return 'metered-or-paywalled';
  if (BOT_MARKERS.some((marker) => marker.test(bodyText))) return 'bot-challenged';
  if (articleText.length >= 240 || bodyText.length >= 1_000) return 'open';
  return 'unknown';
};

export const representativeNewsSources = (sources: UnifiedNewsSource[]): UnifiedNewsSource[] => {
  const selected = new Map<string, UnifiedNewsSource>();
  const add = (source: UnifiedNewsSource | undefined) => { if (source) selected.set(source.id, source); };
  const topics = ['WORLD', 'TECHNOLOGY', 'FINANCE', 'CYBERSECURITY', 'SPORTS', 'ENTERTAINMENT', 'SCIENCE', 'HEALTH', 'CLIMATE'];
  for (const topic of topics) {
    const pool = sources.filter((source) => source.topics.includes(topic as UnifiedNewsSource['topics'][number]));
    add(pool.find((source) => !source.url.includes('news.google.com')));
    add(pool.find((source) => source.url.includes('news.google.com')));
  }
  for (const tag of ['direct-rss', 'google-news-fallback', 'feed-media', 'article-media-enrichment']) {
    add(sources.find((source) => source.tags.includes(tag)));
  }
  for (const id of ['nyt-world', 'wsj-markets', 'ft', 'economist-finance', 'wired', 'cbs-sports-nfl', 'cbs-sports-soccer', 'sky-sports-f1']) {
    add(sources.find((source) => source.id === id));
  }
  return [...selected.values()];
};

const fetchBounded = async (url: string, init: RequestInit = {}, timeoutMs = 12_000) => fetch(url, {
  ...init,
  redirect: init.redirect || 'follow',
  signal: AbortSignal.timeout(timeoutMs),
  headers: {
    'User-Agent': 'GodsEyeNewsContractAudit/1.0 (+read-only source health check)',
    Accept: 'text/html,application/xhtml+xml,image/avif,image/webp,image/*;q=0.8,*/*;q=0.5',
    ...(init.headers || {}),
  },
});

const fetchWithRedirectTrace = async (initialUrl: string, init: RequestInit = {}, maxRedirects = 4) => {
  const chain = [initialUrl];
  let current = initialUrl;
  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    const response = await fetchBounded(current, { ...init, redirect: 'manual' });
    if (response.status < 300 || response.status >= 400) return { response, chain };
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) return { response, chain };
    if (redirectCount === maxRedirects) throw new Error(`redirect limit exceeded (${maxRedirects})`);
    current = new URL(location, current).toString();
    chain.push(current);
  }
  throw new Error('unreachable redirect state');
};

const probeImage = async (url: string | undefined): Promise<boolean> => {
  if (!url) return false;
  try {
    const response = await fetchBounded(url, { method: 'GET', headers: { Range: 'bytes=0-1023' } }, 8_000);
    const contentType = response.headers.get('content-type') || '';
    await response.body?.cancel();
    return response.ok && contentType.toLowerCase().startsWith('image/');
  } catch {
    return false;
  }
};

export const auditNewsSourceContract = async (
  source: UnifiedNewsSource,
  fetchFeed: (source: UnifiedNewsSource) => Promise<UnifiedNewsArticle[]>,
): Promise<NewsSourceContractResult> => {
  const base: NewsSourceContractResult = {
    sourceId: source.id,
    sourceName: source.name,
    topic: source.topics[0] || 'UNKNOWN',
    feedUrl: source.url,
    feedRedirectChain: [source.url],
    feedAvailable: false,
    feedArticleCount: 0,
    redirectCount: 0,
    articleRedirectChain: [],
    articleAccess: 'unknown',
    renderedArticleAccess: false,
    thumbnailAvailable: false,
  };
  try {
    const feedTransport = await fetchWithRedirectTrace(source.url, { headers: { Accept: 'application/rss+xml,application/atom+xml,application/xml,text/xml,*/*;q=0.4' } });
    base.feedRedirectChain = feedTransport.chain;
    base.finalFeedUrl = feedTransport.chain.at(-1);
    await feedTransport.response.body?.cancel();
    const articles = await fetchFeed(source);
    base.feedArticleCount = articles.length;
    base.feedAvailable = articles.length > 0;
    const article = articles.find((candidate) => /^https?:\/\//iu.test(candidate.link));
    if (!article) return { ...base, articleAccess: 'unavailable', failure: 'feed returned no probeable article URL' };
    base.articleUrl = article.link;
    base.thumbnailUrl = article.image || undefined;
    base.thumbnailAvailable = await probeImage(base.thumbnailUrl);
    const articleTransport = await fetchWithRedirectTrace(article.link);
    const response = articleTransport.response;
    base.articleStatus = response.status;
    base.finalArticleUrl = response.url;
    base.articleRedirectChain = articleTransport.chain;
    base.redirectCount = articleTransport.chain.length - 1;
    const html = (await response.text()).slice(0, 1_500_000);
    base.articleAccess = classifyArticleAccess(response.status, html);
    base.renderedArticleAccess = base.articleAccess === 'open';
    if (!response.ok) base.failure = `article HTTP ${response.status}`;
    return base;
  } catch (error) {
    return {
      ...base,
      articleAccess: 'unavailable',
      failure: error instanceof Error ? error.message : String(error),
    };
  }
};
