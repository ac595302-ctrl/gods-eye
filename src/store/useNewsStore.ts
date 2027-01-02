import { registerNewsPhotoCache } from '../features/global-feed/runtime/recoveredNewsMedia';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createDebouncedQuotaSafeStorage } from './safeStorage';
import { createProjectedJSONStorage } from './projectedJSONStorage';
import { normalizeArticleTopicCandidates, normalizeArticleTopicResult, type ArticleTopicCandidate, type ArticleTopicResult } from '../features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import { trimTextToCompleteSentences } from '../features/global-feed/runtime/for-you/completeLineClamp';
import type { ArticlePlaceResult } from '../features/world-map/runtime/geographic-data/articlePlace';
import type { NewsPublisherResolution } from '../features/global-feed/runtime/sources-review/newsPublisher';
import type { SourceRatingBasis } from '../features/global-feed/runtime/sources-review/newsSourceCatalog';
import {mergeSportsNews} from '../features/global-feed/runtime/sports/sportsNewsMerge';
import { isAppStockNewsImageUrl } from '../utils/newsImageProvenance';

export type ArticleBiasRating = 'far-left' | 'left' | 'lean-left' | 'center' | 'lean-right' | 'right' | 'far-right' | 'unknown';
export type ArticleFactualityRating = 'very-high' | 'high' | 'mostly-factual' | 'mixed' | 'low' | 'unknown';

export interface Article {
  id: string;
  title: string;
  link: string;
  url?: string;
  sourceUrl?: string;
  pubDate: string;
  sportsObservedAt?:number;
  source: string;
  sourceId?: string;
  contentSnippet: string;
  image: string;
  category?: string;
  tags?: string[];
  articleTopics?: ArticleTopicResult;
  /** F-008: the place retained on this canonical revision, when it has been resolved. */
  articlePlace?: ArticlePlaceResult;
  articleTopicCandidates?: ArticleTopicCandidate[];
  feedScopeTags?: string[];
  publisherDisplayName?: string;
  publisherResolution?: NewsPublisherResolution;
  rawSourceLabel?: string;
  provider?: string;
  biasRating?: ArticleBiasRating;
  factualityRating?: ArticleFactualityRating;
  sourceRatingBasis?: SourceRatingBasis;
  sourceRatingStatus?: 'rated' | 'unrated';
  sourceRatingScope?: 'source';
  sourceRatingConfidence?: number;
  ownership?: string;
  owner?: string;
  sourceProfile?: {
    bias: ArticleBiasRating;
    factuality: ArticleFactualityRating;
    owner: string;
    ownership: string;
    country: string;
    notes?: string;
  };
  embedding?: number[];
  coverageClusterId?: string;
  language?: string;
  languageConfidence?: number;
  originalTitle?: string;
  originalContentSnippet?: string;
  translatedFrom?: string;
  translationProvider?: string;
  translation?: {
    title?: string;
    contentSnippet?: string;
    sourceLanguage?: string;
    targetLanguage?: string;
    provider?: string;
    translatedAt?: string;
    error?: string;
  };
  canonicalObservationId?: string;
  canonicalArticleId?: string;
  canonicalRevisionId?: string;
  canonicalStoryId?: string;
  canonicalProjectionId?: string;
  canonicalProjectionStatus?: string;
}

/**
 * The small client-cache patch returned by an explicit canonical-admission
 * command. It lets a visible card acquire durable IDs without making the
 * read-model setters responsible for admission or projection.
 */
export type ArticleCanonicalUpdate = Pick<Article, 'id' | 'title' | 'link'> & Partial<Pick<Article,
  | 'url'
  | 'source'
  | 'sourceId'
  | 'image'
  | 'canonicalObservationId'
  | 'canonicalArticleId'
  | 'canonicalRevisionId'
  | 'canonicalStoryId'
  | 'canonicalProjectionId'
  | 'canonicalProjectionStatus'
>>;

export interface ArticleSummary {
  strategicImpact: string[];
  entityRadar: { name: string; type: string; description: string }[];
  chronology: { time: string; event: string }[];
  threatMatrix: { riskLevel: string; primaryVector: string; secondaryRisks: string[]; mitigation: string };
}

export interface ParsedArticle {
  title: string;
  content: string;
  htmlContent: string;
  excerpt: string;
  byline: string;
  siteName: string;
  length: number;
  sourceUrl?: string;
  extractionMethod?: string;
}

export interface GlobalFeedPageCacheEntry {
  topic: string;
  pages: Record<string, Article[]>;
  pageFetchedAt: Record<string, number>;
  pageMeta: Record<string, {
    hasMore: boolean;
    nextPage: number | null;
    imagesEnriched?: boolean;
    /** An early preview still needs its completed publisher window. */
    refreshing?: boolean;
    /** When the server read the sources for this page: pages of one read belong together. */
    generatedAt?: string;
  }>;
  hasMore: boolean;
  nextPage: number | null;
  generatedAt?: string;
  diagnostics?: Record<string, unknown>;
  updatedAt: number;
}

interface NewsState {
  globalNews: Record<string, Article[]>;
  globalFeedPages: Record<string, GlobalFeedPageCacheEntry>;
  commandCenterNews: Article[];
  sportsNews: Article[];
  lastFetchedGlobal: Record<string, number>;
  lastFetchedCommandCenter: number | null;
  lastFetchedSports: number | null;
  currentTopic: string;
  articleCache: Record<string, { parsed: ParsedArticle, summary: ArticleSummary }>;
  /** Cache-only topic snapshot; active topic is owned by the paged Global Feed navigation path. */
  setGlobalNews: (news: Article[], topic: string, options?: { skipGraphIngest?: boolean }) => void;
  setGlobalFeedPage: (
    cacheKey: string,
    topic: string,
    page: number,
    news: Article[],
    meta: Pick<GlobalFeedPageCacheEntry, 'hasMore' | 'nextPage' | 'generatedAt' | 'diagnostics'> & { imagesEnriched?: boolean; background?: boolean; /** A niche's narrower reply: kept only under its own key, never as the topic's list. */ scoped?: boolean },
  ) => void;
  setCommandCenterNews: (news: Article[]) => void;
  setSportsNews: (news: Article[],observedAt?:number) => void;
  updateArticleCanonical: (update: ArticleCanonicalUpdate) => void;
  updateArticlesCanonical: (updates: ArticleCanonicalUpdate[]) => void;
  cacheArticle: (url: string, parsed: ParsedArticle, summary: ArticleSummary) => void;
}

const MAX_PERSISTED_TOPICS = 4;
const MAX_PERSISTED_ARTICLES_PER_TOPIC = 35;
const MAX_PERSISTED_FEED_SESSIONS = 2;
const MAX_PERSISTED_PAGES_PER_SESSION = 3;
const MAX_LIVE_ARTICLES_PER_TOPIC = 220;
const MAX_LIVE_FEED_SESSIONS = 6;
// The list keeps going as the reader scrolls, so a return finds the pages it had (18 Dec 2026).
const MAX_LIVE_PAGES_PER_SESSION = 10;
const MAX_LIVE_COMMAND_CENTER_ARTICLES = 120;
const MAX_LIVE_ARTICLE_CACHE = 20;
const MAX_CACHED_ARTICLE_CONTENT_CHARS = 60_000;
const MAX_PERSISTED_SNIPPET_LENGTH = 360;
// Live cards keep a larger complete-word window so the visual clamp can fill
// the allocated caption box. Persist stays aligned with the 360-char source window.
const MAX_LIVE_SNIPPET_LENGTH = 1_200;
const MAX_PERSISTED_TAGS = 4;
const MAX_PERSISTED_FEED_SCOPE_TAGS = 24;
const MAX_PERSISTED_FEED_SCOPE_TAG_LENGTH = 120;
const MAX_PERSISTED_TOPIC_ASSIGNMENTS = 12;
const MAX_PERSISTED_TOPIC_EVIDENCE_LENGTH = 320;

/** Storage bound for short fields. Real titles and names sit far below it, so they are kept whole; only malformed
 * data reaches the bound, and nothing is marked with an ellipsis. */
function trimText(value: string | undefined, maxLength: number) {
  if (!value) return value || '';
  return value.length > maxLength ? value.slice(0, maxLength).trimEnd() : value;
}

function trimArticleTopics(value: ArticleTopicResult | undefined): ArticleTopicResult | undefined {
  if (!value) return undefined;
  const evidence = value.evidence?.slice(0, 32).map((item) => ({
    ...item,
    id: trimText(item.id, 120),
    text: trimText(item.text, MAX_PERSISTED_TOPIC_EVIDENCE_LENGTH),
    provider: trimText(item.provider, 120),
    vocabularyUri: trimText(item.vocabularyUri, 240),
    vocabularyCode: trimText(item.vocabularyCode, 120),
    language: trimText(item.language, 32),
  })) || [];
  const evidenceIds = new Set(evidence.map((item) => item.id));
  return {
    schemaVersion: value.schemaVersion,
    version: value.version,
    classifierVersion: value.classifierVersion,
    taxonomyVersion: value.taxonomyVersion,
    providerMappingVersion: value.providerMappingVersion,
    inputRevisionDigest: value.inputRevisionDigest,
    sourceTextRevisionDigest: value.sourceTextRevisionDigest,
    language: value.language,
    status: value.status,
    classificationStatus: value.classificationStatus,
    displayCoverage: value.displayCoverage,
    reasonCodes: value.reasonCodes?.slice(0, 12),
    displayConceptUris: value.displayConceptUris?.slice(0, 3),
    evidence,
    assignments: value.assignments?.slice(0, MAX_PERSISTED_TOPIC_ASSIGNMENTS).map((assignment) => ({
      ...assignment,
      id: trimText(assignment.id, 120),
      slug: trimText(assignment.slug, 120),
      label: trimText(assignment.label, 120),
      conceptUri: trimText(assignment.conceptUri, 240),
      canonicalId: trimText(assignment.canonicalId, 120),
      displayLabelHint: trimText(assignment.displayLabelHint, 120),
      creator: trimText(assignment.creator, 160),
      why: trimText(assignment.why, 320),
      evidenceIds: assignment.evidenceIds?.filter((id) => evidenceIds.has(id)).slice(0, 8),
      parentUris: assignment.parentUris?.slice(0, 6).map((uri) => trimText(uri, 240)),
      derivedFromUris: assignment.derivedFromUris?.slice(0, 6).map((uri) => trimText(uri, 240)),
    })),
  };
}

function trimArticle(article: Article, snippetLength = MAX_PERSISTED_SNIPPET_LENGTH): Article {
  const articleTopics = normalizeArticleTopicResult(article.articleTopics, {
    title: article.originalTitle || article.title,
    snippet: article.originalContentSnippet || article.contentSnippet,
  });
  return {
    id: article.id,
    title: trimText(article.title, 1000),
    link: article.link,
    url: article.url,
    sourceUrl: article.sourceUrl,
    pubDate: article.pubDate,
    source: trimText(article.source, 300),
    sourceId: article.sourceId,
    contentSnippet: trimTextToCompleteSentences(article.contentSnippet, snippetLength),
    image: isAppStockNewsImageUrl(article.image) ? '' : article.image,
    category: article.category,
    tags: article.tags?.slice(0, MAX_PERSISTED_TAGS),
    articleTopics: trimArticleTopics(articleTopics),
    articleTopicCandidates: normalizeArticleTopicCandidates(article.articleTopicCandidates),
    feedScopeTags: article.feedScopeTags
      ?.slice(0, MAX_PERSISTED_FEED_SCOPE_TAGS)
      .map((tag) => trimText(tag, MAX_PERSISTED_FEED_SCOPE_TAG_LENGTH)),
    publisherDisplayName: trimText(article.publisherDisplayName, 120),
    publisherResolution: article.publisherResolution,
    rawSourceLabel: trimText(article.rawSourceLabel, 120),
    provider: article.provider,
    biasRating: article.biasRating,
    factualityRating: article.factualityRating,
    sourceRatingBasis: article.sourceRatingBasis,
    sourceRatingStatus: article.sourceRatingStatus,
    sourceRatingScope: article.sourceRatingScope,
    sourceRatingConfidence: article.sourceRatingConfidence,
    ownership: article.ownership,
    owner: article.owner,
    sourceProfile: article.sourceProfile,
    coverageClusterId: article.coverageClusterId,
    language: article.language,
    languageConfidence: article.languageConfidence,
    originalTitle: trimText(article.originalTitle, 240),
    originalContentSnippet: trimTextToCompleteSentences(article.originalContentSnippet, snippetLength),
    translatedFrom: article.translatedFrom,
    translationProvider: article.translationProvider,
    translation: article.translation ? {
      ...article.translation,
      title: trimText(article.translation.title, 240),
      contentSnippet: trimTextToCompleteSentences(article.translation.contentSnippet, snippetLength),
    } : undefined,
    canonicalObservationId: article.canonicalObservationId,
    canonicalArticleId: article.canonicalArticleId,
    canonicalRevisionId: article.canonicalRevisionId,
    canonicalStoryId: article.canonicalStoryId,
    canonicalProjectionId: article.canonicalProjectionId,
    canonicalProjectionStatus: article.canonicalProjectionStatus,
    ...(Number.isFinite(article.sportsObservedAt)?{sportsObservedAt:article.sportsObservedAt}:{}),
  };
}

function canonicalArticleMatches(article: Article, update: ArticleCanonicalUpdate) {
  if (update.canonicalArticleId && article.canonicalArticleId) return article.canonicalArticleId === update.canonicalArticleId;
  const updateLink = update.link || update.url;
  if (updateLink && (article.link === updateLink || article.url === updateLink)) return true;
  if (article.id !== update.id) return false;
  return !update.sourceId || !article.sourceId || article.sourceId === update.sourceId;
}

function withCanonicalUpdate(article: Article, update: ArticleCanonicalUpdate): Article {
  // A URL can remain unchanged across editions. An omitted image on a new one
  // must go back to that edition's public source, never the superseded photo.
  const changed = article.canonicalRevisionId && update.canonicalRevisionId
    && article.canonicalRevisionId !== update.canonicalRevisionId;
  return trimArticle({ ...article, ...update, image: update.image ?? (changed ? '' : article.image) }, MAX_LIVE_SNIPPET_LENGTH);
}

function applyCanonicalUpdate(articles: Article[], update: ArticleCanonicalUpdate) {
  return articles.map((article) => (
    canonicalArticleMatches(article, update)
      ? withCanonicalUpdate(article, update)
      : article
  ));
}

function escapeCachedArticleText(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function compactCachedParsedArticle(parsed: ParsedArticle): ParsedArticle {
  const content = trimText(parsed.content, MAX_CACHED_ARTICLE_CONTENT_CHARS);
  const paragraphs = content
    .split(/\n{2,}/g)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .slice(0, 160);
  return {
    ...parsed,
    content,
    excerpt: trimText(parsed.excerpt, 1_200),
    // Never retain publisher markup, remote media, or tracking attributes in
    // the live cache. A small plain-text rendering keeps cached Reader UX intact.
    htmlContent: paragraphs.map((paragraph) => `<p>${escapeCachedArticleText(paragraph).replace(/\n/g, '<br />')}</p>`).join(''),
  };
}

export function compactPersistedNews(value: unknown) {
  if (!value || typeof value !== 'object') return value;
  const persisted = value as { state?: Partial<NewsState> };
  if (!persisted.state) return value;

  const lastFetched = persisted.state.lastFetchedGlobal || {};
  const topics = Object.keys(persisted.state.globalNews || {})
    .sort((a, b) => (lastFetched[b] || 0) - (lastFetched[a] || 0))
    .slice(0, MAX_PERSISTED_TOPICS);

  const globalNews = topics.reduce<Record<string, Article[]>>((next, topic) => {
    next[topic] = (persisted.state?.globalNews?.[topic] || [])
      .slice(0, MAX_PERSISTED_ARTICLES_PER_TOPIC)
      .map((article) => trimArticle(article));
    return next;
  }, {});

  const lastFetchedGlobal = topics.reduce<Record<string, number>>((next, topic) => {
    if (lastFetched[topic]) next[topic] = lastFetched[topic];
    return next;
  }, {});

  const globalFeedPages = Object.entries(persisted.state.globalFeedPages || {})
    .sort(([, left], [, right]) => (right.updatedAt || 0) - (left.updatedAt || 0))
    .slice(0, MAX_PERSISTED_FEED_SESSIONS)
    .reduce<Record<string, GlobalFeedPageCacheEntry>>((next, [cacheKey, entry]) => {
      const retainedPages = Object.keys(entry.pages || {})
        .sort((left, right) => (entry.pageFetchedAt?.[right] || 0) - (entry.pageFetchedAt?.[left] || 0))
        .slice(0, MAX_PERSISTED_PAGES_PER_SESSION);
      next[cacheKey] = {
        ...entry,
        pages: retainedPages.reduce<Record<string, Article[]>>((pages, page) => {
          pages[page] = (entry.pages[page] || []).map((article) => trimArticle(article));
          return pages;
        }, {}),
        pageFetchedAt: retainedPages.reduce<Record<string, number>>((timestamps, page) => {
          timestamps[page] = entry.pageFetchedAt?.[page] || entry.updatedAt || 0;
          return timestamps;
        }, {}),
        pageMeta: retainedPages.reduce<GlobalFeedPageCacheEntry['pageMeta']>((metadata, page) => {
          metadata[page] = entry.pageMeta?.[page] || {
            hasMore: entry.hasMore ?? false,
            nextPage: entry.nextPage ?? null,
          };
          return metadata;
        }, {}),
        diagnostics: undefined,
      };
      return next;
    }, {});

  return {
    ...persisted,
    state: {
      globalNews,
      globalFeedPages,
      commandCenterNews: (persisted.state.commandCenterNews || [])
        .slice(0, MAX_PERSISTED_ARTICLES_PER_TOPIC)
        .map((article) => trimArticle(article)),
      sportsNews: (persisted.state.sportsNews || [])
        .slice(0, MAX_PERSISTED_ARTICLES_PER_TOPIC)
        .map((article) => trimArticle(article)),
      lastFetchedGlobal,
      lastFetchedCommandCenter: persisted.state.lastFetchedCommandCenter || null,
      lastFetchedSports: persisted.state.lastFetchedSports || null,
      currentTopic: persisted.state.currentTopic || 'WORLD',
      articleCache: {},
    },
  };
}

export function repairLegacyNewsCache(value: unknown): Partial<NewsState> {
  const state = (value || {}) as Partial<NewsState>;
  const repair = (article: Article): Article => ({ ...article,
    contentSnippet: /^(?:.{0,35})(?:…|\.\.\.)$/u.test(article.contentSnippet || '') ? '' : article.contentSnippet,
  });
  return { ...state,
    globalNews: Object.fromEntries(Object.entries(state.globalNews || {}).map(([topic, items]) => [topic, items.map(repair)])),
    globalFeedPages: Object.fromEntries(Object.entries(state.globalFeedPages || {}).map(([key, entry]) => [key, { ...entry,
      pages: Object.fromEntries(Object.entries(entry.pages).map(([page, items]) => [page, items.map(repair)])),
      pageFetchedAt: Object.fromEntries(Object.keys(entry.pages).map(page => [page, 0])), updatedAt: 0,
    }])),
    commandCenterNews: (state.commandCenterNews || []).map(repair), sportsNews: (state.sportsNews || []).map(repair),
    lastFetchedGlobal: {}, lastFetchedCommandCenter: null, lastFetchedSports: null,
  };
}

const SAVED_NEWS_FIELDS = ['globalNews', 'globalFeedPages', 'commandCenterNews', 'sportsNews', 'lastFetchedGlobal', 'lastFetchedCommandCenter', 'lastFetchedSports', 'currentTopic'] as const;
let savedNews: Partial<NewsState> | undefined;
/** The fields the saved copy is made from. The same object while none of them changed, so a change to anything else does
 * not schedule a write. */
function savedNewsFields(state: NewsState): Partial<NewsState> {
  const previous = savedNews;
  if (previous && SAVED_NEWS_FIELDS.every((field) => previous[field] === state[field])) return previous;
  // Article bodies are never in the saved copy.
  return savedNews = { ...Object.fromEntries(SAVED_NEWS_FIELDS.map((field) => [field, state[field]])), articleCache: {} } as Partial<NewsState>;
}

/**
 * This store is a bounded client cache and presentation projection. Network
 * ingestion and canonical memory writes must happen in explicit services before
 * data reaches these setters.
 */
export const useNewsStore = create<NewsState>()(
  persist(
    (set) => ({
      globalNews: {},
      globalFeedPages: {},
      commandCenterNews: [],
      sportsNews: [],
      lastFetchedGlobal: {},
      lastFetchedCommandCenter: null,
      lastFetchedSports: null,
      currentTopic: 'WORLD',
      articleCache: {},
      setGlobalNews: (news, topic, _options) => {
        const compactNews = news
          .slice(0, MAX_LIVE_ARTICLES_PER_TOPIC)
          .map((article) => trimArticle(article, MAX_LIVE_SNIPPET_LENGTH));
        set((state) => ({
          globalNews: { ...state.globalNews, [topic]: compactNews },
          lastFetchedGlobal: { ...state.lastFetchedGlobal, [topic]: Date.now() },
        }));
      },
      setGlobalFeedPage: (cacheKey, topic, page, news, meta) => {
        const compactNews = news
          .slice(0, 60)
          .map((article) => trimArticle(article, MAX_LIVE_SNIPPET_LENGTH));
        set((state) => {
          const pageKey = String(page);
          const previous = state.globalFeedPages[cacheKey];
          const allPages = {
            ...(previous?.pages || {}),
            [pageKey]: compactNews,
          };
          const allPageFetchedAt = {
            ...(previous?.pageFetchedAt || {}),
            [pageKey]: Date.now(),
          };
          const allPageMeta = {
            ...(previous?.pageMeta || {}),
            [pageKey]: {
              hasMore: meta.hasMore,
              nextPage: meta.nextPage,
              imagesEnriched: meta.imagesEnriched,
              refreshing: meta.diagnostics?.refreshing === true,
              generatedAt: meta.generatedAt,
            },
          };
          const retainedPageKeys = Object.keys(allPages)
            .sort((left, right) => (allPageFetchedAt[right] || 0) - (allPageFetchedAt[left] || 0))
            .slice(0, MAX_LIVE_PAGES_PER_SESSION);
          const pages = Object.fromEntries(retainedPageKeys.map((key) => [key, allPages[key]]));
          const pageFetchedAt = Object.fromEntries(retainedPageKeys.map((key) => [key, allPageFetchedAt[key]]));
          const pageMeta = Object.fromEntries(retainedPageKeys.map((key) => [key, allPageMeta[key]]));
          const mergedTopicArticles = Array.from(new Map(
            Object.keys(pages)
              .sort((left, right) => Number(left) - Number(right))
              .flatMap((key) => pages[key])
              .map((article) => [`${article.title.toLowerCase()}|${article.link}|${article.sourceId || article.source}`, article]),
          ).values()).slice(0, MAX_LIVE_ARTICLES_PER_TOPIC);
          const globalFeedPages = {
            ...state.globalFeedPages,
            [cacheKey]: {
              topic,
              pages,
              pageFetchedAt,
              pageMeta,
              hasMore: meta.hasMore,
              nextPage: meta.nextPage,
              generatedAt: pageMeta['0']?.generatedAt ?? meta.generatedAt,
              diagnostics: page !== 0 && pageMeta['0']?.refreshing ? previous?.diagnostics : meta.diagnostics,
              updatedAt: Date.now(),
            },
          };

          const retainedKeys = Object.keys(globalFeedPages)
            .sort((left, right) => globalFeedPages[right].updatedAt - globalFeedPages[left].updatedAt)
            .slice(0, MAX_LIVE_FEED_SESSIONS);
          const boundedPages = retainedKeys.reduce<Record<string, GlobalFeedPageCacheEntry>>((next, key) => {
            next[key] = globalFeedPages[key];
            return next;
          }, {});

          return {
            globalFeedPages: boundedPages,
            ...(meta.scoped ? {} : {
              globalNews: { ...state.globalNews, [topic]: mergedTopicArticles },
              lastFetchedGlobal: { ...state.lastFetchedGlobal, [topic]: Date.now() },
            }),
            currentTopic: meta.background ? state.currentTopic : topic,
          };
        });
      },
      setCommandCenterNews: (news) => {
        set({
          commandCenterNews: news
            .slice(0, MAX_LIVE_COMMAND_CENTER_ARTICLES)
            .map((article) => trimArticle(article, MAX_LIVE_SNIPPET_LENGTH)),
          lastFetchedCommandCenter: Date.now(),
        });
      },
      setSportsNews: (news,observedAt) => {
        const compactNews=news.slice(0,MAX_LIVE_COMMAND_CENTER_ARTICLES).map(article=>trimArticle(article,MAX_LIVE_SNIPPET_LENGTH));
        set(state=>({sportsNews:mergeSportsNews(state.sportsNews,compactNews,MAX_LIVE_COMMAND_CENTER_ARTICLES),
          lastFetchedSports:typeof observedAt==='number'&&Number.isFinite(observedAt)?Math.max(state.lastFetchedSports||0,observedAt):state.lastFetchedSports}));
      },
      updateArticleCanonical: (update) => {
        set((state) => {
          const globalNews = Object.fromEntries(
            Object.entries(state.globalNews).map(([topic, articles]) => [
              topic,
              applyCanonicalUpdate(articles, update),
            ]),
          );
          const globalFeedPages = Object.fromEntries(
            Object.entries(state.globalFeedPages).map(([cacheKey, entry]) => [
              cacheKey,
              {
                ...entry,
                pages: Object.fromEntries(
                  Object.entries(entry.pages).map(([page, articles]) => [
                    page,
                    applyCanonicalUpdate(articles, update),
                  ]),
                ),
              },
            ]),
          );
          return {
            globalNews,
            globalFeedPages,
            commandCenterNews: applyCanonicalUpdate(state.commandCenterNews, update),
            sportsNews: applyCanonicalUpdate(state.sportsNews, update),
          };
        });
      },
      updateArticlesCanonical: (updates) => {
        if (!updates.length) return;
        // A list, page or topic without a changed article keeps its identity, so nothing that reads it is worked out again.
        const applyUpdates = (articles: Article[]) => {
          let changed = false;
          const next = articles.map((article) => {
            const update = updates.find((candidate) => canonicalArticleMatches(article, candidate));
            if (!update || Object.entries(update).every(([key, value]) => article[key as keyof Article] === value)) return article;
            changed = true;
            return withCanonicalUpdate(article, update);
          });
          return changed ? next : articles;
        };
        const applyToLists = <T>(lists: Record<string, T>, apply: (value: T) => T) => {
          const entries = Object.entries(lists).map(([key, value]) => [key, apply(value)] as const);
          return entries.some(([key, value]) => value !== lists[key]) ? Object.fromEntries(entries) as Record<string, T> : lists;
        };
        set((state) => {
          const globalNews = applyToLists(state.globalNews, applyUpdates);
          const globalFeedPages = applyToLists(state.globalFeedPages, (entry) => {
            const pages = applyToLists(entry.pages, applyUpdates);
            return pages === entry.pages ? entry : { ...entry, pages };
          });
          const commandCenterNews = applyUpdates(state.commandCenterNews), sportsNews = applyUpdates(state.sportsNews);
          return globalNews === state.globalNews && globalFeedPages === state.globalFeedPages && commandCenterNews === state.commandCenterNews && sportsNews === state.sportsNews
            ? state : { globalNews, globalFeedPages, commandCenterNews, sportsNews };
        });
      },
      cacheArticle: (url, parsed, summary) => {
        const compactParsed = compactCachedParsedArticle(parsed);
        set((state) => {
          const withoutCurrent = Object.fromEntries(
            Object.entries(state.articleCache).filter(([cachedUrl]) => cachedUrl !== url),
          );
          const entries = [
            ...Object.entries(withoutCurrent),
            [url, { parsed: compactParsed, summary }] as const,
          ].slice(-MAX_LIVE_ARTICLE_CACHE);
          return { articleCache: Object.fromEntries(entries) };
        });
      },
    }),
    {
      name: 'news-feed-cache-v4',
      version: 1,
      // v0 accidentally passed Array.map's index as the snippet length. Keep
      // article IDs/cards, but discard irrecoverable excerpts and freshness.
      migrate: (value) => repairLegacyNewsCache(value),
      // The saved copy is bounded once, when it is written: not on each of the many updates before that write.
      storage: createProjectedJSONStorage(() => createDebouncedQuotaSafeStorage(undefined, 500), compactPersistedNews),
      merge: (persistedState, currentState) => {
        const merged = { ...currentState, ...(persistedState as Partial<NewsState>) };
        const normalized = compactPersistedNews({ state: merged }) as { state: Partial<NewsState> };
        return { ...merged, ...normalized.state };
      },
      partialize: savedNewsFields,
    },
  ),
);

registerNewsPhotoCache(useNewsStore);
