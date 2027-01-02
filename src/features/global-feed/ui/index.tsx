import {protectArticles} from '../runtime/protectArticle';
import { articleInvestigationItems } from './articleInvestigationItems';
import { readFeedPlace, writeFeedPlace, type FeedPlace } from './feedPlace';
import { isFlag, isText, isTextOrNull, useRememberedState, type Accept } from '../../../platform/rememberedPlace';
import { useRememberedScroll } from '../../../platform/rememberedScroll';
import {isPlaceholderSizedImage} from './newsMediaSize';
import { articlePage } from './articlePage';
import { applyDayWindow, DAY_WINDOW_STOPS, dayLabel, dayWindowLabel, daySpan, groupByDay, type DayWindow } from '../../../shared/newsDays';
import { useFeedDayWindow } from './FeedDayWindow';
import { useFeedAsOf } from './useFeedAsOf';
import { asOfWords } from '../../../shared/researchAsOf';
import { describeFeedRefresh } from './feedRefreshReport';
import { publicationTime } from '../shared/publicationFreshness';
import {useRetainedFeedSearch} from './useRetainedFeedSearch';
import {compileFeedArticleQuery} from '../runtime/search/feedArticleQuery';
import './newsMedia.css';
import { retryVisibleNewsMedia, subscribeNewsMediaResume, useVisibleNewsMedia } from '../runtime/useVisibleNewsMedia';
import { compareNewsPromotion, editorialFirst } from "../../../shared/newsPromotion";
import { batchDays, livePublications, publicationPages, feedArticleKey, feedBatches, type FeedBatch } from '../runtime/heldFeed';
import { startReadingList } from '../../../platform/readingList';
import { AUTO_FEED_PAGES, FeedChecked, FeedEnd, FeedTop, useHeldFeed } from './KeepReading';
import type { ReviewSource } from '../../../shared/reviewDecisions';
import type {MarketResearchRequest,StockDeskResearchContext} from '../../stock-desk/ui/lib/marketResearchRequest';
import InvestigationScopeControl from '../../investigations/ui/InvestigationScopeControl';
import {articleMatchesFeedCategory} from '../runtime/feedCategoryMatch';
import { loadFeedTopics, useFeedTopics } from './topics/feedTopicsClient';
import { feedCategoryForTopic, feedKeywordMatcher, feedTopicWidenMatcher, type FeedTopicSet } from '../shared/feedTopics';
import './topics/feedTopics.css';
import { clearRadioViewRequest, playRadio, radioViewRequested, registerFeedHost, setRadioFull, takeRadioAsk, toggleRadio, useRadioAskPending, useRadioPlayback, useRadioViewRequested } from './radio/radioPlayback';
import RadioSearchBox from './radio/RadioSearchBox';
import { RADIO_TAG_FOR_BASE, type RadioQuery } from '../shared/radio';
import { warmRadioStations } from './radio/radioClient';
import './radio/radio.css';
import {investigationContextSchema,type InvestigationContext} from '../../../shared/investigationContext';
import {useInvestigationLens,useInvestigationSurface} from '../../investigations/ui/investigationScopeStore';
import {useInvestigationNews} from '../../investigations/ui/useInvestigationNews';
import { scheduleOwnedIdleTask } from '../../../utils/ownedIdleTask';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import { openAlerts, useAlertCounts } from '../../alerts/runtime/alertSignals';
import type { VideoItem } from '../shared/videoFeed';
// The feed owns these layout rules even before the lazy research pane is opened.
import './AskFeedPane.css';
import './memoryReviewWorkspace.css';
import ViewportImage from '../../../components/media/ViewportImage';
import PublisherMark from './PublisherMark';
import CoverageButton from './CoverageButton';
import { useCardCoverageRead } from './cardCoverageStore';
import {readKeys, recordRead, useReadHistory} from '../runtime/readHistory';
import { savedArticleDate, useSavedArticles } from './useSavedArticles';
import { retireUnloadedProjectionRevisions } from '../runtime/sources-review/projectionRevisionRetention';
import { useAskFeedResize } from '../hooks/useAskFeedResize';
import {
  Bookmark,
  Building2,
  Check,
  ChevronDown,
  Clock,
  Gauge,
  Layers3,
  Network,
  Newspaper,
  RefreshCw,
  Scale,
  Search,
  Link2,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { Article, useNewsStore } from '../../../store/useNewsStore';
import type { CanonicalNewsAdmissionResult, CanonicalNewsProjectionStatus } from '../../../types/canonicalNews';
import { useShallow } from 'zustand/react/shallow';
import { useNotificationStore } from '../../../store/useNotificationStore';
import { scoreTextForSearch } from '../../../platform/search/runtime/webRetrievalPolicy';
import { cancelReaderPrefetch, prefetchReaderBundle } from '../../../utils/readerPrefetch';
import { fetchNewsFeed } from '../../../utils/newsFeedClient';
import { useCoveragePool, type CoverageRequest } from './useCoveragePool';
import { useAlertStory, withAlertStory, type CoverageLaunch } from './alertCoverage';
import { FEED_RESUME_PENDING_TTL_MS, subscribeFeedResume } from '../../../utils/feedResume';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { intelRuntimeClient } from '../../../application/clients/intelRuntimeClient';
import { runPool } from '../../../utils/asyncPool';
import {
  coverageBucket,
  enrichArticleForCoverage,
  normalizeNewsRouterLayer,
  type CoverageBucket,
  type NewsRouterLayer,
} from '../runtime/sources-review/newsCoverageLens';
import {canonicalNewsCacheUpdate as canonicalUpdateFromArticle} from '../runtime/canonical-news/canonicalNewsCacheUpdate';
import {mergeDiscoveryArticlePool} from '../runtime/for-you/discoveryArticlePool';
import {forYouStories} from '../runtime/for-you/useForYouEdition';
import { resolveGlobalFeedSurface, type GlobalFeedSurface } from '../runtime/for-you/globalFeedSurface';
import { articleTopicDisplayAssignments, cleanArticleCaption, formatArticleTopicTag, isCurrentArticleTopicResult, normalizeArticleTopicResult } from '../runtime/canonical-news/canonicalArticleTopics';
import { captionBoxSignature, clampTextToCompleteSentences, createCaptionFitChecker, readCaptionBoxMetrics, wholeSentences } from '../runtime/for-you/completeLineClamp';
import { captionFitScheduler } from '../runtime/for-you/captionFitScheduler';
import { ForegroundWorkGate } from '../runtime/for-you/foregroundWorkGate';
import { articleSourceRatingsFromStored, sourceRatingTitle } from '../runtime/sources-review/newsSourceCatalog';
import { biasWords, factualityWords } from '../../../shared/sourceRatingWords';
import { getArticlePublisherDisplayName } from '../runtime/sources-review/newsPublisher';
import type { GlobalFeedTimelineCategory, GlobalFeedTimelineRecord } from './GlobalFeedTimeline';
import { useLiveCanonicalNews } from '../runtime/useLiveCanonicalNews';
import { mergeLiveWireArticles } from '../runtime/for-you/globalFeedWire';
const GlobalFeedLiveWire = lazy(() => import('./GlobalFeedLiveWire'));
// Loaded when first used, so the feed's first load does not carry them (4 Dec 2026).
const FeedTopicMenu = lazy(() => import('./topics/FeedTopicMenu'));
const RadioView = lazy(() => import('./radio/RadioView'));
const keptRadioSearch = { typed: '', searched: '' };
const RadioPlayer = lazy(() => import('./radio/RadioPlayer'));
const GlobalFeedSocial = lazy(() => import('./GlobalFeedSocial'));
const GlobalFeedWatch = lazy(() => import('./video/GlobalFeedWatch'));
const LiveNowStrip = lazy(() => import('./video/LiveNowStrip'));
const GlobalFeedTimeline = lazy(() => import('./GlobalFeedTimeline'));
// The list and the strip above it are parts of the feed's first picture (platform/lazyView.ts).
if (typeof window !== 'undefined') { void GlobalFeedLiveWire.preload(); void LiveNowStrip.preload(); }
const GlobalFeedSearchResults = lazy(() => import('./GlobalFeedSearchResults').then((module) => ({ default: module.GlobalFeedSearchResults })));
const MemoryReviewWorkspace = lazy(() => import('./MemoryReviewWorkspace'));
/** Pointing at Review reads its screen and its decisions ahead, so both are there on the press. */
const warmMemoryReview = () => { void MemoryReviewWorkspace.preload(); void import('./MemoryReviewWorkspace').then(({ readLatestInMemory }) => readLatestInMemory()).catch(() => undefined); void import('../../unified-memory/ui/review/reviewStore').then(({ readReview }) => readReview({ ifOlderThan: 15_000 }), () => undefined); };
const GlobalFeedSettings = lazy(() => import('./GlobalFeedSettings'));
const AskFeedPane = lazy(() => import('./AskFeedPane'));
import { parseCanonicalNewsReviewDeepLink, writeCanonicalNewsReviewDeepLink } from '../runtime/canonical-news/canonicalNewsReviewDeepLink';
import {
  readCanonicalNewsAutomaticProjectionPreference,
  subscribeCanonicalNewsAutomaticProjectionPreference,
  writeCanonicalNewsAutomaticProjectionPreference,
} from '../runtime/canonical-news/canonicalNewsAutomaticProjectionPreference';

const SportsDesk = lazy(() => import('./sports'));
const StockDesk = lazy(() => import('../../stock-desk/ui'));

const EMPTY_ARTICLES: Article[] = [];
const EMPTY_SAVED_ARTICLE_ITEMS: NonNullable<ReturnType<typeof useAppStore.getState>['storage']['articles']> = [];
const FALLBACK_IMAGE = 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?q=80&w=900&auto=format&fit=crop';
const GLOBAL_FEED_PAGE_SIZE = 36;
const VISIBLE_FEED_TTL_MS = 3 * 60_000;
const isFeedPageState: Accept<{ cacheKey: string; page: number }> = (value): value is { cacheKey: string; page: number } => !!value && typeof value === 'object' && typeof (value as { cacheKey?: unknown }).cacheKey === 'string' && Number.isInteger((value as { page?: unknown }).page) && (value as { page: number }).page >= 0;
const HIGH_FIDELITY_IMAGE_LIMIT = 6;
const TIMELINE_CACHE_TTL_MS = 5 * 60 * 1000;
const TIMELINE_HYDRATION_CONCURRENCY = 2;
const CANONICAL_NEWS_AUTOMATIC_PROJECTION_BATCH_SIZE = 4;
const CANONICAL_NEWS_AUTOMATIC_RECONCILIATION_MAX_BATCHES = 250;
const CANONICAL_NEWS_AUTOMATIC_PROJECTION_YIELD_MS = 150;

function waitForAutomaticProjectionYield(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Automatic projection was cancelled.', 'AbortError'));
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Automatic projection was cancelled.', 'AbortError'));
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, CANONICAL_NEWS_AUTOMATIC_PROJECTION_YIELD_MS);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function canonicalNewsAutomaticProjectionKey(article: Article) {
  return JSON.stringify([
    article.sourceId || article.source,
    article.id || article.link || article.url,
    article.title,
    article.contentSnippet,
    article.pubDate,
    article.image,
    article.articleTopics?.inputRevisionDigest || '',
    article.articleTopicCandidates || [],
  ]);
}


/** The built-in categories. Timeline groups by these; the feed's own buttons come from the saved topic set. */
const TOPICS = [
  { value: 'WORLD', label: 'World', title: 'World' },
  { value: 'TECHNOLOGY', label: 'Tech', title: 'Technology' },
  { value: 'FINANCE', label: 'Finance', title: 'Finance' },
  { value: 'SPORTS', label: 'Sports', title: 'Sports' },
  { value: 'CYBERSECURITY', label: 'Cyber', title: 'Cyber' },
];
const TIMELINE_TOPICS = [
  { value: 'ALL', label: 'All', title: 'All' },
  ...TOPICS,
] as const;
const REGIONS = [
  { value: '', label: 'Global' },
  { value: 'US', label: 'US' },
  { value: 'UK', label: 'UK' },
  { value: 'EU', label: 'Europe' },
  { value: 'ASIA', label: 'Asia' },
];
const REGION_PRIORITY_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'global', label: 'Global' },
  { value: 'us', label: 'US' },
  { value: 'europe', label: 'Europe' },
  { value: 'asia', label: 'Asia' },
  { value: 'africa', label: 'Africa' },
  { value: 'latinAmerica', label: 'Latin America' },
  { value: 'middleEast', label: 'Middle East' },
] as const;
const SOURCE_REGIONS = REGION_PRIORITY_OPTIONS.filter((item): item is Exclude<typeof REGION_PRIORITY_OPTIONS[number], { value: 'default' }> => item.value !== 'default');
const LANGUAGE_PRIORITY_OPTIONS = [
  { value: 'any', label: 'Any language' },
  { value: 'english', label: 'English' },
  { value: 'spanish', label: 'Spanish' },
  { value: 'french', label: 'French' },
  { value: 'nonEnglish', label: 'Non-English' },
] as const;
const FOR_YOU_LANGUAGE_OPTIONS = [
  { value: 'en', label: 'EN' },
  { value: 'es', label: 'ES' },
  { value: 'fr', label: 'FR' },
  { value: 'ar', label: 'AR' },
  { value: 'other', label: 'Other' },
] as const;

type ArticleTranslationResult = {
  id: string;
  sourceLanguage: string;
  targetLanguage: string;
  title?: string;
  contentSnippet?: string;
  provider?: string;
  translatedAt?: string;
  error?: string;
};

type GlobalFeedSortMode = 'relevance' | 'newest' | 'source';
type GlobalFeedBiasFilter = 'all' | CoverageBucket;
type GlobalFeedQualityFilter = 'all' | 'profiled' | 'high' | 'mixed' | 'unknown';
type GlobalFeedSourceFilter = 'all' | 'configured' | 'web-discovery';
type GlobalFeedLanguagePriority = typeof LANGUAGE_PRIORITY_OPTIONS[number]['value'];
type GlobalFeedRegionPriority = typeof REGION_PRIORITY_OPTIONS[number]['value'];
const ForYouView=lazy(()=>import('./ForYouView'));
const loadCoverageView=()=>import('./CoverageView');
const CoverageView=lazy(loadCoverageView);
const NewsSendDialog=lazy(()=>import('./NewsSendDialog'));
const AddToInvestigation=lazy(()=>import('../../investigations/ui/AddToInvestigation'));
// The section the feed opens on is in its first picture: the one it was left on, or For You.
if (typeof window !== 'undefined') {
  const parts: Partial<Record<string, { preload(): unknown }>> = { watch: GlobalFeedWatch, radio: RadioView, social: GlobalFeedSocial, timeline: GlobalFeedTimeline, lens: CoverageView, 'memory-review': MemoryReviewWorkspace, 'stock-desk': StockDesk, 'sports-desk': SportsDesk, feed: GlobalFeedLiveWire, wire: GlobalFeedLiveWire };
  void (parts[readFeedPlace()?.view || ''] || ForYouView).preload();
}
import './newsWorkspace.css';
import './feedHeader.css';
import FeedMoreMenu from './FeedMoreMenu';
import FeedSections from './FeedSections';
import FeedPart from './FeedPart';
import { textCardTitleSize } from './textCardTitle';
import FeedSourcesMenu from './FeedSourcesMenu';
import FeedDates from './FeedDates';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { UnifiedSearch } from '../../unified-memory/ui/search/UnifiedSearchLazy';
import { GlobalFeedSearchBox } from './GlobalFeedSearchBox';
import type { RetainedCard } from './retainedMediaCards';
import { useOwnerWindow, windowOf } from '../../../platform/windows/ownerWindow';
import { useArrives } from '../../../hooks/useArrives';
import WaitButton from '../../../shared/ui/WaitButton';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';

export type GlobalFeedViewMode = 'for-you' | 'feed' | 'wire' | 'watch' | 'radio' | 'lens' | 'timeline' | 'saved' | 'memory-review' | 'social' | 'sports-desk' | 'stock-desk';
/** The sections in the order of the header, the same in every view (owner, 23 Dec 2026). */
const SECTIONS: [GlobalFeedViewMode, string][] = [['for-you', 'For You'], ['feed', 'Live Feed'], ['wire', 'Live Wire'], ['watch', 'Watch'], ['radio', 'Radio'], ['social', 'Social Feed'],
  ['lens', 'Coverage Lens'], ['timeline', 'Timeline'], ['memory-review', 'Review'], ['stock-desk', 'Stock Desk'], ['sports-desk', 'Sports Desk']];
type GlobalFeedSourceRegistryItem = {
  transport?: 'rss' | 'publisher-index';
  id: string;
  name: string;
  tags?: string[];
  language?: string;
  region?: string;
  profile?: {
    country?: string;
    owner?: string;
    factuality?: string;
    bias?: string;
  };
  inferredProfile?: {
    country?: string;
    owner?: string;
    factuality?: string;
    bias?: string;
  };
};
type GlobalFeedFeedRules = {
  allowedSourceIds: string[];
  blockedSourceIds: string[];
  boostedSourceIds: string[];
  requiredKeywords: string[];
  blockedKeywords: string[];
};

const GLOBAL_FEED_RULES_STORAGE = 'global-feed-feed-rules-v2';
const DEFAULT_FEED_RULES: GlobalFeedFeedRules = {
  allowedSourceIds: [],
  blockedSourceIds: [],
  boostedSourceIds: [],
  requiredKeywords: [],
  blockedKeywords: [],
};

const globalFeedCacheKey = (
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

/** Timeline groups records by the built-in categories. */
const TOPIC_VALUES = TOPICS.map((topic) => topic.value);
const REGION_TOPIC_VALUES = REGIONS.map((region) => region.value).filter(Boolean);
/** Topics come from the operator's saved set (Edit topics); regions and All are fixed. */
const configuredFeedTopicIds = (set: FeedTopicSet) => new Set([...set.topics.map((topic) => topic.id), ...REGION_TOPIC_VALUES, 'ALL']);
/** What a topic's cached pages depend on besides its ID: its sources and keywords, and the chosen niche's keywords. */
const topicDefinitionKey = (set: FeedTopicSet, topicId: string, nicheId: string | null) => {
  const topic = set.topics.find((item) => item.id === topicId);
  const niche = nicheId ? topic?.niches.find((item) => item.id === nicheId) : undefined;
  return topic ? JSON.stringify([topic.base, topic.keywords, niche?.id || null, niche?.keywords || null]) : '';
};
/** Background warming reads first pages for All and the first five topics, as before topics could be added. */
const WARMED_TOPIC_LIMIT = 6;
const articleTranslationKey = (article: Article) => String(article.id || article.link || article.url || article.title);
const normalizeArticleLanguage = (article: Article) => (article.language || 'und').trim().toLowerCase();
const LANGUAGE_TAG_TO_CODE: Array<[RegExp, string]> = [
  [/\benglish\b|\ben\b/, 'en'],
  [/\bspanish\b|\bespanol\b|\bespañol\b|\bes\b/, 'es'],
  [/\bfrench\b|\bfrancais\b|\bfrançais\b|\bfr\b/, 'fr'],
  [/\barabic\b|\bar\b/, 'ar'],
  [/\bportuguese\b|\bportugues\b|\bportuguês\b|\bpt\b/, 'pt'],
  [/\bgreek\b|\bel\b/, 'el'],
  [/\bgerman\b|\bde\b/, 'de'],
  [/\bitalian\b|\bit\b/, 'it'],
  [/\brussian\b|\bru\b/, 'ru'],
  [/\bswahili\b|\bsw\b/, 'sw'],
  [/\bturkish\b|\btr\b/, 'tr'],
  [/\bhebrew\b|\bhe\b/, 'he'],
  [/\bhungarian\b|\bhu\b/, 'hu'],
  [/\bpolish\b|\bpl\b/, 'pl'],
  [/\bdutch\b|\bnl\b/, 'nl'],
  [/\bgerman\b|\bde\b/, 'de'],
  [/\bportuguese\b|\bpt\b/, 'pt'],
  [/\balbanian\b|\bsq\b/, 'sq'],
  [/\bbulgarian\b|\bbg\b/, 'bg'],
  [/\bnorwegian\b|\bno\b|\bnb\b|\bnn\b/, 'no'],
  [/\blithuanian\b|\blt\b/, 'lt'],
  [/\blatvian\b|\blv\b/, 'lv'],
  [/\bestonian\b|\bet\b/, 'et'],
  [/\bdanish\b|\bda\b/, 'da'],
  [/\bswedish\b|\bsv\b/, 'sv'],
  [/\bfinnish\b|\bfi\b/, 'fi'],
  [/\bromanian\b|\bro\b/, 'ro'],
  [/\bczech\b|\bcs\b/, 'cs'],
  [/\bslovak\b|\bsk\b/, 'sk'],
  [/\bslovenian\b|\bsl\b/, 'sl'],
  [/\bbosnian\b|\bbs\b/, 'bs'],
  [/\bcroatian\b|\bhr\b/, 'hr'],
  [/\bserbian\b|\bsr\b/, 'sr'],
];

const detectScriptLanguage = (text: string) => {
  if (/[\u0370-\u03ff]/.test(text)) return 'el';
  if (/[\u0600-\u06ff]/.test(text)) return 'ar';
  if (/[\u0590-\u05ff]/.test(text)) return 'he';
  if (/[\u0400-\u04ff]/.test(text)) return 'ru';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  return '';
};

const articleLanguageHints = (article: Article) => (
  `${article.language || ''} ${article.tags?.join(' ') || ''} ${article.sourceId || ''} ${article.source || ''} ${article.link || article.url || ''}`
).toLowerCase();

const resolveArticleLanguage = (article: Article) => {
  const explicit = normalizeArticleLanguage(article);
  const confidence = article.languageConfidence ?? 0;
  if (explicit && explicit !== 'und' && confidence >= 0.35) return { language: explicit, confidence, source: 'metadata' };

  const titleText = `${article.title || ''} ${article.contentSnippet || ''}`;
  const scriptLanguage = detectScriptLanguage(titleText);
  if (scriptLanguage) return { language: scriptLanguage, confidence: 0.92, source: 'script' };

  const hints = articleLanguageHints(article);
  const codes = new Set<string>();
  LANGUAGE_TAG_TO_CODE.forEach(([pattern, code]) => {
    if (pattern.test(hints)) codes.add(code);
  });
  if (codes.size === 1) return { language: [...codes][0], confidence: 0.72, source: 'source-tags' };
  if (codes.has('en') && /^[\x00-\x7F\s\p{P}\p{N}]*$/u.test(titleText)) return { language: 'en', confidence: 0.58, source: 'source-tags' };
  return { language: explicit || 'und', confidence, source: 'unknown' };
};

const isKnownNonEnglishArticle = (article: Article) => {
  const resolved = resolveArticleLanguage(article);
  return resolved.language !== 'en' && resolved.language !== 'und' && resolved.confidence >= 0.35;
};

const shouldTranslateArticle = (article: Article) => {
  return isKnownNonEnglishArticle(article);
};

const articleRegionText = (article: Article) => (
  `${article.sourceProfile?.country || ''} ${article.source || ''} ${article.category || ''} ${article.tags?.join(' ') || ''} ${article.link || article.url || ''}`
).toLowerCase();

const EUROPE_TERMS = [
  'europe', 'european', 'eu ', 'united kingdom', 'uk', '.uk', 'france', 'french', '.fr', 'germany', 'german', '.de',
  'italy', 'italian', '.it', 'spain', 'spanish', '.es', 'netherlands', 'dutch', '.nl', 'ireland', '.ie',
  'sweden', '.se', 'norway', '.no', 'finland', '.fi', 'greece', 'greek', '.gr', 'bosnia', 'serbia', 'croatia',
  'hungary', 'poland', 'portugal', 'austria', 'belgium', 'switzerland',
];

const ASIA_TERMS = [
  'asia', 'asian', 'china', 'chinese', '.cn', 'japan', 'japanese', '.jp', 'korea', 'korean', '.kr', 'india', 'indian', '.in',
  'pakistan', 'bangladesh', 'sri lanka', 'nepal', 'indonesia', 'malaysia', 'singapore', 'philippines', 'vietnam', 'thai',
  'taiwan', 'hong kong', 'kazakhstan', 'uzbekistan',
];
const AFRICA_TERMS = [
  'africa', 'african', 'nigeria', 'ghana', 'kenya', 'ethiopia', 'south africa', 'egypt', 'morocco', 'algeria', 'tunisia',
  'uganda', 'tanzania', 'rwanda', 'sudan', 'libya', 'angola', 'mozambique', 'senegal', 'cameroon', 'zimbabwe',
];
const LATIN_AMERICA_TERMS = [
  'latin america', 'south america', 'central america', 'mexico', 'mexican', '.mx', 'brazil', 'brazilian', '.br', 'argentina',
  'colombia', 'chile', 'peru', 'venezuela', 'ecuador', 'bolivia', 'paraguay', 'uruguay', 'cuba', 'dominican', 'guatemala',
  'honduras', 'panama', 'costa rica', 'el salvador',
];
const MIDDLE_EAST_TERMS = [
  'middle east', 'mideast', 'israel', 'iran', 'iraq', 'syria', 'lebanon', 'jordan', 'saudi', 'qatar', 'uae', 'emirates',
  'turkey', 'turkish', 'yemen', 'oman', 'kuwait', 'bahrain', 'palestine', 'gaza',
];

const articleMatchesRegionPriority = (article: Article, region: GlobalFeedRegionPriority) => {
  if (region === 'default' || region === 'global') return true;
  const text = articleRegionText(article);
  if (region === 'us') return /\b(united states|usa|u\.s\.|us news|washington|america|american)\b/.test(text);
  if (region === 'europe') return EUROPE_TERMS.some((term) => text.includes(term));
  if (region === 'asia') return ASIA_TERMS.some((term) => text.includes(term));
  if (region === 'africa') return AFRICA_TERMS.some((term) => text.includes(term));
  if (region === 'latinAmerica') return LATIN_AMERICA_TERMS.some((term) => text.includes(term));
  if (region === 'middleEast') return MIDDLE_EAST_TERMS.some((term) => text.includes(term));
  return true;
};

const topicRegionPriority = (topicValue: string): GlobalFeedRegionPriority => {
  const value = topicValue.trim().toUpperCase();
  if (value === 'US') return 'us';
  if (value === 'UK' || value === 'EU') return 'europe';
  if (value === 'ASIA') return 'asia';
  return 'default';
};

const effectiveRegionPriority = (topicValue: string, regionPriority: GlobalFeedRegionPriority) =>
  regionPriority !== 'default' ? regionPriority : topicRegionPriority(topicValue);

const articleAllowedByLanguagePriority = (
  article: Article,
  languagePriority: GlobalFeedLanguagePriority,
  autoTranslate: boolean,
) => {
  if (languagePriority === 'any') return true;
  const resolved = resolveArticleLanguage(article);
  const translatedToEnglish = autoTranslate && Boolean(article.translatedFrom && article.translation?.targetLanguage === 'en');
  if (languagePriority === 'english') {
    if (translatedToEnglish) return true;
    return resolved.language === 'en' || (resolved.language === 'und' && !isKnownNonEnglishArticle(article));
  }
  if (languagePriority === 'spanish') return resolved.language === 'es';
  if (languagePriority === 'french') return resolved.language === 'fr';
  if (languagePriority === 'nonEnglish') return isKnownNonEnglishArticle(article);
  return true;
};

const articleAllowedByRegionPriority = (
  article: Article,
  topicValue: string,
  regionPriority: GlobalFeedRegionPriority,
) => {
  const effective = effectiveRegionPriority(topicValue, regionPriority);
  return effective === 'default' || articleMatchesRegionPriority(article, effective);
};

const scoreArticlePriority = (
  article: Article,
  languagePriority: GlobalFeedLanguagePriority,
  regionPriority: GlobalFeedRegionPriority,
) => {
  const { language } = resolveArticleLanguage(article);
  const knownNonEnglish = isKnownNonEnglishArticle(article);
  let score = 0;

  if (languagePriority === 'english') score += knownNonEnglish ? -28 : 30;
  if (languagePriority === 'spanish') score += language === 'es' ? 24 : knownNonEnglish ? 2 : 0;
  if (languagePriority === 'french') score += language === 'fr' ? 24 : knownNonEnglish ? 2 : 0;
  if (languagePriority === 'nonEnglish') score += knownNonEnglish ? 20 : -8;
  if (articleMatchesRegionPriority(article, regionPriority)) score += regionPriority === 'default' ? 0 : 16;
  return score;
};

const articleMatchesLanguageSelection = (article: Article, languages: string[]) => {
  if (!languages.length) return true;
  const { language } = resolveArticleLanguage(article);
  if (languages.includes(language)) return true;
  if (languages.includes('en') && (language === 'und' || !language) && !isKnownNonEnglishArticle(article)) return true;
  return languages.includes('other') && !['en', 'es', 'fr', 'ar'].includes(language);
};

const articleMatchesRegionSelection = (article: Article, regions: string[]) => {
  if (!regions.length || regions.includes('global')) return true;
  return regions.some((region) => articleMatchesRegionPriority(article, region as GlobalFeedRegionPriority));
};

const applyArticleTranslation = (article: Article, translation?: ArticleTranslationResult): Article => {
  if (!translation || translation.error || (!translation.title && !translation.contentSnippet)) return article;
  if (translation.targetLanguage && translation.targetLanguage !== 'en') return article;
  return {
    ...article,
    title: translation.title || article.title,
    contentSnippet: translation.contentSnippet || article.contentSnippet,
    originalTitle: article.originalTitle || article.title,
    originalContentSnippet: article.originalContentSnippet || article.contentSnippet,
    translatedFrom: translation.sourceLanguage,
    translationProvider: translation.provider,
    translation,
  };
};

const scoreArticleForQuery = (article: Article, query: string) => scoreTextForSearch({
  query,
  title: article.title,
  body: `${article.contentSnippet} ${article.tags?.join(' ') || ''} ${article.owner || ''}`,
  source: article.source,
  url: article.link || article.url,
  provider: article.provider,
  publishedAt: article.pubDate,
});

const articleMatchesFilters = (
  article: Article,
  biasFilter: GlobalFeedBiasFilter,
  qualityFilter: GlobalFeedQualityFilter,
  sourceFilter: GlobalFeedSourceFilter,
) => {
  const bias = coverageBucket(article.biasRating);
  if (biasFilter !== 'all' && bias !== biasFilter) return false;
  if (qualityFilter === 'profiled' && (!article.biasRating || article.biasRating === 'unknown')) return false;
  if (qualityFilter === 'high' && !['very-high', 'high'].includes(article.factualityRating || '')) return false;
  if (qualityFilter === 'mixed' && article.factualityRating !== 'mixed') return false;
  if (qualityFilter === 'unknown' && article.factualityRating !== 'unknown') return false;
  if (sourceFilter === 'configured' && article.provider === 'web-discovery') return false;
  if (sourceFilter === 'web-discovery' && article.provider !== 'web-discovery') return false;
  return true;
};

const bucketConfig: Record<CoverageBucket, { label: string; color: string; text: string; border: string; glow: string }> = {
  left: { label: 'Left', color: '#2f8cff', text: 'text-sky-200', border: 'border-sky-400/25', glow: '' },
  center: { label: 'Center', color: '#14d6d6', text: 'text-cyan-200', border: 'border-cyan-300/25', glow: '' },
  right: { label: 'Right', color: '#8d5cff', text: 'text-violet-200', border: 'border-violet-400/25', glow: '' },
  unknown: { label: 'Unrated', color: '#7c8da6', text: 'text-slate-300', border: 'border-slate-500/25', glow: '' },
};

const pct = (value: number, total: number) => `${Math.round((value / Math.max(1, total)) * 100)}%`;

const cardTopicCache = new WeakMap<Article, Article>();
const withCanonicalCardTopics = (article: Article) => {
  const previous = cardTopicCache.get(article);
  if (previous) return previous;
  const enriched = enrichArticleForCoverage(article);
  // A retained envelope classified from the article's own original text stays
  // authoritative, even when that original excerpt is empty: the card must not add
  // topics from a different display excerpt. Otherwise an empty original (e.g. no
  // translation) means there is none, so classify the shown text (8d5877a1).
  const ownText = { title: enriched.originalTitle ?? enriched.title, snippet: enriched.originalContentSnippet ?? enriched.contentSnippet };
  const shownText = { title: enriched.originalTitle || enriched.title, snippet: enriched.originalContentSnippet || enriched.contentSnippet };
  const retainedFromOwnText = isCurrentArticleTopicResult(enriched.articleTopics)
    && normalizeArticleTopicResult(enriched.articleTopics, ownText) === enriched.articleTopics;
  const result = {
    ...enriched,
    articleTopics: normalizeArticleTopicResult(enriched.articleTopics, retainedFromOwnText ? ownText : shownText),
  };
  cardTopicCache.set(article, result);
  return result;
};

const articlePublisherName = (article: Article) => getArticlePublisherDisplayName(article);

/** The text under a photo: the space above it, a two-line title, the gap and three lines (src/index.css); newsMedia.css has the sum too. */
const TEXT_UNDER_A_PHOTO = 13 + 2 * 23 + 6 + 3 * 19.5;

/** A card's copy has a fixed budget: two title lines plus the caption's lines. A longer title takes lines from the
 * caption, so every card in a row keeps one height and no text is cut. */
function fitCaptionLinesToTitle(caption: HTMLElement) {
  const title = caption.parentElement?.querySelector('h3');
  if (!title) return;
  const captionStyle = getComputedStyle(caption), titleStyle = getComputedStyle(title);
  const maxLines = Number.parseFloat(captionStyle.getPropertyValue('--caption-max-lines')) || 4;
  const captionLine = Number.parseFloat(captionStyle.lineHeight) || 18.6;
  const titleLine = Number.parseFloat(titleStyle.lineHeight) || 23.4;
  const copy = caption.parentElement!, photoless = copy.closest('.global-article-card')?.getAttribute('data-visual') === 'static';
  let budget = maxLines * captionLine + 2 * titleLine;
  if (photoless) {
    // A story without a photo has the space of a photo and of the text under it in the cards beside it (16:9, then a
    // two-line title and three lines). The size comes from the width, so it does not follow its own text.
    const style = getComputedStyle(copy), padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
    const others = [...copy.children].reduce((sum, child) => child === title || child === caption ? sum : sum + child.getBoundingClientRect().height + (Number.parseFloat(style.rowGap) || 0), 0);
    budget = copy.clientWidth * 9 / 16 + TEXT_UNDER_A_PHOTO - padding - (Number.parseFloat(style.rowGap) || 0) - others;
  }
  const lines = Math.max(0, Math.min(maxLines, Math.floor((budget - title.getBoundingClientRect().height + 1) / captionLine)));
  if (caption.style.getPropertyValue('--caption-lines') !== String(lines)) caption.style.setProperty('--caption-lines', String(lines));
}

const ArticleCard = React.memo(function ArticleCard({
  article,
  saved = false,
  priority = false,
  onOpen,
  onCoverage,
  onSave,
  onAsk,
}: {
  article: Article;
  saved?: boolean;
  priority?: boolean;
  /** Opens this article. */
  onOpen: (article: Article) => void;
  /** Opens every report on the same story, side by side. */
  onCoverage?: (article: Article) => void;
  onSave?: (article: Article) => void | Promise<void>;
  onAsk?: (article: Article) => void;
}) {
  const pushNotification = useNotificationStore((state) => state.pushNotification);
  const [imageFailed, setImageFailed] = useState(false);
  const [displayImage, setDisplayImage] = useState(article.image || '');
  const [imageReady, setImageReady] = useState(false);
  const [imageRetry, setImageRetry] = useState(0);
  const [imagePresentation, setImagePresentation] = useState<'cover' | 'contain'>('cover');
  const [imagePosition, setImagePosition] = useState('50% 50%');
  const mediaRef=useRef<HTMLDivElement>(null);
  const [recoveryAttempted,setRecoveryAttempted]=useState(false);
  const recoveredImage=useVisibleNewsMedia(mediaRef,article.canonicalArticleId||article.id,(!article.image||imageFailed)&&!recoveryAttempted,article.canonicalRevisionId);
  useEffect(()=>{
    if(imageReady)return;
    return subscribeNewsMediaResume(()=>{
      const box=mediaRef.current?.getBoundingClientRect();if(!box||box.bottom<0||box.top>windowOf(mediaRef.current).innerHeight)return;
      setImageFailed(false);setRecoveryAttempted(false);setDisplayImage(article.image||'');setImageRetry(value=>value+1);
    });
  },[article.image,imageReady]);
  useEffect(()=>{if(recoveredImage){setRecoveryAttempted(true);setDisplayImage('/api/connectors/research/image?url='+encodeURIComponent(recoveredImage));setImageFailed(false);}},[recoveredImage]);
  const bucket = coverageBucket(article.biasRating);
  const publisherName = useMemo(() => articlePublisherName(article), [article]);
  const tags = useMemo(() => articleTopicDisplayAssignments(article.articleTopics)
    .map((topic) => ({ ...topic, tag: formatArticleTopicTag(topic.slug) })), [article.articleTopics]);
  const caption = useMemo(() => cleanArticleCaption({ title: article.title, snippet: article.contentSnippet, publisher: publisherName }), [article.contentSnippet, article.title, publisherName]);
  const captionRef = useRef<HTMLParagraphElement>(null);
  // A skipped card has no reliable geometry yet. Never paint the unmeasured
  // paragraph, or stale copy when an article gets a new caption.
  const [fit, setFit] = useState<{ input: string; text: string; clamped: boolean } | null>(null);
  const displayCaption = fit?.input === caption ? fit.text : '';
  const captionClamped = fit?.input === caption && fit.clamped;
  // The copy button shows a tick for a moment, so the press is answered where it was made.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const shouldRenderImage = !imageFailed && Boolean(displayImage);
  const publicationTime = useMemo(() => {
    const date = new Date(article.pubDate || '');
    return Number.isFinite(date.getTime())
      ? `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(date.getFullYear() !== new Date().getFullYear() ? {year:'numeric' as const} : {}) })} · ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
      : 'Date unavailable';
  }, [article.pubDate]);
  const sourceRatings = articleSourceRatingsFromStored({
    biasRating: article.biasRating,
    factualityRating: article.factualityRating,
    sourceRatingBasis: article.sourceRatingBasis,
    sourceRatingStatus: article.sourceRatingStatus,
    sourceRatingConfidence: article.sourceRatingConfidence,
    owner: article.owner,
    ownership: article.ownership,
    country: article.sourceProfile?.country,
  });

  useEffect(() => {
    setImageFailed(false);
    setRecoveryAttempted(false);
    setDisplayImage(article.image || '');
    setImageReady(false);
    setImagePresentation('cover');
    setImagePosition('50% 50%');
  }, [article.image]);

  useLayoutEffect(() => {
    const element = captionRef.current;
    if (!element) return undefined;
    let cancelled = false;
    const fittedBoxes = new Map<string, { text: string; clamped: boolean }>();
    const apply = (fitted: { text: string; clamped: boolean }) => {
      setFit(current => current?.input === caption && current.text === fitted.text && current.clamped === fitted.clamped
        ? current : { input: caption, ...fitted });
    };
    const measure = () => {
      if (cancelled || !element.isConnected) return;
      // Reading geometry would otherwise force layout for auto-skipped cards.
      if (element.checkVisibility && !element.checkVisibility({ contentVisibilityAuto: true })) return;
      if (!element.clientWidth) return;
      fitCaptionLinesToTitle(element);
      const signature = captionBoxSignature(element);
      const previous = fittedBoxes.get(signature);
      if (previous) { apply(previous); return; }
      const metrics = readCaptionBoxMetrics(element, caption);
      if (!metrics) {
        const whole = wholeSentences(caption);
        apply({ text: whole, clamped: whole !== caption });
        return;
      }
      const checker = createCaptionFitChecker(metrics);
      try {
        const fitted = clampTextToCompleteSentences(caption, checker.fits);
        if (fittedBoxes.size >= 8) fittedBoxes.delete(fittedBoxes.keys().next().value!);
        fittedBoxes.set(signature, fitted);
        apply(fitted);
      } finally {
        checker.disconnect();
      }
    };
    measure();
    const schedule = () => captionFitScheduler.schedule(measure);
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    if (element.parentElement) observer.observe(element.parentElement);
    const card = element.closest('.global-article-card');
    card?.addEventListener('contentvisibilityautostatechange', schedule);
    if (card && card !== element.parentElement) observer.observe(card);
    const fontsChanged = () => { if (!cancelled) { fittedBoxes.clear(); schedule(); } };
    document.fonts?.addEventListener('loadingdone', fontsChanged);
    if (document.fonts?.status === 'loading') void document.fonts.ready.then(fontsChanged);
    return () => {
      cancelled = true;
      observer.disconnect();
      card?.removeEventListener('contentvisibilityautostatechange', schedule);
      captionFitScheduler.cancel(measure);
      document.fonts?.removeEventListener('loadingdone', fontsChanged);
      fittedBoxes.clear();
    };
  }, [caption]);

  // Native actions below own keyboard activation. A container keydown handler
  // would also receive Enter from its nested Open button and launch twice.
  return (
    <article
      onClick={() => onOpen(article)}
      draggable={Boolean(onAsk)}
      onDragStart={event => { if (onAsk) { event.dataTransfer.setData('application/x-gods-eye-feed-article', article.id); event.dataTransfer.effectAllowed = 'copy'; } }}
      onMouseEnter={() => prefetchReaderBundle(article)}
      onMouseLeave={() => cancelReaderPrefetch(article)}
      onFocus={() => prefetchReaderBundle(article)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) cancelReaderPrefetch(article);
      }}
      className="global-article-card group"
      data-priority={priority ? 'true' : undefined}
      data-visual={shouldRenderImage ? 'image' : 'static'}
      style={shouldRenderImage ? undefined : { '--title-size': `${textCardTitleSize(article.title.length, Boolean(caption))}cqi` } as React.CSSProperties}
    >
      <div ref={mediaRef} className="global-article-visual relative overflow-hidden">
        {shouldRenderImage ? (
          <ViewportImage
            key={imageRetry}
            src={displayImage}
            alt={article.title}
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={priority ? 'high' : 'low'}
            className={`global-article-image relative z-[1] h-full w-full ${imagePresentation === 'contain' ? 'object-contain p-4' : 'object-cover'}`}
            style={{ objectPosition: imagePosition }}
            referrerPolicy="no-referrer"
            onLoad={(event) => {
              setImageReady(true);
              const image = event.currentTarget;
              if (isPlaceholderSizedImage(image.naturalWidth, image.naturalHeight)) {
                setImageReady(false);
                setImageFailed(true);
                return;
              }
              const ratio = image.naturalWidth / Math.max(1, image.naturalHeight);
              if (ratio > 3.1 || image.naturalWidth < 240 || image.naturalHeight < 120) {
                setImagePresentation('contain');
                setImagePosition('50% 50%');
              } else {
                setImagePresentation('cover');
                setImagePosition(ratio < 0.9 ? '50% 24%' : '50% 42%');
              }
            }}
            onError={() => {setImageReady(false);setImageFailed(true);}}
            onLoadTimeout={() => {setImageReady(false);setImageFailed(true);}}
          />
        ) : null}
        <WaitButton
          onPress={(event) => { event.stopPropagation(); return onSave?.(article); }}
          icon={<Bookmark className="h-4 w-4" fill={saved ? 'currentColor' : 'none'} />}
          className="global-card-save" data-saved={saved || undefined}
          title={saved
            ? 'Remove from your saved articles'
            : article.canonicalProjectionStatus === 'projected'
                ? 'In Unified Memory'
                : article.canonicalProjectionId
                  ? 'Review and add this article to Unified Memory'
                : 'Add this article to Unified Memory'}
        />
      </div>

      <div className="global-article-body">
        <div className="global-article-copy">
          <h3 className="shrink-0 text-(--ge-ink) transition-colors " aria-label={article.title}>
            <button type="button" className="text-left" aria-label={`Read: ${article.title}`} onClick={event=>{event.stopPropagation();onOpen(article);}}>{article.title}</button>
          </h3>
          <p
            ref={captionRef}
            className="global-article-caption text-(--ge-ink-3)"
            title={captionClamped ? caption : undefined}
            data-clamped={captionClamped ? 'complete-sentences' : 'fit'}
            aria-hidden={displayCaption ? undefined : true}
          >
            {displayCaption}
          </p>
          {(article.translatedFrom || article.originalTitle && article.originalTitle !== article.title) && (
            <p className="shrink-0 text-[11px] leading-relaxed text-(--ge-ink-3)">
              {article.translatedFrom ? `Translated from ${languageWord(article.translatedFrom)}. ` : ''}{article.originalTitle && article.originalTitle !== article.title ? `Original: ${article.originalTitle}` : ''}
            </p>
          )}
        </div>

        <div className="global-article-footer">
          {/* Two rows at every card width (owner, 23 Dec 2026, on the words "View coverage" under the date: "this part kind
              of pisses me off"). First what it is about and when; then who reports it, and one button for the story's coverage. */}
          <div className="global-article-meta-row">
            <div className="global-article-tags" aria-label={tags.length ? 'Article topics' : undefined}>
              {tags.map((topic) => <span key={topic.id} className="global-article-tag" title={topic.label}><span>{topic.tag}</span></span>)}
            </div>
            <div className="global-article-side">
            <time dateTime={article.pubDate || undefined}>{publicationTime}</time>
            <div className="global-article-actions">
              {onAsk && <button type="button" onClick={event => { event.stopPropagation(); onAsk(article); }} className="rounded-lg p-1.5 hover:bg-white/[0.06] hover:text-(--ge-accent)" title="Ask Feed about this story, or drag the card into the pane" aria-label={`Ask Feed about ${article.title}`}><Sparkles className="h-4 w-4" /></button>}
              <button
                type="button"
                onClick={async (event) => {
                  event.stopPropagation();
                  try {
                    const url=article.link || article.url;
                    if(!url || !navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
                    await navigator.clipboard.writeText(url);
                    setCopied(true);
                    pushNotification({
                      featureId: 'global-feed', passing: true,
                      level: 'success',
                      title: 'Link copied',
                      message: 'Article URL copied to clipboard.',
                    });
                  } catch {
                    pushNotification({
                      featureId: 'global-feed', passing: true,
                      level: 'warning',
                      title: 'Copy failed',
                      message: 'Clipboard access was denied or unavailable.',
                    });
                  }
                }}
                className="rounded-lg p-1.5 hover:bg-white/[0.06] hover:text-(--ge-accent)"
                title={copied ? 'Copied' : 'Copy link'}
                aria-label="Copy article link"
              >
                {copied ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
              </button>
              <span onClick={(event) => event.stopPropagation()}><React.Suspense fallback={null}><AddToInvestigation iconOnly className="rounded-lg p-1.5 hover:bg-white/[0.06] hover:text-(--ge-accent)" items={() => articleInvestigationItems([article])} /></React.Suspense></span>
            </div>
            </div>
          </div>
          <div className="global-article-byline-row">
            <div className="global-article-origin">
              <div className="global-article-source">
                <PublisherMark article={article} missing="none"/><span className="global-article-publisher-badge" title={publisherName} aria-label={`Publisher: ${publisherName}`}>{/^(?:the )?new york times$/i.test(publisherName.trim()) ? "NYT" : publisherName}</span>
                <span className="global-article-rating">
                  {/* A publisher with no rating at all says so once. */}
                  {biasWords(article.biasRating) && <span className="global-article-bias" title={sourceRatingTitle('bias', sourceRatings)} aria-label={`Source bias: ${biasWords(article.biasRating)}`}>{biasWords(article.biasRating)}</span>}
                  {(factualityWords(article.factualityRating) || !biasWords(article.biasRating)) && <span className="global-article-factuality" data-rating={article.factualityRating || 'unknown'} title={sourceRatingTitle('factuality', sourceRatings)}>{factualityWords(article.factualityRating) || 'Unrated'}</span>}
                </span>
              </div>
            </div>
            {onCoverage && <CoverageButton article={article} onCoverage={onCoverage} />}
          </div>
        </div>
      </div>
    </article>
  );
});

function ArticleGrid({
  articles,
  readFilter,
  saved,
  onOpen,
  onCoverage,
  onSave,
  onAsk,
  visibleCount,
  dayWindow,
  later,
  checkedAt,
}: {
  /** The stories added below as the reader went on, one list for each addition; `articles` holds every story. */
  later?: readonly Article[][];
  /** When the sources were last read for this list. */
  checkedAt?: string;
  dayWindow?: { days: DayWindow; onChange: (days: DayWindow) => void; hidden: number; disabledReason?: string; asOf?: { value?: string; onChange(day: string | undefined): void } };
  readFilter?: { on: boolean; hidden: number };
  articles: Article[];
  saved?: boolean;
  onOpen: (article: Article) => void;
  onCoverage?: (article: Article) => void;
  onSave?: (article: Article) => void | Promise<void>;
  onAsk?: (article: Article) => void;
  visibleCount?: number;
}) {
  const [selecting,setSelecting]=useState(false),[selected,setSelected]=useState<Record<string,boolean>>({}),[sending,setSending]=useState<Article[]|null>(null);
  const chosen=articles.filter(article=>selected[article.id]);
  const stopSelecting=()=>{setSelecting(false);setSelected({});};
  const laterCount = later?.reduce((count, batch) => count + batch.length, 0) || 0;
  const visibleArticles = useMemo(
    () => (visibleCount ? articles.slice(0, visibleCount) : laterCount ? articles.slice(0, articles.length - laterCount) : articles).map(withCanonicalCardTopics),
    [articles, visibleCount, laterCount]
  );
  // F-194: news across days. Headers only when the list is in date order; a ranked list keeps its
  // order and gets a summary of the days it covers instead.
  const dayGroups = useMemo(() => groupByDay(visibleArticles, article => article.pubDate), [visibleArticles]);
  const span = useMemo(() => daySpan(visibleArticles, article => article.pubDate), [visibleArticles]);
  const headed = Boolean(dayGroups && dayGroups.length > 1);
  const spanSummary = !headed && span.days.length > 1 ? `From ${span.days.length} days: ${span.days.slice(0, 4).map(key => `${dayLabel(key)} (${span.count(key)})`).join(' · ')}${span.days.length > 4 ? ` · ${span.days.length - 4} more ${span.days.length === 5 ? 'day' : 'days'}` : ''}${span.undated ? ` · ${span.undated} undated` : ''}` : '';

  return (
    <section aria-label="Feed articles" className="feed-articles" data-selecting={selecting || undefined}><div className="feed-selection-controls">{selecting ? <>
      <span><strong className="feed-day-lead">{chosen.length ? `${chosen.length} selected` : 'Choose articles'}</strong></span>
      <button className="feed-quiet-button" type="button" aria-label="Cancel selection" onClick={stopSelecting}>Cancel</button>
      <button type="button" className="ge-btn ge-btn-primary ge-btn-small" disabled={!chosen.length || chosen.length > 60} onClick={() => setSending(chosen)}>Send selected{chosen.length > 60 ? ' · choose up to 60' : ''}</button>
    </> : <>
      <span>{dayWindow?.asOf?.value ? <><strong className="feed-day-lead">{articles.length} saved {articles.length === 1 ? 'article' : 'articles'}</strong> published by {asOfWords(dayWindow.asOf.value)}</>
        : headed ? <><strong className="feed-day-lead">{dayGroups![0].label}</strong> {dayGroups![0].items.length} {dayGroups![0].items.length === 1 ? 'article' : 'articles'}</>
        : <><strong className="feed-day-lead">{articles.length} {articles.length === 1 ? 'article' : 'articles'}</strong>{dayWindow && !dayWindow.disabledReason && dayWindow.days !== null && dayWindow.hidden ? ` ${dayWindow.hidden} older not shown` : ''}</>}{readFilter?.on ? ` · ${readFilter.hidden} read hidden` : ''}</span>
      {checkedAt && <FeedChecked at={checkedAt} />}
      {spanSummary && <span className="feed-day-span" title={spanSummary}>From {span.days.length} days</span>}
      <span className="feed-row-actions">
        {dayWindow && <FeedDates days={dayWindow.days} onDays={dayWindow.onChange} disabledReason={dayWindow.asOf?.value ? undefined : dayWindow.disabledReason} asOf={dayWindow.asOf?.value} onAsOf={dayWindow.asOf?.onChange} />}
        <button className="feed-quiet-button" type="button" aria-label="Select articles" title="Choose several articles to send to another tool" onClick={() => { setSelecting(true); setSelected({}); }}>Select</button>
      </span></>}</div>{(() => {
      // One grid per day when the list is in date order (a heading must not take a card-height grid row).
      const renderCard = (article: Article, index: number) => (
        <div className="global-feed-card-slot" key={article.id || article.link || article.title}>{selecting&&<label className="feed-card-select"><input type="checkbox" aria-label={`Select article: ${article.title}`} checked={Boolean(selected[article.id])} onChange={()=>setSelected(current=>({...current,[article.id]:!current[article.id]}))}/><span aria-hidden="true"><Check size={15} strokeWidth={2.6} /></span></label>}<ArticleCard
          key={article.id || article.link || article.title}
          article={article}
          saved={saved}
          priority={index < HIGH_FIDELITY_IMAGE_LIMIT}
          onOpen={onOpen}
          onCoverage={onCoverage}
          onSave={onSave}
          onAsk={onAsk}
        /></div>
      );
      const gridClass = "global-feed-card-window grid";
      const grid = (items: readonly Article[], start: number) => <div className={gridClass}>{items.map((article, index) => renderCard(article, start + index))}</div>;
      // Each addition names its days and how many stories it brings; in date order, every day keeps its own line.
      let laterStart = visibleArticles.length;
      const additions = (later || []).filter(batch => batch.length).map((batch, index) => {
        const items = batch.map(withCanonicalCardTopics), start = laterStart, days = groupByDay(items, article => article.pubDate);
        laterStart += items.length;
        let from = start;
        const groups = days || [{ key: 'mixed', label: batchDays(items), items }];
        return <section key={`later-${index}-${feedArticleKey(items[0])}`} className="feed-batch" aria-label={`${items.length} more ${items.length === 1 ? 'story' : 'stories'}`}>{groups.map(group => { const at = from; from += group.items.length; return <section key={group.key || 'undated'} className="feed-day-group"><h3 className="feed-day-heading"><span>{group.label}</span><small>{group.items.length} more {group.items.length === 1 ? 'story' : 'stories'}</small></h3>{grid(group.items, at)}</section>; })}</section>;
      });
      if (!headed) return <>{grid(visibleArticles, 0)}{additions}</>;
      // The first day's name and count sit in the controls row above, so its grid starts at once (owner, 14 Dec 2026:
      // "33 articles · 3 older not shown" over "Today · 26 articles" was an unnecessary extra row). Later days keep
      // their headings; the line at the end of the list names the articles the Published window leaves out.
      let offset = 0;
      return <>{dayGroups!.map((group, groupIndex) => { const start = offset; offset += group.items.length; return <section key={group.key || 'undated'} className="feed-day-group" aria-label={`${group.label}, ${group.items.length} ${group.items.length === 1 ? 'article' : 'articles'}`}>{groupIndex > 0 && <h3 className="feed-day-heading"><span>{group.label}</span><small>{group.items.length} {group.items.length === 1 ? 'article' : 'articles'}</small></h3>}{grid(group.items, start)}</section>; })}{additions}</>;
    })()}{sending&&<React.Suspense fallback={null}><NewsSendDialog articles={sending} onClose={()=>setSending(null)}/></React.Suspense>}</section>
  );
}

const toggleStringValue = (values: string[], value: string) => (
  values.includes(value) ? values.filter((item) => item !== value) : [...values, value]
);

const normalizeFeedRuleKey = (value: unknown) =>
  String(value || '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const readFeedRules = (): GlobalFeedFeedRules => {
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

const articleSourceKeys = (article: Article) => new Set([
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

const articleMatchesKeywordRules = (article: Article, rules: GlobalFeedFeedRules) => {
  const text = articleTextForRules(article);
  const required = rules.requiredKeywords.map((keyword) => keyword.trim().toLowerCase()).filter(Boolean);
  const blocked = rules.blockedKeywords.map((keyword) => keyword.trim().toLowerCase()).filter(Boolean);
  if (blocked.some((keyword) => text.includes(keyword))) return false;
  if (required.length && !required.some((keyword) => text.includes(keyword))) return false;
  return true;
};

const articleMatchesSourceRules = (article: Article, rules: GlobalFeedFeedRules) => {
  if (sourceRuleMatchesArticle(article, rules.blockedSourceIds)) return false;
  if (rules.allowedSourceIds.length && !sourceRuleMatchesArticle(article, rules.allowedSourceIds)) return false;
  return true;
};

const scoreArticleFeedRules = (article: Article, rules: GlobalFeedFeedRules) => {
  let score = 0;
  if (sourceRuleMatchesArticle(article, rules.boostedSourceIds)) score += 36;
  const text = articleTextForRules(article);
  rules.requiredKeywords.forEach((keyword) => {
    if (keyword && text.includes(keyword.toLowerCase())) score += 22;
  });
  return score;
};

const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
/** "Europe · Lithuanian": where a source is and what it writes in, in words. */
const languageWord = (code: string) => { try { return languageNames.of(code) || code.toUpperCase(); } catch { return code.toUpperCase(); } };
const sourceOrigin = (source: Pick<GlobalFeedSourceRegistryItem, 'transport' | 'region' | 'language'>) => {
  const region = REGION_PRIORITY_OPTIONS.find((item) => item.value === source.region)?.label || source.region;
  let language = source.language;
  try { language = (language && languageNames.of(language)) || language; } catch { /* not a language code: shown as it is */ }
  return [region, language, source.transport === 'publisher-index' ? 'website only, no feed' : ''].filter(Boolean).join(' · ');
};
const sourceRegistryKey = (source: Pick<GlobalFeedSourceRegistryItem, 'id' | 'name'>) => source.id || normalizeFeedRuleKey(source.name);

const sourceRegistryMatchesArticleSource = (source: GlobalFeedSourceRegistryItem, article: Article) => {
  const keys = articleSourceKeys(article);
  return keys.has(source.id) || keys.has(normalizeFeedRuleKey(source.id)) || keys.has(source.name) || keys.has(normalizeFeedRuleKey(source.name));
};

const sourceAllowedByCurrentMode = (source: GlobalFeedSourceRegistryItem, region: GlobalFeedRegionPriority, language: GlobalFeedLanguagePriority) => {
  if (region !== 'default' && region !== 'global' && source.region && source.region !== region) return false;
  if (language === 'english' && source.language && source.language !== 'en') return false;
  if (language === 'spanish' && source.language && source.language !== 'es') return false;
  if (language === 'french' && source.language && source.language !== 'fr') return false;
  if (language === 'nonEnglish' && source.language === 'en') return false;
  return true;
};

export function GlobalNewsFeed({
  surface = 'news',
  onSurfaceChange = () => undefined,
  initialTopic,
  initialView = 'for-you',
  initialMarketContext,selectedEvidence,
  initialReviewStatus,
  initialReviewFocus,
  initialPlace,
  initialWatchFocus,
  initialCoverage,
}: {
  /** Where the operator was in this window; an explicit launch leaves it out. */
  initialPlace?: FeedPlace | null;
  /** A video another feature opened (World Map's Geo Feed): Watch opens with it playing first. */
  initialWatchFocus?: VideoItem;
  /** The alert whose story Coverage Lens opens with; `at` makes a second press a new request. */
  initialCoverage?: CoverageLaunch;
  surface?: GlobalFeedSurface;
  onSurfaceChange?: (surface: GlobalFeedSurface) => void;
  initialTopic?: string;
  initialView?: GlobalFeedViewMode;
  /** Memory review opens on this status (an attention item's 'See the error' opens the failed articles). */
  initialReviewStatus?: CanonicalNewsProjectionStatus;
  /** The decision an alert or the attention list named; `at` makes a second press a new request. */
  initialReviewFocus?: { focus: string | null; at: number };
  selectedEvidence?:InvestigationContext;
  initialMarketContext?:import('../../../shared/investigationContext').InvestigationMarketContext;
}) {
  const ownerWindow = useOwnerWindow();
  const currentTopic = useNewsStore((state) => state.currentTopic);
  const { set: topicSet } = useFeedTopics();
  useEffect(() => { void loadFeedTopics(); }, []);
  const configuredTopicIds = useMemo(() => configuredFeedTopicIds(topicSet), [topicSet]);
  const isConfiguredFeedTopic = useCallback((value: string) => configuredTopicIds.has(value.trim().toUpperCase()), [configuredTopicIds]);
  const setGlobalNews = useNewsStore((state) => state.setGlobalNews);
  const setGlobalFeedPage = useNewsStore((state) => state.setGlobalFeedPage);
  const updateArticleCanonical = useNewsStore((state) => state.updateArticleCanonical);
  const investigationLens=useInvestigationLens();
  const scopedNews=useInvestigationNews(investigationLens);
  const updateArticlesCanonical = useNewsStore((state) => state.updateArticlesCanonical);
  const cachedArticlesByTopic = useNewsStore(useShallow((state) => state.globalNews));
  const allCachedTopicArticles = useMemo(() => Object.values(cachedArticlesByTopic), [cachedArticlesByTopic]);
  const place = useRef(initialPlace ?? null);
  const launched = useRef<string | null>(null);
  // The topic Live Feed shows. For You opens on all topics, as choosing its tab does, and Live Feed returns to this one.
  const [liveTopic] = useState(() => {
    const chosen = surface === 'sports' ? 'SPORTS' : initialTopic || place.current?.topic || currentTopic;
    return isConfiguredFeedTopic(chosen) ? chosen : topicSet.topics[0]?.id || 'WORLD';
  });
  const [topic, setTopic] = useState(() => initialView === 'for-you' && !place.current && !initialTopic && surface !== 'sports' ? 'ALL' : liveTopic);
  const [nicheId, setNicheId] = useState<string | null>(null);
  const [topicMenuOpen, setTopicMenuOpen] = useState(false);
  // Alerts (7 Dec 2026) is its own window; the bell beside Edit topics opens it and shows the unread count.
  const alertCounts = useAlertCounts();
  const activeTopic = topicSet.topics.find((item) => item.id === topic);
  const activeNiche = activeTopic?.niches.find((item) => item.id === nicheId) || null;
  const activeNicheId = activeNiche?.id || null;
  // A removed topic gives way to the first one; a niche belongs to one topic and clears when the topic changes.
  useEffect(() => { if (!configuredTopicIds.has(topic)) setTopic(topicSet.topics[0]?.id || 'ALL'); }, [configuredTopicIds, topic, topicSet]);
  useEffect(() => { setNicheId(null); }, [topic]);
  /** Watch, Live Now and the desk tabs understand the built-in categories; a custom topic uses the sources it reads. */
  const topicCategory = activeTopic ? feedCategoryForTopic(activeTopic) : topic;
  const feedItems = useMemo(() => [{ value: 'ALL', label: 'All', title: 'All' }, ...topicSet.topics.map((item) => ({ value: item.id, label: item.label, title: item.label }))], [topicSet]);
  /** Radio: the station playing stays chosen across views; the list follows the topic (a niche adds its own matches). */
  // The app's one radio station (radioPlayback.ts): it keeps playing after Global Feed closes, shown in the window dock.
  const radio = useRadioPlayback();
  useEffect(() => registerFeedHost(), []);
  // Kept while the app runs, so Radio's search is still there after a visit to another feature (F-442).
  const [radioSearchInput, setRadioSearchInput] = useState(() => keptRadioSearch.typed);
  const [radioSearch, setRadioSearch] = useState(() => keptRadioSearch.searched);
  useEffect(() => { keptRadioSearch.typed = radioSearchInput; keptRadioSearch.searched = radioSearch; }, [radioSearchInput, radioSearch]);
  // Choosing another topic or niche shows its stations again.
  useEffect(() => { setRadioSearch(''); setRadioSearchInput(''); }, [topic, nicheId]);
  const radioQueryFor = useCallback((id: string): RadioQuery => {
    const chosen = topicSet.topics.find((item) => item.id === id);
    return chosen
      ? chosen.base === 'NONE' ? { text: chosen.label } : { tag: RADIO_TAG_FOR_BASE[chosen.base] || 'news' }
      : { tag: RADIO_TAG_FOR_BASE[id] || 'news', ...(id === 'US' ? { countryCode: 'US' } : {}) };
  }, [topicSet.topics]);
  const radioQuery = useMemo<RadioQuery>(() => radioQueryFor(topic), [radioQueryFor, topic]);
  const previousLiveView=useRef<{topic:string;page:number}>({topic:liveTopic,page:0});
  const legacyTopicArticles = useNewsStore((state) => state.globalNews[topic] || EMPTY_ARTICLES);
  const [loading, setLoading] = useState(() => !useNewsStore.getState().globalNews[currentTopic]);
  // The search, page, Ask Feed panel and scroll position come back with the tab and topic (owner, 6 Dec 2026: "i dont
  // want to lose what i was viewing in global feed after checking an intel search"). An explicit launch starts fresh.
  const freshLaunch = !place.current;
  const [searchInput, setSearchInput] = useRememberedState('global-feed:search-text', '', isText, freshLaunch);
  // One search across every tab (owner, 24 Nov 2026): Enter shows results from Unified Memory over the current tab.
  const [feedSearch, rememberFeedSearch] = useRememberedState<string | null>('global-feed:search', null, isTextOrNull, freshLaunch);
  // Only a submitted search may reach the public news index or collector.
  // Suggestions, history, related terms and restored windows stay local.
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null);
  const setFeedSearch = useCallback((query: string | null) => {
    setSubmittedQuery(null);
    rememberFeedSearch(query);
  }, [rememberFeedSearch]);
  const submitFeedSearch = (query: string) => {
    setSubmittedQuery(query);
    rememberFeedSearch(query);
  };
  const [feedSearchInput, setFeedSearchInput] = useRememberedState('global-feed:search-input', '', isText, freshLaunch);
  // Emptying the field also closes the results it opened.
  const changeFeedSearch = (value: string) => { setFeedSearchInput(value); if (!value) setFeedSearch(null); };
  // Timeline's videos and Bluesky posts come from Unified Memory through this owner; Timeline itself fetches nothing.
  const [timelineMedia, setTimelineMedia] = useState<{ category: string; videos: RetainedCard[]; posts: RetainedCard[] } | null>(null);
  const [timelineMemoryRevision, setTimelineMemoryRevision] = useState(0);
  const [localSearchQuery, setLocalSearchQuery] = useRememberedState('global-feed:search-query', '', isText, freshLaunch);
  const retainedSearch=useRetainedFeedSearch(localSearchQuery);
  const indexedSearchArticles=retainedSearch.articles;
  const [askFeedOpen, setAskFeedOpen] = useRememberedState('global-feed:ask-open', false, isFlag, freshLaunch);
  const askFeedArrives = useArrives(askFeedOpen);
  const [askFeedVisited, setAskFeedVisited] = useState(false);
  useEffect(() => { if (askFeedOpen) setAskFeedVisited(true); }, [askFeedOpen]);
  const [askFeedExpanded, setAskFeedExpanded] = useState(false);
  const [askFeedResizing, setAskFeedResizing] = useState(false);
  const askFeedPaneRef = useRef<HTMLDivElement | null>(null);
  const [askFeedWidth, setAskFeedWidth] = useState(() => {
    if (typeof window === 'undefined') return 440;
    const stored = Number(window.localStorage.getItem('global-ask-feed-width'));
    return Number.isFinite(stored) && stored >= 300 ? Math.min(stored, 900) : 440;
  });
  const [askFeedSelected, setAskFeedSelected] = useState<Article[]>([]);
  const [stockResearchContext,setStockResearchContext]=useState<StockDeskResearchContext>({symbol:'SPY',watchlist:['AAPL','MSFT','NVDA','TSLA']});
  const [sportsResearchContext,setSportsResearchContext]=useState<import('../contracts/researchSports').SportsDeskContext>({desk:'sports'});
  const [stockResearchDraft,setStockResearchDraft]=useState<{sequence:number;request:MarketResearchRequest;opening?:boolean}|null>(null);
  const reviewStockContext=useCallback((request:MarketResearchRequest,opening=false)=>{setStockResearchDraft({sequence:Date.now(),request,opening});setAskFeedOpen(true);setAskFeedExpanded(false);},[]);
  const [stockResearchSymbol,setStockResearchSymbol]=useState<string>();
  useEffect(()=>{if(initialMarketContext)setStockResearchSymbol(initialMarketContext.symbol);},[initialMarketContext?.symbol]);
  const chooseResearchSymbol=useCallback((symbol:string)=>{setStockResearchSymbol(symbol);setStockResearchContext(context=>({...context,symbol}));},[]);
  const [searchFiltersOpen, setSearchFiltersOpen] = useState(false);
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [sortMode, setSortMode] = useState<GlobalFeedSortMode>('relevance');
  const [biasFilter, setBiasFilter] = useState<GlobalFeedBiasFilter>('all');
  const [qualityFilter, setQualityFilter] = useState<GlobalFeedQualityFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<GlobalFeedSourceFilter>('all');
  const [languagePriority, setLanguagePriority] = useState<GlobalFeedLanguagePriority>('any');
  const [regionPriority, setRegionPriority] = useState<GlobalFeedRegionPriority>('default');
  const [sourceRegistry, setSourceRegistry] = useState<GlobalFeedSourceRegistryItem[]>([]);
  const [feedRules, setFeedRules] = useState<GlobalFeedFeedRules>(readFeedRules);
  const [feedPageState, setFeedPageState] = useRememberedState('global-feed:page', { cacheKey: '', page: 0 }, isFeedPageState, freshLaunch);
  const [autoTranslate, setAutoTranslate] = useState(false);
  const [translationLoading, setTranslationLoading] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [feedRefreshing, setFeedRefreshing] = useState(false);
  const [forYouRefresh, setForYouRefresh] = useState(0);
  const [feedRefreshStatus, setFeedRefreshStatus] = useState('');
  useEffect(() => {
    if (!feedRefreshStatus || feedRefreshing) return;
    const timer = window.setTimeout(() => setFeedRefreshStatus(''), 5000);
    return () => window.clearTimeout(timer);
  }, [feedRefreshStatus, feedRefreshing]);
  const [translations, setTranslations] = useState<Record<string, ArticleTranslationResult>>({});
  // A video chosen in For You or the on-air strip, played when Watch opens (it may sit outside Watch's category).
  const [watchFocus, setWatchFocus] = useState<VideoItem | null>(null), [watchAgain, setWatchAgain] = useState(0);
  const [viewMode, setViewMode] = useState<GlobalFeedViewMode>(() => {
    if (typeof window === 'undefined') return initialView === 'saved' ? 'memory-review' : initialView;
    if (radioViewRequested()) return 'radio';
    return parseCanonicalNewsReviewDeepLink(window.location.search).wantsReview || initialView === 'saved' ? 'memory-review' : (place.current?.view as GlobalFeedViewMode | undefined) || initialView;
  });
  useEffect(() => { writeFeedPlace({ view: viewMode, topic }); }, [viewMode, topic]);
  const [coverageSeed,setCoverageSeed]=useState<Article|null>(null);
  // An alert opened its story here (Alerts, "Open in Coverage Lens"): it stands in front of the section's own stories.
  const [coverageLaunch, setCoverageLaunch] = useState<CoverageLaunch | null>(initialCoverage || null);
  useEffect(() => { if (initialCoverage) { setCoverageSeed(null); setCoverageLaunch(initialCoverage); setViewMode('lens'); } }, [initialCoverage?.at, initialCoverage?.alertId]);
  const leaveCoverageStory = useCallback(() => { setCoverageSeed(null); setCoverageLaunch(null); }, []);
  const [memoryReviewSection, setMemoryReviewSection] = useState<'review' | 'saved'>(initialView === 'saved' ? 'saved' : 'review');
  const [timelineCategory, setTimelineCategory] = useState<GlobalFeedTimelineCategory>('ALL');
  const [timelineHydrating, setTimelineHydrating] = useState(false);
  const [memoryReviewTarget, setMemoryReviewTarget] = useState<{ id: string | null; status: CanonicalNewsProjectionStatus; focus?: string }>(() => {
    if (typeof window === 'undefined') return { id: null, status: 'pending' };
    const parsed = parseCanonicalNewsReviewDeepLink(window.location.search);
    return { id: parsed.id, status: initialReviewStatus && !parsed.wantsReview ? initialReviewStatus : parsed.status, focus: parsed.wantsReview ? undefined : initialReviewFocus?.focus || undefined };
  });
  const [memoryReviewRefreshToken, setMemoryReviewRefreshToken] = useState(0);
  const [memoryReviewIntakeLoading, setMemoryReviewIntakeLoading] = useState(false);
  const [automaticProjectionEnabled, setAutomaticProjectionEnabled] = useState(readCanonicalNewsAutomaticProjectionPreference);
  // The background collector delivers into Memory only when this preference is on (mirrored to the server).
  useEffect(() => { void fetch('/api/news/collector', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deliver: automaticProjectionEnabled }) }).catch(() => undefined); }, [automaticProjectionEnabled]);
  const [automaticProjectionBusy, setAutomaticProjectionBusy] = useState(false);
  const [automaticProjectionFailures, setAutomaticProjectionFailures] = useState<Map<string,{title:string;message:string}>>(new Map());
  const [automaticRetryToken, setAutomaticRetryToken] = useState(0);
  const [automaticProjectionMessage, setAutomaticProjectionMessage] = useState('Waiting for loaded articles.');
  const [routerLayers, setRouterLayers] = useState<Record<string, NewsRouterLayer>>({});
  const [coverageRequest, setCoverageRequest] = useState<CoverageRequest | null>(null);
  const feedRequestController = useRef<AbortController | null>(null);
  const feedRequestStartedAt = useRef(0);
  const timelineRequestController = useRef<AbortController | null>(null);
  const feedScrollRef = useRef<HTMLElement | null>(null);
  const searchStackRef = useRef<HTMLDivElement | null>(null);
  const canonicalAdmissionInflight = useRef(new Map<string, Promise<CanonicalNewsAdmissionResult>>());
  const memoryReviewIntakeController = useRef<AbortController | null>(null);
  const automaticProjectionController = useRef<AbortController | null>(null);
  const automaticReconciliationController = useRef<AbortController | null>(null);
  const [automaticReconciliationComplete, setAutomaticReconciliationComplete] = useState(false);
  const automaticallyDeliveredRevisions = useRef(new Set<string>());
  const automaticallyAttemptedRevisions = useRef(new Set<string>());
  const openWindow = useAppStore((state) => state.openWindow);
  const storedArticles = useAppStore((state) => state.storage.articles || EMPTY_SAVED_ARTICLE_ITEMS);
  const savedArticles = useMemo(
    () => storedArticles
      .map((item) => item.content?.article)
      .filter((article): article is Article => Boolean(article?.title))
      .map(withCanonicalCardTopics),
    [storedArticles]
  );
  // The Saved list also shows the saved articles Unified Memory keeps that this device has no copy of (18 Dec 2026).
  const savedList = useSavedArticles({ read: viewMode === 'memory-review', check: viewMode === 'memory-review' && memoryReviewSection === 'saved' }, savedArticles);
  const requestRegion = effectiveRegionPriority(topic, regionPriority);
  const requestLanguage = languagePriority === 'english'
    ? 'en'
    : languagePriority === 'spanish'
      ? 'es'
      : languagePriority === 'french'
        ? 'fr'
        : languagePriority === 'nonEnglish'
          ? 'nonEnglish'
          : 'any';
  const feedCacheKey = useMemo(
    () => globalFeedCacheKey(topic, requestRegion, requestLanguage, feedRules, topicDefinitionKey(topicSet, topic, activeNicheId)),
    [feedRules, requestLanguage, requestRegion, topic, topicSet, activeNicheId]
  );
  const pageCacheEntry = useNewsStore((state) => state.globalFeedPages[feedCacheKey]);
  // How far down the reader went: the last page in the list. The list holds every page from the first to this one.
  const feedPage = feedPageState.cacheKey === feedCacheKey && pageCacheEntry?.pages[String(feedPageState.page)] ? feedPageState.page : 0;
  // The topic's last list stands in only for the whole topic: a niche waits for its own reply rather than showing
  // another scope's articles under its name (4 Dec 2026, tester: fast niche switches showed all Sports articles).
  const feedPages = useMemo<FeedBatch<Article>[]>(() => {
    const pages = pageCacheEntry?.pages;
    if (!pages?.['0']) return [{ page: 0, articles: activeNicheId ? EMPTY_ARTICLES : legacyTopicArticles }];
    return feedBatches(Array.from({ length: feedPage + 1 }, (_, page) => ({ page, articles: pages[String(page)] || EMPTY_ARTICLES })));
  }, [pageCacheEntry?.pages, feedPage, activeNicheId, legacyTopicArticles]);
  const topicArticles = useMemo(() => feedPages.length === 1 ? feedPages[0].articles : feedPages.flatMap(batch => batch.articles), [feedPages]);
  const currentPageMeta = pageCacheEntry?.pageMeta?.[String(feedPage)];
  const setFeedPage = useCallback((page: number) => {
    setFeedPageState({ cacheKey: feedCacheKey, page: Math.max(0, page) });
    feedScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [feedCacheKey]);
  useRememberedScroll('global-feed:scroll', `${viewMode}:${topic}:${activeNicheId || ''}`, feedScrollRef, !loading);
  useEffect(() => {
    return () => {
      memoryReviewIntakeController.current?.abort();
      memoryReviewIntakeController.current = null;
      automaticProjectionController.current?.abort();
      automaticProjectionController.current = null;
      automaticReconciliationController.current?.abort();
      automaticReconciliationController.current = null;
    };
  }, []);

  useEffect(() => subscribeCanonicalNewsAutomaticProjectionPreference(setAutomaticProjectionEnabled), []);

  useEffect(() => {
    if (automaticProjectionEnabled) return;
    // A preference change in another surface also cancels this surface's job.
    automaticProjectionController.current?.abort();
    automaticProjectionController.current = null;
    setAutomaticProjectionBusy(false);
    setAutomaticProjectionMessage('Automatic delivery is paused. New articles will wait for manual review.');
  }, [automaticProjectionEnabled]);

  const changeAutomaticProjectionPreference = useCallback((enabled: boolean) => {
    if (enabled) {
      automaticallyAttemptedRevisions.current.forEach((key) => {
        if (!automaticallyDeliveredRevisions.current.has(key)) {
          automaticallyAttemptedRevisions.current.delete(key);
        }
      });
      setAutomaticReconciliationComplete(false);
    }
    writeCanonicalNewsAutomaticProjectionPreference(enabled);
    setAutomaticProjectionEnabled(enabled);
    if (!enabled) {
      automaticProjectionController.current?.abort();
      automaticProjectionController.current = null;
      setAutomaticProjectionBusy(false);
      setAutomaticReconciliationComplete(false);
      setAutomaticProjectionMessage('Automatic delivery is paused. New articles will wait for manual review.');
    }
  }, []);

  useEffect(() => {
    if (surface === 'sports') {
      setTopic('SPORTS');
      return;
    }
    if (initialTopic && isConfiguredFeedTopic(initialTopic)) setTopic(initialTopic);
  }, [initialTopic, surface]);

  useEffect(() => {
    const parsed = typeof window === 'undefined'
      ? { wantsReview: false, id: null, status: 'pending' as const }
      : parseCanonicalNewsReviewDeepLink(window.location.search);
    if (parsed.wantsReview) {
      setViewMode('memory-review');
      setMemoryReviewTarget({ id: parsed.id, status: parsed.status });
      setMemoryReviewSection('review');
      return;
    }
    setMemoryReviewSection(initialView === 'saved' ? 'saved' : 'review');
    // Returning to where the operator was is a first choice, not a later one: a new launch still replaces it.
    const launch = `${initialView}|${initialReviewStatus || ''}|${initialReviewFocus?.at || ''}`;
    if (place.current && (launched.current === null || launched.current === launch)) { launched.current = launch; return; }
    place.current = null;
    setViewMode(initialView === 'saved' ? 'memory-review' : initialView);
    if (initialView === 'memory-review' && initialReviewStatus) setMemoryReviewTarget({ id: null, status: initialReviewStatus, focus: initialReviewFocus?.focus || undefined });
  }, [initialView, initialReviewStatus, initialReviewFocus]);
  // The window dock's radio tab opens Radio here to change the station (after the launch choice above, so it wins).
  const radioViewWanted = useRadioViewRequested();
  useEffect(() => { if (radioViewWanted) { clearRadioViewRequest(); setViewMode('radio'); } }, [radioViewWanted]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/news/sources')
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(`Sources HTTP ${response.status}`)))
      .then((data: { sources?: GlobalFeedSourceRegistryItem[] }) => {
        if (!cancelled) setSourceRegistry(Array.isArray(data.sources) ? data.sources : []);
      })
      .catch((error) => {
        console.warn('Global Feed source registry unavailable:', error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(GLOBAL_FEED_RULES_STORAGE, JSON.stringify(feedRules));
      } catch {
        // Local preferences are optional; the feed still works if storage is unavailable.
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [feedRules]);

  useEffect(() => {
    setTranslations({});
    setTranslationError(null);
  }, [feedCacheKey]);

  const currentArticles = useMemo(() => topicArticles.map(withCanonicalCardTopics), [topicArticles]);
  const [backgroundGate] = useState(() => new ForegroundWorkGate());
  // Updating the gate is cheap and does not restart delivery on every cache write.
  backgroundGate.update(['feed', 'wire', 'lens', 'for-you'].includes(viewMode) && (loading || feedRefreshing), ownerWindow.document.visibilityState === 'hidden');
  useEffect(() => {
    const doc = ownerWindow.document;
    const interact = () => backgroundGate.interact();
    const visibility = () => backgroundGate.update(['feed', 'wire', 'lens', 'for-you'].includes(viewMode) && (loading || feedRefreshing), doc.visibilityState === 'hidden');
    for (const event of ['pointerdown', 'pointermove', 'wheel', 'keydown']) doc.addEventListener(event, interact, { passive: true, capture: true });
    doc.addEventListener('visibilitychange', visibility); backgroundGate.interact();
    return () => { for (const event of ['pointerdown', 'pointermove', 'wheel', 'keydown']) doc.removeEventListener(event, interact, true); doc.removeEventListener('visibilitychange', visibility); };
  }, [backgroundGate, loading, feedRefreshing, viewMode, ownerWindow]);
  const timelineRecords = useMemo<GlobalFeedTimelineRecord[]>(() => {
    if (viewMode !== 'timeline') return [];
    const records = new Map<string, GlobalFeedTimelineRecord>();
    Object.entries(cachedArticlesByTopic)
      .filter(([feedTopic]) => feedTopic.toUpperCase() !== 'ALL')
      .forEach(([feedTopic, articles]) => {
        const normalizedTopic = TOPIC_VALUES.includes(feedTopic.toUpperCase()) ? feedTopic.toUpperCase() : 'WORLD';
        articles.forEach((rawArticle) => {
          const article = withCanonicalCardTopics(rawArticle);
          const key = article.canonicalArticleId
            || article.canonicalRevisionId
            || article.link
            || article.url
            || article.id
            || `${article.title}|${article.source}`;
          const existing = records.get(key);
          if (!existing || (existing.feedTopic === 'WORLD' && normalizedTopic !== 'WORLD')) {
            records.set(key, { article, feedTopic: normalizedTopic });
          }
        });
      });
    for(const article of scopedNews.articles){const key=article.canonicalArticleId||article.link||article.id;if(!records.has(key))records.set(key,{article,feedTopic:article.category||'WORLD'});}
    // The All page is already loaded when the Live Feed showed All, and each of its articles carries its category: the
    // chronology starts from it while the categories are read (owner, 14 Dec 2026: Timeline "takes quite a bit to load").
    const allTopic = Object.keys(cachedArticlesByTopic).find(feedTopic => feedTopic.toUpperCase() === 'ALL');
    for (const rawArticle of allTopic ? cachedArticlesByTopic[allTopic] || [] : []) {
      const article = withCanonicalCardTopics(rawArticle);
      const key = article.canonicalArticleId || article.canonicalRevisionId || article.link || article.url || article.id || `${article.title}|${article.source}`;
      const category = String(article.category || '').toUpperCase();
      if (!records.has(key)) records.set(key, { article, feedTopic: TOPIC_VALUES.includes(category) ? category : 'WORLD' });
    }
    // One publisher can send one article through two of its feeds: under two addresses (the same publisher, title and
    // publication time), or at one address under two feed names. The chronology shows it once.
    const printed = new Set<string>();
    return [...records.values()].filter(({ article }) => {
      const keys = [`${article.source}|${article.title}|${article.pubDate}`, articlePage(article)].filter(Boolean) as string[];
      if (keys.some(key => printed.has(key))) return false;
      keys.forEach(key => printed.add(key));
      return true;
    }).sort((left, right) => (
      (Date.parse(right.article.pubDate || '') || 0) - (Date.parse(left.article.pubDate || '') || 0)
    ));
  }, [cachedArticlesByTopic, viewMode,scopedNews.articles]);
  // One array per change, not per render: the Timeline's own sorting and grouping then run only when its records change.
  const timelineShown = useMemo(() => timelineRecords.filter(record => investigationLens.matches({ text: [record.article.title, record.article.contentSnippet, record.article.source].filter(Boolean).join(' '), date: record.article.pubDate, url: record.article.link || record.article.url })), [timelineRecords, investigationLens]);
  const cachedRawPersonalizedArticles = useMemo(() => {
    const pages = pageCacheEntry?.pages || {};
    return mergeDiscoveryArticlePool([
      ...Object.keys(pages)
        .sort((left, right) => Number(left) - Number(right))
        .flatMap((page) => pages[page]),
      ...allCachedTopicArticles.flat(),
    ]);
  }, [allCachedTopicArticles, pageCacheEntry?.pages]);
  const [preparedPool, setPreparedPool] = useState<{ source: Article[] | null; articles: Article[] }>({ source: null, articles: EMPTY_ARTICLES });
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const articles: Article[] = [];
      for (let index = 0; index < cachedRawPersonalizedArticles.length; index += 40) {
        const batch = cachedRawPersonalizedArticles.slice(index, index + 40);
        const changed = batch.some(article => !cardTopicCache.has(article));
        if (changed) await backgroundGate.run(controller.signal, async () => { articles.push(...batch.map(withCanonicalCardTopics)); });
        else articles.push(...batch.map(withCanonicalCardTopics));
        if (changed && index + 40 < cachedRawPersonalizedArticles.length) await waitForAutomaticProjectionYield(controller.signal);
      }
      if (!controller.signal.aborted) setPreparedPool({ source: cachedRawPersonalizedArticles, articles });
    })().catch(() => { /* A superseded pool cannot publish stale prepared records. */ });
    return () => controller.abort();
  }, [cachedRawPersonalizedArticles, backgroundGate]);
  const cachedPersonalizedArticles = preparedPool.articles;
  const personalizedPoolReady = preparedPool.source === cachedRawPersonalizedArticles;

  useEffect(() => {
    if (!automaticProjectionEnabled) return;
    automaticReconciliationController.current?.abort();
    const controller = new AbortController();
    automaticReconciliationController.current = controller;
    setAutomaticProjectionBusy(true);
    setAutomaticProjectionMessage('Checking the loaded articles against Memory…');

    void (async () => {
      let projected = 0;
      let promoted = 0;
      let reused = 0;
      let failed = 0;
      let remaining = 0;
      try {
        for (let batch = 0; batch < CANONICAL_NEWS_AUTOMATIC_RECONCILIATION_MAX_BATCHES; batch += 1) {
          const result = await backgroundGate.run(controller.signal, () => intelRuntimeClient.reconcileCurrentCanonicalNewsArticles(
            CANONICAL_NEWS_AUTOMATIC_PROJECTION_BATCH_SIZE,
            controller.signal,
          ));
          if (controller.signal.aborted) return;
          projected += result.projected;
          promoted += result.promoted;
          reused += result.reused;
          failed += result.failed;
          remaining = result.remaining;
          // One article that fails must not stop the ones that only wait.
          if (!remaining || result.attempted === 0 || result.failed >= result.attempted) break;
          await waitForAutomaticProjectionYield(controller.signal);
        }
        if (controller.signal.aborted) return;
        setMemoryReviewRefreshToken((value) => value + 1);
        setAutomaticProjectionMessage(
          `${promoted} added · ${reused} already in Memory${failed ? ` · ${failed} not added` : ''}${remaining ? ` · ${remaining} still to do` : ''}.`,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        setAutomaticProjectionMessage(error instanceof Error ? error.message : 'The articles could not be checked against Memory.');
      } finally {
        if (automaticReconciliationController.current === controller) {
          automaticReconciliationController.current = null;
          setAutomaticReconciliationComplete(true);
          setAutomaticProjectionBusy(false);
        }
      }
    })();

    return () => controller.abort();
  }, [automaticProjectionEnabled]);

  useEffect(() => {
    if (!automaticProjectionEnabled || !automaticReconciliationComplete || !personalizedPoolReady) return;
    // Cache receipts and newly prepared arrays must not cancel an owned delivery job.
    if (automaticProjectionController.current) return;
    retireUnloadedProjectionRevisions(new Set(cachedPersonalizedArticles.map(canonicalNewsAutomaticProjectionKey)), automaticallyDeliveredRevisions.current, automaticallyAttemptedRevisions.current);
    const pending = cachedPersonalizedArticles.filter((article) => (
      !automaticallyDeliveredRevisions.current.has(canonicalNewsAutomaticProjectionKey(article))
      && !automaticallyAttemptedRevisions.current.has(canonicalNewsAutomaticProjectionKey(article))
    ));
    if (!pending.length) {
      const unresolved = cachedPersonalizedArticles.filter((article) => (
        !automaticallyDeliveredRevisions.current.has(canonicalNewsAutomaticProjectionKey(article))
      )).length;
      setAutomaticProjectionBusy(false);
      setAutomaticProjectionMessage(unresolved
        ? `${cachedPersonalizedArticles.length - unresolved} delivered · ${unresolved} require retry.`
        : cachedPersonalizedArticles.length
          ? `All ${cachedPersonalizedArticles.length} loaded articles have been delivered.`
          : 'Waiting for loaded articles.');
      return;
    }

    const controller = new AbortController();
    automaticProjectionController.current = controller;
    setAutomaticProjectionBusy(true);
    const loadedKeys = new Set(cachedPersonalizedArticles.map(canonicalNewsAutomaticProjectionKey));
    setAutomaticProjectionFailures(current => new Map([...current].filter(([key]) => loadedKeys.has(key))));
    setAutomaticProjectionMessage(`Delivering ${pending.length} loaded article${pending.length === 1 ? '' : 's'}…`);

    void (async () => {
      let promoted = 0;
      let reused = 0;
      let excluded = 0;
      let failed = 0;
      // The answers of several batches reach the cards together: each pass works out every loaded list again.
      let held: ReturnType<typeof canonicalUpdateFromArticle>[] = [], releasedAt = Date.now();
      const release = () => { releasedAt = Date.now(); if (held.length) { const updates = held; held = []; updateArticlesCanonical(updates); } };
      try {
        for (let index = 0; index < pending.length; index += CANONICAL_NEWS_AUTOMATIC_PROJECTION_BATCH_SIZE) {
          if (controller.signal.aborted) return;
          const batch = pending.slice(index, index + CANONICAL_NEWS_AUTOMATIC_PROJECTION_BATCH_SIZE);
          batch.forEach((article) => automaticallyAttemptedRevisions.current.add(canonicalNewsAutomaticProjectionKey(article)));
          let result = await backgroundGate.run(controller.signal, () => intelRuntimeClient.automaticallyProjectCanonicalNewsArticles(batch, topic, controller.signal));
          if (controller.signal.aborted) return;

          const failedIndexes = result.outcomes
            .map((outcome, outcomeIndex) => outcome.status === 'failed' ? outcomeIndex : -1)
            .filter((outcomeIndex) => outcomeIndex >= 0);
          if (failedIndexes.length) {
            await waitForAutomaticProjectionYield(controller.signal);
            const retryBatch = failedIndexes.map((outcomeIndex) => batch[outcomeIndex]);
            const retry = await backgroundGate.run(controller.signal, () => intelRuntimeClient.automaticallyProjectCanonicalNewsArticles(retryBatch, topic, controller.signal));
            const articles = [...result.articles];
            const outcomes = [...result.outcomes];
            failedIndexes.forEach((outcomeIndex, retryIndex) => {
              articles[outcomeIndex] = retry.articles[retryIndex];
              outcomes[outcomeIndex] = retry.outcomes[retryIndex];
            });
            result = { articles, outcomes, diagnostics: retry.diagnostics };
          }

          if (controller.signal.aborted) return;
          const updates = result.articles
            .filter((article) => article.canonicalProjectionId)
            .map(canonicalUpdateFromArticle);
          result.outcomes.forEach((outcome, outcomeIndex) => {
            if (outcome.status !== 'failed') {
              automaticallyDeliveredRevisions.current.add(canonicalNewsAutomaticProjectionKey(batch[outcomeIndex]));
            }
            if (outcome.status === 'promoted') promoted += 1;
            else if (outcome.status === 'reused') reused += 1;
            else if (outcome.status === 'excluded') excluded += 1;
            else failed += 1;
          });
          setAutomaticProjectionFailures(current => {
            if (!failedIndexes.length && !current.size) return current;
            const next = new Map(current);
            result.outcomes.forEach((outcome, outcomeIndex) => {
              const article = batch[outcomeIndex], key = canonicalNewsAutomaticProjectionKey(article);
              if (outcome.status === 'failed') next.set(key,{title:article.title,message:outcome.message || 'The source could not be delivered.'});
              else next.delete(key);
            });
            return next;
          });
          held.push(...updates);
          if (Date.now() - releasedAt >= 1_500) release();
          if (index + CANONICAL_NEWS_AUTOMATIC_PROJECTION_BATCH_SIZE < pending.length) {
            await waitForAutomaticProjectionYield(controller.signal);
          }
        }

        if (controller.signal.aborted) return;
        setMemoryReviewRefreshToken((value) => value + 1);
        setAutomaticProjectionMessage(
          `${promoted} promoted · ${reused} already current${excluded ? ` · ${excluded} manually excluded` : ''}${failed ? ` · ${failed} failed` : ''}.`,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : 'Automatic memory delivery failed.';
        setAutomaticProjectionMessage(message);
        setAutomaticProjectionFailures(current => {
          const next = new Map(current);
          for (const article of pending) {
            const key = canonicalNewsAutomaticProjectionKey(article);
            if (automaticallyAttemptedRevisions.current.has(key) && !automaticallyDeliveredRevisions.current.has(key)) next.set(key,{title:article.title,message});
          }
          return next;
        });
      } finally {
        release();
        if (automaticProjectionController.current === controller) {
          automaticProjectionController.current = null;
          setAutomaticProjectionBusy(false);
        }
      }
    })();

    // Cancellation belongs to the preference/unmount owners. Busy changing back
    // to false schedules any reporting that arrived while this job was running.
  }, [automaticProjectionEnabled, automaticReconciliationComplete, personalizedPoolReady, cachedPersonalizedArticles, topic, updateArticlesCanonical, automaticProjectionBusy, automaticRetryToken]);
  // Live Wire consumes new editions from the canonical collector. The
  // historical As of view continues to use its own date-qualified read.
  const [feedAsOf, setFeedAsOf] = useState<string>();
  const liveWire = useLiveCanonicalNews(viewMode === 'wire' && !feedAsOf);
  const wirePool = useMemo(() => {
    if (viewMode !== 'wire' || feedAsOf) return currentArticles;
    const matchesWords = feedKeywordMatcher(activeTopic?.keywords || []);
    const widensTopic = feedTopicWidenMatcher(activeTopic?.keywords || []);
    const matchesNiche = activeNiche && feedKeywordMatcher(activeNiche.keywords);
    const scope = liveWire.articles.flatMap(raw => {
      const article = withCanonicalCardTopics(raw);
      const summary = article.originalContentSnippet ?? article.contentSnippet ?? '';
      const text = article.title + ' ' + summary;
      const matchesBase = articleMatchesFeedCategory(article, activeTopic?.base || topic, true);
      const match = !activeTopic ? matchesBase : matchesNiche
        ? matchesNiche(text) && (!activeTopic.keywords.length || matchesWords(text))
        : activeTopic.base === 'NONE' ? matchesWords(text) : matchesBase || widensTopic(article.title, summary);
      if (topic !== 'ALL' && !match) return [];
      // This is the selected topic's display provenance, not a new category or
      // classification written into the retained article.
      return [{ ...article, feedScopeTags: [...new Set([...(article.feedScopeTags || []), `feed-category:${topic}`])] }];
    });
    return mergeLiveWireArticles(currentArticles, liveWire.articles, scope);
  }, [viewMode, feedAsOf, liveWire.articles, currentArticles, activeTopic, activeNiche, topic]);
  const displayCurrentArticles = useMemo(
    () => (autoTranslate
      ? wirePool.map((article) => applyArticleTranslation(article, translations[articleTranslationKey(article)]))
      : wirePool).filter(article=>articleMatchesFeedCategory(article,topic,true)),
    [autoTranslate, wirePool, translations, topic]
  );
  const activeRegionPriority = effectiveRegionPriority(topic, regionPriority);
  const matchesLocalQuery=useMemo(()=>compileFeedArticleQuery(localSearchQuery),[localSearchQuery]);
  const filteredCurrentArticles = useMemo(() => {
    const query = localSearchQuery.trim();
    const searchPool = query || investigationLens.focus ? mergeDiscoveryArticlePool([
      ...displayCurrentArticles, ...indexedSearchArticles, ...scopedNews.articles, ...allCachedTopicArticles.flat(),
      ...Object.values(useNewsStore.getState().globalFeedPages).flatMap(entry => Object.values(entry.pages).flat()),
    ]) : editorialFirst(displayCurrentArticles);
    const selectedFeedIds = new Set(displayCurrentArticles.map(article => article.link || article.url || article.id));
    const now = Date.now();
    const ranked = searchPool
      .filter(matchesLocalQuery)
      .map((article) => ({
        article,
        time: publicationTime(article, now),
        priority: scoreArticlePriority(article, languagePriority, activeRegionPriority) + scoreArticleFeedRules(article, feedRules),
        score: query ? scoreArticleForQuery(article, query) : 0,
      }))
      .filter(({ article, score }) => (
        articleMatchesFeedCategory(withCanonicalCardTopics(article), topic, selectedFeedIds.has(article.link || article.url || article.id))
        && investigationLens.matches({text:[article.title,article.contentSnippet,article.source].filter(Boolean).join(' '),date:article.pubDate,url:article.link||article.url})
        && articleMatchesFilters(article, biasFilter, qualityFilter, sourceFilter)
        && articleAllowedByLanguagePriority(article, languagePriority, autoTranslate)
        && ((query && regionPriority === 'default') || articleAllowedByRegionPriority(article, topic, regionPriority))
        && articleMatchesSourceRules(article, feedRules)
        && articleMatchesKeywordRules(article, feedRules)
      ));

    ranked.sort((left, right) => {
      const promotion = compareNewsPromotion(left.article,right.article);
      if (promotion) return promotion;
      if (sortMode === 'newest') return right.time - left.time || right.priority - left.priority;
      if (sortMode === 'source') return (right.priority - left.priority) || (left.article.source || '').localeCompare(right.article.source || '') || (right.score - left.score);
      return (right.score - left.score) || (right.priority - left.priority) || right.time - left.time;
    });

    return ranked.map(({ article }) => article);
  }, [matchesLocalQuery, activeRegionPriority, allCachedTopicArticles, autoTranslate, biasFilter, displayCurrentArticles, feedRules, indexedSearchArticles, languagePriority, localSearchQuery, qualityFilter, regionPriority, sortMode, sourceFilter, topic,investigationLens.focus,investigationLens.matches,scopedNews.articles]);
  const feedFiltersActive = Boolean(investigationLens.focus || localSearchQuery || biasFilter !== 'all' || qualityFilter !== 'all' || sourceFilter !== 'all' || sortMode !== 'relevance' || languagePriority !== 'any' || activeRegionPriority !== 'default' || feedRules.allowedSourceIds.length || feedRules.blockedSourceIds.length || feedRules.boostedSourceIds.length || feedRules.requiredKeywords.length || feedRules.blockedKeywords.length);
  const activeFeedArticles = feedFiltersActive
    ? filteredCurrentArticles
    : editorialFirst(displayCurrentArticles);
  // F-194: the Feed shows one day by default; the reader can widen it. Search and an investigation
  // focus look across every date, so the window does not apply to them.
  const [feedDayWindow, setFeedDayWindow] = useFeedDayWindow();
  // The Feed as of a date (owner, 7 Dec 2026): saved reporting published by the end of the chosen day, in this topic and
  // with the current filters. The same day stops Ask Feed's own searches. Kept for this window only.
  const asOfFeed = useFeedAsOf(feedAsOf, feedDayWindow);
  const asOfShown = useMemo(() => !feedAsOf ? [] : asOfFeed.articles.filter(article => matchesLocalQuery(article)
    && articleMatchesFeedCategory(withCanonicalCardTopics(article), topic, false)
    && articleMatchesFilters(article, biasFilter, qualityFilter, sourceFilter)
    && articleMatchesSourceRules(article, feedRules) && articleMatchesKeywordRules(article, feedRules)),
  [feedAsOf, asOfFeed.articles, matchesLocalQuery, topic, biasFilter, qualityFilter, sourceFilter, feedRules]);
  // Read by the refresh report; a ref so a window change does not rebuild (and abort) the feed request.
  const feedDayWindowRef = useRef(feedDayWindow);
  feedDayWindowRef.current = feedDayWindow;
  const feedDayWindowExempt = localSearchQuery ? 'Search covers every date' : investigationLens.focus ? 'The investigation scope covers every date' : '';
  const windowedFeed = useMemo(() => applyDayWindow(feedDayWindowExempt ? activeFeedArticles : livePublications(activeFeedArticles), article => article.pubDate, feedDayWindowExempt ? null : feedDayWindow), [activeFeedArticles, feedDayWindow, feedDayWindowExempt]);
  // Keep reading (owner, 18 Dec 2026): the list on screen does not move when news arrives. New stories wait in a pill,
  // older pages come in below, and a search shows its own answer as it arrives.
  const listHeld = !localSearchQuery && !investigationLens.focus;
  const listKey = JSON.stringify([feedCacheKey, localSearchQuery, Boolean(investigationLens.focus), biasFilter, qualityFilter, sourceFilter, sortMode, languagePriority, regionPriority, autoTranslate, feedDayWindow, feedRules.boostedSourceIds]);
  const incomingBatches = useMemo<FeedBatch<Article>[]>(() => {
    if (feedPages.length === 1) return [{ page: 0, articles: windowedFeed.shown }];
    const pageOf = new Map(feedPages.flatMap(batch => batch.articles.map(article => [feedArticleKey(article), batch.page] as const)));
    return feedPages.map(({ page }) => ({ page, articles: windowedFeed.shown.filter(article => (pageOf.get(feedArticleKey(article)) ?? 0) === page) }));
  }, [feedPages, windowedFeed.shown]);
  const held = useHeldFeed({ key: viewMode === 'wire' ? listKey + ':wire' : listKey, batches: incomingBatches, enabled: listHeld && viewMode !== 'wire', onAdopted: useCallback(() => setFeedPageState({ cacheKey: feedCacheKey, page: 0 }), [feedCacheKey, setFeedPageState]) });
  const settleFeed = held.settle;
  // Hide read (owner, 17 Dec 2026, F-480): articles this viewer opened to read leave the grid while the switch is on.
  const [hideRead, setHideRead] = useState(() => { try { return window.localStorage.getItem('global-feed-hide-read') === '1'; } catch { return false; } });
  const readHistory = useReadHistory();
  const unreadFeed = useMemo(() => {
    const pages = held.batches.map(batch => batch.articles);
    const all = listHeld && sortMode !== 'source' ? publicationPages(pages) : pages;
    const isRead = hideRead ? readKeys(readHistory) : null;
    const lists = isRead ? all.map(articles => articles.filter(article => !isRead(article))) : all;
    const shown = lists.length === 1 ? lists[0] : lists.flat();
    return { shown, later: lists.slice(1), hidden: all.reduce((count, articles) => count + articles.length, 0) - shown.length };
  }, [hideRead, readHistory, held.batches, listHeld, sortMode]);
  const listedArticles = useMemo(() => held.batches.length === 1 ? held.batches[0].articles : held.batches.flatMap(batch => batch.articles), [held.batches]);
  const chooseHideRead = useCallback((next: boolean) => { setHideRead(next); try { window.localStorage.setItem('global-feed-hide-read', next ? '1' : '0'); } catch { /* applies to this view */ } }, []);
  // The stories that For You shows stay in its pool (forYouStories); a filter below still takes one away.
  const personalizedArticlePool = useMemo(
    () => mergeDiscoveryArticlePool([...currentArticles, ...scopedNews.articles, ...cachedPersonalizedArticles, ...forYouStories()])
      .map((article) => autoTranslate
        ? applyArticleTranslation(article, translations[articleTranslationKey(article)])
        : article)
      .filter((article) => (
        investigationLens.matches({text:[article.title,article.contentSnippet,article.source].filter(Boolean).join(' '),date:article.pubDate,url:article.link||article.url}) && articleMatchesFilters(article, biasFilter, qualityFilter, sourceFilter)
        && articleAllowedByLanguagePriority(article, languagePriority, autoTranslate)
        && articleAllowedByRegionPriority(article, topic, regionPriority)
        && articleMatchesSourceRules(article, feedRules)
        && articleMatchesKeywordRules(article, feedRules)
      )),
    [autoTranslate, biasFilter, cachedPersonalizedArticles, currentArticles, feedRules, languagePriority, qualityFilter, regionPriority, sourceFilter, topic, translations,investigationLens.focus,investigationLens.matches,scopedNews.articles]
  );
  useInvestigationSurface({surface:viewMode==='timeline'?'Timeline':'Feed',query:localSearchQuery,loaded:cachedRawPersonalizedArticles.length+scopedNews.articles.length,matched:viewMode==='timeline'?timelineRecords.filter(record=>investigationLens.matches({text:[record.article.title,record.article.contentSnippet].join(' '),date:record.article.pubDate,url:record.article.link||record.article.url})).length:activeFeedArticles.length,detail:scopedNews.loading?'Reading retained Feed…':scopedNews.failed?'Retained index unavailable · loaded reporting only':scopedNews.truncated?'Bounded retained results · local filters still apply':localSearchQuery?'Local search also applies':'Retained + loaded reporting'});
  const askFeedStoryChoices = useMemo(() => askFeedOpen ? [...new Map([...personalizedArticlePool, ...activeFeedArticles, ...indexedSearchArticles, ...allCachedTopicArticles.flat()].map(article => [article.id, article])).values()] : EMPTY_ARTICLES, [askFeedOpen, personalizedArticlePool, activeFeedArticles, indexedSearchArticles, allCachedTopicArticles]);
  // The pool groups the section's whole read; a search, filter or rule narrows the page instead, so the Lens then groups
  // the filtered page as before. A story shows when one of its reports belongs to this section; other sections'
  // reports of it stay as coverage. Translation applies as on the page.
  const coverageFetched = useCoveragePool(viewMode === 'lens' && !feedFiltersActive, coverageRequest, topic);
  useCardCoverageRead(!feedFiltersActive && (viewMode === 'feed' || viewMode === 'wire' || viewMode === 'for-you'), coverageRequest);
  const coveragePool = useMemo(() => {
    // A story opened from a card stands in the pool too, with every publisher that its button counted; an older one does not.
    if (!coverageFetched || feedFiltersActive || (coverageSeed && !coverageFetched.articles.some(article => article.id === coverageSeed.id))) return null;
    const articles = autoTranslate ? coverageFetched.articles.map(article => applyArticleTranslation(article, translations[articleTranslationKey(article)])) : coverageFetched.articles;
    const inSection = new Set(articles.filter(article => articleMatchesFeedCategory(withCanonicalCardTopics(article), topic, true)).map(article => article.id));
    if (coverageSeed) inSection.add(coverageSeed.id);
    return { articles, layer: { ...coverageFetched.layer, clusters: coverageFetched.layer.clusters.filter(cluster => cluster.articleIds.some(id => inSection.has(id))) } };
  }, [coverageFetched, coverageSeed, feedFiltersActive, autoTranslate, translations, topic]);
  const coverageArticles=useMemo(()=>coveragePool?coveragePool.articles:coverageSeed&&!activeFeedArticles.some(article=>article.id===coverageSeed.id)?[coverageSeed,...activeFeedArticles]:activeFeedArticles,[activeFeedArticles,coverageSeed,coveragePool]);
  const currentLayer = useMemo(
    () => viewMode !== 'lens' ? null : coveragePool ? coveragePool.layer : normalizeNewsRouterLayer(coverageSeed||feedPage>0?undefined:routerLayers[topic], coverageArticles, topic),
    [routerLayers, coverageArticles, topic, viewMode, coveragePool, coverageSeed, feedPage]
  );
  const alertStory = useAlertStory(viewMode === 'lens' ? coverageLaunch : null);
  const coverage = useMemo(() => currentLayer && withAlertStory({layer: currentLayer, articles: coverageArticles}, alertStory, coverageFetched || undefined), [currentLayer, coverageArticles, alertStory.cluster, coverageFetched]);

  const feedFollowUps = useRef(0);
  const followUpTimer = useRef<number | undefined>(undefined);
  const fetchNewsRef = useRef<((query: string, forceRefresh?: boolean, requestedPage?: number, revalidateImages?: boolean) => Promise<void>) | null>(null);
  const feedParams = useCallback((query: string, page: number) => {
    const params = new URLSearchParams({ topic: query, page: String(page), pageSize: String(GLOBAL_FEED_PAGE_SIZE), region: requestRegion, language: requestLanguage });
    if (feedRules.allowedSourceIds.length) params.set('includeSources', feedRules.allowedSourceIds.join(','));
    if (feedRules.blockedSourceIds.length) params.set('excludeSources', feedRules.blockedSourceIds.join(','));
    if (feedRules.requiredKeywords.length) params.set('includeKeywords', feedRules.requiredKeywords.join(','));
    if (feedRules.blockedKeywords.length) params.set('excludeKeywords', feedRules.blockedKeywords.join(','));
    if (activeNicheId) params.set('niche', activeNicheId);
    // An edited topic is a new request, so the browser's short cache never answers with the old keywords.
    if (topicSet.topics.some((item) => item.id === query)) params.set('topics', String(topicSet.revision));
    return params;
  }, [feedRules.allowedSourceIds, feedRules.blockedKeywords, feedRules.blockedSourceIds, feedRules.requiredKeywords, requestLanguage, requestRegion, activeNicheId, topicSet]);
  const keepFeedPage = useCallback((query: string, page: number, data: Awaited<ReturnType<typeof fetchNewsFeed>>) => {
    const pagination = data.pagination && typeof data.pagination === 'object' ? data.pagination as Record<string, unknown> : {};
    const diagnostics = data.diagnostics && typeof data.diagnostics === 'object' && !Array.isArray(data.diagnostics) ? data.diagnostics as Record<string, unknown> : undefined;
    setGlobalFeedPage(feedCacheKey, query, page, data.articles || [], {
      hasMore: Boolean(pagination.hasMore),
      nextPage: typeof pagination.nextPage === 'number' ? pagination.nextPage : null,
      imagesEnriched: pagination.imagesEnriched === true,
      generatedAt: data.generatedAt,
      diagnostics,
      scoped: Boolean(activeNicheId),
    });
  }, [activeNicheId, feedCacheKey, setGlobalFeedPage]);
  // The list's first page. Older pages have their own request (`loadOlder`), so a check for news never stops one.
  const fetchNews = useCallback(async (query: string, forceRefresh = false, requestedPage = 0, revalidateImages = false) => {
    if (!isConfiguredFeedTopic(query)) return;
    const newsState = useNewsStore.getState();
    const cachedEntry = newsState.globalFeedPages[feedCacheKey];
    const cachedAt = cachedEntry?.pageFetchedAt[String(requestedPage)] || 0;
    if (!forceRefresh && !revalidateImages && !cachedEntry?.pageMeta?.['0']?.refreshing
      && cachedEntry?.pages[String(requestedPage)] && Date.now() - cachedAt < VISIBLE_FEED_TTL_MS) {
      setLoading(false);
      return;
    }

    window.clearTimeout(followUpTimer.current);
    if (!revalidateImages) feedFollowUps.current = 0;
    const shownBefore = cachedEntry?.pages[String(requestedPage)] || EMPTY_ARTICLES;
    const hasExistingArticles = Boolean(shownBefore.length);
    if (forceRefresh) { setFeedRefreshing(true); setFeedRefreshStatus('Refreshing sources…'); retryVisibleNewsMedia(); if (viewMode === 'wire') liveWire.refresh(); }
    setLoading(!hasExistingArticles);
    feedRequestController.current?.abort();
    const controller = new AbortController();
    feedRequestController.current = controller;
    feedRequestStartedAt.current = Date.now();
    try {
      const params = feedParams(query, requestedPage);
      if (forceRefresh) params.set('refresh', '1');
      // A refresh never takes the browser's cached reply (26 Nov 2026: a second Refresh got the first one's answer).
      const data = await fetchNewsFeed(`/api/news/feed?${params.toString()}`, { signal: controller.signal, cache: forceRefresh ? 'no-store' : revalidateImages ? 'no-cache' : 'default' });
      if (controller.signal.aborted || feedRequestController.current !== controller) return;
      const diagnostics = data.diagnostics && typeof data.diagnostics === 'object' && !Array.isArray(data.diagnostics) ? data.diagnostics as Record<string, unknown> : undefined;
      setFeedError(null);
      // Say what the refresh did, not merely that a reply arrived.
      if (forceRefresh) {
        setFeedRefreshStatus(describeFeedRefresh(shownBefore, data.articles || [], diagnostics?.refresh, viewMode === 'for-you' ? null : feedDayWindowRef.current));
      }
      if (viewMode === 'for-you' && (forceRefresh || (cachedEntry?.pageMeta?.['0']?.refreshing && !diagnostics?.refreshing))) {
        setForYouRefresh(value => value + 1);
      }
      // The reader asked for this check: at the top of the list its stories arrive in place, further down they wait.
      if (forceRefresh) settleFeed();
      keepFeedPage(query, requestedPage, data);
      if (requestedPage === 0) { const lensParams = new URLSearchParams(params); lensParams.delete('refresh'); setCoverageRequest({ cacheKey: feedCacheKey, params: lensParams.toString(), generatedAt: data.generatedAt }); }
      // The reply was the last page read, and the server is reading the sources again: ask once more, a few times at most.
      if (diagnostics?.refreshing === true && feedFollowUps.current < 4) {
        feedFollowUps.current += 1;
        followUpTimer.current = window.setTimeout(() => {
          if (!controller.signal.aborted && feedRequestController.current === null && !document.hidden) {
            void fetchNewsRef.current?.(query, false, requestedPage, true);
          }
        }, 3_000);
      } else feedFollowUps.current = 0;
      if (data.analysis && typeof data.analysis === 'object') {
        const layer = normalizeNewsRouterLayer(data.analysis as NewsRouterLayer, data.articles || [], query);
        setRouterLayers((state) => ({ ...state, [query]: layer }));
      } else {
        setRouterLayers((state) => {
          const next = { ...state };
          delete next[query];
          return next;
        });
      }
    } catch (error: any) {
      if (forceRefresh && controller.signal.aborted && feedRequestController.current === controller) setFeedRefreshStatus('Refresh canceled');
      if (error?.name !== 'AbortError') {
        console.error('Failed to fetch news:', error);
        if (feedRequestController.current === controller) {
          if (forceRefresh) setFeedRefreshStatus('Refresh failed · existing stories kept');
          setFeedError(error instanceof Error ? error.message : 'Feed request failed');
        }
      }
    } finally {
      if (feedRequestController.current === controller) {
        feedRequestController.current = null;
        setLoading(false);
        setFeedRefreshing(false);
      }
    }
  }, [feedCacheKey, feedParams, isConfiguredFeedTopic, keepFeedPage, settleFeed, viewMode, liveWire.refresh]);

  fetchNewsRef.current = fetchNews;
  // The next page down. It is added only when its stories are here, so the list never shows an empty page.
  const olderRequest = useRef<AbortController | null>(null);
  const [older, setOlder] = useState({ loading: false, error: '' });
  const loadOlder = useCallback(async () => {
    if (olderRequest.current || !isConfiguredFeedTopic(topic)) return;
    const page = feedPage + 1, entry = useNewsStore.getState().globalFeedPages[feedCacheKey];
    const add = () => setFeedPageState({ cacheKey: feedCacheKey, page });
    // A page kept from the same read of the sources, under five minutes old, is ready at once.
    if (entry?.pages[String(page)] && Date.now() - (entry.pageFetchedAt[String(page)] || 0) < 5 * 60_000 && entry.pageMeta[String(page)]?.generatedAt === entry.pageMeta['0']?.generatedAt) { add(); return; }
    const controller = new AbortController();
    olderRequest.current = controller;
    setOlder({ loading: true, error: '' });
    try {
      const data = await fetchNewsFeed(`/api/news/feed?${feedParams(topic, page).toString()}`, { signal: controller.signal });
      if (olderRequest.current !== controller) return;
      keepFeedPage(topic, page, data);
      add();
      setOlder({ loading: false, error: '' });
    } catch (error: any) {
      if (olderRequest.current !== controller) return;
      setOlder({ loading: false, error: error?.name === 'AbortError' ? '' : 'Older stories could not be loaded. The list above is kept.' });
    } finally {
      if (olderRequest.current === controller) olderRequest.current = null;
    }
  }, [feedCacheKey, feedPage, feedParams, isConfiguredFeedTopic, keepFeedPage, setFeedPageState, topic]);
  useEffect(() => () => { olderRequest.current?.abort(); olderRequest.current = null; setOlder({ loading: false, error: '' }); }, [feedCacheKey, viewMode]);
  // Where the list ends: more to load, a wait, or the closing line. A page whose stories all fall outside the Published
  // window is the end of that window.
  const pageReachesWindow = useMemo(() => feedPage === 0 || feedDayWindowExempt !== '' || applyDayWindow(pageCacheEntry?.pages[String(feedPage)] || EMPTY_ARTICLES, article => article.pubDate, feedDayWindow).shown.length > 0, [feedPage, feedDayWindow, feedDayWindowExempt, pageCacheEntry?.pages]);
  const olderMode = older.loading ? 'loading' as const : !currentPageMeta?.hasMore || !pageReachesWindow ? 'end' as const : feedPage + 1 >= AUTO_FEED_PAGES ? 'ask' as const : 'auto' as const;
  const widerWindow = feedDayWindow === null || feedDayWindowExempt ? undefined : windowedFeed.widerStop !== undefined ? windowedFeed.widerStop : DAY_WINDOW_STOPS.find(stop => stop.days !== null && stop.days > feedDayWindow)?.days ?? null;
  const windowWords = feedDayWindow === 1 ? 'today' : feedDayWindow === 2 ? 'today and yesterday' : `the last ${feedDayWindow} days`;
  const endWords = feedDayWindow === null || feedDayWindowExempt ? 'That is the whole list for now.'
    : `End of loaded reports for ${windowWords}.${windowedFeed.hidden ? ` ${windowedFeed.hidden} older ${windowedFeed.hidden === 1 ? 'story is' : 'stories are'} not shown.` : ''}`;
  const showOlderDays = useCallback(() => { if (widerWindow === undefined) return; held.extendNext(); setFeedDayWindow(widerWindow); }, [held.extendNext, setFeedDayWindow, widerWindow]);
  const feedTop = <FeedTop count={held.waiting.length} onShow={held.showWaiting} touch={held.touch} checking={feedRefreshing} onCheck={listHeld && isConfiguredFeedTopic(topic) ? () => void fetchNews(topic, true) : undefined} />;
  useEffect(() => {
    if (!['feed', 'wire', 'lens', 'for-you'].includes(viewMode)) return;
    void fetchNews(topic);
    return () => {
      window.clearTimeout(followUpTimer.current);
      feedRequestController.current?.abort();
    };
  }, [fetchNews, topic, viewMode]);

  useEffect(()=>{
    if(!['feed','wire','lens','for-you'].includes(viewMode))return;
    return subscribeFeedResume(()=>{
      const cached=useNewsStore.getState().globalFeedPages[feedCacheKey];
      const fetched=cached?.pageFetchedAt['0']||0;
      // Someone who comes back to the top of the list is not mid-read: the fresh stories take their place there.
      settleFeed();
      // A provisional response is not a fresh read. A hidden window may have
      // missed the scheduled recheck, so resume it on the first visible event.
      const ttl = cached?.pageMeta?.['0']?.refreshing ? 3_000 : VISIBLE_FEED_TTL_MS;
      if (Date.now() - fetched < ttl) return;
      if(feedRequestController.current&&!feedRequestController.current.signal.aborted&&Date.now()-feedRequestStartedAt.current<FEED_RESUME_PENDING_TTL_MS)return;
      // Preserve cards and scroll position while the visible page revalidates.
      // This retires an old foreground owner; inactive topics are not refreshed.
      return fetchNews(topic);
    });
  },[feedCacheKey,fetchNews,settleFeed,topic,viewMode]);

  useEffect(() => {
    if (!['feed','for-you'].includes(viewMode) || loading) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        // Warm only first pages, after the visible feed has had first dibs on the network.
        // A category switch then uses the same bounded client cache as an ordinary read.
        for (const item of feedItems.slice(0, WARMED_TOPIC_LIMIT).filter(item=>viewMode!=='for-you'||topic==='ALL'||item.value===topic)) {
          if (controller.signal.aborted) return;
          if (document.visibilityState === 'hidden') return;
          const region = effectiveRegionPriority(item.value, regionPriority);
          const key = globalFeedCacheKey(item.value, region, requestLanguage, feedRules, topicDefinitionKey(topicSet, item.value, null));
          const cached = useNewsStore.getState().globalFeedPages[key];
          if (cached?.pages['0'] && Date.now() - (cached.pageFetchedAt['0'] || 0) < 5 * 60_000) continue;
          const params = new URLSearchParams({ topic: item.value, page: '0', pageSize: String(GLOBAL_FEED_PAGE_SIZE), region, language: requestLanguage });
          if (item.value !== 'ALL') params.set('topics', String(topicSet.revision));
          if (feedRules.allowedSourceIds.length) params.set('includeSources', feedRules.allowedSourceIds.join(','));
          if (feedRules.blockedSourceIds.length) params.set('excludeSources', feedRules.blockedSourceIds.join(','));
          if (feedRules.requiredKeywords.length) params.set('includeKeywords', feedRules.requiredKeywords.join(','));
          if (feedRules.blockedKeywords.length) params.set('excludeKeywords', feedRules.blockedKeywords.join(','));
          try {
            const data = await backgroundGate.run(controller.signal, () => fetchNewsFeed(`/api/news/feed?${params.toString()}`, { signal: controller.signal }));
            if (controller.signal.aborted) return;
            const pagination = data.pagination && typeof data.pagination === 'object' ? data.pagination as Record<string, unknown> : {};
            const diagnostics = data.diagnostics && typeof data.diagnostics === 'object' && !Array.isArray(data.diagnostics) ? data.diagnostics as Record<string, unknown> : undefined;
            setGlobalFeedPage(key, item.value, 0, data.articles || [], {
              background: true,
              hasMore: Boolean(pagination.hasMore),
              nextPage: typeof pagination.nextPage === 'number' ? pagination.nextPage : null,
              imagesEnriched: pagination.imagesEnriched === true,
              generatedAt: data.generatedAt,
              diagnostics,
            });
          } catch (error: any) {
            if (error?.name === 'AbortError') return;
            // Prefetch is opportunistic; the visible category request owns errors.
          }
        }
      })();
    }, 1_800);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [feedRules, regionPriority, requestLanguage, setGlobalFeedPage, viewMode, loading,topic, feedItems, topicSet]);

  useEffect(() => {
    if (!['feed', 'wire', 'lens', 'for-you'].includes(viewMode)) return;
    if (!isConfiguredFeedTopic(topic)) return;
    const controller = new AbortController();
    let attempts = 0;
    let ticks = 0;
    // Image extraction completes behind the initial page response. Only the
    // visible page gets a few conditional reads; this never forces a new feed
    // session or admits articles to canonical memory.
    const owner = startVisibilityOwnedInterval(async () => {
      if (++ticks > 30 || attempts >= 16) {
        owner.stop();
        return;
      }
      if (feedRequestController.current) return;
      const entry = useNewsStore.getState().globalFeedPages[feedCacheKey];
      const listed = Array.from({ length: feedPage + 1 }, (_, page) => page).filter(page => entry?.pages[String(page)]);
      const page = listed.find(page => entry!.pageMeta[String(page)]?.imagesEnriched === false);
      if (page === undefined) {
        if (listed.length && listed.every(page => entry!.pageMeta[String(page)]?.imagesEnriched === true)) owner.stop();
        return;
      }
      attempts += 1;
      await backgroundGate.run(controller.signal, async () => {
        if (page === 0) return fetchNews(topic, false, 0, true);
        if (olderRequest.current) return;
        const data = await fetchNewsFeed(`/api/news/feed?${feedParams(topic, page).toString()}`, { signal: controller.signal, cache: 'no-cache' });
        if (!controller.signal.aborted) keepFeedPage(topic, page, data);
      }).catch(() => undefined);
    }, 2_500, { ownerWindow });
    return () => { owner.stop(); controller.abort(); };
  }, [ownerWindow, feedCacheKey, feedPage, feedParams, fetchNews, keepFeedPage, topic, viewMode]);

  useEffect(() => {
    if (viewMode !== 'timeline') {
      timelineRequestController.current?.abort();
      timelineRequestController.current = null;
      setTimelineHydrating(false);
      return;
    }

    timelineRequestController.current?.abort();
    const controller = new AbortController();
    timelineRequestController.current = controller;
    setTimelineHydrating(true);

    const hydrateTimelineTopic = async (item: (typeof TOPICS)[number]) => {
      if (controller.signal.aborted) return;
      const state = useNewsStore.getState();
      const cached = state.globalNews[item.value];
      const cachedAt = state.lastFetchedGlobal[item.value] || 0;
      if (cached?.length && Date.now() - cachedAt < TIMELINE_CACHE_TTL_MS) return;

      const params = new URLSearchParams({
        topic: item.value,
        page: '0',
        pageSize: String(GLOBAL_FEED_PAGE_SIZE),
        region: 'global',
        language: 'any',
      });
      if (feedRules.allowedSourceIds.length) params.set('includeSources', feedRules.allowedSourceIds.join(','));
      if (feedRules.blockedSourceIds.length) params.set('excludeSources', feedRules.blockedSourceIds.join(','));
      if (feedRules.requiredKeywords.length) params.set('includeKeywords', feedRules.requiredKeywords.join(','));
      if (feedRules.blockedKeywords.length) params.set('excludeKeywords', feedRules.blockedKeywords.join(','));

      try {
        const data = await fetchNewsFeed(`/api/news/feed?${params.toString()}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setGlobalNews(data.articles || [], item.value);
      } catch (error: any) {
        if (error?.name === 'AbortError') return;
        console.warn(`Timeline category hydration skipped for ${item.value}:`, error);
      }
    };

    // Bounded parallelism: hydrating strictly one topic at a time made the
    // syncing state last for the sum of every category rather than the slowest
    // pair, while still not opening a request storm against the providers.
    void runPool(TOPICS, TIMELINE_HYDRATION_CONCURRENCY, hydrateTimelineTopic).finally(() => {
      if (timelineRequestController.current === controller) {
        timelineRequestController.current = null;
        setTimelineHydrating(false);
      }
    });

    return () => controller.abort();
  }, [feedRules.allowedSourceIds, feedRules.blockedKeywords, feedRules.blockedSourceIds, feedRules.requiredKeywords, setGlobalNews, viewMode]);

  useEffect(() => {
    if (!autoTranslate || viewMode === 'timeline' || viewMode === 'saved' || viewMode === 'memory-review' || viewMode === 'sports-desk' || viewMode === 'stock-desk' || !currentArticles.length) return;
    const candidates = currentArticles
      .filter((article) => articleMatchesFilters(article, biasFilter, qualityFilter, sourceFilter))
      .filter((article) => articleAllowedByRegionPriority(article, topic, regionPriority))
      .filter((article) => articleMatchesSourceRules(article, feedRules))
      .filter((article) => articleMatchesKeywordRules(article, feedRules))
      .filter(shouldTranslateArticle)
      .slice(0, GLOBAL_FEED_PAGE_SIZE)
      .filter((article) => !translations[articleTranslationKey(article)]);
    if (!candidates.length) {
      setTranslationLoading(false);
      return;
    }

    const controller = new AbortController();
    setTranslationLoading(true);
    fetch('/api/news/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetLanguage: 'en',
        items: candidates.map((article) => ({
          id: articleTranslationKey(article),
          title: article.title,
          contentSnippet: article.contentSnippet,
          language: article.language,
          languageConfidence: article.languageConfidence,
        })),
      }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Translation HTTP ${response.status}`);
        return response.json();
      })
      .then((data: { translations?: ArticleTranslationResult[] }) => {
        const nextTranslations = data.translations || [];
        if (!nextTranslations.length) return;
        setTranslations((state) => {
          const next = { ...state };
          nextTranslations.forEach((translation) => {
            next[translation.id] = translation;
          });
          return next;
        });
        setTranslationError(null);
      })
      .catch((error) => {
        if (error?.name !== 'AbortError') {
          const message = error instanceof Error ? error.message : 'Translation failed';
          console.error('Failed to translate Global Feed articles:', error);
          setTranslationError(message);
        }
      })
      .finally(() => {
        setTranslationLoading(false);
      });

    return () => {
      controller.abort();
      setTranslationLoading(false);
    };
  }, [autoTranslate, biasFilter, currentArticles, feedRules, qualityFilter, regionPriority, sourceFilter, topic, translations, viewMode]);

  useCloseOnOutside(searchStackRef, searchFiltersOpen, () => setSearchFiltersOpen(false));

  const handleSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const query = searchInput.trim();
    if (!query) {
      setLocalSearchQuery('');
      setSearchFiltersOpen(false);
      return;
    }

    setSearchFiltersOpen(false);
    setLocalSearchQuery(query);
  };

  const askAboutArticle = useCallback((article: Article) => {
    setAskFeedSelected(items => items.some(item => item.id === article.id) ? items : [...items, article].slice(0, 8));
    setAskFeedOpen(true);
  }, []);
  const askAboutArticles = useCallback((articles: Article[]) => {
    if(articles.length>8)return;
    setAskFeedSelected([...new Map(articles.map(item=>[item.id,item])).values()]);
    setAskFeedOpen(true);
  }, []);
  // A station handed to Ask Feed from the full-screen radio view (11 Dec 2026): the first Global Feed on screen takes it.
  const radioAskPending = useRadioAskPending();
  useEffect(() => { if (radioAskPending) { const article = takeRadioAsk(); if (article) askAboutArticle(article); } }, [radioAskPending, askAboutArticle]);
  const resizeAskFeed = useAskFeedResize({ pane: askFeedPaneRef, width: askFeedWidth, open: askFeedOpen, onWidth: setAskFeedWidth, onActive: setAskFeedResizing });

  // The reader knows the list the article came from, so it can go on to the next story.
  const readingFrom = useRef<{ label: string; items: Article[] }>({ label: '', items: EMPTY_ARTICLES });
  const readFrom = useCallback((article: Article, from: { label: string; items: Article[] }) => {
    recordRead(article);
    const readingList = startReadingList(from.label, from.items, article, recordRead);
    openWindow('reader', 'Article Reader', readingList ? { ...article, readingList } : article, { width: 1100, height: 760 });
  }, [openWindow]);
  const readArticle = useCallback((article: Article) => readFrom(article, readingFrom.current), [readFrom]);
  // For You has its own order, so its reader goes on in that order and not in the order of the live feed.
  // What For You shows, in its order, for the questions Ask Feed starts from. Its first story has its own Ask button.
  const forYouShown = useRef<Article[]>([]);
  const readForYou = useCallback((article: Article, items: Article[]) => readFrom(article, { label: 'For You', items }), [readFrom]);
  // A Memory suggestion searches the same term across Global Feed in place.
  const openSuggestedRecord = useCallback((hit: { object: { displayLabel: string } }) => {
    const query = hit.object.displayLabel.trim();
    if (query.length < 2) return;
    setSearchInput(query); setLocalSearchQuery(query); setFeedSearchInput(query); setFeedSearch(query);
    setSearchFiltersOpen(false);
  }, [setSearchInput, setLocalSearchQuery, setFeedSearchInput, setFeedSearch]);
  const viewCoverage = useCallback((article: Article) => {
    setCoverageLaunch(null);setCoverageSeed(article);setViewMode('lens');
  }, []);
  // A saved article read back from Memory opens in the Reader by its canonical article; this device's own items open as before.
  const { openFromMemory: openSavedFromMemory } = savedList;
  const readSavedArticle = useCallback((article: Article) => { if (openSavedFromMemory(article)) recordRead(article); else readArticle(article); }, [openSavedFromMemory, readArticle]);
  const savedShown = useMemo(() => savedList.cards.length ? [...savedArticles, ...savedList.cards] : savedArticles, [savedArticles, savedList.cards]);

  const openArticleMemoryReview = useCallback(async (article: Article) => {
    protectArticles([{articleId:article.canonicalArticleId,url:article.link || article.url}]);
    let admission: CanonicalNewsAdmissionResult | null = null;
    let projectionId = article.canonicalProjectionId;
    if (!projectionId) {
      const admissionKey = article.link || article.url || `${article.id}|${article.title}`;
      const existingAdmission = canonicalAdmissionInflight.current.get(admissionKey);
      const admissionPromise = existingAdmission || intelRuntimeClient.admitCanonicalNewsArticle(article, topic);
      if (!existingAdmission) {
        canonicalAdmissionInflight.current.set(admissionKey, admissionPromise);
        void admissionPromise.then(
          () => {
            if (canonicalAdmissionInflight.current.get(admissionKey) === admissionPromise) {
              canonicalAdmissionInflight.current.delete(admissionKey);
            }
          },
          () => {
            if (canonicalAdmissionInflight.current.get(admissionKey) === admissionPromise) {
              canonicalAdmissionInflight.current.delete(admissionKey);
            }
          },
        );
      }
      try {
        admission = await admissionPromise;
        projectionId = admission.projection.id;
        updateArticleCanonical({
          id: article.id,
          title: article.title,
          link: article.link,
          url: article.url,
          source: article.source,
          sourceId: article.sourceId,
          image: admission.revision.imageUrl || (article.canonicalRevisionId && article.canonicalRevisionId !== admission.revision.id ? '' : article.image),
          canonicalObservationId: admission.observation.id,
          canonicalArticleId: admission.article.id,
          canonicalRevisionId: admission.revision.id,
          canonicalStoryId: admission.story.id,
          canonicalProjectionId: admission.projection.id,
          canonicalProjectionStatus: admission.projection.status,
        });
      } catch (error) {
        useNotificationStore.getState().pushNotification({
          featureId: 'global-feed', passing: true,
          level: 'error',
          title: 'Not added to Memory',
          message: error instanceof Error ? error.message : 'The article could not be added to Unified Memory.',
        });
        return;
      }
    }
    if (!projectionId) return;
    const status: CanonicalNewsProjectionStatus = ['pending', 'projected', 'skipped', 'failed'].includes(String(article.canonicalProjectionStatus))
      ? article.canonicalProjectionStatus as CanonicalNewsProjectionStatus
      : admission?.projection.status || 'pending';
    setMemoryReviewSection('review');
    setMemoryReviewTarget({ id: projectionId, status });
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', writeCanonicalNewsReviewDeepLink({ id: projectionId, status }));
    }
    setViewMode('memory-review');
  }, [topic, updateArticleCanonical]);

  const openLoadedMemoryReview = useCallback(async () => {
    setMemoryReviewSection('review');
    setMemoryReviewTarget({ id: null, status: 'pending' });
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', writeCanonicalNewsReviewDeepLink({}));
    }
    setViewMode('memory-review');

    if (automaticProjectionEnabled) return;

    const articles = cachedRawPersonalizedArticles;
    if (!articles.length || memoryReviewIntakeController.current) return;

    const controller = new AbortController();
    memoryReviewIntakeController.current = controller;
    setMemoryReviewIntakeLoading(true);
    try {
      let created = 0;
      let reused = 0;
      let failed = 0;
      for (let index = 0; index < articles.length; index += 60) {
        const result = await intelRuntimeClient.admitCanonicalNewsArticles(articles.slice(index, index + 60).map(withCanonicalCardTopics), topic, controller.signal);
        if (controller.signal.aborted) return;
        created += result.diagnostics.created;
        reused += result.diagnostics.reused;
        failed += result.diagnostics.failed;
        updateArticlesCanonical(
          result.articles.filter((article) => article.canonicalProjectionId).map(canonicalUpdateFromArticle),
        );
      }
      setMemoryReviewRefreshToken((value) => value + 1);
      useNotificationStore.getState().pushNotification({
        featureId: 'global-feed', passing: true,
        level: failed ? 'warning' : 'success',
        title: 'Memory Review queue updated',
        message: `${created} new, ${reused} already queued${failed ? `, ${failed} failed` : ''}.`,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      useNotificationStore.getState().pushNotification({
        featureId: 'global-feed', passing: true,
        level: 'error',
        title: 'Memory Review intake failed',
        message: error instanceof Error ? error.message : 'Loaded articles could not be queued for review.',
      });
    } finally {
      if (memoryReviewIntakeController.current === controller) {
        memoryReviewIntakeController.current = null;
        setMemoryReviewIntakeLoading(false);
      }
    }
  }, [automaticProjectionEnabled, cachedRawPersonalizedArticles, topic, updateArticlesCanonical]);

  const [pdf, setPdf] = useState<'' | 'busy' | 'done' | 'failed'>('');
  const handlePrintPDF = async () => {
    setPdf('busy');
    try {
      const { exportToPDF } = await import('../../../utils/pdfExport');
      await exportToPDF('global-feed-content', `global_feed_${topic.toLowerCase()}.pdf`);
      setPdf('done');
      window.setTimeout(() => setPdf((state) => state === 'done' ? '' : state), 3000);
    } catch { setPdf('failed'); }
  };

  const updateFeedRuleList = (key: keyof GlobalFeedFeedRules, value: string, mode: 'toggle' | 'add' | 'remove' = 'toggle') => {
    const normalized = value.trim();
    if (!normalized) return;
    setFeedRules((state) => {
      const current = state[key];
      const exists = current.includes(normalized) || current.includes(normalizeFeedRuleKey(normalized));
      const nextValues = mode === 'remove'
        ? current.filter((item) => item !== normalized && normalizeFeedRuleKey(item) !== normalizeFeedRuleKey(normalized))
        : mode === 'add' || !exists
          ? Array.from(new Set([...current, normalized])).slice(0, key.includes('Keyword') ? 48 : 120)
          : current.filter((item) => item !== normalized && normalizeFeedRuleKey(item) !== normalizeFeedRuleKey(normalized));
      return { ...state, [key]: nextValues };
    });
  };

  // The sources a person can make a rule for: read when the rules open, not at every new page of stories.
  const readRuleSources = useCallback(() => {
    const byId = new Map<string, GlobalFeedSourceRegistryItem>();
    sourceRegistry
      .filter((source) => sourceAllowedByCurrentMode(source, activeRegionPriority, languagePriority))
      .forEach((source) => byId.set(sourceRegistryKey(source), source));
    currentArticles.forEach((article) => {
      const key = article.sourceId || normalizeFeedRuleKey(article.source);
      if (!key || byId.has(key)) return;
      byId.set(key, {
        id: article.sourceId || key,
        name: article.source || article.sourceId || 'Unknown source',
        tags: article.tags,
        language: resolveArticleLanguage(article).language,
        region: activeRegionPriority === 'default' ? 'global' : activeRegionPriority,
        profile: article.sourceProfile,
      });
    });
    return [...byId.values()]
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((source) => ({ id: sourceRegistryKey(source), name: source.name, origin: sourceOrigin(source), find: `${source.name} ${source.id} ${(source.tags || []).join(' ')}`.toLowerCase() }));
  }, [activeRegionPriority, currentArticles, languagePriority, sourceRegistry]);
  const chooseSourceRegion = (value: Exclude<GlobalFeedRegionPriority, 'default'>) => {
    // The four places with a topic of their own open it; the others keep World and move their sources up.
    const [nextTopic, nextRegion] = value === 'global' ? ['WORLD', 'default'] as const : value === 'us' ? ['US', 'us'] as const : value === 'europe' ? ['EU', 'europe'] as const : value === 'asia' ? ['ASIA', 'asia'] as const : ['WORLD', value] as const;
    setTopic(nextTopic); setRegionPriority(nextRegion); setSearchInput(''); setLocalSearchQuery('');
  };

  const topicLabel = activeTopic?.label || (topic === 'ALL' ? 'All' : '') || REGIONS.find((region) => region.value === topic)?.label || topic;
  const regionLabel = REGIONS.find((region) => region.value === topic)?.label || 'Global';
  const activeFilterCount = [qualityFilter !== 'all', biasFilter !== 'all', sourceFilter !== 'all', hideRead].filter(Boolean).length;
  readingFrom.current = { label: activeNiche?.label || topicLabel, items: feedAsOf ? asOfShown : unreadFeed.shown };
  const topicTitle = `${topicLabel} Monitoring`;
  const openInWatch = useCallback((item: VideoItem) => { setWatchFocus(item); setViewMode('watch'); }, []);
  // Each launch from another feature brings its video to the front, also when this window is already open.
  useEffect(() => { if (initialWatchFocus?.key) openInWatch(initialWatchFocus); }, [initialWatchFocus, openInWatch]);
  useEffect(() => {
    const changed = () => setTimelineMemoryRevision((value) => value + 1);
    window.addEventListener('world-memory:invalidated', changed);
    return () => window.removeEventListener('world-memory:invalidated', changed);
  }, []);
  useEffect(() => {
    if (viewMode !== 'timeline') return;
    const owner = new AbortController();
    fetch(`/api/global-feed/timeline/retained?category=${encodeURIComponent(timelineCategory)}`, { credentials: 'same-origin', signal: owner.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((value) => { if (value && !owner.signal.aborted) setTimelineMedia({ category: timelineCategory, videos: Array.isArray(value.videos) ? value.videos : [], posts: Array.isArray(value.posts) ? value.posts : [] }); })
      .catch(() => undefined);
    return () => owner.abort();
  }, [viewMode, timelineCategory, timelineMemoryRevision]);
  const askFeedDesk = viewMode === 'stock-desk' ? 'stock' : viewMode === 'sports-desk' ? 'sports' : undefined;
  const codexStrategies = askFeedDesk === 'stock' && stockResearchContext.view === 'strategies' && !(stockResearchContext.request?.snapshot as {rules?:unknown})?.rules;
  // Strategies opens on its own home (owner, 24 Nov 2026); the conversation opens only when asked, stacked below the desk.
  // A conversation opened in Strategies belongs to it and closes on leaving, so the next tool keeps its full width; a
  // pane that was already open on arrival stays open.
  const strategyPaneOwned = useRef(false), strategyArrivedClosed = useRef(false);
  useEffect(() => {
    if (codexStrategies) { strategyArrivedClosed.current = !askFeedOpen; return; }
    if (strategyPaneOwned.current) { strategyPaneOwned.current = false; setAskFeedOpen(false); setAskFeedExpanded(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codexStrategies]);
  useEffect(() => { if (codexStrategies && askFeedOpen && strategyArrivedClosed.current) strategyPaneOwned.current = true; }, [codexStrategies, askFeedOpen]);

  // Review, Social Feed and the saved list have no feed to read again and no Ask Feed of their own.
  const feedStopped = feedError?.startsWith('Feed loading stopped');
  const feedActions = viewMode !== 'saved' && viewMode !== 'memory-review' && viewMode !== 'social', deskOpen = Boolean(askFeedDesk);
  const feedControlsRef = useRef<HTMLDivElement>(null);
  const [forYouTopics, setForYouTopics] = useState<HTMLDivElement | null>(null);
  // An open menu ends above the bottom edge of the feed, so its last line is never cut.
  const feedMenuRoom = useCallback(() => {
    const row = feedControlsRef.current, shell = row?.closest('.global-feed-shell');
    return row && shell ? Math.max(220, Math.round((shell.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom) / (row.getBoundingClientRect().width / row.offsetWidth || 1) - 14)) : 520;
  }, []);
  useLayoutEffect(() => { if (topicMenuOpen || searchFiltersOpen) feedControlsRef.current?.style.setProperty('--feed-menu-room', `${feedMenuRoom()}px`); }, [topicMenuOpen, searchFiltersOpen, feedMenuRoom]);

  const askFeedButtonLabel = askFeedDesk === 'stock' ? 'Ask Feed about Stock Desk' : askFeedDesk === 'sports' ? 'Ask Feed about Sports Desk' : 'Ask Feed about Global News';

  return (
    <div className="global-feed-shell global-feed-performance liquid-app-scope flex h-full flex-col text-(--ge-ink)" id="global-feed-content">
      {settingsOpen&&<React.Suspense fallback={null}><GlobalFeedSettings onClose={()=>setSettingsOpen(false)}/></React.Suspense>}

      <header className="global-feed-header shrink-0">
        <div className="global-feed-topbar">
            <FeedSections label="Global Feed sections" active={viewMode} sections={SECTIONS.map(([id, label]) => ({
              id, label, first: id === 'stock-desk' || id === 'sports-desk',
              // Pointing at Radio asks for its stations ahead (the topic it will show), so the list is there on the click.
              ...(id === 'radio' ? { onAhead: () => warmRadioStations(radioQueryFor(viewMode === 'for-you' ? previousLiveView.current.topic : topic)) } : {}),
              // "Review" keeps the tab row uncrowded; its name and tooltip still say what it reviews.
              ...(id === 'memory-review' ? { onAhead: warmMemoryReview, name: 'Memory Review', title: 'Memory Review: check what the feed saved to Unified Memory' } : {}),
            }))} onChoose={id => {
              setFeedSearch(null);
              if (id === viewMode) return;
              if (id === 'memory-review') {
                void openLoadedMemoryReview();
                return;
              }
              if (id !== 'memory-review' && typeof window !== 'undefined') {
                window.history.replaceState(null, '', writeCanonicalNewsReviewDeepLink({}));
                setMemoryReviewTarget({ id: null, status: 'pending' });
              }
              if(id==='for-you'){previousLiveView.current={topic,page:feedPage};setTopic('ALL');setFeedPage(0);setSearchInput('');setLocalSearchQuery('');}
              else if(viewMode==='for-you'){setTopic(previousLiveView.current.topic);setFeedPage(previousLiveView.current.page);}
              if(id==='lens')leaveCoverageStory();
              setViewMode(id as GlobalFeedViewMode);
            }} />

          <div className="global-command-row">
            {/* These tabs have no second row, so their search shares the first one. */}
            {(viewMode === 'memory-review' || (viewMode === 'social' && feedSearch)) && <div className="global-search-inline"><GlobalFeedSearchBox value={feedSearchInput} onChange={changeFeedSearch} onSubmit={submitFeedSearch} onPreview={setFeedSearch} /></div>}
            {feedActions && viewMode !== 'radio' && !deskOpen && <button type="button" onClick={() => viewMode === 'watch' ? setWatchAgain((value) => value + 1) : void fetchNews(topic, true)} className="feed-icon-button" title="Read the sources again" aria-label={feedRefreshing ? 'Refreshing Global Feed' : 'Refresh Global Feed'} aria-busy={feedRefreshing} disabled={feedRefreshing}>
              <RefreshCw className={feedRefreshing ? 'animate-spin' : ''} />
            </button>}
            <FeedMoreMenu alerts={{ unseen: alertCounts.unseen, onOpen: () => { setTopicMenuOpen(false); openAlerts(); } }}
              translate={feedActions && !deskOpen ? { on: autoTranslate, busy: translationLoading, onToggle: () => setAutoTranslate((enabled) => !enabled) } : undefined}
              memory={viewMode !== 'stock-desk'} print={{ busy: pdf === 'busy', onPrint: () => void handlePrintPDF() }} onSettings={() => setSettingsOpen(true)} />
            {feedActions && <button
              type="button"
              onClick={() => {if(askFeedDesk==='stock'&&!askFeedOpen&&stockResearchContext.request)reviewStockContext(stockResearchContext.request,true);else setAskFeedOpen(value=>!value);}}
              className="ge-btn feed-ask-button"
              title={askFeedButtonLabel}
              aria-label={`${askFeedButtonLabel}${askFeedSelected.length ? `, ${askFeedSelected.length} stories attached` : ''}`}
              aria-expanded={askFeedOpen}
              aria-controls="ask-feed-pane"
            >
              <Sparkles aria-hidden="true" />
              <span>Ask Feed</span>{askFeedSelected.length ? <b>{askFeedSelected.length}</b> : null}
            </button>}
          </div>
        </div>
        {/* Notices on the sidebar's card material; the label carries the meaning, not a tinted box. */}
        {translationError && (
          <div className="global-feed-notice" role="alert" data-tone="warning">
            <strong>Translation failed</strong> {translationError}
          </div>
        )}

        {viewMode === 'wire' && liveWire.problem && <div className="global-feed-notice" role="status" data-tone="warning">
          {liveWire.problem} <button type="button" className="feed-quiet-button" onClick={liveWire.refresh}>Retry live updates</button>
        </div>}

        {/* Said once: with no story to show, the page itself says it. */}
        {feedError && (activeFeedArticles.length > 0 || !['feed', 'wire', 'for-you'].includes(viewMode)) && (
          <div className="global-feed-notice" role="alert" data-tone="error" title={feedError}>
            <strong>{feedStopped ? 'Feed loading stopped.' : 'The latest reporting could not be read.'}</strong>{activeFeedArticles.length ? ' These stories are from the last read.' : ''}
          </div>
        )}

        {/* Watch keeps the category row (changing Cyber to Sports changes its videos, as it changes the other modes); article search does not apply to it. */}
        {viewMode === 'for-you' && <div className="global-search-control-grid">
          {/* For You puts its own topics here (its component owns them). */}
          <div className="feed-topics-slot" ref={setForYouTopics} />
          <div className="feed-find"><div className="global-search-stack"><GlobalFeedSearchBox value={feedSearchInput} onChange={changeFeedSearch} onSubmit={submitFeedSearch} onPreview={setFeedSearch} /></div></div>
        </div>}
        {viewMode !== 'for-you' && viewMode !== 'saved' && viewMode !== 'memory-review' && viewMode !== 'social' && viewMode !== 'sports-desk' && viewMode !== 'stock-desk' && (
          <div className="global-search-control-grid" ref={feedControlsRef}>
            <div className="global-topic-tabs ge-tabs feed-topic-tabs">
              {(viewMode === 'timeline' ? TIMELINE_TOPICS : feedItems).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  {...(viewMode === 'radio' ? { onPointerEnter: () => warmRadioStations(radioQueryFor(item.value)), onFocus: () => warmRadioStations(radioQueryFor(item.value)) } : {})}
                  onClick={() => {
                    if(viewMode==='lens')leaveCoverageStory();
                    if (viewMode === 'timeline') {
                      setTimelineCategory(item.value as GlobalFeedTimelineCategory);
                      if (item.value === 'ALL') {
                        setSearchInput('');
                        setLocalSearchQuery('');
                        return;
                      }
                    }
                    if (item.value === 'ALL') {
                      onSurfaceChange('news');
                      setTopic('ALL');
                      setSearchInput('');
                      setLocalSearchQuery('');
                      return;
                    }
                    if (item.value === 'SPORTS') {
                      onSurfaceChange('sports');
                    } else {
                      onSurfaceChange('news');
                    }
                    setTopic(item.value);
                    setSearchInput('');
                    setLocalSearchQuery('');
                  }}
                  aria-pressed={viewMode === 'timeline' ? timelineCategory === item.value : topic === item.value}
                  className="ge-tab"
                >
                  {topicSet.topics.find((entry) => entry.id === item.value)?.label || item.label}
                </button>
              ))}
              {viewMode !== 'timeline' && <button type="button" className="feed-topic-edit" aria-label="Edit topics" title="Edit topics, keywords and niches" aria-expanded={topicMenuOpen} onPointerEnter={() => { void FeedTopicMenu.preload(); }} onFocus={() => { void FeedTopicMenu.preload(); }} onClick={() => setTopicMenuOpen((open) => !open)}><ChevronDown className="h-4 w-4" /></button>}
            </div>
            {topicMenuOpen && viewMode !== 'timeline' && <React.Suspense fallback={null}><FeedTopicMenu activeTopicId={topic} onClose={() => setTopicMenuOpen(false)} /></React.Suspense>}
            {viewMode !== 'timeline' && activeTopic && activeTopic.niches.length > 0 && <div className="feed-niche-row" role="group" aria-label={`${activeTopic.label} niches`}>
              <button type="button" className={!activeNiche ? 'is-active' : ''} aria-pressed={!activeNiche} onClick={() => setNicheId(null)}>All {activeTopic.label}</button>
              {activeTopic.niches.map((niche) => <button key={niche.id} type="button" className={niche.id === activeNicheId ? 'is-active' : ''} aria-pressed={niche.id === activeNicheId} title={niche.keywords.join(', ')} onClick={() => setNicheId(niche.id === activeNicheId ? null : niche.id)}>{niche.label}</button>)}
            </div>}
            <div className="feed-find">
            {viewMode === 'watch' && <div className="global-search-stack"><GlobalFeedSearchBox value={feedSearchInput} onChange={changeFeedSearch} onSubmit={submitFeedSearch} onPreview={setFeedSearch} /></div>}
            {viewMode === 'radio' && <div className="global-search-stack"><RadioSearchBox value={radioSearchInput} onChange={setRadioSearchInput} onSubmit={setRadioSearch} /></div>}
            {viewMode !== 'watch' && viewMode !== 'radio' && <div className="global-search-stack" ref={searchStackRef}>
              <InvestigationScopeControl/>
              <form onSubmit={handleSearch} className={`global-search-box ${searchFiltersOpen ? 'is-expanded' : ''}`}>
                <UnifiedSearch
                  host="global-feed"
                  className="global-unified-search"
                  ariaLabel="Search news and Memory"
                  placeholder="Search the feed"
                  value={searchInput}
                  onChange={(value) => { if(viewMode==='lens')leaveCoverageStory(); setSearchInput(value); setLocalSearchQuery(value.trim()); if (!value) setFeedSearch(null); }}
                  groups={() => [{ id: 'articles', label: 'In the feed', items: filteredCurrentArticles.filter((article, index, all) => all.findIndex((other) => other.title.trim().toLowerCase() === article.title.trim().toLowerCase()) === index).slice(0, 5).map((article) => ({ id: article.id, label: article.title, detail: [article.source, article.pubDate ? new Date(article.pubDate).toLocaleDateString() : ''].filter(Boolean).join(' · '), onSelect: () => readArticle(article) })) }]}
                  onSubmit={(query) => { setSearchFiltersOpen(false); setLocalSearchQuery(query); if (query.trim().length >= 2) submitFeedSearch(query.trim()); }}
                  onRecent={(query) => { setSearchFiltersOpen(false); setFeedSearch(query); }}
                  submitLabel={(query) => `Search every Global Feed tab and the web for “${query}”`}
                  onOpenRecord={openSuggestedRecord}
                />
                {retainedSearch.failed&&<button type="button" className="global-clear-search" onClick={retainedSearch.retry}>Retry search</button>}
                <button type="button" className="feed-filter-button" data-on={activeFilterCount > 0 || undefined} title="Filter article results" aria-label="Filter article results" aria-expanded={searchFiltersOpen} onClick={() => setSearchFiltersOpen(value => !value)}><SlidersHorizontal aria-hidden="true" />{activeFilterCount ? <b>{activeFilterCount}</b> : null}</button>
              </form>
              {searchFiltersOpen && (
                <div className="global-filter-panel">
                  <div className="global-filter-grid">
                    <label>
                      Quality
                      <select value={qualityFilter} onChange={(event) => setQualityFilter(event.target.value as GlobalFeedQualityFilter)}>
                        <option value="all">Any quality</option>
                        <option value="profiled">Profiled only</option>
                        <option value="high">High factuality</option>
                        <option value="mixed">Mixed factuality</option>
                        <option value="unknown">Unrated only</option>
                      </select>
                    </label>
                    <label>
                      Bias
                      <select value={biasFilter} onChange={(event) => setBiasFilter(event.target.value as GlobalFeedBiasFilter)}>
                        <option value="all">Any bias</option>
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                        <option value="unknown">Unrated</option>
                      </select>
                    </label>
                    <label>
                      Source type
                      <select value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value as GlobalFeedSourceFilter)}>
                        <option value="all">All sources</option>
                        <option value="configured">Publisher feeds</option>
                        <option value="web-discovery">Web discovery</option>
                      </select>
                    </label>
                    {/* Live Wire always runs by time, so it offers no sort. */}
                    {viewMode !== 'wire' && <label>
                      Sort
                      <select value={sortMode} onChange={(event) => setSortMode(event.target.value as GlobalFeedSortMode)}>
                        <option value="relevance">Relevance</option>
                        <option value="newest">Newest</option>
                        <option value="source">Source name</option>
                      </select>
                    </label>}
                    <label title="Leave out the articles you opened to read. They stay saved.">
                      Read articles
                      <select value={hideRead ? 'hide' : 'show'} onChange={(event) => chooseHideRead(event.target.value === 'hide')}>
                        <option value="show">Show read</option>
                        <option value="hide">Hide read</option>
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </div>}
            {viewMode !== 'watch' && viewMode !== 'radio' && <FeedSourcesMenu
              regions={SOURCE_REGIONS} region={activeRegionPriority === 'default' ? 'global' : activeRegionPriority} onRegion={chooseSourceRegion}
              languages={LANGUAGE_PRIORITY_OPTIONS} language={languagePriority} onLanguage={(value) => setLanguagePriority(value)}
              rules={feedRules} isRuled={(key, id) => feedRules[key].some((item) => normalizeFeedRuleKey(item) === normalizeFeedRuleKey(id))} onRule={updateFeedRuleList}
              readSources={readRuleSources} room={feedMenuRoom} onOpen={() => { setSearchFiltersOpen(false); setTopicMenuOpen(false); }}
              onReset={() => { setTopic('WORLD'); setLanguagePriority('any'); setRegionPriority('default'); setFeedRules(DEFAULT_FEED_RULES); }} />}
            </div>
          </div>
        )}
      </header>
      {/* What a refresh or a print did: a quiet line at the bottom, over no control. */}
      {(feedRefreshStatus || pdf) && <span role="status" className="global-refresh-notice" data-html2canvas-ignore>{pdf === 'busy' ? 'Making the PDF' : pdf === 'done' ? 'PDF saved' : pdf === 'failed' ? 'The PDF was not saved. Try again.' : held.waiting.length ? feedRefreshStatus.replace(/^\d+ new (?:story|stories) · /, '') : feedRefreshStatus}</span>}

      {/* The stacked strategy layout applies only while its conversation is open: closing the conversation in Strategies
          shrank the desk to its header and left a blank screen (owner, 24 Nov 2026). */}
      <div className="ask-feed-layout" data-desk={askFeedDesk}>
      <React.Suspense fallback={viewMode === 'memory-review' ? <div className="min-h-0 flex-1" aria-busy="true" /> : <div className="min-h-0 flex-1 overflow-hidden p-5"><LoadingSkeleton label="Opening the selected feed view" shape="cards" /></div>}><main
        key={viewMode}
        ref={feedScrollRef}
        data-feed-scroll=""
        className={`global-feed-scroll min-h-0 flex-1 ${viewMode === 'wire' || viewMode === 'memory-review' || viewMode === 'sports-desk' || viewMode === 'stock-desk' || (viewMode === 'social' && !feedSearch) ? 'flex flex-col h-full p-4 overflow-hidden' : 'overflow-y-auto custom-scrollbar p-5'}`}
      >
        <FeedPart name={feedSearch ? 'The results' : SECTIONS.find(([id]) => id === viewMode)?.[1] || 'This section'} about={`${topic}|${feedSearch || ''}`}>
        {feedSearch ? (
          <GlobalFeedSearchResults key={feedSearch} query={feedSearch} submitted={feedSearch === submittedQuery} onClose={() => setFeedSearch(null)} onSearch={(query) => {
            setFeedSearch(query);
            if (['for-you', 'watch', 'memory-review', 'social'].includes(viewMode)) setFeedSearchInput(query);
            else { setSearchInput(query); setLocalSearchQuery(query); }
          }}
            onOpenArticle={readArticle} onOpenVideo={(item) => { setFeedSearch(null); openInWatch(item); }} onOpenRecord={(objectId) => openWindow('files', 'Unified Files', { objectId })} />
        ) : viewMode === 'watch' ? (
          <React.Suspense fallback={<LoadingSkeleton label="Opening Watch" shape="media" />}>
            <GlobalFeedWatch category={topicCategory} match={activeNiche?.keywords} onAsk={askAboutArticle} focus={watchFocus} again={watchAgain} onOpenAsset={(symbol) => { setStockResearchSymbol(symbol); setViewMode('stock-desk'); }} />
          </React.Suspense>
        ) : viewMode === 'radio' ? (
          <React.Suspense fallback={<LoadingSkeleton label="Opening Radio" shape="rows" />}>
            <RadioView query={radioQuery} label={topicLabel} niche={activeNiche?.label} searched={radioSearch} onClearSearch={() => { setRadioSearch(''); setRadioSearchInput(''); }} playback={radio}
              onPlay={playRadio} onToggle={toggleRadio} onAsk={askAboutArticle} onFull={() => setRadioFull(true)} />
          </React.Suspense>
        ) : viewMode === 'social' ? (
          <GlobalFeedSocial onOpenExternalApps={(app) => openWindow('flash-wire', 'EXTERNAL APPS', app ? { tab: app } : undefined)} onSearchFeed={(query) => { submitFeedSearch(query); setFeedSearchInput(query); }} />
        ) : viewMode === 'stock-desk' ? (
          <React.Suspense fallback={<LoadingSkeleton label="Opening Stock Desk" shape="chart" />}>
            <StockDesk embedded onResearch={reviewStockContext} onResearchContext={setStockResearchContext} researchSymbol={stockResearchSymbol||initialMarketContext?.symbol} initialMarketContext={initialMarketContext}/>
          </React.Suspense>
        ) : viewMode === 'sports-desk' ? (
          <React.Suspense fallback={<LoadingSkeleton label="Opening Sports Desk" shape="table" />}>
            <SportsDesk onResearchContext={setSportsResearchContext}/>
          </React.Suspense>
        ) : viewMode === 'memory-review' ? (
          <MemoryReviewWorkspace
            target={memoryReviewTarget} section={memoryReviewSection} onSection={setMemoryReviewSection}
            refreshToken={memoryReviewRefreshToken} intakeLoading={memoryReviewIntakeLoading}
            automaticProjectionEnabled={automaticProjectionEnabled} automaticProjectionBusy={automaticProjectionBusy} automaticProjectionMessage={automaticProjectionMessage}
            automaticProjectionFailures={[...automaticProjectionFailures.values()]}
            onRetryAutomaticProjection={() => {
              for (const key of automaticProjectionFailures.keys()) automaticallyAttemptedRevisions.current.delete(key);
              setAutomaticRetryToken(value => value + 1);
            }}
            onAutomaticProjectionChange={changeAutomaticProjectionPreference}
            onRead={(source: ReviewSource) => readArticle({ id: source.url || source.title, title: source.title, link: source.url || '', url: source.url, source: source.publisher, publisherDisplayName: source.publisher, pubDate: source.publishedAt || '', contentSnippet: '', image: source.imageUrl || '' })}
            onRecord={(objectId: string) => openWindow('files', 'Unified Files', { objectId })}
            savedCount={savedList.count}
            saved={<>
            {savedList.removed && <p role="status" className="memory-review-saved-note">Removed from your saved articles: {savedList.removed.title} <button type="button" className="feed-quiet-button" onClick={savedList.removed.undo}>Undo</button></p>}
            {savedList.notice && <p role="status" className="memory-review-saved-note">{savedList.notice}</p>}
            {savedShown.length ? <ArticleGrid articles={savedShown} saved onSave={savedList.remove} onOpen={readSavedArticle} onCoverage={viewCoverage} onAsk={askAboutArticle} /> : !savedList.unavailable.length && !savedList.notice && <EmptyState title="No saved articles" description="An article that you save in the Reader stands here." />}
            {savedList.unavailable.length > 0 && <section className="memory-review-saved-unavailable" aria-label="Saved articles that are unavailable">
              <h3>Unavailable <span>{savedList.unavailable.length}</span></h3>
              <ul>{savedList.unavailable.map(({ ref, reason }) => <li key={(ref.articleId || ref.url || ref.title) + '@' + ref.savedAt}><strong>{ref.title}</strong><span>{[ref.publisher, savedArticleDate(ref.publishedAt)].filter(Boolean).join(' · ')}</span><small>{reason}</small><button type="button" className="feed-quiet-button" aria-label={`Remove ${ref.title} from your saved articles`} onClick={() => savedList.remove({ title: ref.title, link: ref.url || '', canonicalArticleId: ref.articleId })}>Remove</button></li>)}</ul>
            </section>}
            </>}
          />
        ) : viewMode === 'timeline' ? (
          <GlobalFeedTimeline selectedEvidence={selectedEvidence} records={timelineShown} query={localSearchQuery} category={timelineCategory} loading={timelineHydrating} onOpen={readArticle} onSave={openArticleMemoryReview} onAsk={askAboutArticle}
            media={timelineMedia?.category === timelineCategory ? timelineMedia : undefined} onPlayVideo={openInWatch} onOpenRecord={(objectId) => openWindow('files', 'Unified Files', { objectId })} />
        ) : viewMode === 'for-you' ? (
          <ForYouView refresh={forYouRefresh} shown={forYouShown} topicsSlot={forYouTopics} query={feedSearchInput} onQuery={setFeedSearchInput} onWatch={openInWatch} onSports={()=>setViewMode('sports-desk')} onTopic={value=>{setTopic(value);setFeedPage(0);}} articles={personalizedArticlePool.length?personalizedArticlePool:activeFeedArticles} onOpen={readForYou} onCoverage={viewCoverage} onAsk={askAboutArticle} onSave={openArticleMemoryReview} onBrowse={value=>{setTopic(value);setViewMode('feed');setFeedPage(0);}} onMarket={symbol=>{setTopic('FINANCE');setStockResearchSymbol(symbol);setViewMode('stock-desk');}} hasMore={currentPageMeta?.hasMore??false} loading={loading||older.loading} error={older.error} outage={Boolean(feedError)} pages={feedPage+1} onMore={loadOlder} onCheck={()=>fetchNews(topic,true)} checking={feedRefreshing}/>
        ) : viewMode === 'lens' ? (
          coverageLaunch && alertStory.state !== 'ready' ? alertStory.state === 'loading' ? <LoadingSkeleton label="Reading the reports of this alert" shape="cards" count={4} />
            : <EmptyState title="The story of this alert is unavailable" description={alertStory.error} action={{ label: 'Try again', onClick: alertStory.retry }} />
          : <CoverageView key={coverageLaunch ? `alert-${coverageLaunch.at}` : coverageSeed?.id||'browse'} section={topic} sectionName={topic === 'ALL' ? '' : topicLabel} layer={coverage!.layer} articles={coverage!.articles} initialArticleId={coverageLaunch ? alertStory.articles[0]?.id : coverageSeed?.id} pages={coveragePool?1:feedPage+1} hasMore={coveragePool?false:currentPageMeta?.hasMore??false} loading={loading||older.loading} error={older.error} onMore={loadOlder} onOpen={readArticle} onAsk={askAboutArticles} />
        ) : feedAsOf && (viewMode === 'feed' || viewMode === 'wire') ? (
          asOfFeed.loading ? (
            <div className="feed-waiting">
              <p className="feed-selection-controls" role="status" aria-live="polite">Reading saved reporting published by {asOfWords(feedAsOf)}…</p>
              <LoadingSkeleton label="Reading saved reporting" shape="cards" count={9} decorative />
            </div>
          ) : asOfFeed.failed ? (
            <EmptyState title="Saved reporting is unavailable" description={`The reporting saved by ${asOfWords(feedAsOf)} could not be read just now. Nothing was changed.`} action={{ label: 'Retry', onClick: asOfFeed.retry }} />
          ) : !asOfShown.length ? (
            <>
              <div className="feed-selection-controls"><span>As of {asOfWords(feedAsOf)}</span><span className="feed-row-actions"><FeedDates days={feedDayWindow} onDays={setFeedDayWindow} asOf={feedAsOf} onAsOf={setFeedAsOf} /></span></div>
              <EmptyState title={`Nothing saved from ${feedDayWindow === null ? 'before' : 'this window up to'} ${asOfWords(feedAsOf)}`}
                description={asOfFeed.articles.length ? `${asOfFeed.articles.length} saved ${asOfFeed.articles.length === 1 ? 'article is' : 'articles are'} from that time, but none match ${topicLabel} and the current filters.` : 'The app holds no reporting published in this window. Widen the Published window or choose another date.'}
                action={{ label: 'Back to today', onClick: () => setFeedAsOf(undefined) }} />
            </>
          ) : (
            <>
              <ArticleGrid articles={asOfShown} dayWindow={{ days: feedDayWindow, onChange: setFeedDayWindow, hidden: 0, asOf: { value: feedAsOf, onChange: setFeedAsOf } }} onOpen={readArticle} onCoverage={viewCoverage} onSave={openArticleMemoryReview} onAsk={askAboutArticle} />
              {asOfFeed.hasMore && <div className="feed-as-of-more"><button type="button" className="ge-btn" disabled={asOfFeed.loadingMore} onClick={asOfFeed.loadMore}>{asOfFeed.loadingMore ? 'Reading older reporting…' : 'Show older reporting'}</button></div>}
            </>
          )
        ) : (loading&&!localSearchQuery&&(viewMode !== 'wire' || !activeFeedArticles.length)) || (scopedNews.loading&&!activeFeedArticles.length) || (retainedSearch.loading&&!activeFeedArticles.length) ? (
          <div className="feed-waiting">
            <div className="feed-selection-controls">
            <p className="m-0" role="status" aria-live="polite">
              {localSearchQuery?'Searching saved articles…':'Collecting the latest reporting…'}
            </p>
            <button type="button" className="feed-quiet-button feed-row-actions" onClick={() => {
              if(localSearchQuery){retainedSearch.stop();return;}
              const controller = feedRequestController.current;
              feedRequestController.current = null;
              controller?.abort();
              setLoading(false);
              setFeedError('Feed loading stopped. Retry when ready.');
            }}>{localSearchQuery?'Stop search':'Stop waiting'}</button>
            </div>
            <LoadingSkeleton label={localSearchQuery?'Searching saved articles':'Collecting the latest reporting'} shape="cards" count={9} decorative />
          </div>
        ) : !activeFeedArticles.length && !localSearchQuery && !investigationLens.focus ? (
          <EmptyState title={feedStopped ? 'Feed loading stopped' : feedError ? 'Feed temporarily unavailable' : activeNiche ? `No recent ${activeNiche.label} articles` : `No ${topicLabel} articles now`}
            description={feedStopped ? 'No stories are saved for this view yet.' : feedError ? 'The latest reporting could not be read, and no stories are saved for this view.'
              : activeNiche ? `No recent ${topicLabel} article mentions ${activeNiche.keywords.slice(0, 3).join(', ')}. Edit the niche's keywords, or see every ${topicLabel} article.`
              : feedFiltersActive ? 'No loaded reports match these filters. Adjust the filters or check again.' : 'No reports were returned for this topic. Check the sources again or choose another topic.'}
            action={feedError ? { label: 'Try again', onClick: () => void fetchNews(topic, true) } : activeNiche ? { label: `All ${topicLabel}`, onClick: () => setNicheId(null) } : { label: 'Check again', onClick: () => void fetchNews(topic, true) }} />
        ) : !activeFeedArticles.length ? (
          <EmptyState
            action={localSearchQuery ? { label: 'Search all saved records in Unified Files', onClick: () => openWindow('files', 'Unified Files', { query: localSearchQuery }) } : undefined}
            title="No matching articles"
            description={localSearchQuery ? retainedSearch.failed ? `Saved articles cannot be searched now. No loaded article matches "${localSearchQuery}" with these filters.` : `No loaded or saved article matches "${localSearchQuery}" with these filters. Ask Feed can look further.` : investigationLens.focus?'No available reporting matches this investigation and the current filters. Adjust the shared scope in the sidebar Investigation panel.':'No articles match the current filters.'}
          />
        ) : !listedArticles.length ? (
          <><div className="feed-selection-controls"><FeedChecked at={pageCacheEntry?.generatedAt} /><span className="feed-row-actions"><FeedDates days={feedDayWindow} onDays={setFeedDayWindow} disabledReason={feedDayWindowExempt || undefined} asOf={feedAsOf} onAsOf={setFeedAsOf} /></span></div>
          <EmptyState
            action={{ label: windowedFeed.widerStop === undefined ? 'Show any date' : `Show ${dayWindowLabel(windowedFeed.widerStop).replace(/^./, letter => letter.toLowerCase())}`, onClick: () => setFeedDayWindow(windowedFeed.widerStop ?? null) }}
            title={`Nothing published ${feedDayWindow === 1 ? 'today' : feedDayWindow === 2 ? 'today or yesterday' : 'in this window'}`}
            description={`${windowedFeed.hidden} older ${windowedFeed.hidden === 1 ? 'article is' : 'articles are'} loaded for this view and ${windowedFeed.hidden === 1 ? 'stays' : 'stay'} saved. Choose a longer time to see ${windowedFeed.hidden === 1 ? 'it' : 'them'}.`}
          /></>
        ) : viewMode === 'wire' ? (
          <>
            <React.Suspense fallback={null}><LiveNowStrip category={topicCategory} onWatch={openInWatch} /></React.Suspense>
            <GlobalFeedLiveWire articles={unreadFeed.shown} key={listKey}
              onShowRead={unreadFeed.hidden ? () => chooseHideRead(false) : undefined}
              onOpen={(article, items) => readFrom(article, { label: activeNiche?.label || topicLabel, items })} onCoverage={viewCoverage} onSave={openArticleMemoryReview} onAsk={askAboutArticle}
              checked={<span title="Most recent read of collected canonical articles"><FeedChecked at={liveWire.checkedAt ?? pageCacheEntry?.generatedAt} /></span>} alerts={<button type="button" className="feed-quiet-button" title="Open shared news alerts" onClick={() => openAlerts()}>Alerts{alertCounts.unseen ? ` · ${alertCounts.unseen}` : ''}</button>} dates={<FeedDates days={feedDayWindow} onDays={setFeedDayWindow} disabledReason={feedDayWindowExempt || undefined} asOf={feedAsOf} onAsOf={setFeedAsOf} />}
              top={feedTop} end={<FeedEnd mode={olderMode} shown={listedArticles.length + feedPage} onMore={loadOlder} error={older.error} noun="reports" ended={endWords} action={widerWindow === undefined ? undefined : { label: 'Show older', onClick: showOlderDays }} />} />
          </>
        ) : (
          <>
            {feedTop}
            <ArticleGrid articles={unreadFeed.shown} later={unreadFeed.later} checkedAt={pageCacheEntry?.generatedAt} readFilter={{ on: hideRead, hidden: unreadFeed.hidden }} dayWindow={{ days: feedDayWindow, onChange: setFeedDayWindow, hidden: windowedFeed.hidden, disabledReason: feedDayWindowExempt || undefined, asOf: { value: feedAsOf, onChange: setFeedAsOf } }} onOpen={readArticle} onCoverage={viewCoverage} onSave={openArticleMemoryReview} onAsk={askAboutArticle} />
            {isConfiguredFeedTopic(topic) && listHeld && <FeedEnd mode={olderMode} shown={listedArticles.length + feedPage} onMore={loadOlder} error={older.error} ended={endWords} action={widerWindow === undefined ? undefined : { label: 'Show older', onClick: showOlderDays }}>
              <LoadingSkeleton label="Loading older stories" shape="cards" count={3} decorative />
            </FeedEnd>}
          </>
        )}
        </FeedPart>
      </main></React.Suspense>
      {askFeedOpen && <div className="ask-feed-divider" role="separator" aria-orientation="vertical" aria-label="Resize Ask Feed" tabIndex={0} onPointerDown={resizeAskFeed} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { const next = Math.max(300, Math.min(900, askFeedWidth + (event.key === 'ArrowLeft' ? 24 : -24))); setAskFeedWidth(next); window.localStorage.setItem('global-ask-feed-width', String(next)); } }} />}
      <div id="ask-feed-pane" ref={askFeedPaneRef} data-arrives={askFeedArrives} data-open={askFeedOpen} data-expanded={askFeedExpanded} data-resizing={askFeedResizing} style={{ '--ask-feed-width': `${askFeedWidth}px` } as React.CSSProperties} className="ask-feed-pane-slot"><React.Suspense fallback={<div role="status" className="p-4 text-(--ge-ink-3)">Opening Ask Feed…</div>}>{(askFeedOpen || askFeedVisited) && <FeedPart name="Ask Feed"><AskFeedPane active={askFeedOpen} asOf={feedAsOf} expanded={askFeedExpanded} onToggleExpanded={() => setAskFeedExpanded(value => !value)} selected={askFeedSelected} availableStories={askFeedStoryChoices} desk={askFeedDesk} stockContext={stockResearchContext} stockDraft={stockResearchDraft} sportsContext={sportsResearchContext} onStockSymbol={chooseResearchSymbol} screenStories={askFeedOpen ? askFeedDesk ? currentArticles : viewMode === 'for-you' ? (forYouShown.current.length ? forYouShown.current : activeFeedArticles) : viewMode === 'saved' ? savedShown : viewMode === 'lens' ? coverageArticles : readingFrom.current.items : EMPTY_ARTICLES} screenSection={viewMode + ' ' + topic} onRemove={id => setAskFeedSelected(items => items.filter(item => item.id !== id))} onClear={() => setAskFeedSelected([])} onClose={() => setAskFeedOpen(false)} onOpenStory={readArticle} onAddStory={askAboutArticle} /></FeedPart>}</React.Suspense></div>
      </div>
      {radio && <React.Suspense fallback={null}><RadioPlayer /></React.Suspense>}
    </div>
  );
}

export interface GlobalFeedProps {
  initialSurface?: GlobalFeedSurface;
  initialTopic?: string;
  initialView?: GlobalFeedViewMode;
  selectedEvidence?:unknown;
  initialMarketContext?:import('../../../shared/investigationContext').InvestigationMarketContext;
  /** Memory review opens on this status (an attention item's 'See the error' opens the failed articles). */
  initialReviewStatus?: CanonicalNewsProjectionStatus;
  /** The decision an alert or the attention list named; `at` makes a second press a new request. */
  initialReviewFocus?: { focus: string | null; at: number };
  /** A video to open in Watch (World Map's Geo Feed). */
  initialWatchFocus?: VideoItem;
  /** The alert whose story Coverage Lens opens with; `at` makes a second press a new request. */
  initialCoverage?: CoverageLaunch;
}

export default function GlobalFeed({ initialSurface = 'news', initialTopic, initialView,initialMarketContext,selectedEvidence,initialReviewStatus,initialReviewFocus,initialWatchFocus,initialCoverage }: GlobalFeedProps) {
  // Loaded ahead, so opening a story in Coverage does not wait on a chunk.
  useEffect(()=>scheduleOwnedIdleTask(()=>{void loadCoverageView().catch(()=>undefined);},1_000,2_000),[]);
  const evidence=investigationContextSchema.safeParse(selectedEvidence);
  // Opened without a chosen view (the sidebar, the route): back to where the operator was in this window, else For You,
  // which is also where a new start of the app opens (owner, 6 Dec 2026). The Sports route opens its own Live Feed.
  const [place] = useState(() => resolveGlobalFeedSurface(initialSurface) === 'news' && !initialTopic && !initialView ? readFeedPlace() : null);
  const [surface, setSurface] = useState<GlobalFeedSurface>(() => place?.topic === 'SPORTS' ? 'sports' : resolveGlobalFeedSurface(initialSurface));
  const openedSurface = useRef(initialSurface);
  // Fixed at opening: choosing the Sports topic changes the surface, and must not count as a new launch.
  const [openingView] = useState<GlobalFeedViewMode>(() => resolveGlobalFeedSurface(initialSurface) === 'news' ? 'for-you' : 'feed');

  useEffect(() => {
    if (openedSurface.current === initialSurface) return;
    openedSurface.current = initialSurface;
    setSurface(resolveGlobalFeedSurface(initialSurface));
  }, [initialSurface]);

  return (
    <div className="h-full min-h-0 text-(--ge-ink)" data-global-feed-surface={surface}>
      <GlobalNewsFeed selectedEvidence={evidence.success?evidence.data:undefined} surface={surface} onSurfaceChange={setSurface} initialTopic={initialTopic} initialView={initialView || openingView} initialMarketContext={initialMarketContext} initialReviewStatus={initialReviewStatus} initialReviewFocus={initialReviewFocus} initialPlace={place} initialWatchFocus={initialWatchFocus} initialCoverage={initialCoverage} />
    </div>
  );
}

function EmptyState({ title, description, action }: { title: string; description: string; action?: { label: string; onClick(): void } }) {
  return (
    <div className="feed-empty">
      <h2>{title}</h2>
      <p>{description}</p>
      {action && <button type="button" className="ge-btn" onClick={action.onClick}>{action.label}</button>}
    </div>
  );
}
