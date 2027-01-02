import type { Article } from '../../../store/useNewsStore';

/** For You clients use the same first-page session and publisher restrictions. */
export const GLOBAL_FEED_PAGE_SIZE = 36;

export type GlobalFeedFeedRules = {
  allowedSourceIds: string[];
  blockedSourceIds: string[];
  boostedSourceIds: string[];
  requiredKeywords: string[];
  blockedKeywords: string[];
};

export const GLOBAL_FEED_RULES_STORAGE = 'global-feed-feed-rules-v2';
export const DEFAULT_FEED_RULES: GlobalFeedFeedRules = {
  allowedSourceIds: [],
  blockedSourceIds: [],
  boostedSourceIds: [],
  requiredKeywords: [],
  blockedKeywords: [],
};

export const normalizeFeedRuleKey = (value: unknown) =>
  String(value || '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export const readFeedRules = (): GlobalFeedFeedRules => {
  if (typeof window === 'undefined') return DEFAULT_FEED_RULES;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(GLOBAL_FEED_RULES_STORAGE) || '{}') as Partial<GlobalFeedFeedRules>;
    return {
      allowedSourceIds: Array.isArray(parsed.allowedSourceIds) ? parsed.allowedSourceIds.slice(0, 80) : [],
      blockedSourceIds: Array.isArray(parsed.blockedSourceIds) ? parsed.blockedSourceIds.slice(0, 120) : [],
      boostedSourceIds: Array.isArray(parsed.boostedSourceIds) ? parsed.boostedSourceIds.slice(0, 120) : [],
      requiredKeywords: Array.isArray(parsed.requiredKeywords) ? parsed.requiredKeywords.slice(0, 24) : [],
      blockedKeywords: Array.isArray(parsed.blockedKeywords) ? parsed.blockedKeywords.slice(0, 48) : [],
    };
  } catch {
    return DEFAULT_FEED_RULES;
  }
};

export const articleSourceKeys = (article: Article) => new Set([
  article.sourceId,
  article.source,
  normalizeFeedRuleKey(article.sourceId),
  normalizeFeedRuleKey(article.source),
].filter(Boolean) as string[]);

const sourceRuleMatchesArticle = (article: Article, sourceIds: string[]) => {
  if (!sourceIds.length) return false;
  const keys = articleSourceKeys(article);
  return sourceIds.some((sourceId) => keys.has(sourceId) || keys.has(normalizeFeedRuleKey(sourceId)));
};

const articleTextForRules = (article: Article) =>
  `${article.title} ${article.contentSnippet} ${article.source} ${(article.tags || []).join(' ')} ${article.owner || ''}`.toLowerCase();

export const articleMatchesKeywordRules = (article: Article, rules: GlobalFeedFeedRules) => {
  const text = articleTextForRules(article);
  const required = rules.requiredKeywords.map((keyword) => keyword.trim().toLowerCase()).filter(Boolean);
  const blocked = rules.blockedKeywords.map((keyword) => keyword.trim().toLowerCase()).filter(Boolean);
  if (blocked.some((keyword) => text.includes(keyword))) return false;
  if (required.length && !required.some((keyword) => text.includes(keyword))) return false;
  return true;
};

export const articleMatchesSourceRules = (article: Article, rules: GlobalFeedFeedRules) => {
  if (sourceRuleMatchesArticle(article, rules.blockedSourceIds)) return false;
  if (rules.allowedSourceIds.length && !sourceRuleMatchesArticle(article, rules.allowedSourceIds)) return false;
  return true;
};

export const scoreArticleFeedRules = (article: Article, rules: GlobalFeedFeedRules) => {
  let score = 0;
  if (sourceRuleMatchesArticle(article, rules.boostedSourceIds)) score += 36;
  const text = articleTextForRules(article);
  rules.requiredKeywords.forEach((keyword) => {
    if (keyword && text.includes(keyword.toLowerCase())) score += 22;
  });
  return score;
};

export function feedPageParams(query: string, page: number, requestRegion: string, requestLanguage: string, feedRules: GlobalFeedFeedRules) {
  const params = new URLSearchParams({ topic: query, page: String(page), pageSize: String(GLOBAL_FEED_PAGE_SIZE), region: requestRegion, language: requestLanguage });
  if (feedRules.allowedSourceIds.length) params.set('includeSources', feedRules.allowedSourceIds.join(','));
  if (feedRules.blockedSourceIds.length) params.set('excludeSources', feedRules.blockedSourceIds.join(','));
  if (feedRules.requiredKeywords.length) params.set('includeKeywords', feedRules.requiredKeywords.join(','));
  if (feedRules.blockedKeywords.length) params.set('excludeKeywords', feedRules.blockedKeywords.join(','));
  return params;
}

export const globalFeedCacheKey = (
  topic: string,
  region: string,
  language: string,
  rules: GlobalFeedFeedRules,
  definition = '',
) => JSON.stringify({
  sourceRevision: "direct-publishers-v1",
  topic: topic.trim().toUpperCase(),
  definition,
  region,
  language,
  allowedSourceIds: [...rules.allowedSourceIds].sort(),
  blockedSourceIds: [...rules.blockedSourceIds].sort(),
  requiredKeywords: [...rules.requiredKeywords].map((value) => value.toLowerCase()).sort(),
  blockedKeywords: [...rules.blockedKeywords].map((value) => value.toLowerCase()).sort(),
});
