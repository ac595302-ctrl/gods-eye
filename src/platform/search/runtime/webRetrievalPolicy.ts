export type WebSearchIntentKind =
  | 'news'
  | 'general'
  | 'primary-source'
  | 'public-records'
  | 'document'
  | 'social'
  | 'technical';

export type WebSearchIntent = {
  kind: WebSearchIntentKind;
  newsLike: boolean;
  requiresExternal: boolean;
  prefersPrimarySources: boolean;
  documentLike: boolean;
  siteConstrained: boolean;
  officialDomainHints: string[];
};

export type RankableWebResult = {
  title?: string;
  description?: string;
  summary?: string;
  contentSnippet?: string;
  source?: string;
  provider?: string;
  providerId?: string;
  url?: string;
  link?: string;
  pubDate?: string;
  publishedAt?: string;
  score?: number;
};

const SEARCH_STOP_WORDS = new Set([
  'a', 'about', 'all', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from',
  'has', 'have', 'how', 'in', 'is', 'it', 'latest', 'me', 'news', 'of', 'on', 'or',
  'search', 'show', 'source', 'that', 'the', 'this', 'to', 'update', 'was', 'what',
  'when', 'where', 'which', 'who', 'with',
]);

const OFFICIAL_HOST_PATTERNS = [
  /(^|\.)gov(?:\.[a-z]{2})?$/i,
  /(^|\.)gc\.ca$/i,
  /(^|\.)gov\.uk$/i,
  /(^|\.)europa\.eu$/i,
  /(^|\.)ontario\.ca$/i,
  /(^|\.)oct\.ca$/i,
  /(^|\.)sec\.gov$/i,
  /(^|\.)justice\.gov$/i,
  /(^|\.)courts?\./i,
  /(^|\.)data\./i,
];

const PUBLIC_RECORD_TERMS = /\b(public records?|registry|register|licen[cs]e|disciplin(?:e|ary)|salary|sunshine list|teacher|college of teachers|professional college|corporate filing|court|docket|property records?|assessment roll|government database|official database)\b/i;
const PRIMARY_SOURCE_TERMS = /\b(official|government|regulator|regulatory|statute|legislation|agency|ministry|department|commission|authority|filing|annual report|press release|transcript|dataset|data portal)\b/i;
const DOCUMENT_TERMS = /\b(pdf|csv|xlsx?|spreadsheet|download|dataset|document|report|table|filetype:)\b/i;
const SOCIAL_TERMS = /\b(linkedin|instagram|tiktok|facebook|reddit|twitter|x\.com|threads|bluesky|bsky|social profile|username|handle)\b/i;
const TECHNICAL_TERMS = /\b(github|repository|source code|api docs?|documentation|cve-|vulnerability|package|npm|pypi|stack overflow|technical specification)\b/i;
const NEWS_TERMS = /\b(news|headline|breaking|today|latest|current events?|coverage|reported|journalist|publisher|media|press)\b/i;

function normalizeSearchText(value: unknown) {
  return String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}$._:/+-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchTerms(value: unknown) {
  return normalizeSearchText(value)
    .split(/\s+/)
    .map((term) => term.replace(/^[-+]+/, ''))
    .filter((term) => term.length > 1 && !SEARCH_STOP_WORDS.has(term));
}

function quotedPhrases(value: string) {
  return Array.from(value.matchAll(/"([^"]{2,120})"/g))
    .map((match) => normalizeSearchText(match[1]))
    .filter(Boolean);
}

function hostFromResult(result: RankableWebResult) {
  const rawUrl = String(result.url || result.link || '');
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isOfficialHost(host: string) {
  return OFFICIAL_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

function resultTermCoverage(query: string, result: RankableWebResult) {
  const terms = searchTerms(query);
  if (!terms.length) return 0;
  const haystack = normalizeSearchText([
    result.title,
    result.description,
    result.summary,
    result.contentSnippet,
    result.source,
    result.url,
    result.link,
  ].filter(Boolean).join(' '));
  return terms.filter((term) => haystack.includes(term)).length / terms.length;
}

export function analyzeWebSearchIntent(query: string): WebSearchIntent {
  const normalized = normalizeSearchText(query);
  const siteConstrained = /\b(?:site|inurl|intitle):/i.test(query);
  const publicRecords = PUBLIC_RECORD_TERMS.test(normalized);
  const primarySource = PRIMARY_SOURCE_TERMS.test(normalized);
  const documentLike = DOCUMENT_TERMS.test(normalized);
  const social = SOCIAL_TERMS.test(normalized);
  const technical = TECHNICAL_TERMS.test(normalized);
  const newsLike = NEWS_TERMS.test(normalized) && !publicRecords && !documentLike && !siteConstrained;

  let kind: WebSearchIntentKind = 'general';
  if (publicRecords) kind = 'public-records';
  else if (documentLike) kind = 'document';
  else if (social) kind = 'social';
  else if (technical) kind = 'technical';
  else if (primarySource || siteConstrained) kind = 'primary-source';
  else if (newsLike) kind = 'news';

  const officialDomainHints: string[] = [];
  if (/\b(ontario|canada|canadian|sunshine list|college of teachers|\boct\b)\b/i.test(normalized)) {
    officialDomainHints.push('ontario.ca', 'oct.ca', 'canada.ca', 'gc.ca');
  }
  if (/\b(united states|\bu\.?s\.?\b|federal|sec filing|securities and exchange)\b/i.test(normalized)) {
    officialDomainHints.push('gov', 'sec.gov');
  }

  return {
    kind,
    newsLike,
    requiresExternal: !newsLike || siteConstrained || publicRecords || primarySource || documentLike || social || technical,
    prefersPrimarySources: publicRecords || primarySource || documentLike || technical,
    documentLike,
    siteConstrained,
    officialDomainHints: Array.from(new Set(officialDomainHints)),
  };
}

export function buildWebSearchQueryVariants(query: string, depth: 'basic' | 'advanced') {
  const base = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 650);
  if (!base) return [];
  const intent = analyzeWebSearchIntent(base);
  const variants = new Set<string>([base]);

  if (intent.prefersPrimarySources) variants.add(`${base} official source`);
  if (intent.kind === 'public-records') {
    variants.add(`${base} official registry database`);
    variants.add(`${base} filetype:csv OR filetype:xlsx OR filetype:pdf`);
  } else if (intent.documentLike) {
    variants.add(`${base} filetype:pdf OR filetype:csv OR filetype:xlsx`);
  }
  if (intent.officialDomainHints.length) {
    variants.add(`${base} ${intent.officialDomainHints.map((host) => `site:${host}`).join(' OR ')}`);
  }
  if (intent.kind === 'social') {
    variants.add(`${base} site:linkedin.com OR site:x.com OR site:instagram.com OR site:reddit.com`);
  }
  if (intent.kind === 'technical') {
    variants.add(`${base} site:github.com OR site:gitlab.com OR site:stackoverflow.com`);
  }
  if (intent.newsLike) variants.add(`${base} latest news source`);

  const maxVariants = depth === 'advanced' ? 6 : 3;
  return [...variants].filter(Boolean).slice(0, maxVariants);
}

export function scoreTextForSearch(params: {
  query: string;
  title?: string;
  body?: string;
  source?: string;
  url?: string;
  provider?: string;
  publishedAt?: string;
}) {
  const query = normalizeSearchText(params.query);
  const terms = searchTerms(params.query);
  if (!terms.length) return 0;

  const title = normalizeSearchText(params.title);
  const body = normalizeSearchText(params.body);
  const source = normalizeSearchText(params.source);
  const url = normalizeSearchText(params.url);
  const provider = normalizeSearchText(params.provider);
  const intent = analyzeWebSearchIntent(params.query);
  const phrases = quotedPhrases(params.query);
  let score = 0;
  let matchedTerms = 0;

  for (const term of terms) {
    let matched = false;
    if (title.includes(term)) {
      score += 13;
      matched = true;
    }
    if (body.includes(term)) {
      score += 5;
      matched = true;
    }
    if (source.includes(term)) {
      score += 3;
      matched = true;
    }
    if (url.includes(term)) {
      score += 4;
      matched = true;
    }
    if (matched) matchedTerms += 1;
  }

  const coverage = matchedTerms / terms.length;
  score += Math.round(coverage * 30);
  if (coverage === 1) score += 18;
  if (query && title.includes(query)) score += 34;
  if (query && body.includes(query)) score += 14;
  for (const phrase of phrases) {
    if (title.includes(phrase)) score += 32;
    else if (body.includes(phrase)) score += 16;
  }

  let host = '';
  try {
    host = new URL(String(params.url || '')).hostname.toLowerCase().replace(/^www\./, '');
  } catch {}

  if (isOfficialHost(host)) score += intent.prefersPrimarySources ? 42 : 16;
  if (intent.officialDomainHints.some((hint) => host === hint || host.endsWith(`.${hint}`) || host.endsWith(hint))) score += 32;
  if (intent.documentLike && /\.(?:pdf|csv|xlsx?|json|xml)(?:[?#]|$)/i.test(String(params.url || ''))) score += 28;
  if (intent.kind === 'social' && /\b(linkedin|instagram|tiktok|facebook|reddit|x\.com|twitter)\b/i.test(host)) score += 18;
  if (intent.kind === 'technical' && /\b(github|gitlab|stackoverflow|docs?)\b/i.test(`${host} ${url}`)) score += 20;
  if (/\b(oct-public-register|ontario-salary-disclosure)\b/i.test(provider)) score += 56;

  const globalFeed = /global feed/i.test(`${params.source || ''} ${params.provider || ''}`);
  if (globalFeed && !intent.newsLike) score -= 34;
  if (/google news|bing news|news rss/i.test(provider) && !intent.newsLike) score -= 18;
  if (/pinterest|quora|fandom|medium\.com/i.test(host) && intent.prefersPrimarySources) score -= 14;

  const publishedAt = Date.parse(String(params.publishedAt || ''));
  if (intent.newsLike && Number.isFinite(publishedAt)) {
    const ageHours = Math.max(0, (Date.now() - publishedAt) / 3_600_000);
    score += Math.max(0, Math.round(12 - Math.log2(ageHours + 1) * 2));
  }

  return score;
}

export function scoreWebSearchResult(query: string, result: RankableWebResult) {
  return scoreTextForSearch({
    query,
    title: result.title,
    body: result.description || result.summary || result.contentSnippet,
    source: result.source,
    url: result.url || result.link,
    provider: result.provider || result.providerId,
    publishedAt: result.pubDate || result.publishedAt,
  });
}

export function rankAndDiversifyWebResults<T extends RankableWebResult>(
  results: T[],
  query: string,
  limit: number,
) {
  const intent = analyzeWebSearchIntent(query);
  const termCount = searchTerms(query).length;
  const ranked = results
    .map((result, index) => ({
      result,
      index,
      retrievalScore: scoreWebSearchResult(query, result) + Number(result.score || 0),
      host: hostFromResult(result),
      provider: String(result.providerId || result.provider || result.source || 'unknown').toLowerCase(),
      coverage: resultTermCoverage(query, result),
    }))
    .filter((entry) => {
      if (termCount < 3 || intent.newsLike) return true;
      if (isOfficialHost(entry.host) && entry.coverage >= 0.18) return true;
      const minimumCoverage = termCount >= 6 ? 0.28 : 0.22;
      return entry.coverage >= minimumCoverage;
    })
    .sort((left, right) => right.retrievalScore - left.retrievalScore || left.index - right.index);

  const selected: T[] = [];
  const selectedIndexes = new Set<number>();
  const hostCounts = new Map<string, number>();
  const providerCounts = new Map<string, number>();
  const maxPerHost = Math.max(2, Math.ceil(limit / 6));
  const maxPerProvider = Math.max(3, Math.ceil(limit / 3));

  for (const entry of ranked) {
    const hostCount = hostCounts.get(entry.host) || 0;
    const providerCount = providerCounts.get(entry.provider) || 0;
    const structuredRecordProvider = /\b(oct-public-register|ontario-salary-disclosure)\b/i.test(entry.provider);
    if (!structuredRecordProvider && entry.host && hostCount >= maxPerHost) continue;
    if (!structuredRecordProvider && providerCount >= maxPerProvider) continue;
    selected.push({ ...entry.result, score: entry.retrievalScore });
    selectedIndexes.add(entry.index);
    if (entry.host) hostCounts.set(entry.host, hostCount + 1);
    providerCounts.set(entry.provider, providerCount + 1);
    if (selected.length >= limit) break;
  }

  if (selected.length < limit) {
    for (const entry of ranked) {
      if (selectedIndexes.has(entry.index)) continue;
      selected.push({ ...entry.result, score: entry.retrievalScore });
      selectedIndexes.add(entry.index);
      if (selected.length >= limit) break;
    }
  }

  return selected;
}
