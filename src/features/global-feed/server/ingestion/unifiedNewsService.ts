import { publicationBand, publicationTime } from '../../shared/publicationFreshness';
import { normalizeCanonicalNewsUrl } from '../../runtime/canonical-news/canonicalNewsIdentity';
import { decodeHtmlText, readableFeedSnippet } from '../../../../shared/htmlText';
import { compareNewsPromotion, isPromotionalNews } from "../../../../shared/newsPromotion";
import { isStoryImage } from "../../../../shared/newsStoryImage";
import { plainestReport } from "../../../../shared/storyLead";
import Parser from "rss-parser";
import YahooFinance from "yahoo-finance2";
import { FeedMemory } from './feedMemory';
import { BoundedJsonTtlCache } from "../../../../platform/cache/server/boundedJsonTtlCache";
import { IdleSessionRegistry } from "../../../../platform/cache/server/idleSessionRegistry";
import * as cheerio from "cheerio";
import { EXPANDED_GLOBAL_NEWS_SOURCES } from "./sources/globalExpandedNewsSources";
import { REGIONAL_NORTH_AMERICA_NEWS_SOURCES } from "./sources/regionalNorthAmericaNewsSources";
import publisherFeedRegistry from './sources/publisherFeedRegistry.json';
import { readUnlessResting } from './sourceRest';
import { publisherDate, type PublisherClock } from './sources/publisherClock';
import {closeCutFeed,newsSitemapItems,newsSitemapsIn,publisherFeedLinks,publisherIndexItems,publisherSitemaps} from './sources/publisherDiscovery';
import { scoreTextForSearch } from "../../../../platform/search/runtime/webRetrievalPolicy";
import { discardNewsResponse, readLimitedNewsText as readLimitedText } from "./network/newsResponseBody";
import {NewsImageQueue} from "./network/newsImageQueue";
import { SharedNewsRequests } from "./cache/sharedNewsRequests";
import { readRefreshBehind } from "./cache/refreshBehind";
// Keep Global Feed on its pre-resilience transport during the scoped rollback.
import { isSafeExternalHostname, safeExternalFetch } from "./network/feedExternalFetch";
import { articleTopicSlugs, classifyArticleTopics, isCurrentArticleTopicResult, normalizeArticleTopicCandidates, normalizeArticleTopicResult, type ArticleTopicCandidate, type ArticleTopicResult } from "../../runtime/canonical-news/canonicalArticleTopics";
import { extractConfiguredFeedTopicCandidates, extractRssArticleTopicCandidates } from "../../runtime/canonical-news/canonicalArticleTopicRssAdapter";
import { resolveNewsPublisher, type NewsPublisherResolution } from "../../runtime/sources-review/newsPublisher";
import { isAppStockNewsImageUrl } from "../../../../utils/newsImageProvenance";
import { feedKeywordMatcher } from "../../shared/feedTopics";
import { releaseCoveragePools } from "../coverageStoryPool";
import { regionalNewsWindows } from '../../../world-map/runtime/regionalNewsWindows';
import {
  lookupNewsSourceProfile,
  makeNewsSourceProfile,
  resolveArticleSourceRatings,
  sourceProfileIsRated,
  UNAVAILABLE_NEWS_SOURCE_PROFILE,
  type NewsBiasRating as CatalogNewsBiasRating,
  type NewsFactualityRating as CatalogNewsFactualityRating,
  type NewsSourceProfile as CatalogNewsSourceProfile,
  type SourceRatingBasis,
} from "../../runtime/sources-review/newsSourceCatalog";

export type UnifiedNewsTopic =
  | "WORLD"
  | "TECHNOLOGY"
  | "FINANCE"
  | "CYBERSECURITY"
  | "SPORTS"
  | "ENTERTAINMENT"
  | "SCIENCE"
  | "HEALTH"
  | "CLIMATE"
  | "CUSTOM";

export type NewsBiasRating = CatalogNewsBiasRating;
export type NewsFactualityRating = CatalogNewsFactualityRating;
export type NewsSourceProfile = CatalogNewsSourceProfile;

export type UnifiedNewsArticle = {
  id: string;
  title: string;
  link: string;
  url: string;
  pubDate: string;
  source: string;
  sourceId: string;
  contentSnippet: string;
  image: string;
  category: string;
  tags: string[];
  articleTopics?: ArticleTopicResult;
  articleTopicCandidates?: ArticleTopicCandidate[];
  feedScopeTags?: string[];
  publisherDisplayName?: string;
  publisherResolution?: NewsPublisherResolution;
  rawSourceLabel?: string;
  provider: "rss" | "google-news" | "yahoo-finance" | "espn" | "web-discovery" | "custom";
  sourceUrl?: string;
  score?: number;
  sourceProfile?: NewsSourceProfile;
  biasRating?: NewsBiasRating;
  factualityRating?: NewsFactualityRating;
  sourceRatingBasis?: SourceRatingBasis;
  sourceRatingStatus?: "rated" | "unrated";
  sourceRatingScope?: "source";
  sourceRatingConfidence?: number;
  ownership?: string;
  owner?: string;
  embedding?: number[];
  coverageClusterId?: string;
  language?: string;
  languageConfidence?: number;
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
};

export type UnifiedNewsSource = {
  id: string;
  name: string;
  url: string;
  topics: UnifiedNewsTopic[];
  tags?: string[];
  includeTerms?: string[];
  excludeTerms?: string[];
  profile?: NewsSourceProfile;
  transport?: 'rss' | 'publisher-index';
  /** The publisher's own time zone, when its dates need it (sources/publisherClock.ts). */
  clock?: PublisherClock;
  /** Which of the address's reports belong to this source, by the start of their path: a city page that shares its
   * publisher's whole feed (`only`), or a local station whose feed also carries its network's stories (`not`). */
  paths?: { only?: string[]; not?: string[] };
  /** How the registry knows the address; 'publisher-named' was read from the publisher's own site. */
  verification?: string;
  /** What the publisher answered when it was last looked at by hand and offered this app nothing to read. The source keeps
   * its name and identity for saved articles; no feed page asks it, and the collector looks once in 30 days. */
  asleep?: string;
};

export type UnifiedNewsFeedOptions = {
  region?: string;
  language?: string;
  includeSources?: string[];
  excludeSources?: string[];
  includeKeywords?: string[];
  excludeKeywords?: string[];
  /** Feed topics (shared/feedTopics.ts, 4 Dec 2026): the topic's ID and keywords, and a niche's keywords that every
   * article must match. Part of the session key, so editing a topic starts a new session. */
  topicMatch?: { id: string; keywords: string[]; niche?: string[]; strict?: boolean };
  /** Retained articles that use the topic's keywords (the Feed index's keyword scan), read once per session. They
   * join the topic's own sources, so a topic reads every source the app has seen without fetching any more. */
  retainedMatches?: (signal: AbortSignal) => Promise<UnifiedNewsArticle[]>;
};

export type UnifiedNewsFeedPage = {
  topic: string;
  generatedAt: string;
  articles: UnifiedNewsArticle[];
  analysis: NewsRouterAnalysis;
  diagnostics: {
    sourceCount: number;
    configuredSourceCount: number;
    sourceWindowCount: number;
    sourceWindowsFetched: number;
    returnedCount: number;
    pendingArticleCount: number;
    refreshing?: boolean;
    refresh?: { sourcesRead: number; readsReused: number; sourcesFailed: number };
    requestedRegion: string;
    requestedLanguage: string;
    errors: string[];
  };
  pagination: {
    page: number;
    pageSize: number;
    hasMore: boolean;
    nextPage: number | null;
    /** False while hero images are still being upgraded in the background. */
    imagesEnriched: boolean;
    generatedAt: string;
  };
};

export type NewsCoverageCluster = {
  id: string;
  leadTitle: string;
  summary: string;
  articleIds: string[];
  sourceCount: number;
  coverage: Record<"left" | "center" | "right" | "unknown", number>;
  blindSpot: "left-blind" | "right-blind" | "none";
  sourceDiversity: number;
  framing: Record<"left" | "center" | "right", string>;
  ownership: { owner: string; count: number; sources: string[] }[];
};

export type NewsRouterAnalysis = {
  sourceMix: Record<"left" | "center" | "right" | "unknown", number>;
  factualityMix: Record<NewsFactualityRating, number>;
  clusters: NewsCoverageCluster[];
  blindSpots: NewsCoverageCluster[];
  ownershipInsights: { owner: string; count: number; sources: string[] }[];
  generatedAt: string;
};

const NEWS_TTL = 3 * 60_000;
const SEARCH_TTL = 90_000;
const WEB_DISCOVERY_TTL = 2 * 60_000;
const WEB_DISCOVERY_JSON_TTL = 10 * 60_000;
const FETCH_TIMEOUT_MS = 4_500;
const IMAGE_EXTRACTION_TIMEOUT_MS = 3_500;
const IMAGE_HTML_BYTE_LIMIT = 650_000;
const WEB_DISCOVERY_TIMEOUT_MS = 5_000;
const WEB_DISCOVERY_HTML_BYTE_LIMIT = 700_000;
const WEB_DISCOVERY_SEARCH_BYTE_LIMIT = 1_200_000;
const WEB_DISCOVERY_FETCH_LIMIT = 24;
const WEB_DISCOVERY_RESULT_LIMIT = 48;
const WEB_DISCOVERY_QUERY_LIMIT = 14;
const WEB_DISCOVERY_ENTITY_LIMIT = 18;
const TRANSLATION_TTL = 24 * 60 * 60_000;
const TRANSLATION_TEXT_LIMIT = 1_200;
const TRANSLATION_CONTENT_LIMIT = 9_000;
const TRANSLATION_CONTENT_CHUNK_LIMIT = 10;
const TRANSLATION_BATCH_LIMIT = 40;
const TRANSLATION_CONCURRENCY = 4;
const NEWS_SOURCE_FETCH_CONCURRENCY = 24;
const WORLD_SOURCE_FETCH_LIMIT = 220;
const PAGED_SOURCE_WINDOW_LIMIT = 36;
const PAGED_FEED_MAX_SESSIONS = 16;
const PAGED_FEED_MAX_PENDING_ARTICLES = 2_400;
const PAGED_FEED_MAX_PAGES = 24;
const NEWS_CACHE_MAX_ENTRIES = 800;
const NEWS_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const IMAGE_CACHE_MAX_ENTRIES = 1_200;
const IMAGE_CACHE_MAX_BYTES = 3 * 1024 * 1024;
const CUSTOM_MATCHED_SOURCE_LIMIT = 36;
const IMAGE_ENRICH_LIMIT = 64;
const IMAGE_ENRICH_CONCURRENCY = 16;
const DEFAULT_LIMIT = 50;

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const cache = new BoundedJsonTtlCache<unknown>({ maxEntries: NEWS_CACHE_MAX_ENTRIES, maxBytes: NEWS_CACHE_MAX_BYTES });
const imageCache = new BoundedJsonTtlCache<string>({ maxEntries: IMAGE_CACHE_MAX_ENTRIES, maxBytes: IMAGE_CACHE_MAX_BYTES });
const cacheInFlight = new SharedNewsRequests();
/** Publisher reads and search results kept for a short while. Given back when nobody has used the app for some minutes. */
export const releaseNewsCache = () => { cache.clear(); releaseCoveragePools(); };
const imageInFlight = new SharedNewsRequests();
const imageQueue = new NewsImageQueue(6);
type PagedFeedSession = {
  key: string;
  expires: number;
  topic: string;
  options: UnifiedNewsFeedOptions;
  configuredSources: UnifiedNewsSource[];
  sourceWindowCount: number;
  nextSourceWindow: number;
  pages: UnifiedNewsArticle[][];
  pendingArticles: UnifiedNewsArticle[];
  seenArticleKeys: Set<string>;
  errors: string[];
  generatedAt: string;
  abortController: AbortController;
  /** Hero-image upgrade state per page index, so the label is not merely "claimed". */
  firstPageSize: number;
  provisional?: boolean;
  pageListeners: Set<()=>void>;
  imageEnrichment: Map<number, 'pending' | 'done'>;
  /** Set by a forced refresh: source reads older than this are not reused, and reads are counted for the reply. */
  fresh?: { storedAfter: number; asked: boolean; reads: { fresh: number; reused: number } };
};
type PagedFeedWork = {
  session: PagedFeedSession;
  promise: Promise<void>;
  consumers: number;
  settled: boolean;
  background: boolean;
};
const pagedFeedSessions = new IdleSessionRegistry<PagedFeedSession>((session) => retirePagedFeedSession(session));
const pagedFeedInFlight = new Map<string, PagedFeedWork>();

const parser = new Parser({
  customFields: {
    item: [
      ["media:content", "mediaContent", { keepArray: true }],
      ["media:thumbnail", "mediaThumbnail", { keepArray: true }],
      ["media:group", "mediaGroup"],
      ["content:encoded", "contentEncoded"],
      ["itunes:image", "itunesImage"],
      "enclosure",
      "image",
      ["source", "source", { keepArray: true }],
    ],
  },
});
const MAX_RSS_ITEMS_PER_FEED = 120;

const SOURCE_LANGUAGE_TAGS: Record<string, string> = {
  english: "en",
  spanish: "es",
  espanol: "es",
  "español": "es",
  french: "fr",
  german: "de",
  portuguese: "pt",
  italian: "it",
  dutch: "nl",
  greek: "el",
  russian: "ru",
  ukrainian: "uk",
  arabic: "ar",
  hebrew: "he",
  turkish: "tr",
  swahili: "sw",
  albanian: "sq",
  bosnian: "bs",
  croatian: "hr",
  serbian: "sr",
  bulgarian: "bg",
  hungarian: "hu",
  polish: "pl",
  lithuanian: "lt",
  latvian: "lv",
  estonian: "et",
  norwegian: "no",
  danish: "da",
  swedish: "sv",
  finnish: "fi",
  romanian: "ro",
  slovak: "sk",
  slovenian: "sl",
  czech: "cs",
  chinese: "zh",
  japanese: "ja",
  korean: "ko",
  hindi: "hi",
  thai: "th",
  vietnamese: "vi",
  indonesian: "id",
  malay: "ms",
  icelandic: "is",
  macedonian: "mk",
  catalan: "ca",
};

const COUNTRY_LANGUAGE_TAGS: Record<string, string> = {
  argentina: "es",
  bolivia: "es",
  chile: "es",
  colombia: "es",
  "costa-rica": "es",
  cuba: "es",
  "dominican-republic": "es",
  ecuador: "es",
  "el-salvador": "es",
  "equatorial-guinea": "es",
  guatemala: "es",
  honduras: "es",
  mexico: "es",
  nicaragua: "es",
  panama: "es",
  paraguay: "es",
  peru: "es",
  "puerto-rico": "es",
  spain: "es",
  uruguay: "es",
  venezuela: "es",
  brazil: "pt",
  portugal: "pt",
  angola: "pt",
  "cabo-verde": "pt",
  "guinea-bissau": "pt",
  mozambique: "pt",
  iceland: "is",
  "north-macedonia": "mk",
  albania: "sq",
  bosnia: "bs",
  "bosnia-and-herzegovina": "bs",
  bulgaria: "bg",
  croatia: "hr",
  czechia: "cs",
  "czech-republic": "cs",
  denmark: "da",
  estonia: "et",
  finland: "fi",
  france: "fr",
  germany: "de",
  greece: "el",
  hungary: "hu",
  italy: "it",
  latvia: "lv",
  lithuania: "lt",
  netherlands: "nl",
  norway: "no",
  poland: "pl",
  romania: "ro",
  serbia: "sr",
  slovakia: "sk",
  slovenia: "sl",
  sweden: "sv",
  turkey: "tr",
  ukraine: "uk",
};

const SOURCE_REGION_TAGS: Record<string, string> = {
  us: "us",
  "u-s": "us",
  "united-states": "us",
  american: "us",
  uk: "europe",
  "united-kingdom": "europe",
  europe: "europe",
  eu: "europe",
  africa: "africa",
  "latin-america": "latinAmerica",
  caribbean: "latinAmerica",
  "middle-east": "middleEast",
  mena: "middleEast",
  asia: "asia",
  "asia-pacific": "asia",
  "indo-pacific": "asia",
  "south-asia": "asia",
  oceania: "asia",
};

const REGION_COUNTRIES: Record<string, Set<string>> = {
  us: new Set(["us", "usa", "united states"]),
  europe: new Set([
    "uk", "united kingdom", "germany", "france", "italy", "spain", "netherlands", "ireland", "sweden", "norway", "finland",
    "greece", "bosnia and herzegovina", "croatia", "serbia", "hungary", "poland", "portugal", "austria", "belgium",
    "switzerland", "lithuania", "latvia", "estonia", "bulgaria", "romania", "kosovo", "albania", "slovenia", "slovakia",
    "czech republic", "denmark",
  ]),
  asia: new Set([
    "china", "japan", "south korea", "korea", "india", "pakistan", "bangladesh", "sri lanka", "nepal", "indonesia",
    "malaysia", "singapore", "philippines", "vietnam", "taiwan", "hong kong", "australia", "new zealand",
  ]),
  africa: new Set([
    "algeria", "angola", "cabo verde", "madagascar", "zambia", "nigeria", "ghana", "kenya", "ethiopia", "south africa",
    "egypt", "morocco", "tunisia", "uganda", "tanzania", "rwanda", "sudan", "libya", "senegal", "cameroon",
  ]),
  latinAmerica: new Set([
    "mexico", "brazil", "argentina", "colombia", "chile", "peru", "venezuela", "ecuador", "bolivia", "paraguay",
    "uruguay", "cuba", "dominican republic", "guatemala", "honduras", "panama", "costa rica", "el salvador", "haiti",
    "jamaica", "puerto rico",
  ]),
  middleEast: new Set(["israel", "iran", "iraq", "syria", "lebanon", "jordan", "saudi arabia", "qatar", "uae", "yemen", "oman", "kuwait", "bahrain", "palestine", "turkey"]),
};

const normalizeProfileKey = (value: unknown) =>
  String(value || "")
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const sourceProfile = (
  bias: NewsBiasRating,
  factuality: NewsFactualityRating,
  owner: string,
  ownership: string,
  country: string,
  notes?: string
): NewsSourceProfile => ({ bias, factuality, owner, ownership, country, notes });

const tagSet = (source: Pick<UnifiedNewsSource, "tags" | "id" | "name" | "url">) =>
  new Set([
    source.id,
    source.name,
    source.url,
    ...(source.tags || []),
  ]
    .flatMap((value) => String(value || "").toLowerCase().split(/[^a-z0-9À-ž]+/u))
    .filter(Boolean));

const compactSourceTokens = (source: Pick<UnifiedNewsSource, "tags" | "id" | "name" | "url">) =>
  `${source.id} ${source.name} ${source.url} ${(source.tags || []).join(" ")}`
    .toLowerCase()
    .replace(/[_\s]+/g, "-");

const countryLanguageFromTags = (tags: string[] = []) => {
  for (const tag of tags) {
    const language = COUNTRY_LANGUAGE_TAGS[tag.toLowerCase().replace(/[\s_]+/g, "-")];
    if (language) return language;
  }
  return "";
};

const sourceLanguage = (source: Pick<UnifiedNewsSource, "tags" | "id" | "name" | "url">) => {
  const tags = tagSet(source);
  for (const [tag, language] of Object.entries(SOURCE_LANGUAGE_TAGS)) {
    if (tags.has(tag)) return language;
  }
  const url = source.url.toLowerCase();
  const ceidLanguage = url.match(/[?&]ceid=[^:&]+:?([a-z]{2})\b/)?.[1];
  const hlLanguage = url.match(/[?&]hl=([a-z]{2})(?:-|&|$)/)?.[1];
  if (ceidLanguage || hlLanguage) return ceidLanguage || hlLanguage || "";
  const countryLanguage = countryLanguageFromTags(source.tags);
  if (countryLanguage) return countryLanguage;
  return source.tags?.includes("global-expanded") ? "" : "en";
};

const sourceRegion = (source: Pick<UnifiedNewsSource, "tags" | "id" | "name" | "url" | "profile">) => {
  for (const tag of source.tags || []) {
    const region = SOURCE_REGION_TAGS[tag.toLowerCase()];
    if (region) return region;
  }
  const compact = compactSourceTokens(source);
  for (const [tag, region] of Object.entries(SOURCE_REGION_TAGS).filter(([tag]) => tag.length > 3).sort((left, right) => right[0].length - left[0].length)) {
    if (compact.includes(tag)) return region;
  }
  const country = source.profile?.country?.toLowerCase();
  if (country) {
    for (const [region, countries] of Object.entries(REGION_COUNTRIES)) {
      if (countries.has(country)) return region;
    }
  }
  return "global";
};

const labelFromTag = (tag: string) =>
  tag
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const inferSourceCountry = (source: Pick<UnifiedNewsSource, "tags" | "profile">) => {
  if (source.profile?.country) return source.profile.country;
  const tags = source.tags || [];
  for (const [region, countries] of Object.entries(REGION_COUNTRIES)) {
    const match = tags.find((tag) => countries.has(tag.replace(/-/g, " ").toLowerCase()));
    if (match) return labelFromTag(match);
    if (tags.includes(region)) return labelFromTag(region);
  }
  return "Global";
};

const inferSourceProfile = (source: UnifiedNewsSource): NewsSourceProfile =>
  source.profile
  || lookupNewsSourceProfile([source.id, source.name])
  || sourceProfile(
    "unknown",
    "unknown",
    "Unknown",
    "unknown",
    inferSourceCountry(source),
    `Inferred from source tags: ${(source.tags || []).slice(0, 8).join(", ") || "none"}.`
  );

export const UNIFIED_NEWS_SOURCES: UnifiedNewsSource[] = ([
  { id: "bbc-world", name: "BBC News", url: "https://feeds.bbci.co.uk/news/rss.xml", topics: ["WORLD"], tags: ["global"] },
  { id: "nyt-world", name: "The New York Times", url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml", topics: ["WORLD"], tags: ["global"] },
  { id: "aljazeera", name: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml", topics: ["WORLD"], tags: ["global"] },
  { id: "npr-world", name: "NPR", url: "https://feeds.npr.org/1004/rss.xml", topics: ["WORLD"], tags: ["global"] },
  { id: "guardian-world", name: "The Guardian", url: "https://www.theguardian.com/world/rss", topics: ["WORLD"], tags: ["global"] },
  { id: "latimes-world", name: "Los Angeles Times", url: "https://www.latimes.com/world-nation/rss2.0.xml", topics: ["WORLD"], tags: ["global"] },
  { id: "independent-world", name: "The Independent", url: "https://www.independent.co.uk/news/world/rss", topics: ["WORLD"], tags: ["global"] },
  { id: "smh-world", name: "Sydney Morning Herald", url: "https://www.smh.com.au/rss/world.xml", topics: ["WORLD"], tags: ["global"] },
  { id: "scmp-world", name: "South China Morning Post", url: "https://www.scmp.com/rss/91/feed", topics: ["WORLD"], tags: ["global"] },
  { id: "pbs-headlines", name: "PBS NewsHour", url: "https://www.pbs.org/newshour/feeds/rss/headlines", topics: ["WORLD"], tags: ["global", "public-media", "us"] },
  { id: "abc-top", name: "ABC News", url: "https://abcnews.go.com/abcnews/topstories", topics: ["WORLD"], tags: ["global", "us", "broadcast"] },
  { id: "cbs-latest", name: "CBS News", url: "https://www.cbsnews.com/latest/rss/main", topics: ["WORLD"], tags: ["global", "us", "broadcast"] },
  { id: "nbc-news", name: "NBC News", url: "https://feeds.nbcnews.com/nbcnews/public/news", topics: ["WORLD"], tags: ["global", "us", "broadcast"] },
  { id: "npr-politics", name: "NPR Politics", url: "https://feeds.npr.org/1014/rss.xml", topics: ["WORLD"], tags: ["politics", "public-media", "us"] },
  { id: "propublica", name: "ProPublica", url: "https://www.propublica.org/feeds/propublica/main", topics: ["WORLD"], tags: ["investigations", "us"] },
  { id: "the-hill", name: "The Hill", url: "https://thehill.com/feed/", topics: ["WORLD"], tags: ["politics", "us"] },
  { id: "national-review", name: "National Review", url: "https://www.nationalreview.com/feed/", topics: ["WORLD"], tags: ["politics", "opinion", "us"] },
  { id: "mother-jones", name: "Mother Jones", url: "https://www.motherjones.com/feed/", topics: ["WORLD"], tags: ["politics", "investigations", "us"] },
  { id: "vox", name: "Vox", url: "https://www.vox.com/rss/index.xml", topics: ["WORLD"], tags: ["politics", "analysis", "us"] },
  { id: "reason", name: "Reason", url: "https://reason.com/feed/", topics: ["WORLD"], tags: ["politics", "libertarian", "us"] },
  { id: "fox-latest", name: "Fox News", url: "https://moxie.foxnews.com/google-publisher/latest.xml", topics: ["WORLD"], tags: ["global", "politics", "us"] },
  { id: "nypost-news", name: "New York Post", url: "https://nypost.com/news/feed/", topics: ["WORLD"], tags: ["news", "politics", "us"] },
  { id: "wash-examiner", name: "Washington Examiner", url: "https://www.washingtonexaminer.com/feed/", topics: ["WORLD"], tags: ["politics", "us"] },
  { id: "open-secrets-watch", name: "OpenSecrets Watch", url: "https://opensecrets.org/", transport: "publisher-index", topics: ["WORLD", "FINANCE"], tags: ["opensecrets", "campaign finance", "lobbying", "politics", "alternative-data"] },
  { id: "dw-all", name: "Deutsche Welle", url: "https://rss.dw.com/rdf/rss-en-all", topics: ["WORLD"], tags: ["global", "public-media", "europe"] },
  { id: "france24", name: "France 24", url: "https://www.france24.com/en/rss", topics: ["WORLD"], tags: ["global", "public-media", "europe"] },
  { id: "allafrica", name: "AllAfrica", url: "https://allafrica.com/tools/headlines/rdf/latest/headlines.rdf", topics: ["WORLD"], tags: ["africa"] },
  { id: "africanews", name: "Africanews", url: "https://www.africanews.com/feed/rss", topics: ["WORLD"], tags: ["africa", "europe"] },
  { id: "middle-east-eye", name: "Middle East Eye", url: "https://www.middleeasteye.net/rss", topics: ["WORLD"], tags: ["middle east"] },
  { id: "times-of-israel", name: "The Times of Israel", url: "https://www.timesofisrael.com/feed/", topics: ["WORLD"], tags: ["middle east", "israel"] },
  { id: "japan-times", name: "The Japan Times", url: "https://www.japantimes.co.jp/feed/", topics: ["WORLD"], tags: ["asia pacific", "japan"] },

  { id: "techcrunch", name: "TechCrunch", url: "https://techcrunch.com/feed/", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "verge", name: "The Verge", url: "https://www.theverge.com/rss/index.xml", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "wired", name: "Wired", url: "https://www.wired.com/feed/rss", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "ars", name: "Ars Technica", url: "https://arstechnica.com/feed/", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "engadget", name: "Engadget", url: "https://www.engadget.com/rss.xml", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "gizmodo", name: "Gizmodo", url: "https://gizmodo.com/rss", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "cnet", name: "CNET", url: "https://www.cnet.com/rss/news/", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "mashable", name: "Mashable", url: "https://mashable.com/feeds/rss/all", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "venturebeat", name: "VentureBeat", url: "https://venturebeat.com/feed/", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "zdnet", name: "ZDNET", url: "https://www.zdnet.com/news/rss.xml", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "techradar", name: "TechRadar", url: "https://www.techradar.com/rss", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "tnw", name: "The Next Web", url: "https://thenextweb.com/feed", topics: ["TECHNOLOGY"], tags: ["technology"] },
  { id: "digitaltrends", name: "Digital Trends", url: "https://www.digitaltrends.com/feed/", topics: ["TECHNOLOGY"], tags: ["technology"] },

  { id: "open-secrets-finance-watch", name: "OpenSecrets Finance Watch", url: "https://opensecrets.org/", transport: "publisher-index", topics: ["FINANCE"], tags: ["finance", "opensecrets", "lobbying", "alternative-data"] },
  { id: "cnbc-markets", name: "CNBC", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664", topics: ["FINANCE"], tags: ["finance", "markets"] },
  { id: "wsj-markets", asleep: "Publisher feed stopped updating in January 2025", name: "Wall Street Journal", url: "https://feeds.a.dj.com/rss/RSSMarketsMain.xml", topics: ["FINANCE"], tags: ["finance", "markets"] },
  { id: "marketwatch", name: "MarketWatch", url: "https://feeds.marketwatch.com/marketwatch/topstories/", topics: ["FINANCE"], tags: ["finance", "markets"] },
  { id: "ft", name: "Financial Times", url: "https://www.ft.com/?format=rss", topics: ["FINANCE"], tags: ["finance"] },
  { id: "economist-finance", name: "The Economist", url: "https://www.economist.com/finance-and-economics/rss.xml", topics: ["FINANCE"], tags: ["finance"] },
  { id: "cointelegraph", name: "Cointelegraph", url: "https://cointelegraph.com/rss", topics: ["FINANCE"], tags: ["crypto", "finance"] },
  { id: "coindesk", name: "CoinDesk", url: "https://www.coindesk.com/arc/outboundfeeds/rss/", topics: ["FINANCE"], tags: ["crypto", "finance"] },
  // Business desks of publishers the feed already reads for other sections (16 Dec 2026), so one finance story can
  // show several publishers' reporting. Public RSS feeds that each publisher offers for syndication.
  { id: "bbc-business", name: "BBC News", url: "https://feeds.bbci.co.uk/news/business/rss.xml", topics: ["FINANCE"], tags: ["finance", "business", "uk"] },
  { id: "nyt-business", name: "The New York Times", url: "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml", topics: ["FINANCE"], tags: ["finance", "business"] },
  { id: "guardian-business", name: "The Guardian", url: "https://www.theguardian.com/business/rss", topics: ["FINANCE"], tags: ["finance", "business", "uk"] },
  { id: "npr-business", name: "NPR", url: "https://feeds.npr.org/1006/rss.xml", topics: ["FINANCE"], tags: ["finance", "business", "public-media"] },
  { id: "cbs-moneywatch", name: "CBS News", url: "https://www.cbsnews.com/latest/rss/moneywatch", topics: ["FINANCE"], tags: ["finance", "business", "us"] },
  { id: "dw-business", name: "Deutsche Welle", url: "https://rss.dw.com/rdf/rss-en-bus", topics: ["FINANCE"], tags: ["finance", "business", "europe"] },
  { id: "cnbc-economy", name: "CNBC", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258", topics: ["FINANCE"], tags: ["finance", "economy"] },

  { id: "krebs", name: "Krebs on Security", url: "https://krebsonsecurity.com/feed/", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "hackernews-sec", name: "The Hacker News", url: "https://feeds.feedburner.com/TheHackersNews", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "darkreading", name: "Dark Reading", url: "https://www.darkreading.com/rss.xml", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "bleepingcomputer", name: "BleepingComputer", url: "https://www.bleepingcomputer.com/feed/", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "threatpost", name: "Threatpost", url: "https://threatpost.com/feed/", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "csoonline", name: "CSO Online", url: "https://www.csoonline.com/feed/", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "securityweek", name: "SecurityWeek", url: "https://www.securityweek.com/feed/", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "infosecurity", name: "Infosecurity Magazine", url: "https://www.infosecurity-magazine.com/rss/news/", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "cybernews", name: "Cybernews", url: "https://cybernews.com/news/rss/", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "schneier", name: "Schneier on Security", url: "https://www.schneier.com/blog/atom.xml", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "sophos", name: "Sophos News", url: "https://www.sophos.com/en-us/blog/feed?id=blt6f15f4f7deaf4242", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },
  { id: "helpnetsecurity", name: "Help Net Security", url: "https://www.helpnetsecurity.com/feed/", topics: ["CYBERSECURITY"], tags: ["cybersecurity"] },

  { id: "espn-top", name: "ESPN", url: "https://www.espn.com/espn/rss/news", topics: ["SPORTS"], tags: ["sports", "espn"] },
  { id: "bbc-sport", name: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/rss.xml", topics: ["SPORTS"], tags: ["sports", "uk"] },
  { id: "sky-sports", name: "Sky Sports", url: "https://www.skysports.com/rss/12040", topics: ["SPORTS"], tags: ["sports", "football"] },
  { id: "cbs-sports", name: "CBS Sports", url: "https://www.cbssports.com/rss/headlines/", topics: ["SPORTS"], tags: ["sports", "us"] },
  { id: "cbs-sports-nfl", name: "CBS Sports NFL", url: "https://www.cbssports.com/rss/headlines/nfl/", topics: ["SPORTS"], tags: ["sports", "nfl", "football", "us"] },
  { id: "cbs-sports-nba", name: "CBS Sports NBA", url: "https://www.cbssports.com/rss/headlines/nba/", topics: ["SPORTS"], tags: ["sports", "nba", "basketball", "us"] },
  { id: "cbs-sports-mlb", name: "CBS Sports MLB", url: "https://www.cbssports.com/rss/headlines/mlb/", topics: ["SPORTS"], tags: ["sports", "mlb", "baseball", "us"] },
  { id: "cbs-sports-nhl", name: "CBS Sports NHL", url: "https://www.cbssports.com/rss/headlines/nhl/", topics: ["SPORTS"], tags: ["sports", "nhl", "hockey", "us"] },
  { id: "cbs-sports-wnba", name: "CBS Sports WNBA", url: "https://www.cbssports.com/rss/headlines/wnba/", topics: ["SPORTS"], tags: ["sports", "wnba", "basketball", "us"] },
  { id: "cbs-sports-college-football", name: "CBS Sports College Football", url: "https://www.cbssports.com/rss/headlines/college-football/", topics: ["SPORTS"], tags: ["sports", "college-football", "ncaa", "us"] },
  { id: "cbs-sports-soccer", name: "CBS Sports Soccer", url: "https://www.cbssports.com/rss/headlines/soccer/", topics: ["SPORTS"], tags: ["sports", "soccer", "football"] },
  { id: "sky-sports-f1", name: "Sky Sports F1", url: "https://www.skysports.com/rss/12433", topics: ["SPORTS"], tags: ["sports", "formula-1", "motorsport"] },
  { id: "marca-la-liga", name: "MARCA La Liga", url: "https://e00-marca.uecdn.es/rss/futbol/primera-division.xml", topics: ["SPORTS"], tags: ["sports", "la-liga", "soccer", "spain"] },

  { id: "variety", name: "Variety", url: "https://variety.com/feed/", topics: ["ENTERTAINMENT"], tags: ["entertainment", "film", "tv"] },
  { id: "deadline", name: "Deadline", url: "https://deadline.com/feed/", topics: ["ENTERTAINMENT"], tags: ["entertainment", "hollywood"] },
  { id: "rolling-stone-music", name: "Rolling Stone", url: "https://www.rollingstone.com/music/music-news/feed/", topics: ["ENTERTAINMENT"], tags: ["music", "culture"] },
  { id: "pitchfork-news", name: "Pitchfork", url: "https://pitchfork.com/feed/feed-news/rss", topics: ["ENTERTAINMENT"], tags: ["music", "culture"] },

  { id: "nasa-news", name: "NASA", url: "https://www.nasa.gov/news-release/feed/", topics: ["SCIENCE"], tags: ["space", "nasa"] },
  { id: "physorg", name: "Phys.org", url: "https://phys.org/rss-feed/", topics: ["SCIENCE"], tags: ["science", "research"] },
  { id: "science-daily", name: "ScienceDaily", url: "https://www.sciencedaily.com/rss/all.xml", topics: ["SCIENCE"], tags: ["science", "research"] },

  { id: "stat-news", name: "STAT", url: "https://www.statnews.com/feed/", topics: ["HEALTH"], tags: ["health", "medicine"] },
  { id: "medical-xpress", name: "Medical Xpress", url: "https://medicalxpress.com/rss-feed/", topics: ["HEALTH"], tags: ["health", "medical"] },
  { id: "who-news", name: "World Health Organization", url: "https://www.who.int/rss-feeds/news-english.xml", topics: ["HEALTH"], tags: ["health", "public-health"] },

  { id: "noaa-news", name: "NOAA", url: "https://www.noaa.gov/rss.xml", topics: ["CLIMATE"], tags: ["weather", "climate"] },
  { id: "nasa-earth", name: "NASA Earth", url: "https://earthobservatory.nasa.gov/feeds/earth-observatory.rss", topics: ["CLIMATE"], tags: ["earth", "climate"] },
  { id: "inside-climate-news", name: "Inside Climate News", url: "https://insideclimatenews.org/feed/", topics: ["CLIMATE"], tags: ["climate", "environment"] },
  { id: "capital-news-ke", name: "Capital News", url: "https://capitalfm.africa/news/feed/", topics: ["WORLD"], tags: ["africa", "kenya", "english"] },
  { id: "rio-times", name: "The Rio Times", url: "https://www.riotimesonline.com/feed/", topics: ["WORLD"], tags: ["latin-america", "brazil", "english"] },
  { id: "moscow-times", name: "The Moscow Times", url: "https://www.themoscowtimes.com/rss/news", topics: ["WORLD"], tags: ["europe", "russia", "english"] },
  { id: "buenos-aires-herald", name: "Buenos Aires Herald", url: "https://buenosairesherald.com/feed/", topics: ["WORLD"], tags: ["latin-america", "argentina", "english"] },
  { id: "agencia-brasil-en", name: "Agência Brasil", url: "https://agenciabrasil.ebc.com.br/en/rss/ultimasnoticias/feed.xml", topics: ["WORLD"], tags: ["latin-america", "brazil", "english"] },
  { id: "colombia-reports", name: "Colombia Reports", url: "https://colombiareports.com/feed/", topics: ["WORLD"], tags: ["latin-america", "colombia", "english"] },
  { id: "euronews-en", name: "Euronews", url: "https://www.euronews.com/rss?level=theme&name=news", topics: ["WORLD"], tags: ["europe", "english"] },
  ...REGIONAL_NORTH_AMERICA_NEWS_SOURCES,
  ...EXPANDED_GLOBAL_NEWS_SOURCES,
] as UnifiedNewsSource[]).map(source => ({...source, ...(publisherFeedRegistry as Record<string, Partial<UnifiedNewsSource>>)[source.id]}));

export const isRegisteredUnifiedNewsSourceId = (value: unknown) => {
  const sourceId = String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase('en-US');
  return Boolean(sourceId && UNIFIED_NEWS_SOURCES.some((source) => source.id.toLocaleLowerCase('en-US') === sourceId));
};

const valueToText = (value: unknown): string => {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(valueToText).filter(Boolean).join(" ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return valueToText(record._ || record["#text"] || record.text || record.href || record.url || record.link || record.guid || "");
  }
  return "";
};

const normalizeWhitespace = (value: unknown) =>
  valueToText(value)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const stableId = (...parts: unknown[]) =>
  parts
    .map(valueToText)
    .filter(Boolean)
    .join(":")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 150) || crypto.randomUUID();

const hashToNumber = (value: string) => {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
};

const getSourceProfile = (sourceId: string, sourceName: string): NewsSourceProfile => {
  const candidates = sourceId.startsWith("google-")
    ? [sourceName, sourceId, sourceName.replace(/\s+news$/i, "")]
    : [sourceId, sourceName, sourceName.replace(/\s+news$/i, "")];
  return lookupNewsSourceProfile(candidates) || UNAVAILABLE_NEWS_SOURCE_PROFILE;
};

const EMBEDDING_DIMENSIONS = 64;
const ARTICLE_STOPWORDS = new Set([
  "about", "after", "again", "against", "amid", "among", "and", "are", "because", "before", "being", "but",
  "can", "could", "from", "has", "have", "into", "its", "more", "new", "news", "not", "over", "said",
  "says", "than", "that", "the", "their", "this", "through", "under", "with", "will", "would", "your",
  "what", "when", "where", "which", "while", "who", "why",
]);

const articleTokens = (value: string) =>
  value
    .toLowerCase()
    .split(/[^\p{L}\p{N}$.-]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length > 2 && !ARTICLE_STOPWORDS.has(token) && !/^\p{N}+$/u.test(token));

const articleTopicMemo = new WeakMap<object, { key: string; result: ArticleTopicResult }>();
const getArticleTopics = (article: Pick<UnifiedNewsArticle, "title" | "contentSnippet"> & { articleTopics?: ArticleTopicResult }): ArticleTopicResult => {
  const key = `${article.title}\u0000${article.contentSnippet}`;
  if (isCurrentArticleTopicResult(article.articleTopics)) return article.articleTopics;
  const cached = articleTopicMemo.get(article as object);
  if (cached?.key === key) return cached.result;
  const result = normalizeArticleTopicResult(article.articleTopics, { title: article.title, snippet: article.contentSnippet });
  articleTopicMemo.set(article as object, { key, result });
  return result;
};

const makeArticleEmbedding = (article: Pick<UnifiedNewsArticle, "title" | "contentSnippet" | "category" | "articleTopics">) => {
  const vector = Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0);
  const text = `${article.title} ${article.title} ${String(article.contentSnippet || "").slice(0, 500)} ${articleTopicSlugs(getArticleTopics(article)).join(" ")}`;
  articleTokens(text).forEach((token) => {
    const bucket = hashToNumber(token) % EMBEDDING_DIMENSIONS;
    vector[bucket] += token.length > 6 ? 1.35 : 1;
  });
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => Number((value / magnitude).toFixed(4)));
};

const embeddingSimilarity = (left: number[] = [], right: number[] = []) => {
  const length = Math.min(left.length, right.length);
  let score = 0;
  for (let index = 0; index < length; index += 1) score += left[index] * right[index];
  return score;
};

const normalizedArticleHeadline = (article: Pick<UnifiedNewsArticle, "title">) => String(article.title || "")
  .normalize("NFKC")
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ")
  .trim();

const articleHeadlineTokens = (article: Pick<UnifiedNewsArticle, "title" | "source">) => {
  const sourceTokens = new Set(articleTokens(article.source || ""));
  return articleTokens(article.title || "").filter((token) => !sourceTokens.has(token)).slice(0, 18);
};

const articleClusterSimilarity = (left: UnifiedNewsArticle, right: UnifiedNewsArticle) => {
  const leftTitle = new Set(articleHeadlineTokens(left));
  const rightTitle = new Set(articleHeadlineTokens(right));
  const leftBody = new Set(articleTokens(`${left.title} ${String(left.contentSnippet || "").slice(0, 360)}`).slice(0, 30));
  const rightBody = new Set(articleTokens(`${right.title} ${String(right.contentSnippet || "").slice(0, 360)}`).slice(0, 30));
  const titleScore = tokenJaccard(leftTitle, rightTitle);
  const bodyScore = tokenJaccard(leftBody, rightBody);
  const exactHeadline = normalizedArticleHeadline(left) === normalizedArticleHeadline(right)
    && normalizedArticleHeadline(left).length > 8;
  if (exactHeadline) return 1;

  const embeddingScore = embeddingSimilarity(
    left.embedding || makeArticleEmbedding(left),
    right.embedding || makeArticleEmbedding(right),
  );
  if (titleScore < 0.08 && bodyScore < 0.12) return 0;

  let score = titleScore * 0.72 + bodyScore * 0.2 + embeddingScore * 0.08;
  if (left.source && right.source && left.source === right.source) score -= 0.05;
  return score;
};

export type NewsLanguageDetection = {
  language: string;
  confidence: number;
  reason: string;
};

export type NewsTranslationRequestItem = {
  id?: string;
  title?: string;
  contentSnippet?: string;
  content?: string;
  language?: string;
  languageConfidence?: number;
};

export type NewsTranslationResultItem = {
  id: string;
  sourceLanguage: string;
  targetLanguage: string;
  title?: string;
  contentSnippet?: string;
  content?: string;
  provider?: string;
  translatedAt: string;
  error?: string;
};

const LANGUAGE_SCRIPT_RULES: Array<{ language: string; reason: string; pattern: RegExp }> = [
  { language: "el", reason: "greek-script", pattern: /[\u0370-\u03ff]/u },
  { language: "ru", reason: "cyrillic-script", pattern: /[\u0400-\u04ff]/u },
  { language: "ar", reason: "arabic-script", pattern: /[\u0600-\u06ff]/u },
  { language: "he", reason: "hebrew-script", pattern: /[\u0590-\u05ff]/u },
  { language: "zh", reason: "cjk-script", pattern: /[\u4e00-\u9fff]/u },
  { language: "ja", reason: "kana-script", pattern: /[\u3040-\u30ff]/u },
  { language: "ko", reason: "hangul-script", pattern: /[\uac00-\ud7af]/u },
  { language: "hi", reason: "devanagari-script", pattern: /[\u0900-\u097f]/u },
  { language: "th", reason: "thai-script", pattern: /[\u0e00-\u0e7f]/u },
  { language: "ka", reason: "georgian-script", pattern: /[\u10a0-\u10ff]/u },
];

const LATIN_LANGUAGE_MARKERS: Record<string, string[]> = {
  es: [" el ", " la ", " los ", " las ", " que ", " para ", " por ", " con ", " del ", " una ", " en ", " se ", " como ", " más ", " tras ", " sobre "],
  fr: [" le ", " la ", " les ", " des ", " une ", " pour ", " avec ", " dans ", " sur ", " après ", " selon ", " mais ", " aux "],
  de: [" der ", " die ", " das ", " und ", " mit ", " für ", " nicht ", " über ", " nach ", " bei ", " aus ", " von "],
  it: [" il ", " lo ", " la ", " gli ", " per ", " con ", " che ", " una ", " del ", " della ", " dopo ", " sul "],
  pt: [" que ", " para ", " com ", " uma ", " por ", " como ", " sobre ", " após ", " dos ", " das ", " não "],
  nl: [" het ", " een ", " van ", " voor ", " met ", " over ", " naar ", " niet ", " door "],
  tr: [" ve ", " ile ", " için ", " bir ", " değil ", " sonra ", " haber ", " yeni "],
};

export const detectNewsLanguage = (value: unknown): NewsLanguageDetection => {
  const text = ` ${normalizeWhitespace(value).toLowerCase()} `;
  if (!text.trim()) return { language: "und", confidence: 0, reason: "empty" };

  for (const rule of LANGUAGE_SCRIPT_RULES) {
    const matches = text.match(new RegExp(rule.pattern.source, "gu"))?.length || 0;
    if (matches >= 2) return { language: rule.language, confidence: Math.min(0.98, 0.62 + matches / 80), reason: rule.reason };
  }

  const accentedSpanish = /[áéíóúñü¿¡]/iu.test(text);
  const latinScores = Object.entries(LATIN_LANGUAGE_MARKERS)
    .map(([language, markers]) => ({
      language,
      score: markers.reduce((total, marker) => total + (text.includes(marker) ? 1 : 0), 0) + (language === "es" && accentedSpanish ? 2 : 0),
    }))
    .sort((left, right) => right.score - left.score);

  if (latinScores[0]?.score >= 3 && latinScores[0].score >= (latinScores[1]?.score || 0) + 1) {
    return {
      language: latinScores[0].language,
      confidence: Math.min(0.88, 0.48 + latinScores[0].score / 12),
      reason: "latin-stopword-profile",
    };
  }

  if (/[\u00c0-\u024f]/u.test(text) && latinScores[0]?.score >= 2) {
    return {
      language: latinScores[0].language,
      confidence: Math.min(0.72, 0.42 + latinScores[0].score / 12),
      reason: "latin-diacritic-profile",
    };
  }

  return { language: "en", confidence: 0.42, reason: "default-latin" };
};

const tokenJaccard = (left: Set<string>, right: Set<string>) => {
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  left.forEach((token) => {
    if (right.has(token)) overlap += 1;
  });
  return overlap / (left.size + right.size - overlap);
};

const biasBucket = (bias?: NewsBiasRating): "left" | "center" | "right" | "unknown" => {
  if (bias === "far-left" || bias === "left" || bias === "lean-left") return "left";
  if (bias === "center") return "center";
  if (bias === "lean-right" || bias === "right" || bias === "far-right") return "right";
  return "unknown";
};

export const decorateArticle = (article: UnifiedNewsArticle, publisherContext?: { registeredName?: string; registeredUrl?: string }): UnifiedNewsArticle => {
  const articleTopics = getArticleTopics(article);
  const feedScopeTags = article.feedScopeTags || Array.from(new Set((article.tags || []).map((tag) => String(tag))));
  const publisher = resolveNewsPublisher({
    source: article.source,
    sourceId: article.sourceId,
    provider: article.provider,
    sourceUrl: article.sourceUrl,
    articleUrl: article.link,
    registeredName: publisherContext?.registeredName,
    registeredUrl: publisherContext?.registeredUrl,
  });
  const ratings = resolveArticleSourceRatings({
    sourceId: article.sourceId,
    source: article.source,
    provider: article.provider,
    publisherDisplayName: publisher.displayName,
    publisherResolution: publisher.resolution,
  });
  const incomingProfile = article.sourceProfile;
  const cataloguedUnrated = ratings.basis === "registered-source" || ratings.basis === "resolved-publisher";
  const resolvedSourceProfile = sourceProfileIsRated(ratings.profile) || cataloguedUnrated
    ? ratings.profile
    : {
      bias: "unknown" as const,
      factuality: "unknown" as const,
      owner: "Unknown",
      ownership: "unknown",
      country: incomingProfile?.country && incomingProfile.country !== "Unknown" ? incomingProfile.country : "Unknown",
      notes: incomingProfile?.notes || ratings.profile.notes,
    };
  const ratingBasis = sourceProfileIsRated(resolvedSourceProfile) || cataloguedUnrated ? ratings.basis : "unavailable";
  const textLanguage = detectNewsLanguage(`${article.title}\n${article.contentSnippet}`);
  const explicitLanguage = normalizeTranslationLanguage(article.language, "und");
  const sourceCountryLanguage = countryLanguageFromTags(feedScopeTags);
  const strongScriptOverride = textLanguage.reason.endsWith("-script");
  const strongLatinOverride = explicitLanguage === "en"
    && textLanguage.reason.startsWith("latin-")
    && textLanguage.confidence >= 0.72;
  const detectedLanguage = explicitLanguage === "und" || (textLanguage.language !== explicitLanguage && (strongScriptOverride || strongLatinOverride))
    ? {
      ...textLanguage,
      language: strongScriptOverride && sourceCountryLanguage ? sourceCountryLanguage : textLanguage.language,
    }
    : {
      language: explicitLanguage,
      confidence: Math.max(article.languageConfidence || 0.5, textLanguage.language === explicitLanguage ? textLanguage.confidence : 0),
    };
  return {
    ...article,
    image: isAppStockNewsImageUrl(article.image) ? '' : article.image,
    articleTopics,
    feedScopeTags,
    publisherDisplayName: publisher.displayName,
    publisherResolution: publisher.resolution,
    rawSourceLabel: publisher.rawSourceLabel,
    sourceProfile: resolvedSourceProfile,
    biasRating: resolvedSourceProfile.bias,
    factualityRating: resolvedSourceProfile.factuality,
    sourceRatingBasis: ratingBasis,
    sourceRatingStatus: sourceProfileIsRated(resolvedSourceProfile) ? "rated" : "unrated",
    sourceRatingScope: "source",
    sourceRatingConfidence: sourceProfileIsRated(resolvedSourceProfile) ? ratings.confidence : 0,
    ownership: resolvedSourceProfile.ownership,
    owner: resolvedSourceProfile.owner,
    embedding: makeArticleEmbedding({ ...article, articleTopics }),
    language: detectedLanguage.language,
    languageConfidence: detectedLanguage.confidence,
  };
};

const clusterFrame = (articles: UnifiedNewsArticle[], bucket: "left" | "center" | "right") => {
  const matches = articles.filter((article) => biasBucket(article.biasRating) === bucket);
  if (!matches.length) return `No ${bucket} coverage detected in this feed slice.`;
  const lead = matches[0];
  const sourceCount = new Set(matches.map((article) => article.source)).size;
  return `${matches.length} article${matches.length === 1 ? "" : "s"} across ${sourceCount} source${sourceCount === 1 ? "" : "s"}; lead framing: ${lead.source} - ${lead.title}`;
};

const summarizeOwnership = (articles: UnifiedNewsArticle[]) => {
  const groups = new Map<string, { owner: string; count: number; sources: Set<string> }>();
  articles.forEach((article) => {
    const owner = article.owner || article.sourceProfile?.owner || "Unknown";
    const existing = groups.get(owner) || { owner, count: 0, sources: new Set<string>() };
    existing.count += 1;
    existing.sources.add(article.source);
    groups.set(owner, existing);
  });
  return [...groups.values()]
    .map((group) => ({ owner: group.owner, count: group.count, sources: [...group.sources].slice(0, 8) }))
    .sort((a, b) => b.count - a.count || a.owner.localeCompare(b.owner));
};

export const buildRouterAnalysis = (articles: UnifiedNewsArticle[], topic: string): NewsRouterAnalysis => {
  type MutableCluster = {
    id: string;
    articles: UnifiedNewsArticle[];
    tokenSet: Set<string>;
    centroid: number[];
  };

  const clusters: MutableCluster[] = [];
  const datedArticles = sortByDate([...articles]);

  datedArticles.forEach((article) => {
    const tokens = new Set(articleTokens(`${article.title} ${article.contentSnippet}`).slice(0, 24));
    const embedding = article.embedding || makeArticleEmbedding(article);
    let bestCluster: MutableCluster | null = null;
    let bestScore = 0;

    clusters.forEach((cluster) => {
      const pairScores = cluster.articles.map((existing) => articleClusterSimilarity(article, existing));
      const score = Math.max(0, ...pairScores) * 0.72 + (pairScores[0] || 0) * 0.28;
      if (score > bestScore) {
        bestScore = score;
        bestCluster = cluster;
      }
    });

    if (bestCluster && bestScore >= 0.3) {
      bestCluster.articles.push(article);
      tokens.forEach((token) => bestCluster?.tokenSet.add(token));
      bestCluster.centroid = bestCluster.centroid.map((value, index) => Number(((value + embedding[index]) / 2).toFixed(4)));
    } else {
      clusters.push({
        id: stableId("story", topic, article.title, article.id),
        articles: [article],
        tokenSet: tokens,
        centroid: embedding,
      });
    }
  });

  const sourceMix: NewsRouterAnalysis["sourceMix"] = { left: 0, center: 0, right: 0, unknown: 0 };
  const factualityMix: NewsRouterAnalysis["factualityMix"] = {
    "very-high": 0,
    high: 0,
    "mostly-factual": 0,
    mixed: 0,
    low: 0,
    unknown: 0,
  };

  articles.forEach((article) => {
    sourceMix[biasBucket(article.biasRating)] += 1;
    factualityMix[article.factualityRating || "unknown"] += 1;
  });

  const coverageClusters: NewsCoverageCluster[] = clusters
    .map((cluster) => {
      const coverage = cluster.articles.reduce<NewsCoverageCluster["coverage"]>(
        (counts, article) => {
          counts[biasBucket(article.biasRating)] += 1;
          return counts;
        },
        { left: 0, center: 0, right: 0, unknown: 0 }
      );
      const sourceCount = new Set(cluster.articles.map((article) => article.source)).size;
      const partisanTotal = coverage.left + coverage.right;
      const blindSpot: NewsCoverageCluster["blindSpot"] =
        cluster.articles.length >= 2 && partisanTotal > 0 && coverage.left === 0 && coverage.right >= 1
          ? "left-blind"
          : cluster.articles.length >= 2 && partisanTotal > 0 && coverage.right === 0 && coverage.left >= 1
            ? "right-blind"
            : "none";
      const lead = plainestReport(cluster.articles);
      return {
        id: cluster.id,
        leadTitle: lead.title,
        summary: lead.contentSnippet || `Developing story covered by ${sourceCount} source${sourceCount === 1 ? "" : "s"}.`,
        articleIds: cluster.articles.map((article) => article.id),
        sourceCount,
        coverage,
        blindSpot,
        sourceDiversity: Number((sourceCount / Math.max(1, cluster.articles.length)).toFixed(2)),
        framing: {
          left: clusterFrame(cluster.articles, "left"),
          center: clusterFrame(cluster.articles, "center"),
          right: clusterFrame(cluster.articles, "right"),
        },
        ownership: summarizeOwnership(cluster.articles).slice(0, 5),
      };
    })
    .sort((a, b) => b.articleIds.length - a.articleIds.length || b.sourceCount - a.sourceCount)
    .slice(0, 18);

  return {
    sourceMix,
    factualityMix,
    clusters: coverageClusters,
    blindSpots: coverageClusters.filter((cluster) => cluster.blindSpot !== "none").slice(0, 8),
    ownershipInsights: summarizeOwnership(articles).slice(0, 10),
    generatedAt: new Date().toISOString(),
  };
};

const attachClusterIds = (articles: UnifiedNewsArticle[], analysis: NewsRouterAnalysis) => {
  const articleToCluster = new Map<string, string>();
  analysis.clusters.forEach((cluster) => {
    cluster.articleIds.forEach((id) => articleToCluster.set(id, cluster.id));
  });
  return articles.map((article) => ({ ...article, coverageClusterId: articleToCluster.get(article.id) }));
};

/** `storedAfter` (a forced refresh) refuses a cached value stored before it; an in-flight read is still joined. */
const withCache = async <T>(key: string, ttl: number, loader: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal, storedAfter?: number) => {
  signal?.throwIfAborted();
  const hit = cache.get(key, { storedAfter });
  if (hit !== undefined) return hit as T;

  return cacheInFlight.run(key, async ownedSignal => {
    const value = await loader(ownedSignal);
    ownedSignal.throwIfAborted();
    cache.set(key, value, ttl);
    return value;
  }, signal);
};

/** Wait for a shared read without allowing one cancelled HTTP request to
 * cancel work still owned by another request. */
const awaitWithAbort = async <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
  signal?.throwIfAborted();
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(signal.reason instanceof Error
        ? signal.reason
        : Object.assign(new Error('News request aborted.'), { name: 'AbortError' }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
};

const safeFetch = async (
  rawUrl: string,
  init: RequestInit = {},
  options: { timeoutMs?: number; maxRedirects?: number; signal?: AbortSignal } = {},
) => safeExternalFetch(rawUrl, init, {
  timeoutMs: options.timeoutMs ?? FETCH_TIMEOUT_MS,
  maxRedirects: options.maxRedirects ?? 3,
  signal: options.signal,
});

const fetchText = async (url: string, timeoutMs = FETCH_TIMEOUT_MS, signal?: AbortSignal) => {
  const { response } = await safeFetch(url, {
    headers: {
      "User-Agent": "GodsEyeUnifiedNews/1.0 (+local server aggregator)",
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    },
  }, { timeoutMs, maxRedirects: 3, signal });
  if (!response.ok) { discardNewsResponse(response); throw new Error(`HTTP ${response.status}`); }
  return readLimitedText(response, 1_500_000, 6_000, signal);
};

const normalizeTranslationLanguage = (language: string | undefined, fallback = "auto") => {
  const normalized = String(language || "").trim().toLowerCase();
  if (/^[a-z]{2}(?:-[a-z]{2})?$/.test(normalized)) return normalized;
  return fallback;
};

const clampTranslationText = (value: unknown, maxLength = TRANSLATION_TEXT_LIMIT) =>
  normalizeWhitespace(value)
    .slice(0, maxLength)
    .trim();

const splitTranslationContent = (value: unknown) => {
  const text = clampTranslationText(value, TRANSLATION_CONTENT_LIMIT);
  if (!text) return [];
  const chunks: string[] = [];
  const paragraphs = text.split(/(?<=[.!?])\s+|\n{2,}/u).map((part) => part.trim()).filter(Boolean);

  for (const paragraph of paragraphs) {
    if (chunks.length >= TRANSLATION_CONTENT_CHUNK_LIMIT) break;
    if (paragraph.length > TRANSLATION_TEXT_LIMIT) {
      for (let index = 0; index < paragraph.length && chunks.length < TRANSLATION_CONTENT_CHUNK_LIMIT; index += TRANSLATION_TEXT_LIMIT) {
        chunks.push(paragraph.slice(index, index + TRANSLATION_TEXT_LIMIT).trim());
      }
      continue;
    }
    const previous = chunks[chunks.length - 1];
    if (previous && `${previous} ${paragraph}`.length <= TRANSLATION_TEXT_LIMIT) {
      chunks[chunks.length - 1] = `${previous} ${paragraph}`;
    } else {
      chunks.push(paragraph);
    }
  }

  return chunks.filter(Boolean);
};

const shouldTranslateLanguage = (language: string, confidence = 0.5) => (
  language !== "en" &&
  language !== "und" &&
  confidence >= 0.35
);

const parseGoogleTranslatePayload = (payload: unknown) => {
  if (!Array.isArray(payload)) return "";
  const sentences = payload[0];
  if (!Array.isArray(sentences)) return "";
  return sentences
    .map((entry) => (Array.isArray(entry) && typeof entry[0] === "string" ? entry[0] : ""))
    .join("")
    .trim();
};

const translateTextWithLibre = async (text: string, sourceLanguage: string, targetLanguage: string) => {
  const baseUrl = process.env.LIBRETRANSLATE_URL?.trim();
  if (!baseUrl) return null;
  const translateUrl = new URL("/translate", baseUrl).toString();
  const body: Record<string, string> = {
    q: text,
    source: sourceLanguage === "und" ? "auto" : sourceLanguage,
    target: targetLanguage,
    format: "text",
  };
  if (process.env.LIBRETRANSLATE_API_KEY) body.api_key = process.env.LIBRETRANSLATE_API_KEY;

  const { response } = await safeFetch(translateUrl, {
    method: "POST",
    headers: {
      "User-Agent": "GodsEyeGlobalFeedTranslate/1.0 (+local server translation)",
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  }, { timeoutMs: 7_500, maxRedirects: 1 });
  if (!response.ok) throw new Error(`LibreTranslate HTTP ${response.status}`);
  const raw = await readLimitedText(response, 80_000);
  const parsed = JSON.parse(raw);
  const translatedText = normalizeWhitespace(parsed?.translatedText || parsed?.translation || "");
  if (!translatedText) throw new Error("LibreTranslate returned an empty translation");
  return { text: translatedText, provider: "libretranslate" };
};

const translateTextWithGoogle = async (text: string, sourceLanguage: string, targetLanguage: string) => {
  const translateUrl = new URL("https://translate.googleapis.com/translate_a/single");
  translateUrl.searchParams.set("client", "gtx");
  translateUrl.searchParams.set("sl", sourceLanguage === "und" ? "auto" : sourceLanguage);
  translateUrl.searchParams.set("tl", targetLanguage);
  translateUrl.searchParams.set("dt", "t");
  translateUrl.searchParams.set("q", text);

  const { response } = await safeFetch(translateUrl.toString(), {
    headers: {
      "User-Agent": "GodsEyeGlobalFeedTranslate/1.0 (+local server translation)",
      Accept: "application/json, text/javascript;q=0.9, */*;q=0.7",
    },
  }, { timeoutMs: 7_500, maxRedirects: 1 });
  if (!response.ok) throw new Error(`Google Translate HTTP ${response.status}`);
  const raw = await readLimitedText(response, 120_000);
  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(raw);
  } catch {
    throw new Error("Google Translate returned a non-JSON response");
  }
  const translatedText = normalizeWhitespace(parseGoogleTranslatePayload(parsedPayload));
  if (!translatedText) throw new Error("Google Translate returned an empty translation");
  return { text: translatedText, provider: "google-translate" };
};

const translateNewsText = async (text: string, sourceLanguage: string, targetLanguage: string) => {
  const clamped = clampTranslationText(text);
  if (!clamped) return { text: "", provider: "none" };
  const source = normalizeTranslationLanguage(sourceLanguage, "auto");
  const target = normalizeTranslationLanguage(targetLanguage, "en");
  const cacheKey = `unified:translate:${target}:${source}:${stableId(clamped)}`;

  return withCache(cacheKey, TRANSLATION_TTL, async () => {
    const libreResult = await translateTextWithLibre(clamped, source, target).catch(() => null);
    if (libreResult) return libreResult;
    return translateTextWithGoogle(clamped, source, target);
  });
};

const translateNewsContent = async (text: string, sourceLanguage: string, targetLanguage: string) => {
  const chunks = splitTranslationContent(text);
  if (!chunks.length) return { text: "", provider: "none" };
  const translatedChunks = [];
  let provider = "none";

  for (const chunk of chunks) {
    const translated = await translateNewsText(chunk, sourceLanguage, targetLanguage);
    if (translated.provider !== "none") provider = translated.provider;
    translatedChunks.push(translated.text || chunk);
  }

  return {
    text: translatedChunks.join("\n\n"),
    provider,
  };
};

export const translateNewsTextBatch = async (
  items: NewsTranslationRequestItem[],
  targetLanguage = "en",
): Promise<NewsTranslationResultItem[]> => {
  const target = normalizeTranslationLanguage(targetLanguage, "en");
  const boundedItems = items.slice(0, TRANSLATION_BATCH_LIMIT);
  const results: NewsTranslationResultItem[] = Array.from({ length: boundedItems.length });
  let cursor = 0;

  const workers = Array.from({ length: Math.min(TRANSLATION_CONCURRENCY, boundedItems.length) }, async () => {
    while (cursor < boundedItems.length) {
      const index = cursor++;
      const item = boundedItems[index];
      const id = String(item.id || stableId(item.title || "", item.contentSnippet || "", item.content || "", String(index)));
      const detectedLanguage = item.language
        ? { language: normalizeTranslationLanguage(item.language, "und"), confidence: item.languageConfidence || 0.5 }
        : detectNewsLanguage(`${item.title || ""}\n${item.contentSnippet || ""}\n${item.content || ""}`);
      const sourceLanguage = detectedLanguage.language;
      const translatedAt = new Date().toISOString();

      if (!shouldTranslateLanguage(sourceLanguage, detectedLanguage.confidence)) {
        results[index] = { id, sourceLanguage, targetLanguage: target, translatedAt };
        continue;
      }

      try {
        const [title, contentSnippet, content] = await Promise.all([
          item.title ? translateNewsText(item.title, sourceLanguage, target) : Promise.resolve({ text: "", provider: "none" }),
          item.contentSnippet ? translateNewsText(item.contentSnippet, sourceLanguage, target) : Promise.resolve({ text: "", provider: "none" }),
          item.content ? translateNewsContent(item.content, sourceLanguage, target) : Promise.resolve({ text: "", provider: "none" }),
        ]);
        results[index] = {
          id,
          sourceLanguage,
          targetLanguage: target,
          title: title.text || undefined,
          contentSnippet: contentSnippet.text || undefined,
          content: content.text || undefined,
          provider: title.provider !== "none" ? title.provider : contentSnippet.provider !== "none" ? contentSnippet.provider : content.provider,
          translatedAt,
        };
      } catch (error: any) {
        results[index] = {
          id,
          sourceLanguage,
          targetLanguage: target,
          translatedAt,
          error: error?.message || "Translation failed",
        };
      }
    }
  });

  await Promise.all(workers);
  return results.filter(Boolean);
};

const decodeHtmlEntities = (value: string) =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();

const candidateValues = (value: unknown): string[] => {
  if (!value) return [];
  if (typeof value === "string" || typeof value === "number") return [String(value)];
  if (Array.isArray(value)) return value.flatMap(candidateValues);
  if (typeof value === "object") {
    const record = value as Record<string, any>;
    return [
      record.url,
      record.href,
      record.link,
      record.src,
      record._,
      record["#text"],
      record.$?.url,
      record.$?.href,
      record.$?.src,
    ].flatMap(candidateValues);
  }
  return [];
};

const upgradeToHighResolutionImageUrl = (url: string): string => {
  if (!url) return "";
  if (/[?&](?:s|sig|signature|token|expires|key|hmac)=/i.test(url)) return url;
  let updated = url;

  // BBC News: https://ichef.bbci.co.uk/ace/standard/240/cpsprodpb/... or /news/240/...
  if (updated.includes("ichef.bbci.co.uk") || updated.includes("bbci.co.uk")) {
    updated = updated.replace(/\/ace\/standard\/[0-9]{2,4}\//gi, "/ace/standard/1024/");
    updated = updated.replace(/\/ace\/[0-9]{2,4}\//gi, "/ace/1024/");
    updated = updated.replace(/\/standard\/[0-9]{2,4}\//gi, "/standard/1024/");
    updated = updated.replace(/\/news\/[0-9]{2,4}\//gi, "/news/1024/");
    // The number after cpsprodpb is an opaque asset path component, not a
    // requested width. Rewriting it broke otherwise valid BBC thumbnails.
    updated = updated.replace(/\/live\/[0-9]{2,4}\//gi, "/live/1024/");
  }

  // NPR frequently publishes its original multi-megapixel Brightspot URL in
  // RSS. A card-sized transform is much faster to paint, while retaining the
  // same publisher-owned image and crop. Brightspot supports this dimensions
  // segment without a signed URL (verified against its current feed media).
  if (updated.startsWith("https://npr.brightspotcdn.com/dims3/default/strip/")) {
    updated = updated.replace(/\/resize\/([1-9][0-9]{3,4})x([1-9][0-9]{3,4})!\//i, "/resize/1200x800!/");
  }

  return updated;
};

const parseSrcsetCandidate = (raw: string): string => {
  if (!raw.includes(",")) return raw;
  // If it's a single URL with commas in query params (e.g. crop=0,0,100,100 or resize=1200,630)
  // and has no srcset width/density descriptor (e.g. " 1200w" or " 2x"), it is NOT a srcset.
  if (!/\s+[0-9]+(?:\.[0-9]+)?[wx]\b/i.test(raw)) {
    return raw;
  }
  const parts = raw.split(/,\s+(?=[^\s,]+\s+[0-9]+[wx]|https?:\/\/|\/)/i);
  return parts.pop() || raw;
};

const normalizeImageUrl = (rawValue: unknown, baseUrl?: string) => {
  const raw = candidateValues(rawValue)[0];
  if (!raw) return "";
  const srcsetCandidate = parseSrcsetCandidate(raw);
  const value = decodeHtmlEntities(srcsetCandidate.trim().split(/\s+/)[0] || "");
  if (!value || /^data:/i.test(value) || /^blob:/i.test(value)) return "";

  try {
    const url = value.startsWith("//")
      ? new URL(`https:${value}`)
      : new URL(value, baseUrl || undefined);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    // The page only shows https pictures, and publishers who print http serve both.
    url.protocol = "https:";
    return upgradeToHighResolutionImageUrl(url.toString());
  } catch {
    return "";
  }
};

const imageWidthHint = (url: string) => {
  const matches = [
    url.match(/[?&](?:w|width)=([0-9]{1,4})/i),
    url.match(/[?&]resize=([0-9]{1,4})/i),
    url.match(/[=_-]w([0-9]{2,4})(?:[=&?/-]|$)/i),
    url.match(/[/-]([0-9]{2,4})x([0-9]{2,4})(?:[./?_-]|$)/i),
  ].filter(Boolean) as RegExpMatchArray[];
  return matches.length ? Number(matches[0][1]) : null;
};

const isUsableArticleImage = (url: string) => {
  if (!isStoryImage(url)) return false;
  if (isAppStockNewsImageUrl(url)) return false;
  const lower = url.toLowerCase();
  if (/\.(?:svg|ico)(?:[?#]|$)/.test(lower)) return false;
  if (/(?:favicon|apple-touch-icon|sprite|logo-?mark|\/programs\/logos?\/|placeholder|tracking|pixel|transparent|blank|scorecardresearch|quantserve|facebook-default|default-wide)/i.test(lower)) return false;
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    const hasImageExt = /\.(?:jpe?g|png|webp|avif|gif)(?:$|[?#])/i.test(url);
    const hasImageKeyword = /(?:image|img|photo|picture|thumb|upload|media|asset|content|static|graphic|wp-content|media-cldnry|newyork1\.vip|htvapps|images|snworks|cloudfront|pcdn|zenfs|yimg)/i.test(url);
    const knownOpaqueImageHost = /(?:^|\.)(?:ichef\.bbci\.co\.uk|ichef\.bbci\.com|static\.dw\.com|dims\.apnews\.com|s\.yimg\.com)$/i.test(parsed.hostname);
    const hasImageQuery = /[?&](?:w|width|h|height|quality|format|crop|resize)=/i.test(url);
    if (!hasImageExt && !hasImageKeyword && !hasImageQuery && !knownOpaqueImageHost) {
      return false;
    }
  } catch {
    return false;
  }
  const width = imageWidthHint(url);
  if (width !== null && width < 96) return false;
  return true;
};

const isFallbackImage = (image: string) => {
  if (!image) return true;
  if (isAppStockNewsImageUrl(image)) return true;
  if (!isUsableArticleImage(image)) return true;
  return false;
};

const firstUsableImage = (values: unknown[], baseUrl?: string) => {
  for (const value of values) {
    const normalized = normalizeImageUrl(value, baseUrl);
    if (isUsableArticleImage(normalized)) return normalized;
  }
  return "";
};

const extractImageFromMarkup = (markup: string, baseUrl?: string) => {
  if (!markup) return "";
  const decoded = decodeHtmlEntities(markup);
  const candidates: string[] = [];
  const imageAttributePattern = /<img[^>]+(?:src|data-src|data-original|data-lazy-src)=["']?([^"' >]+)["']?/gi;
  const srcsetPattern = /<img[^>]+(?:srcset|data-srcset)=["']?([^"' >]+)["']?/gi;
  const espnCdnPattern = /(https?:\/\/a\.espncdn\.com\/[^\s"'<>\)]+\.(?:jpg|jpeg|png|webp|avif))/gi;
  let match: RegExpExecArray | null;

  while ((match = imageAttributePattern.exec(decoded))) candidates.push(match[1]);
  while ((match = srcsetPattern.exec(decoded))) candidates.push(match[1]);
  while ((match = espnCdnPattern.exec(decoded))) candidates.push(match[1]);

  return firstUsableImage(candidates, baseUrl);
};

const extractImageFromJsonLd = (html: string, baseUrl: string, $ = cheerio.load(html)) => {
  const candidates: string[] = [];
  const collect = (value: unknown) => {
    if (!value) return;
    if (typeof value === "string") {
      candidates.push(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }
    if (typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (record.url) collect(record.url);
      if (record.contentUrl) collect(record.contentUrl);
      if (record["@id"]) collect(record["@id"]);
    }
  };

  $("script[type='application/ld+json']").each((_, element) => {
    const raw = $(element).text();
    if (!raw || raw.length > 100_000) return;
    try {
      const parsed = JSON.parse(raw);
      const nodes = Array.isArray(parsed) ? parsed : [parsed, ...(Array.isArray(parsed?.["@graph"]) ? parsed["@graph"] : [])];
      nodes.forEach((node: any) => collect(node?.image || node?.thumbnailUrl || node?.primaryImageOfPage));
    } catch {
      // JSON-LD is often malformed enough to be useless for image extraction.
    }
  });

  return firstUsableImage(candidates, baseUrl);
};

const HERO_IMAGE_PRIMARY_HEADERS = {
  'User-Agent':'GodsEyeUnifiedNews/1.0 (+publisher article preview)',
  Accept:'text/html,application/xhtml+xml;q=0.9',
};

const extractImageFromHtml = (html: string, baseUrl: string) => {
  const $ = cheerio.load(html);
  return firstUsableImage([
    $("meta[property='og:image:secure_url']").attr("content"),
    $("meta[property='og:image:url']").attr("content"),
    $("meta[property='og:image']").attr("content"),
    $("meta[name='og:image']").attr("content"),
    $("meta[name='twitter:image:src']").attr("content"),
    $("meta[name='twitter:image']").attr("content"),
    $("meta[property='twitter:image']").attr("content"),
    $("meta[property='twitter:image:src']").attr("content"),
    $("meta[name='parsely-image-url']").attr("content"),
    $("meta[name='sailthru.image.full']").attr("content"),
    $("meta[itemprop='image']").attr("content"),
    $("meta[name='thumbnail']").attr("content"),
    $("link[rel='image_src']").attr("href"),
    $("link[rel='preload'][as='image']").attr("href"),
  ], baseUrl) || extractImageFromJsonLd(html, baseUrl, $) || extractImageFromMarkup($("article").first().html() || "", baseUrl);
};

const isGoogleNewsUrl = (urlStr: string): boolean => {
  try {
    const parsed = new URL(urlStr);
    return parsed.hostname === "news.google.com" || parsed.hostname === "www.news.google.com";
  } catch {
    return false;
  }
};

const fetchArticleHeroImage = async (article: Pick<UnifiedNewsArticle,'link'|'url'>, signal?: AbortSignal) => {
  signal?.throwIfAborted();
  const rawUrl=article.link||article.url,key=`unified:image:v2:${rawUrl}`,cached=imageCache.get(key);
  if(cached!==undefined)return cached;
  return imageInFlight.run(key,ownedSignal=>imageQueue.run(async()=>{
    let image='',transientFailure=false;
    try{
      // Legacy saved aggregator URLs remain intact; new acquisition never spends
      // requests on a Google shell or private undocumented redirect RPC.
      if(!isGoogleNewsUrl(rawUrl)){
        const {response,finalUrl}=await safeFetch(rawUrl,{headers:HERO_IMAGE_PRIMARY_HEADERS},{timeoutMs:IMAGE_EXTRACTION_TIMEOUT_MS,maxRedirects:3,signal:ownedSignal});
        if(response.ok&&/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type')||'')){
          const html=await readLimitedText(response,IMAGE_HTML_BYTE_LIMIT,4000,ownedSignal);
          if(!isGoogleNewsUrl(finalUrl))image=extractImageFromHtml(html,finalUrl);
        }else {transientFailure=response.status===408||response.status===429||response.status>=500;discardNewsResponse(response);}
      }
    }catch{ownedSignal.throwIfAborted();transientFailure=true;}
    ownedSignal.throwIfAborted();
    // A missing/blocked preview is a result too. Don't repeat the same failed
    // article fetch on every page, category switch and prefetch cycle.
    imageCache.set(key,image,image?30*60_000:transientFailure?15_000:10*60_000);
    return image;
  },ownedSignal,key),signal);
};

/** Visible cached cards can recover metadata independently of an expired page session. */
export const recoverNewsArticleImage = (url: string, signal?: AbortSignal) => {
  imageQueue.prioritize(`unified:image:v2:${url}`);
  return fetchArticleHeroImage({link:url,url},signal);
};

/** The photo a feed card shows for an article (the same rule as `enrichArticleImages`): its own image when that is a
 * usable story image of at least 480 px, else the article page's hero image, else its smaller own image. '' when the
 * article has none. Used to keep an admitted article's photo in Memory (newsPhotoKeeper.ts). */
export const feedPhotoFor = async (article: { image?: string | null; link?: string | null }, signal?: AbortSignal) => {
  const own = article.image || '';
  if (!isFallbackImage(own) && (imageWidthHint(own) ?? 1000) >= 480) return own;
  const hero = article.link ? await fetchArticleHeroImage({ link: article.link, url: article.link }, signal) : '';
  if (isUsableArticleImage(hero)) return hero;
  return isFallbackImage(own) ? '' : own;
};

const enrichArticleImages = async (
  articles: UnifiedNewsArticle[],
  signal?: AbortSignal,
  onImageResolved?: (articleId: string, image: string) => void,
) => {
  signal?.throwIfAborted();
  const fallbackArticles = articles
    .filter((article) => (isFallbackImage(article.image) || (imageWidthHint(article.image) ?? 1000) < 480) && (article.link || article.url))
    .slice(0, IMAGE_ENRICH_LIMIT);
  if (!fallbackArticles.length) return articles;

  const resolvedEntries: Array<readonly [string, string]> = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(IMAGE_ENRICH_CONCURRENCY, fallbackArticles.length) }, async () => {
    while (cursor < fallbackArticles.length) {
      signal?.throwIfAborted();
      const article = fallbackArticles[cursor++];
      const image = await fetchArticleHeroImage(article, signal);
      signal?.throwIfAborted();
      resolvedEntries.push([article.id, image] as const);
      if (isUsableArticleImage(image) && onImageResolved) {
        onImageResolved(article.id, image);
      }
    }
  });
  await Promise.all(workers);

  const imageById = new Map<string, string>();
  resolvedEntries.forEach(([id, image]) => {
    if (isUsableArticleImage(image)) {
      imageById.set(id, image);
    }
  });

  return articles.map((article) => imageById.has(article.id)
    ? { ...article, image: imageById.get(article.id)! }
    : isAppStockNewsImageUrl(article.image) ? { ...article, image: '' } : article);
};

const ESPN_NEWS_ENDPOINTS = [
  "football/nfl",
  "basketball/nba",
  "baseball/mlb",
  "hockey/nhl",
  "mma",
  "basketball/wnba",
  "racing/f1",
  "soccer/eng.1",
  "soccer/esp.1",
  "soccer/uefa.champions",
  "golf",
  "tennis",
  "college-football",
  "mens-college-basketball",
] as const;

const extractEspnStoryId = (urlOrId: unknown) => {
  const str = String(urlOrId || "");
  const match = str.match(/\/(?:_|\b)?id\/(?:_\/)?([0-9]{4,12})/i) || str.match(/[?&]id=([0-9]{4,12})/i) || str.match(/^([0-9]{4,12})$/);
  return match ? match[1] : "";
};

type EspnImageIndex = {
  byStoryId: Map<string, string>;
  byTitle: Map<string, string>;
  byUrl: Map<string, string>;
};

const normalizeImageLookupTitle = (value: string) => normalizeWhitespace(value)
  .toLowerCase()
  .replace(/[’‘]/g, "'")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

const normalizeImageLookupUrl = (value: string) => {
  try {
    const url = new URL(value);
    url.hash = "";
    url.search = "";
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}`.toLowerCase();
  } catch {
    return "";
  }
};

const fetchEspnImageIndex = (signal?: AbortSignal) => withCache<EspnImageIndex>("espn:article-image-index:v5", 10 * 60_000, async ownedSignal => {
  const byStoryId = new Map<string, string>();
  const byTitle = new Map<string, string>();
  const byUrl = new Map<string, string>();
  await Promise.all(ESPN_NEWS_ENDPOINTS.map(async (endpoint) => {
    try {
      const apiUrl = `https://site.api.espn.com/apis/site/v2/sports/${endpoint}/news?limit=50`;
      const { response } = await safeFetch(
        apiUrl,
        { headers: { Accept: "application/json", "User-Agent": "GodsEyeUnifiedNews/1.0" } },
        { timeoutMs: 5_000, maxRedirects: 2, signal: ownedSignal },
      );
      if (!response.ok) return;
      const payload = JSON.parse(await readLimitedText(response, 2_000_000, 6_000, ownedSignal));
      const entries = Array.isArray(payload?.articles) ? payload.articles : [];
      entries.forEach((entry: any) => {
        const image = String(
          entry?.images?.[0]?.url ||
          entry?.images?.[0]?.href ||
          entry?.image?.url ||
          ""
        ).trim();
        if (!isUsableArticleImage(image)) return;

        const webUrl = String(
          entry?.links?.web?.href ||
          (Array.isArray(entry?.links) ? entry.links.find((l: any) => l?.href)?.href : "") ||
          entry?.link ||
          ""
        );
        const storyId = extractEspnStoryId(entry?.id) || extractEspnStoryId(webUrl);
        const titleKey = normalizeImageLookupTitle(String(entry?.headline || entry?.title || ""));
        const urlKey = normalizeImageLookupUrl(webUrl);

        if (storyId) byStoryId.set(storyId, image);
        if (titleKey) byTitle.set(titleKey, image);
        if (urlKey) byUrl.set(urlKey, image);
      });
    } catch {
      ownedSignal.throwIfAborted();
      // ESPN enrichment is best-effort. The canonical article remains available.
    }
  }));
  return { byStoryId, byTitle, byUrl };
}, signal);



const fetchEspnSingleStoryImage = async (storyId: string, signal?: AbortSignal): Promise<string> => {
  try {
    const url = `https://content.core.api.espn.com/v1/sports/news/${encodeURIComponent(storyId)}`;
    const { response } = await safeFetch(url, { headers: { Accept: "application/json" } }, { timeoutMs: 4_000, maxRedirects: 2, signal });
    if (!response.ok) return "";
    const payload = JSON.parse(await readLimitedText(response, 1_000_000, 6_000, signal));
    const headlines = Array.isArray(payload?.headlines) ? payload.headlines : [];
    const firstHeadline = headlines[0];
    const image = String(
      firstHeadline?.images?.[0]?.url ||
      firstHeadline?.images?.[0]?.href ||
      firstHeadline?.image?.url ||
      ""
    ).trim();
    return isUsableArticleImage(image) ? image : "";
  } catch {
    signal?.throwIfAborted();
    return "";
  }
};

const enrichSportsArticleImages = async (articles: UnifiedNewsArticle[], signal?: AbortSignal) => {
  signal?.throwIfAborted();
  const candidates = articles.filter((article) => {
    const source = `${article.source} ${article.sourceId} ${article.provider} ${article.link} ${article.url}`.toLowerCase();
    return isFallbackImage(article.image) && (source.includes("espn") || Boolean(extractEspnStoryId(article.link || article.url)));
  });
  if (!candidates.length) return articles;

  const index = await fetchEspnImageIndex(signal);
  signal?.throwIfAborted();
  return Promise.all(articles.map(async (article) => {
    if (!candidates.includes(article)) return article;
    const storyId = extractEspnStoryId(article.link || article.url);
    const urlKey = normalizeImageLookupUrl(article.link || article.url);
    const titleKey = normalizeImageLookupTitle(article.title);
    let image =
      (storyId && index.byStoryId.get(storyId)) ||
      (urlKey && index.byUrl.get(urlKey)) ||
      (titleKey && index.byTitle.get(titleKey)) ||
      "";
    if (!image && storyId) {
      image = await fetchEspnSingleStoryImage(storyId, signal);
    }
    return image ? { ...article, image } : article;
  }));
};

const enrichUnifiedArticleImages = async (
  articles: UnifiedNewsArticle[],
  topic: string,
  signal?: AbortSignal,
  onImageResolved?: (articleId: string, image: string) => void,
) => {
  signal?.throwIfAborted();
  const sportsEnriched = String(topic).toUpperCase() === "SPORTS"
    ? await enrichSportsArticleImages(articles, signal)
    : articles;
  return enrichArticleImages(sportsEnriched, signal, onImageResolved);
};

const extractImage = (item: any, baseUrl?: string) => {
  const markup = [item?.content, item?.description, item?.contentEncoded, item?.["content:encoded"]].filter(Boolean).join(" ");
  const mediaContent = Array.isArray(item?.mediaContent) ? item.mediaContent : [item?.mediaContent];
  const mediaThumbnail = Array.isArray(item?.mediaThumbnail) ? item.mediaThumbnail : [item?.mediaThumbnail];
  const enclosure = Array.isArray(item?.enclosure) ? item.enclosure : [item?.enclosure];
  const inlineImage = extractImageFromMarkup(markup, baseUrl);
  return (
    firstUsableImage([
      item?.image,
      item?.itunesImage,
      item?.mediaGroup,
      ...mediaContent,
      ...mediaThumbnail,
      ...enclosure,
      inlineImage,
    ], baseUrl)
  );
};

const rssItemSourceNode = (item?: any) => {
  const sourceNode = Array.isArray(item?.source) ? item.source[0] : item?.source;
  return sourceNode;
};

const normalizeSourceName = (source: UnifiedNewsSource, feedTitle?: string, item?: any) => {
  const sourceNode = rssItemSourceNode(item);
  const itemSource = typeof sourceNode === "string" ? sourceNode : sourceNode?._ || sourceNode?.title || sourceNode?.["#text"];
  const title = normalizeWhitespace(itemSource || feedTitle || source.name);
  return title || source.name;
};

const normalizeSourceUrl = (item?: any) => {
  const sourceNode = rssItemSourceNode(item);
  const sourceUrl = typeof sourceNode === "object" ? sourceNode?.$?.url || sourceNode?.url || sourceNode?.href : "";
  return normalizeImageUrl(sourceUrl) ? sourceUrl : "";
};

const cleanFeedTitle = (source: UnifiedNewsSource, rawTitle: string) => {
  if (!isGoogleNewsUrl(source.url)) return rawTitle;
  const sourceName = source.name.replace(/^google news\s*/i, "").trim();
  return rawTitle
    .replace(/\s+-\s+(?:[A-Z][^-\n]{2,90})$/u, "")
    .replace(sourceName ? new RegExp(`\\s+-\\s+${sourceName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") : /$^/, "")
    .trim() || rawTitle;
};

const termFilter = (article: UnifiedNewsArticle, source: UnifiedNewsSource) => {
  const text = `${article.title} ${article.contentSnippet}`.toLowerCase();
  if (source.excludeTerms?.some((term) => text.includes(term.toLowerCase()))) return false;
  if (!source.includeTerms?.length) return true;
  return source.includeTerms.some((term) => text.includes(term.toLowerCase()));
};

/** Whether a report belongs to the source that lists it (`paths`). */
const ownPath = ({ paths }: UnifiedNewsSource, link: string) => {
  if (!paths) return true;
  let path = ''; try { path = new URL(link).pathname; } catch { return true; }
  return (!paths.only || paths.only.some((start) => path.startsWith(start))) && !paths.not?.some((start) => path.startsWith(start));
};
export const normalizeRssItem = (source: UnifiedNewsSource, feedTitle: string | undefined, item: any, _index: number): UnifiedNewsArticle | null => {
  // The identity keeps the title as the feed wrote it; what is read and retained is readable text.
  const feedTitleText = cleanFeedTitle(source, normalizeWhitespace(item?.title)), title = decodeHtmlText(feedTitleText);
  const link = normalizeWhitespace(item?.link || item?.guid);
  if (!title || !link || !ownPath(source, link)) return null;
  const contentSnippet = readableFeedSnippet(normalizeWhitespace(item?.contentSnippet || item?.summary || item?.description || item?.content || title)) || title;
  // A feed without dates whose addresses carry the publisher's own day (".../2026/12/22/...") is dated by that day.
  const pubDate = publisherDate(item?.pubDate || item?.published || item?.isoDate, source.clock) || item?.isoDate || (/\/(20\d\d)\/(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\//.exec(String(item?.link || ''))?.slice(1).map((part) => part.padStart(2, '0')).join('-') ?? '');
  const explicitLanguage = sourceLanguage(source);
  const itemTopicCandidates = normalizeArticleTopicCandidates([
    ...extractRssArticleTopicCandidates(item, source.id),
    ...extractConfiguredFeedTopicCandidates(source.id, source.tags || []),
  ]);

  const article: UnifiedNewsArticle = {
    id: stableId(source.id, item?.guid, link, feedTitleText),
    title,
    link,
    url: link,
    pubDate,
    source: isGoogleNewsUrl(source.url) ? normalizeSourceName(source, feedTitle, item) : source.name,
    sourceId: source.id,
    contentSnippet,
    image: extractImage(item, link || source.url),
    category: source.topics[0]?.toLowerCase() || "custom",
    tags: source.tags || source.topics.map((topic) => topic.toLowerCase()),
    feedScopeTags: [...(source.tags || []), ...source.topics.map(topic => `feed-category:${topic}`)],
    articleTopicCandidates: itemTopicCandidates,
    articleTopics: classifyArticleTopics({
      title,
      snippet: contentSnippet,
      candidates: itemTopicCandidates,
      language: explicitLanguage || 'und',
      provider: source.id,
    }),
    provider: isGoogleNewsUrl(source.url) ? "google-news" : "rss",
    sourceUrl: normalizeSourceUrl(item) || (isGoogleNewsUrl(source.url) ? undefined : source.url),
    sourceProfile: inferSourceProfile(source),
    language: explicitLanguage || undefined,
    languageConfidence: explicitLanguage ? 0.92 : undefined,
  };

  return termFilter(article, source) ? decorateArticle(article, { registeredName: source.name, registeredUrl: source.url }) : null;
};

/** One entry per published page: a headline the publisher rewrote replaces its older wording. A link to a site's front
 * page says nothing about which story it is, so those are told apart by title. */
export const dedupeArticles = (articles: UnifiedNewsArticle[]) => {
  const kept = new Map<string, UnifiedNewsArticle>();
  const now = Date.now();
  for (const article of articles) {
    const key = articlePageKey(article);
    const held = kept.get(key);
    if (!held || publicationTime(article, now) > publicationTime(held, now)) kept.set(key, article);
  }
  return [...kept.values()];
};

const sortByDate = (articles: UnifiedNewsArticle[]) =>
  articles.sort((a, b) => (Date.parse(b.pubDate || "") || 0) - (Date.parse(a.pubDate || "") || 0));

const selectDiverseArticles = (articles: UnifiedNewsArticle[], limit: number): UnifiedNewsArticle[] => {
  if (limit <= 0) return [];
  const now = Date.now();
  const rows = dedupeArticles(articles).flatMap(article => {
    const time = publicationTime(article, now);
    if (!time && Date.parse(article.pubDate || '') > now) return [];
    return [{ article, time, band: publicationBand(time, now), promotion: isPromotionalNews(article) }];
  }).sort((a, b) => Number(a.promotion) - Number(b.promotion) || b.time - a.time);
  if (rows.length <= limit) return rows.map(row => row.article);

  const selected: typeof rows = [];
  for (let start = 0; start < rows.length && selected.length < limit;) {
    const first = rows[start];
    const groups = new Map<string, typeof rows>();
    while (start < rows.length && rows[start].band === first.band && rows[start].promotion === first.promotion) {
      const row = rows[start++];
      const key = row.article.sourceId || normalizeProfileKey(row.article.source) || "unknown-source";
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }
    // Take one report per source per round, newest first, until this band is exhausted.
    let active = [...groups.values()];
    for (let round = 0; active.length && selected.length < limit; round++) {
      for (const group of active) {
        selected.push(group[round]);
        if (selected.length === limit) break;
      }
      active = active.filter(group => group.length > round + 1);
    }
  }
  return selected.sort((a, b) => Number(a.promotion) - Number(b.promotion) || b.time - a.time).map(row => row.article);
};

const ESPN_SECTION_TOPIC_TAGS: Record<string, string[]> = {
  'football/nfl': ['sports', 'nfl', 'american-football'],
  'basketball/nba': ['sports', 'nba', 'basketball'],
  'baseball/mlb': ['sports', 'mlb', 'baseball'],
  'hockey/nhl': ['sports', 'nhl', 'ice-hockey'],
  'basketball/wnba': ['sports', 'wnba', 'basketball'],
  'soccer/eng.1': ['sports', 'premier-league', 'soccer'],
  'soccer/esp.1': ['sports', 'la-liga', 'soccer'],
  mma: ['sports', 'combat-sports'],
  'college-football': ['sports', 'college-football', 'american-football'],
};

const fetchEspnApiArticles = async (source: UnifiedNewsSource, signal?: AbortSignal): Promise<UnifiedNewsArticle[]> => {
  signal?.throwIfAborted();
  const endpoints = [
    "football/nfl",
    "basketball/nba",
    "baseball/mlb",
    "hockey/nhl",
    "basketball/wnba",
    "soccer/eng.1",
    "soccer/esp.1",
    "mma",
    "college-football",
  ];
  const results = await Promise.allSettled(
    endpoints.map(async (endpoint) => {
      const url = `https://site.api.espn.com/apis/site/v2/sports/${endpoint}/news?limit=20`;
      const { response } = await safeFetch(
        url,
        { headers: { Accept: "application/json", "User-Agent": "GodsEyeUnifiedNews/1.0" } },
        { timeoutMs: 5_000, maxRedirects: 2, signal }
      );
      if (!response.ok) return [];
      const payload = JSON.parse(await readLimitedText(response, 2_000_000, 6_000, signal));
      const entries = Array.isArray(payload?.articles) ? payload.articles : [];
      return entries.map((entry: any) => {
        const title = normalizeWhitespace(entry?.headline || entry?.title || "");
        const link = String(
          entry?.links?.web?.href ||
          (Array.isArray(entry?.links) ? entry.links.find((l: any) => l?.href)?.href : "") ||
          entry?.link ||
          ""
        );
        if (!title || !link) return null;
        const image = String(
          entry?.images?.[0]?.url ||
          entry?.images?.[0]?.href ||
          entry?.image?.url ||
          ""
        ).trim();
        const contentSnippet = normalizeWhitespace(entry?.description || entry?.story || title);
        const pubDate = entry?.published || entry?.lastModified || '';

        const sectionTags = ESPN_SECTION_TOPIC_TAGS[endpoint] || ['sports'];
        const articleTopicCandidates = extractConfiguredFeedTopicCandidates(source.id, sectionTags);
        const article: UnifiedNewsArticle = {
          id: stableId(source.id, entry?.id, link, title),
          title,
          link,
          url: link,
          pubDate,
          source: "ESPN",
          sourceId: source.id,
          contentSnippet,
          image: isUsableArticleImage(image) ? image : '',
          category: "sports",
          tags: [...sectionTags, "espn"],
          articleTopicCandidates,
          articleTopics: classifyArticleTopics({
            title,
            snippet: contentSnippet,
            candidates: articleTopicCandidates,
            language: 'en',
            provider: source.id,
          }),
          provider: "espn",
          sourceUrl: link,
          sourceProfile: inferSourceProfile(source),
        };
        return decorateArticle(article);
      }).filter(Boolean) as UnifiedNewsArticle[];
    })
  );
  signal?.throwIfAborted();
  const allArticles = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  return dedupeArticles(allArticles);
};

const rssCacheKey = (source: UnifiedNewsSource) => `unified:rss:v6:${source.id}:${source.url}`;
/** Refresh (owner, 26 Nov 2026: "it says feed refreshed, and it's not refreshed"): a read this recent is reused. */
const FORCED_REFRESH_REUSE_MS = 60_000;
/** A publisher read older than NEWS_TTL still answers for this long while it is refreshed behind the page. */
const NEWS_REFRESH_BEHIND_MS = 30 * 60_000;
/** An article's fields are cut from the feed's text, and a cut string keeps the whole text alive (a feed is up to 2.4 MB;
 * a heap snapshot on 29 Nov 2026 held every recent feed this way). A JSON round trip gives each field its own characters. */
const ownText = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export const fetchUnifiedRssFeed = async (source: UnifiedNewsSource, signal?: AbortSignal, storedAfter?: number, asked = storedAfter !== undefined) =>
  readRefreshBehind(cache, cacheInFlight, rssCacheKey(source), { freshMs: NEWS_TTL, staleMs: NEWS_REFRESH_BEHIND_MS }, ownedSignal => readUnlessResting(source.id, async () => {
    if (source.id === "espn-top" || source.url.includes("espn.com/espn/rss/news")) {
      try {
        const espnApiArticles = await fetchEspnApiArticles(source, ownedSignal);
        if (espnApiArticles.length > 0) return ownText(espnApiArticles);
      } catch {
        ownedSignal.throwIfAborted();
        // Fall back to RSS XML
      }
    }
    if (source.transport === 'publisher-index') return await readPublisherPage(source, ownedSignal);
    return await readFeedConditionally(source, ownedSignal);
  }, { asked, signal: ownedSignal }), signal, storedAfter);

/** Where a publisher without a registered feed was found to keep its reports, so its whole front page is not read again
 * every few minutes. Kept for a day in this process and bounded; an address that fails is looked for again. */
const FOUND_FEED_LIMIT = 300, FOUND_FEED_MS = 24 * 60 * 60_000;
const foundFeeds = new Map<string, { url: string; at: number }>();
/** A publisher's own page, in the order it can answer: the feed it declares, the dated previews in the page, or the news
 * sitemap its robots.txt names. Only addresses the publisher declares are read. */
const readPublisherPage = async (source: UnifiedNewsSource, signal: AbortSignal): Promise<UnifiedNewsArticle[]> => {
  // The page of one city or section shares the publisher's whole feed: only that part's reports are its own.
  const path = new URL(source.url).pathname, section = !source.paths && /^\/[\w-]+(?:\/[\w-]+)*\/$/.test(path) ? path : '';
  const found = foundFeeds.get(source.id);
  if (found && Date.now() - found.at < FOUND_FEED_MS) {
    try { const articles = await readFeedConditionally({ ...source, url: found.url, transport: 'rss', ...(section ? { paths: { only: [section] } } : {}) }, signal); if (articles.length) return articles; }
    catch { signal.throwIfAborted(); }
    foundFeeds.delete(source.id);
  }
  const read = async (url: string) => {
    try {
      const articles = await readFeedConditionally({ ...source, url, transport: 'rss', ...(section ? { paths: { only: [section] } } : {}) }, signal);
      if (!articles.length) return null;
      foundFeeds.set(source.id, { url, at: Date.now() });
      while (foundFeeds.size > FOUND_FEED_LIMIT) foundFeeds.delete(foundFeeds.keys().next().value!);
      return articles;
    } catch { signal.throwIfAborted(); return null; }
  };
  const html = await fetchText(source.url, FETCH_TIMEOUT_MS, signal);
  for (const url of publisherFeedLinks(html, source.url)) { const articles = await read(url); if (articles) return articles; }
  const items = publisherIndexItems(html, source.url);
  if (items.length) return ownText(items.map((item, index) => normalizeRssItem(source, source.name, item, index)).filter(Boolean) as UnifiedNewsArticle[]);
  const robots = await fetchText(new URL('/robots.txt', source.url).href, FETCH_TIMEOUT_MS, signal).catch(() => { signal.throwIfAborted(); return ''; });
  for (const url of publisherSitemaps(robots, source.url).slice(0, 2)) {
    const xml = await fetchText(url, FETCH_TIMEOUT_MS, signal).catch(() => { signal.throwIfAborted(); return ''; });
    for (const address of newsSitemapItems(xml).length ? [url] : newsSitemapsIn(xml, source.url)) { const articles = await read(address); if (articles) return articles; }
  }
  throw Error('Publisher exposes no usable public feed or dated structured previews.');
};

/** "Only if changed" feed reads (16 Dec 2026): a feed that sent an ETag or Last-Modified date is asked with it next
 * time, and a 304 reply reuses the reports read from its last body, so an unchanged feed costs one small reply and no
 * parsing. A changed feed works out its new reports only (feedMemory.ts holds the bound). */
const feedMemory = new FeedMemory<UnifiedNewsArticle>();
const readFeedConditionally = async (source: UnifiedNewsSource, signal: AbortSignal) => {
  const key = JSON.stringify(source), known = feedMemory.last(key);
  const headers: Record<string, string> = {
    "User-Agent": "GodsEyeUnifiedNews/1.0 (+local server aggregator)",
    Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
  };
  if (known?.etag) headers["If-None-Match"] = known.etag;
  if (known?.lastModified) headers["If-Modified-Since"] = known.lastModified;
  const { response } = await safeFetch(source.url, { headers }, { timeoutMs: FETCH_TIMEOUT_MS, maxRedirects: 3, signal });
  if (response.status === 304 && known) { discardNewsResponse(response); return known.reports(); }
  if (!response.ok) { discardNewsResponse(response); throw new Error(`HTTP ${response.status}`); }
  const xml = await readLimitedText(response, 1_500_000, 6_000, signal);
  signal.throwIfAborted();
  return feedMemory.answer(key, xml, { etag: response.headers.get("etag") || undefined, lastModified: response.headers.get("last-modified") || undefined }, async () => {
    const feed: { title?: string; items?: any[] } = /<urlset[\s>]/i.test(xml.slice(0, 2000)) ? { title: source.name, items: newsSitemapItems(xml) } : await parser.parseString(closeCutFeed(xml));
    signal.throwIfAborted();
    return { title: feed.title, items: (feed.items || []).slice(0, MAX_RSS_ITEMS_PER_FEED) };
  }, (item, title, index) => normalizeRssItem(source, title, item, index));
};

type WebDiscoveryCandidate = {
  title: string;
  url: string;
  snippet: string;
  source: string;
  discoverySource: string;
  discoveryQuery?: string;
  pubDate?: string;
  image?: string;
  score?: number;
};

const WEB_DISCOVERY_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml;q=0.8,*/*;q=0.7",
  "Accept-Language": "en-US,en;q=0.8",
};

const hostLabel = (rawUrl: string) => {
  try {
    const hostname = new URL(rawUrl).hostname.replace(/^www\./i, "");
    const root = hostname.split(".").slice(-2).join(".");
    return root || hostname || "External Web";
  } catch {
    return "External Web";
  }
};

const originFromUrl = (rawUrl: string) => {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return "";
  }
};

const cleanDiscoveryText = (value: unknown, maxLength = 600) =>
  normalizeWhitespace(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);

const canonicalWebDiscoveryUrl = (rawUrl: string, baseUrl?: string) => {
  try {
    const parsed = new URL(decodeHtmlEntities(rawUrl), baseUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    if (parsed.username || parsed.password) return "";
    parsed.hash = "";
    [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "utm_id",
      "fbclid",
      "gclid",
      "mc_cid",
      "mc_eid",
    ].forEach((key) => parsed.searchParams.delete(key));
    return parsed.toString();
  } catch {
    return "";
  }
};

const decodeDuckDuckGoResultUrl = (rawHref: string, baseUrl: string) => {
  const normalized = canonicalWebDiscoveryUrl(rawHref, baseUrl);
  if (!normalized) return "";
  try {
    const parsed = new URL(normalized);
    const redirected = parsed.searchParams.get("uddg");
    return canonicalWebDiscoveryUrl(redirected || normalized);
  } catch {
    return normalized;
  }
};

const decodeBingResultUrl = (rawHref: string, baseUrl: string) => {
  const normalized = canonicalWebDiscoveryUrl(rawHref, baseUrl);
  if (!normalized) return "";
  try {
    const parsed = new URL(normalized);
    if (!/(^|\.)bing\.com$/i.test(parsed.hostname)) return normalized;
    const encoded = parsed.searchParams.get("u");
    if (!encoded) return normalized;
    const stripped = encoded.replace(/^a1/i, "");
    const decoded = Buffer.from(stripped, "base64url").toString("utf8");
    return canonicalWebDiscoveryUrl(decoded) || normalized;
  } catch {
    return normalized;
  }
};

export const isGoogleNewsDiscoveryArticleUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    return host === "news.google.com" && /^\/(?:rss\/)?articles\//i.test(parsed.pathname);
  } catch {
    return false;
  }
};

const isUsableDiscoveryUrl = (url: string) => {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    if (parsed.username || parsed.password) return false;
    if (!isSafeExternalHostname(host)) return false;
    if (isGoogleNewsDiscoveryArticleUrl(url)) return true;
    if (
      host === "duckduckgo.com" ||
      host.endsWith(".duckduckgo.com") ||
      host === "bing.com" ||
      host.endsWith(".bing.com") ||
      host === "google.com" ||
      host.endsWith(".google.com") ||
      host === "yahoo.com" ||
      host.endsWith(".yahoo.com") ||
      host === "startpage.com" ||
      host.endsWith(".startpage.com")
    ) return false;
    if ((host === "brave.com" || host === "search.brave.com") && /^\/(?:search|goggles|images|news|videos|ask)(?:[/?#]|$)/i.test(parsed.pathname)) return false;
    if (/\.(?:zip|dmg|exe|pkg|tar|gz|7z|rar|iso|apk|msi|bin|scr|bat|cmd|ps1)(?:[?#]|$)/i.test(parsed.pathname)) return false;
    if (/(?:\/login|\/signin|\/signup|\/oauth|\/auth|\/captcha)(?:[/?#]|$)/i.test(parsed.pathname)) return false;
    return true;
  } catch {
    return false;
  }
};

const fetchDiscoveryHtml = async (url: string, signal?: AbortSignal) => {
  const { response, finalUrl } = await safeFetch(url, {
    headers: WEB_DISCOVERY_HEADERS,
  }, { timeoutMs: WEB_DISCOVERY_TIMEOUT_MS, maxRedirects: 3, signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentType = response.headers.get("content-type") || "";
  if (!/text\/html|application\/xhtml\+xml|application\/xml|application\/rss\+xml|text\/xml/i.test(contentType)) {
    discardNewsResponse(response);
    throw new Error(`Unsupported discovery content type: ${contentType || "unknown"}`);
  }
  return {
    html: await readLimitedText(response, WEB_DISCOVERY_SEARCH_BYTE_LIMIT, 6_000, signal),
    finalUrl,
  };
};

const normalizeWebDiscoveryQuery = (query: string) =>
  normalizeWhitespace(query)
    .replace(/\bsite:([^\s)]+)/gi, "$1")
    .replace(/\b(?:filetype|inurl|intitle):[^\s)]+/gi, " ")
    .replace(/\bOR\b/gi, " ")
    .replace(/[()"']/g, " ")
    .replace(/\s+/g, " ")
    .trim() || query;

const tokenize = (query: string) =>
  query
    .toLowerCase()
    .split(/[^a-z0-9$.-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 1);

const WEB_DISCOVERY_PERSON_HINTS = new Set([
  "bio",
  "biography",
  "ceo",
  "founder",
  "interview",
  "linkedin",
  "profile",
  "speaker",
  "wikipedia",
  "x",
  "twitter",
  "youtube",
]);

const extractNameCore = (query: string) => {
  const normalized = normalizeWebDiscoveryQuery(query);
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const capitalRun: string[] = [];
  for (const token of tokens) {
    if (/^(?:[A-Z][A-Za-z.'-]{1,}|[A-Z]{2,})$/.test(token) && !/^(?:CEO|CFO|CTO|COO|AI|SEC|USA|US|UK|EU)$/.test(token)) {
      capitalRun.push(token);
      if (capitalRun.length >= 4) break;
      continue;
    }
    if (capitalRun.length >= 2) break;
    if (capitalRun.length > 0) capitalRun.length = 0;
  }
  if (capitalRun.length >= 2) return capitalRun.join(" ");

  const lowerTokens = tokens
    .map((token) => token.replace(/[^a-zA-Z.'-]/g, ""))
    .filter((token) => token.length > 1 && !WEB_DISCOVERY_PERSON_HINTS.has(token.toLowerCase()));
  if (lowerTokens.length >= 2 && lowerTokens.length <= 4 && tokens.length <= 6) return lowerTokens.slice(0, 4).join(" ");
  return "";
};

const isLikelyPersonSearch = (query: string) => {
  const normalized = normalizeWebDiscoveryQuery(query);
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const lower = normalized.toLowerCase();
  if (/\b(?:profile|bio|biography|interview|linkedin|speaker|founder|ceo|wikipedia)\b/i.test(lower) && tokens.length <= 8) return true;
  if (extractNameCore(query).split(/\s+/).filter(Boolean).length >= 2 && tokens.length <= 6) return true;
  return false;
};

const titleContainsNameCore = (title: string, nameCore: string) => {
  const tokens = tokenize(nameCore);
  if (tokens.length < 2) return true;
  const normalizedTitle = title.toLowerCase().replace(/[^a-z0-9$.-]+/g, " ");
  return tokens.every((token) => normalizedTitle.includes(token));
};

const quoted = (value: string) => `"${value.replace(/"/g, "").trim()}"`;

const buildWebDiscoveryQueries = (query: string) => {
  const base = normalizeWebDiscoveryQuery(query);
  const queries = new Set<string>([base]);
  const nameCore = extractNameCore(query);
  const personSearch = isLikelyPersonSearch(query);

  if (nameCore) {
    queries.add(quoted(nameCore));
    queries.add(`${quoted(nameCore)} news`);
    queries.add(`${quoted(nameCore)} article`);
    queries.add(`${quoted(nameCore)} local news`);
    queries.add(`${quoted(nameCore)} profile`);
    queries.add(`${quoted(nameCore)} official`);
    queries.add(`${quoted(nameCore)} interview`);
  }

  if (personSearch && nameCore) {
    queries.add(`${quoted(nameCore)} school`);
    queries.add(`${quoted(nameCore)} high school`);
    queries.add(`${quoted(nameCore)} college`);
    queries.add(`${quoted(nameCore)} obituary`);
    queries.add(`${quoted(nameCore)} film`);
    queries.add(`${quoted(nameCore)} IMDb`);
    queries.add(`${quoted(nameCore)} LinkedIn`);
    queries.add(`${quoted(nameCore)} Wikipedia`);
    queries.add(`${quoted(nameCore)} YouTube`);
  } else if (base) {
    queries.add(`${base} official source`);
    queries.add(`${base} profile`);
  }

  return [...queries]
    .map((candidate) => cleanDiscoveryText(candidate, 180))
    .filter(Boolean)
    .slice(0, WEB_DISCOVERY_QUERY_LIMIT);
};

const extractSiteConstraints = (query: string) =>
  Array.from(query.matchAll(/\bsite:([^\s)]+)/gi))
    .map((match) => match[1].toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, ""))
    .filter(Boolean);

const matchesSiteConstraints = (url: string, constraints: string[]) => {
  if (!constraints.length) return true;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    return constraints.some((constraint) => host === constraint || host.endsWith(`.${constraint}`));
  } catch {
    return false;
  }
};

const discoverDuckDuckGoResults = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const searchUrl = `https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const { html, finalUrl } = await fetchDiscoveryHtml(searchUrl, signal);
  const $ = cheerio.load(html);
  const results: WebDiscoveryCandidate[] = [];

  $(".result, .web-result").each((_, element) => {
    if (results.length >= limit) return;
    const root = $(element);
    const link = root.find("a.result__a").first();
    const title = cleanDiscoveryText(link.text(), 260);
    const url = decodeDuckDuckGoResultUrl(link.attr("href") || "", finalUrl);
    if (!title || !isUsableDiscoveryUrl(url)) return;
    const snippet = cleanDiscoveryText(root.find(".result__snippet").first().text() || root.text(), 900);
    const visibleSource = cleanDiscoveryText(root.find(".result__url").first().text(), 120);
    results.push({
      title,
      url,
      snippet,
      source: visibleSource || hostLabel(url),
      discoverySource: "DuckDuckGo HTML",
      discoveryQuery: query,
    });
  });

  return results;
};

const discoverBingWebResults = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const searchUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
  const { html, finalUrl } = await fetchDiscoveryHtml(searchUrl, signal);
  const $ = cheerio.load(html);
  const results: WebDiscoveryCandidate[] = [];

  $("li.b_algo").each((_, element) => {
    if (results.length >= limit) return;
    const root = $(element);
    const link = root.find("h2 a").first();
    const title = cleanDiscoveryText(link.text(), 260);
    const url = decodeBingResultUrl(link.attr("href") || "", finalUrl);
    if (!title || !isUsableDiscoveryUrl(url)) return;
    const snippet = cleanDiscoveryText(root.find(".b_caption p").first().text() || root.text(), 900);
    results.push({
      title,
      url,
      snippet,
      source: hostLabel(url),
      discoverySource: "Bing Web HTML",
      discoveryQuery: query,
    });
  });

  return results;
};

const discoverBraveWebResults = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const searchUrl = `https://search.brave.com/search?q=${encodeURIComponent(query)}&source=web`;
  const { html, finalUrl } = await fetchDiscoveryHtml(searchUrl, signal);
  const $ = cheerio.load(html);
  const results: WebDiscoveryCandidate[] = [];
  const seen = new Set<string>();

  $("a[href]").each((_, element) => {
    if (results.length >= limit) return;
    const link = $(element);
    const rawHref = link.attr("href") || "";
    const url = canonicalWebDiscoveryUrl(rawHref, finalUrl);
    if (!isUsableDiscoveryUrl(url) || seen.has(url)) return;
    const title = cleanDiscoveryText(link.text(), 260);
    if (!title || /^(?:all|images|news|videos|view all|ask)$/i.test(title)) return;
    seen.add(url);
    const snippet = cleanDiscoveryText(link.closest("div, article, section, li").text() || title, 900);
    results.push({
      title,
      url,
      snippet,
      source: hostLabel(url),
      discoverySource: "Brave Web HTML",
      discoveryQuery: query,
    });
  });

  return results;
};

const discoverStartpageResults = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const searchUrl = `https://www.startpage.com/sp/search?query=${encodeURIComponent(query)}`;
  const { html, finalUrl } = await fetchDiscoveryHtml(searchUrl, signal);
  const $ = cheerio.load(html);
  const results: WebDiscoveryCandidate[] = [];

  $("div.result, article").each((_, element) => {
    if (results.length >= limit) return;
    const root = $(element);
    const link = root.find("a.result-title, a[href^='http']").first();
    const title = cleanDiscoveryText(link.text(), 260);
    const url = canonicalWebDiscoveryUrl(link.attr("href") || "", finalUrl);
    if (!title || !isUsableDiscoveryUrl(url)) return;
    const snippet = cleanDiscoveryText(root.find(".description, p").first().text() || root.text(), 900);
    results.push({
      title,
      url,
      snippet,
      source: hostLabel(url),
      discoverySource: "Startpage HTML",
      discoveryQuery: query,
    });
  });

  return results;
};

const discoverBingNewsResults = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const searchUrl = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss`;
  const xml = await fetchText(searchUrl, WEB_DISCOVERY_TIMEOUT_MS, signal);
  const feed = await parser.parseString(xml);
  return (feed.items || [])
    .map((item, index): WebDiscoveryCandidate | null => {
      const source: UnifiedNewsSource = {
        id: `web-discovery-bing-news-${stableId(query)}`,
        name: "Bing News Discovery",
        url: searchUrl,
        topics: ["CUSTOM"],
        tags: ["web-discovery", "bing-news", query.toLowerCase()],
      };
      const normalized = normalizeRssItem(source, feed.title, item, index);
      if (!normalized) return null;
      return {
        title: normalized.title,
        url: canonicalWebDiscoveryUrl(normalized.link || normalized.url),
        snippet: normalized.contentSnippet,
        source: normalized.source && normalized.source !== source.name ? normalized.source : hostLabel(normalized.link),
        discoverySource: "Bing News RSS",
        discoveryQuery: query,
        pubDate: normalized.pubDate,
        image: isFallbackImage(normalized.image) ? "" : normalized.image,
      };
    })
    .filter((candidate): candidate is WebDiscoveryCandidate => Boolean(candidate && isUsableDiscoveryUrl(candidate.url)))
    .slice(0, limit);
};

const delay = (ms: number, signal?: AbortSignal) => {
  signal?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(signal?.reason instanceof Error
        ? signal.reason
        : Object.assign(new Error('News discovery request aborted.'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
};
let wikimediaDiscoveryJsonQueue = Promise.resolve();

const isWikimediaJsonUrl = (url: string) => {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
    return host === "wikipedia.org" || host.endsWith(".wikipedia.org") || host === "wikidata.org" || host.endsWith(".wikidata.org");
  } catch {
    return false;
  }
};

const waitForDiscoveryJsonSlot = async (url: string, signal?: AbortSignal) => {
  if (!isWikimediaJsonUrl(url)) return;
  const wait = wikimediaDiscoveryJsonQueue.then(() => delay(350, signal));
  wikimediaDiscoveryJsonQueue = wait.catch(() => undefined);
  await wait;
};

const fetchDiscoveryJson = async (url: string, signal?: AbortSignal) => {
  return withCache(`unified:web-discovery-json:${url}`, WEB_DISCOVERY_JSON_TTL, async (ownedSignal) => {
    const fetchJsonResponse = async () => {
      await waitForDiscoveryJsonSlot(url, ownedSignal);
      return safeFetch(url, {
        headers: {
          ...WEB_DISCOVERY_HEADERS,
          "User-Agent": "GodsEyeGlobalFeedDiscovery/1.0 (+local server web discovery)",
          Accept: "application/json, text/javascript;q=0.9, */*;q=0.7",
        },
      }, { timeoutMs: WEB_DISCOVERY_TIMEOUT_MS, maxRedirects: 2, signal: ownedSignal });
    };

    let { response } = await fetchJsonResponse();
    if (response.status === 429 && isWikimediaJsonUrl(url)) {
      await delay(1_400, ownedSignal);
      ({ response } = await fetchJsonResponse());
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentType = response.headers.get("content-type") || "";
    if (!/json|javascript/i.test(contentType)) {
      discardNewsResponse(response);
      throw new Error(`Unsupported discovery JSON content type: ${contentType || "unknown"}`);
    }
    return JSON.parse(await readLimitedText(response, 500_000, 6_000, ownedSignal));
  }, signal);
};

const wikidataStringValues = (entity: any, propertyId: string) =>
  (Array.isArray(entity?.claims?.[propertyId]) ? entity.claims[propertyId] : [])
    .map((claim: any) => claim?.mainsnak?.datavalue?.value)
    .filter((value: unknown): value is string => typeof value === "string" && Boolean(value.trim()))
    .map((value: string) => cleanDiscoveryText(value, 180));

const cleanProfileHandle = (value: string) =>
  cleanDiscoveryText(value, 120)
    .replace(/^@+/, "")
    .replace(/^https?:\/\/[^/]+\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .trim();

const mastodonProfileUrl = (value: string) => {
  const handle = cleanDiscoveryText(value, 160).replace(/^@+/, "");
  const match = handle.match(/^([^@\s/]+)@([a-z0-9.-]+\.[a-z]{2,})$/i);
  if (!match) return "";
  return `https://${match[2]}/@${encodeURIComponent(match[1])}`;
};

const wikidataClaimProfileUrl = (propertyId: string, value: string) => {
  if (propertyId === "P856") return canonicalWebDiscoveryUrl(value);

  const handle = cleanProfileHandle(value);
  if (!handle) return "";

  switch (propertyId) {
    case "P6634":
      return `https://www.linkedin.com/in/${encodeURIComponent(handle)}`;
    case "P2002":
      return `https://x.com/${encodeURIComponent(handle)}`;
    case "P2037":
      return `https://github.com/${encodeURIComponent(handle)}`;
    case "P2013":
      return `https://www.facebook.com/${encodeURIComponent(handle)}`;
    case "P2003":
      return `https://www.instagram.com/${encodeURIComponent(handle)}`;
    case "P2397":
      return `https://www.youtube.com/channel/${encodeURIComponent(handle)}`;
    case "P1651":
      return `https://www.youtube.com/watch?v=${encodeURIComponent(handle)}`;
    case "P7085":
      return `https://www.tiktok.com/@${encodeURIComponent(handle)}`;
    case "P345":
      return `https://www.imdb.com/name/${encodeURIComponent(handle)}/`;
    case "P4033":
      return mastodonProfileUrl(value);
    default:
      return "";
  }
};

const discoverWikidataProfileLinks = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const nameCore = extractNameCore(query);
  const searchTerm = nameCore || normalizeWebDiscoveryQuery(query);
  if (!searchTerm) return [];

  const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(searchTerm)}&language=en&format=json&origin=*`;
  const data = await fetchDiscoveryJson(searchUrl, signal);
  const rows = Array.isArray(data?.search) ? data.search : [];
  const matchingRows = rows
    .filter((row: any) => {
      const label = cleanDiscoveryText(row?.label || row?.title, 260);
      return label && (!nameCore || titleContainsNameCore(label, nameCore));
    })
    .slice(0, 3);

  const candidates: WebDiscoveryCandidate[] = [];
  const seen = new Set<string>();
  const profileProperties = ["P856", "P6634", "P2002", "P2037", "P2013", "P2003", "P2397", "P1651", "P7085", "P345", "P4033"];

  for (const row of matchingRows) {
    if (candidates.length >= limit) break;
    const id = cleanDiscoveryText(row?.id, 80);
    if (!id) continue;

    const entityData = await fetchDiscoveryJson(`https://www.wikidata.org/wiki/Special:EntityData/${encodeURIComponent(id)}.json`, signal);
    const entity = entityData?.entities?.[id];
    const label = cleanDiscoveryText(entity?.labels?.en?.value || row?.label || searchTerm, 260);
    const description = cleanDiscoveryText(entity?.descriptions?.en?.value || row?.description || label, 900);

    for (const propertyId of profileProperties) {
      if (candidates.length >= limit) break;
      for (const rawValue of wikidataStringValues(entity, propertyId)) {
        if (candidates.length >= limit) break;
        const url = wikidataClaimProfileUrl(propertyId, rawValue);
        const canonical = canonicalWebDiscoveryUrl(url);
        if (!canonical || !isUsableDiscoveryUrl(canonical) || seen.has(canonical)) continue;
        seen.add(canonical);
        candidates.push({
          title: `${label} - ${hostLabel(canonical)}`,
          url: canonical,
          snippet: description || `${label} public profile discovered from Wikidata.`,
          source: hostLabel(canonical),
          discoverySource: "Wikidata Profile Links",
          discoveryQuery: query,
        });
      }
    }

    const englishWiki = entity?.sitelinks?.enwiki?.url;
    const wikiUrl = canonicalWebDiscoveryUrl(englishWiki);
    if (candidates.length < limit && wikiUrl && isUsableDiscoveryUrl(wikiUrl) && !seen.has(wikiUrl)) {
      seen.add(wikiUrl);
      candidates.push({
        title: `${label} - Wikipedia`,
        url: wikiUrl,
        snippet: description || `${label} public encyclopedia profile discovered from Wikidata.`,
        source: "Wikipedia",
        discoverySource: "Wikidata Profile Links",
        discoveryQuery: query,
      });
    }
  }

  return candidates;
};

const discoverWikipediaResults = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&origin=*`;
  const data = await fetchDiscoveryJson(searchUrl, signal);
  const rows = Array.isArray(data?.query?.search) ? data.query.search : [];
  const nameCore = extractNameCore(query);
  const personSearch = isLikelyPersonSearch(query);
  return rows.slice(0, limit).map((row: any): WebDiscoveryCandidate => {
    const title = cleanDiscoveryText(row?.title, 260);
    return {
      title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, "_"))}`,
      snippet: cleanDiscoveryText(row?.snippet || title, 900),
      source: "Wikipedia",
      discoverySource: "Wikipedia API",
      discoveryQuery: query,
      pubDate: row?.timestamp ? new Date(row.timestamp).toISOString() : undefined,
    };
  }).filter((candidate) => candidate.title && isUsableDiscoveryUrl(candidate.url) && (!personSearch || !nameCore || titleContainsNameCore(candidate.title, nameCore)));
};

const discoverWikipediaExternalLinks = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const nameCore = extractNameCore(query);
  const searchTerm = nameCore || normalizeWebDiscoveryQuery(query);
  if (!searchTerm) return [];

  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(searchTerm)}&format=json&origin=*`;
  const data = await fetchDiscoveryJson(searchUrl, signal);
  const rows = Array.isArray(data?.query?.search) ? data.query.search : [];
  const titles = rows
    .map((row: any) => cleanDiscoveryText(row?.title, 260))
    .filter((title: string) => title && (!nameCore || titleContainsNameCore(title, nameCore)))
    .slice(0, 2);

  const candidates: WebDiscoveryCandidate[] = [];
  const seen = new Set<string>();

  for (const title of titles) {
    if (candidates.length >= limit) break;
    const pageUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extlinks|extracts&titles=${encodeURIComponent(title)}&ellimit=${Math.min(limit * 2, 50)}&exintro=1&explaintext=1&format=json&origin=*`;
    const pageData = await fetchDiscoveryJson(pageUrl, signal);
    const page = Object.values(pageData?.query?.pages || {})[0] as any;
    const pageTitle = cleanDiscoveryText(page?.title || title, 260);
    const snippet = cleanDiscoveryText(page?.extract || `${pageTitle} external reference discovered from Wikipedia.`, 900);
    const links = Array.isArray(page?.extlinks) ? page.extlinks : [];

    for (const link of links) {
      if (candidates.length >= limit) break;
      const url = canonicalWebDiscoveryUrl(link?.["*"] || link?.url || link?.href || "");
      if (!url || !isUsableDiscoveryUrl(url) || seen.has(url)) continue;
      seen.add(url);
      candidates.push({
        title: `${pageTitle} - ${hostLabel(url)}`,
        url,
        snippet,
        source: hostLabel(url),
        discoverySource: "Wikipedia External Links",
        discoveryQuery: query,
      });
    }
  }

  return candidates;
};

const discoverWikidataResults = async (query: string, limit: number, signal?: AbortSignal): Promise<WebDiscoveryCandidate[]> => {
  const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(query)}&language=en&format=json&origin=*`;
  const data = await fetchDiscoveryJson(searchUrl, signal);
  const rows = Array.isArray(data?.search) ? data.search : [];
  const nameCore = extractNameCore(query);
  const personSearch = isLikelyPersonSearch(query);
  return rows.slice(0, limit).map((row: any): WebDiscoveryCandidate => {
    const id = cleanDiscoveryText(row?.id, 80);
    const label = cleanDiscoveryText(row?.label || id, 260);
    return {
      title: label,
      url: `https://www.wikidata.org/wiki/${encodeURIComponent(id)}`,
      snippet: cleanDiscoveryText(row?.description || label, 900),
      source: "Wikidata",
      discoverySource: "Wikidata API",
      discoveryQuery: query,
    };
  }).filter((candidate) => candidate.title && isUsableDiscoveryUrl(candidate.url) && (!personSearch || !nameCore || titleContainsNameCore(candidate.title, nameCore)));
};

const extractPublishedDateFromPage = ($: cheerio.CheerioAPI) => {
  const candidates = [
    $("meta[property='article:published_time']").attr("content"),
    $("meta[name='article:published_time']").attr("content"),
    $("meta[name='pubdate']").attr("content"),
    $("meta[name='publishdate']").attr("content"),
    $("meta[name='date']").attr("content"),
    $("time[datetime]").first().attr("datetime"),
    $("time").first().attr("datetime"),
    $("time").first().text(),
  ];
  for (const candidate of candidates) {
    const parsed = Date.parse(String(candidate || ""));
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return "";
};

const enrichDiscoveredCandidate = async (candidate: WebDiscoveryCandidate, signal?: AbortSignal): Promise<WebDiscoveryCandidate> => {
  // Google News RSS article URLs render an aggregator shell when fetched by the
  // server. Its generic metadata ("Google News") must not replace the real
  // publisher headline and summary already supplied by the RSS item.
  if (isGoogleNewsDiscoveryArticleUrl(candidate.url)) return candidate;

  try {
    const { response, finalUrl } = await safeFetch(candidate.url, {
      headers: WEB_DISCOVERY_HEADERS,
    }, { timeoutMs: WEB_DISCOVERY_TIMEOUT_MS, maxRedirects: 3, signal });
    if (!response.ok) return candidate;

    const contentType = response.headers.get("content-type") || "";
    if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      discardNewsResponse(response);
      return { ...candidate, url: finalUrl };
    }

    const html = await readLimitedText(response, WEB_DISCOVERY_HTML_BYTE_LIMIT, 6_000, signal);
    const $ = cheerio.load(html);
    const canonical = canonicalWebDiscoveryUrl($("link[rel='canonical']").attr("href") || finalUrl, finalUrl) || finalUrl;
    const siteName = normalizeWhitespace(
      $("meta[property='og:site_name']").attr("content") ||
      $("meta[name='application-name']").attr("content") ||
      hostLabel(canonical)
    );
    const title = normalizeWhitespace(
      $("meta[property='og:title']").attr("content") ||
      $("meta[name='twitter:title']").attr("content") ||
      $("title").first().text() ||
      candidate.title
    );
    const snippet = normalizeWhitespace(
      $("meta[property='og:description']").attr("content") ||
      $("meta[name='description']").attr("content") ||
      $("meta[name='twitter:description']").attr("content") ||
      candidate.snippet
    );
    const image = extractImageFromHtml(html, canonical);
    const pubDate = extractPublishedDateFromPage($);

    return {
      ...candidate,
      title: title || candidate.title,
      url: canonical || candidate.url,
      snippet: snippet || candidate.snippet,
      source: siteName || candidate.source || hostLabel(canonical),
      pubDate: pubDate || candidate.pubDate,
      image: image || candidate.image,
    };
  } catch {
    signal?.throwIfAborted();
    return candidate;
  }
};

const enrichDiscoveryCandidates = async (candidates: WebDiscoveryCandidate[], signal?: AbortSignal) => {
  const selected = candidates.slice(0, WEB_DISCOVERY_FETCH_LIMIT);
  const enriched: WebDiscoveryCandidate[] = [...candidates];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(4, selected.length) }, async () => {
    while (cursor < selected.length) {
      signal?.throwIfAborted();
      const index = cursor++;
      enriched[index] = await enrichDiscoveredCandidate(selected[index], signal);
    }
  });
  await Promise.all(workers);
  signal?.throwIfAborted();
  return enriched;
};

const discoveryCandidateToArticle = (candidate: WebDiscoveryCandidate, query: string, topic: string, _index: number): UnifiedNewsArticle | null => {
  const url = canonicalWebDiscoveryUrl(candidate.url);
  if (!candidate.title || !isUsableDiscoveryUrl(url)) return null;
  const category = topicFromInput(topic) === "CUSTOM" ? "custom" : topicFromInput(topic).toLowerCase();
  return decorateArticle({
    id: stableId("web-discovery", candidate.discoverySource, url, candidate.title),
    title: cleanFeedTitle({ id: "web-discovery", name: candidate.source, url, topics: ["CUSTOM"] }, candidate.title),
    link: url,
    url,
    pubDate: candidate.pubDate || '', // A page that states no date has none; today is not its date.
    source: candidate.source || hostLabel(url),
    sourceId: `web-discovery-${normalizeProfileKey(candidate.source || hostLabel(url)) || "external"}`,
    contentSnippet: normalizeWhitespace(candidate.snippet || candidate.title),
    image: candidate.image && isUsableArticleImage(candidate.image) ? candidate.image : '',
    category,
    tags: ["web-discovery", candidate.discoverySource.toLowerCase(), candidate.discoveryQuery?.toLowerCase() || "", query.toLowerCase(), category].filter(Boolean),
    provider: "web-discovery",
    sourceUrl: originFromUrl(url),
  });
};

const scoreDiscoveryCandidate = (candidate: WebDiscoveryCandidate, query: string) => {
  const normalizedQuery = normalizeWebDiscoveryQuery(query).toLowerCase();
  const nameCore = extractNameCore(query).toLowerCase();
  const tokens = tokenize(normalizedQuery).filter((token) => !["profile", "bio", "biography", "interview", "official", "linkedin", "wikipedia"].includes(token));
  const title = candidate.title.toLowerCase();
  const snippet = candidate.snippet.toLowerCase();
  const source = candidate.source.toLowerCase();
  const url = candidate.url.toLowerCase();
  const slug = url.replace(/https?:\/\//, "").replace(/[^a-z0-9]+/g, " ");

  let score = 0;
  if (nameCore) {
    if (title.includes(nameCore)) score += 80;
    if (snippet.includes(nameCore)) score += 36;
    if (slug.includes(nameCore.replace(/\s+/g, " "))) score += 20;
  }
  if (title.includes(normalizedQuery)) score += 40;
  if (snippet.includes(normalizedQuery)) score += 14;

  for (const token of tokens) {
    if (title.includes(token)) score += 10;
    if (snippet.includes(token)) score += 4;
    if (source.includes(token)) score += 4;
    if (slug.includes(token)) score += 2;
  }

  if (/\b(?:wikipedia|wikidata|official|linkedin|github|youtube|imdb|crunchbase|wired|business insider)\b/i.test(`${source} ${url}`)) score += 12;
  if (/\b(?:facebook|instagram|tiktok|x\.com|twitter)\b/i.test(url)) score += 5;
  if (/\b(?:news|local|regional|star|times|press|herald|gazette|post|observer|tribune|journal|standard)\b/i.test(`${source} ${url}`)) score += nameCore ? 14 : 6;
  if (/\b(?:school|high school|college|university|campus|obituary|legacy|film|movie|imdb)\b/i.test(`${title} ${snippet} ${source} ${url}`)) score += nameCore ? 10 : 4;
  if (/\b(?:google news rss|bing news rss)\b/i.test(candidate.discoverySource || "")) score += nameCore ? 14 : 7;
  if (candidate.discoveryQuery && candidate.discoveryQuery.toLowerCase().includes(nameCore || normalizedQuery)) score += 4;
  return score;
};

const discoveryCandidateMatchesNameCore = (candidate: WebDiscoveryCandidate, nameCore: string) => {
  const tokens = tokenize(nameCore);
  if (tokens.length < 2) return true;
  const haystack = `${candidate.title} ${candidate.snippet} ${candidate.source} ${candidate.url}`
    .toLowerCase()
    .replace(/[^a-z0-9$.-]+/g, " ");
  const compactName = nameCore.toLowerCase();
  if (haystack.includes(compactName)) return true;
  return tokens.every((token) => haystack.includes(token));
};

type DiscoveryRouteResult = {
  route: string;
  query: string;
  ok: boolean;
  count: number;
  error?: string;
};

type DiscoveryRouteJob = {
  route: string;
  query: string;
  run: () => Promise<WebDiscoveryCandidate[]>;
};

const runDiscoveryRouteJobs = async (routeJobs: DiscoveryRouteJob[], concurrency: number, signal?: AbortSignal) => {
  const results: PromiseSettledResult<WebDiscoveryCandidate[]>[] = Array.from({ length: routeJobs.length });
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, routeJobs.length) }, async () => {
    while (cursor < routeJobs.length) {
      signal?.throwIfAborted();
      const index = cursor++;
      try {
        results[index] = { status: "fulfilled", value: await routeJobs[index].run() };
      } catch (error) {
        results[index] = { status: "rejected", reason: error };
      }
    }
  });
  await Promise.all(workers);
  signal?.throwIfAborted();
  return results;
};

export const discoverGlobalFeedWebContent = async (
  query: string,
  topic = "WORLD",
  limit = WEB_DISCOVERY_RESULT_LIMIT,
  options: { rapid?: boolean; signal?: AbortSignal } = {},
) =>
  withCache(`unified:web-discovery:${topic}:${query}:${limit}:${options.rapid ? "rapid" : "full"}`, WEB_DISCOVERY_TTL, async (signal) => {
    signal.throwIfAborted();
    const maxResults = Math.max(1, Math.min(limit, WEB_DISCOVERY_RESULT_LIMIT));
    const discoveryQueries = buildWebDiscoveryQueries(query).slice(0, options.rapid ? 3 : undefined);
    const primaryDiscoveryQuery = discoveryQueries[0] || normalizeWebDiscoveryQuery(query);
    const siteConstraints = extractSiteConstraints(query);
    const perQueryLimit = Math.max(6, Math.min(12, Math.ceil(maxResults / Math.max(1, discoveryQueries.length)) + 5));
    const personSearch = isLikelyPersonSearch(query);
    const routeJobs: DiscoveryRouteJob[] = [];

    discoveryQueries.forEach((discoveryQuery, index) => {
      routeJobs.push({ route: "Bing Web HTML", query: discoveryQuery, run: () => discoverBingWebResults(discoveryQuery, perQueryLimit, signal) });
      if (index <= (options.rapid ? 0 : (personSearch ? 4 : 1))) {
        routeJobs.push({ route: "Brave Web HTML", query: discoveryQuery, run: () => discoverBraveWebResults(discoveryQuery, perQueryLimit, signal) });
      }
      if (!options.rapid && index <= (personSearch ? 2 : 0)) {
        routeJobs.push({ route: "Startpage HTML", query: discoveryQuery, run: () => discoverStartpageResults(discoveryQuery, perQueryLimit, signal) });
      }
      if (index <= (options.rapid ? 0 : 2)) routeJobs.push({ route: "DuckDuckGo HTML", query: discoveryQuery, run: () => discoverDuckDuckGoResults(discoveryQuery, perQueryLimit, signal) });
      if (!options.rapid && index <= (personSearch ? 4 : 0)) {
        routeJobs.push({ route: "Bing News RSS", query: discoveryQuery, run: () => discoverBingNewsResults(discoveryQuery, perQueryLimit, signal) });
      }
    });

    if (personSearch && !options.rapid) {
      const nameCore = extractNameCore(query) || primaryDiscoveryQuery;
      routeJobs.push({ route: "Wikidata Profile Links", query: nameCore, run: () => discoverWikidataProfileLinks(nameCore, WEB_DISCOVERY_ENTITY_LIMIT, signal) });
      routeJobs.push({ route: "Wikipedia External Links", query: nameCore, run: () => discoverWikipediaExternalLinks(nameCore, WEB_DISCOVERY_ENTITY_LIMIT, signal) });
      routeJobs.push({ route: "Wikipedia API", query: nameCore, run: () => discoverWikipediaResults(nameCore, 8, signal) });
      routeJobs.push({ route: "Wikidata API", query: nameCore, run: () => discoverWikidataResults(nameCore, 8, signal) });
    }

    const routeResults = await runDiscoveryRouteJobs(routeJobs, personSearch ? 5 : 7, signal);
    const routes: DiscoveryRouteResult[] = [];
    const candidates = routeResults.flatMap((result, index) => {
      const job = routeJobs[index];
      if (result.status === "fulfilled") {
        routes.push({ route: job.route, query: job.query, ok: true, count: result.value.length });
        return result.value;
      }
      routes.push({ route: job.route, query: job.query, ok: false, count: 0, error: result.reason?.message || "failed" });
      return [];
    });

    const seen = new Set<string>();
    const uniqueCandidates = candidates.filter((candidate) => {
      const key = canonicalWebDiscoveryUrl(candidate.url);
      if (!matchesSiteConstraints(key, siteConstraints)) return false;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const nameCore = extractNameCore(query);
    const rankedCandidates = uniqueCandidates
      .filter((candidate) => !personSearch || !nameCore || discoveryCandidateMatchesNameCore(candidate, nameCore))
      .map((candidate) => ({ ...candidate, score: scoreDiscoveryCandidate(candidate, query) }))
      .filter((candidate) => candidate.score > 0 || !personSearch)
      .sort((left, right) => (right.score || 0) - (left.score || 0));
    const enrichmentLimit = options.rapid ? Math.min(maxResults, 8) : maxResults;
    const enrichedCandidates = await enrichDiscoveryCandidates(rankedCandidates.slice(0, enrichmentLimit), signal);
    const articles = enrichedCandidates
      .map((candidate, index) => discoveryCandidateToArticle(candidate, query, topic, index))
      .filter(Boolean) as UnifiedNewsArticle[];

    return {
      query,
      topic,
      generatedAt: new Date().toISOString(),
      articles,
      diagnostics: {
        discoveryQuery: primaryDiscoveryQuery,
        discoveryQueries,
        personSearch,
        siteConstraints,
        requestedLimit: limit,
        returnedCount: articles.length,
        candidateCount: candidates.length,
        uniqueCandidateCount: uniqueCandidates.length,
        rankedCandidateCount: rankedCandidates.length,
        enrichedCount: Math.min(rankedCandidates.length, WEB_DISCOVERY_FETCH_LIMIT),
        rapid: Boolean(options.rapid),
        routes,
      },
    };
  }, options.signal);

const topicFromInput = (topic: string): UnifiedNewsTopic => {
  const normalized = String(topic || "WORLD").trim().toUpperCase();
  if (["WORLD", "GLOBAL", "US", "UK", "EU", "ASIA"].includes(normalized)) return "WORLD";
  if (["TECH", "TECHNOLOGY"].includes(normalized)) return "TECHNOLOGY";
  if (["FINANCE", "MARKETS", "MARKET", "CRYPTO"].includes(normalized)) return "FINANCE";
  if (["CYBERSECURITY", "SECURITY", "CYBER"].includes(normalized)) return "CYBERSECURITY";
  if (["SPORTS", "SPORT"].includes(normalized)) return "SPORTS";
  if (["ENTERTAINMENT", "POP", "POP-CULTURE", "POP CULTURE", "CULTURE", "MUSIC", "MOVIES"].includes(normalized)) return "ENTERTAINMENT";
  if (["SCIENCE", "SPACE", "RESEARCH"].includes(normalized)) return "SCIENCE";
  if (["HEALTH", "MEDICINE", "MEDICAL", "PUBLIC-HEALTH"].includes(normalized)) return "HEALTH";
  if (["CLIMATE", "WEATHER", "ENVIRONMENT"].includes(normalized)) return "CLIMATE";
  return "CUSTOM";
};

const SOURCE_MATCH_STOPWORDS = new Set([
  "about", "after", "all", "and", "are", "for", "from", "latest", "news", "new", "the", "this", "today", "with", "world",
]);

const isExpandedNewsSource = (source: UnifiedNewsSource) => (
  source.tags?.includes("global-expanded")
  || source.tags?.includes("regional-priority")
);

const sourceSearchText = (source: UnifiedNewsSource) =>
  `${source.id} ${source.name} ${(source.tags || []).join(" ")}`
    .toLowerCase()
    .replace(/[^a-z0-9$.-]+/g, " ");

const sourceMatchesQuery = (source: UnifiedNewsSource, query: string) => {
  const tokens = tokenize(query)
    .filter((token) => token.length > 2 && !SOURCE_MATCH_STOPWORDS.has(token))
    .slice(0, 8);
  if (!tokens.length) return false;
  const text = sourceSearchText(source);
  return tokens.some((token) => text.includes(token));
};

const matchedSourcesForQuery = (query: string) => {
  const matches = UNIFIED_NEWS_SOURCES
    .filter((source) => sourceMatchesQuery(source, query))
    .sort((left, right) => {
      const leftDirect = left.transport !== "publisher-index" ? 0 : 1;
      const rightDirect = right.transport !== "publisher-index" ? 0 : 1;
      return leftDirect - rightDirect || left.name.localeCompare(right.name);
    });
  return matches.slice(0, CUSTOM_MATCHED_SOURCE_LIMIT);
};

const normalizeFeedRegion = (value?: string) => {
  const normalized = String(value || "").trim().toLowerCase();
  // "all" is every region too (World Map's feed asked for it, and every source was dropped: 17 Dec 2026).
  if (!normalized || normalized === "default" || normalized === "world" || normalized === "global" || normalized === "all" || normalized === "any") return "global";
  if (["us", "usa", "united-states", "united states"].includes(normalized)) return "us";
  if (["uk", "eu", "europe"].includes(normalized)) return "europe";
  if (["asia", "asia-pacific", "indo-pacific"].includes(normalized)) return "asia";
  if (["africa"].includes(normalized)) return "africa";
  if (["latinamerica", "latin-america", "latin america", "caribbean"].includes(normalized)) return "latinAmerica";
  if (["middleeast", "middle-east", "middle east", "mena"].includes(normalized)) return "middleEast";
  return normalized;
};

const regionFromTopic = (topic: string) => {
  const normalized = String(topic || "").trim().toLowerCase();
  if (["us", "usa"].includes(normalized)) return "us";
  if (["uk", "eu", "europe"].includes(normalized)) return "europe";
  if (normalized === "asia") return "asia";
  return "global";
};

const normalizeFeedLanguage = (value?: string) => {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized || normalized === "default" || normalized === "any" || normalized === "all") return "any";
  if (["english", "en"].includes(normalized)) return "en";
  if (["spanish", "es"].includes(normalized)) return "es";
  if (["french", "fr"].includes(normalized)) return "fr";
  if (["nonenglish", "non-english", "non_en", "non-en"].includes(normalized)) return "nonEnglish";
  return SOURCE_LANGUAGE_TAGS[normalized] || normalized;
};

const sourceMatchesFeedRegion = (source: UnifiedNewsSource, region: string) => {
  const normalized = normalizeFeedRegion(region);
  if (normalized === "global") return true;
  if (normalized === sourceRegion(source)) return true;
  // Russia spans both regions. This only chooses publishers, never event locations.
  if (normalized === "asia" && source.tags?.includes("russia")) return true;
  return false;
};

const sourceMatchesFeedLanguage = (source: UnifiedNewsSource, language: string) => {
  const normalized = normalizeFeedLanguage(language);
  if (normalized === "any") return true;
  const languageCode = sourceLanguage(source);
  // Unknown source metadata is not grounds for exclusion. Fetch it and enforce the
  // requested language against article-level text detection after normalization.
  if (!languageCode) return true;
  if (normalized === "nonEnglish") return Boolean(languageCode && languageCode !== "en");
  return languageCode === normalized;
};

const sourceKeyMatches = (source: UnifiedNewsSource, keys: Set<string>) => {
  if (!keys.size) return false;
  const candidates = [
    source.id,
    normalizeProfileKey(source.id),
    source.name,
    normalizeProfileKey(source.name),
  ];
  return candidates.some((candidate) => keys.has(candidate));
};

const normalizeSourceKeys = (values: string[] = []) =>
  new Set(values.map((value) => value.trim()).filter(Boolean).flatMap((value) => [value, normalizeProfileKey(value)]));

const sourcePoolForFeed = (topic: string, options: UnifiedNewsFeedOptions = {}) => {
  const basePool = sourcePoolForTopic(topic);
  const includeSources = normalizeSourceKeys(options.includeSources);
  const excludeSources = normalizeSourceKeys(options.excludeSources);
  const region = normalizeFeedRegion(options.region || regionFromTopic(topic));
  const language = normalizeFeedLanguage(options.language);

  return basePool.filter((source) => {
    // A source that offers nothing is asked only when the operator chose that source.
    if (source.asleep && !includeSources.size) return false;
    if (excludeSources.size && sourceKeyMatches(source, excludeSources)) return false;
    if (includeSources.size && !sourceKeyMatches(source, includeSources)) return false;
    if (!sourceMatchesFeedRegion(source, region)) return false;
    if (!sourceMatchesFeedLanguage(source, language)) return false;
    return true;
  });
};

const keywordFilteredArticles = (articles: UnifiedNewsArticle[], options: UnifiedNewsFeedOptions = {}) => {
  const includeKeywords = (options.includeKeywords || []).map((keyword) => keyword.trim().toLowerCase()).filter(Boolean);
  const excludeKeywords = (options.excludeKeywords || []).map((keyword) => keyword.trim().toLowerCase()).filter(Boolean);
  if (!includeKeywords.length && !excludeKeywords.length) return articles;

  return articles.filter((article) => {
    const text = `${article.title} ${article.contentSnippet} ${article.source} ${(article.tags || []).join(" ")}`.toLowerCase();
    if (excludeKeywords.some((keyword) => text.includes(keyword))) return false;
    if (includeKeywords.length && !includeKeywords.some((keyword) => text.includes(keyword))) return false;
    return true;
  });
};

const topicMatchers = new Map<string, (text: string) => boolean>();
const cachedTopicMatcher = (keywords: string[]) => {
  const key = keywords.join('\u0000');
  let matches = topicMatchers.get(key);
  if (!matches) { if (topicMatchers.size > 64) topicMatchers.clear(); matches = feedKeywordMatcher(keywords); topicMatchers.set(key, matches); }
  return matches;
};
/** A niche narrows its topic: every article, from any source, must use one of the niche's keywords as a whole word. A
 * strict topic (one with no built-in source pool) also requires one of its own keywords. */
const nicheFilteredArticles = (articles: UnifiedNewsArticle[], options: UnifiedNewsFeedOptions) => {
  const match = options.topicMatch;
  const tests = [match?.niche?.length ? cachedTopicMatcher(match.niche) : null, match?.strict && match.keywords.length ? cachedTopicMatcher(match.keywords) : null]
    .filter((test): test is (text: string) => boolean => Boolean(test));
  if (!tests.length) return articles;
  return articles.filter((article) => { const text = `${article.title} ${article.contentSnippet} ${(article.tags || []).join(' ')}`; return tests.every((test) => test(text)); });
};

const feedFilteredArticles = (articles: UnifiedNewsArticle[], options: UnifiedNewsFeedOptions = {}) => {
  const language = normalizeFeedLanguage(options.language);
  return nicheFilteredArticles(keywordFilteredArticles(articles, options), options).filter((article) => {
    if (language === "any") return true;
    const articleLanguage = normalizeTranslationLanguage(article.language, "und");
    if (language === "nonEnglish") return articleLanguage !== "und" && articleLanguage !== "en";
    return articleLanguage === language;
  });
};

/** One source of each topic in turn; each topic keeps its own table order. */
const topicsInTurn = (sources: UnifiedNewsSource[]) => {
  const groups = new Map<UnifiedNewsTopic, UnifiedNewsSource[]>();
  for (const source of sources) groups.set(source.topics[0], [...(groups.get(source.topics[0]) || []), source]);
  const longest = Math.max(0, ...[...groups.values()].map((group) => group.length));
  return Array.from({ length: longest }, (_, turn) => [...groups.values()].flatMap((group) => group.slice(turn, turn + 1))).flat();
};

// Give regional desks a turn before the first page fills. All still has
// room for at least three sources per topic in its 36-source window.
const internationalDesks = [
  "global-asia-pacific-singapore-cna", "global-europe-russia-meduza", "buenos-aires-herald",
  "africanews", "global-europe-ukraine-kyiv-independent", "global-asia-pacific-australia-abc-news-australia",
  "global-asia-pacific-pakistan-dawn", "global-africa-south-africa-daily-maverick", "rio-times",
  "moscow-times", "japan-times", "colombia-reports", "euronews-en", "global-asia-pacific-new-zealand-rnz",
  "capital-news-ke", "agencia-brasil-en", "global-asia-pacific-fiji-fbc-news",
];
const orderedSourcesForFetch = (sources: UnifiedNewsSource[], topic: string) => {
  const coreSources = sources.filter((source) => !isExpandedNewsSource(source));
  const expandedSources = sources
    .filter(isExpandedNewsSource)
    .sort((left, right) => hashToNumber(left.id) - hashToNumber(right.id) || left.id.localeCompare(right.id));
  const topicOffset = expandedSources.length ? hashToNumber(topic) % expandedSources.length : 0;
  const rotatedExpanded = [...expandedSources.slice(topicOffset), ...expandedSources.slice(0, topicOffset)];
  // All reads one window of sources per page: the topics take turns, or the first window is all World.
  const section = topic.trim().toUpperCase();
  const direct = coreSources.filter(source => source.transport !== "publisher-index");
  const feeds = section === "ALL" ? topicsInTurn(direct) : direct;
  feeds.push(...rotatedExpanded.filter(source => source.transport !== "publisher-index"));
  if (section === "ALL" || section === "WORLD") {
    const byId = new Map(feeds.map(source => [source.id, source]));
    const desks = internationalDesks.slice(0, section === "ALL" ? 9 : undefined)
      .flatMap(id => byId.get(id) ?? []);
    // Move existing entries only. Respect explicit source, language and region filters.
    for (const desk of desks) feeds.splice(feeds.indexOf(desk), 1);
    desks.forEach((desk, index) => feeds.splice(3 + index * (section === "ALL" ? 3 : 2), 0, desk));
  }
  return [...feeds, ...[...coreSources, ...rotatedExpanded].filter(source => source.transport === "publisher-index")];
};

export const selectSourcesForFetch = (
  sources: UnifiedNewsSource[],
  topic: string,
  windowIndex = 0,
  windowLimit = WORLD_SOURCE_FETCH_LIMIT,
) => {
  const ordered = orderedSourcesForFetch(sources, topic);
  if (ordered.length <= windowLimit) return windowIndex === 0 ? ordered : [];
  const start = Math.max(0, windowIndex) * windowLimit;
  return ordered.slice(start, start + windowLimit);
};

const fetchSourcesWithConcurrency = async (sources: UnifiedNewsSource[], signal?: AbortSignal, onArticles?:(articles:UnifiedNewsArticle[])=>void, fresh?: PagedFeedSession['fresh']) => {
  signal?.throwIfAborted();
  const results: PromiseSettledResult<UnifiedNewsArticle[]>[] = Array.from({ length: sources.length });
  let cursor = 0;
  const workers = Array.from({ length: Math.min(NEWS_SOURCE_FETCH_CONCURRENCY, sources.length) }, async () => {
    while (cursor < sources.length) {
      signal?.throwIfAborted();
      const index = cursor++;
      try {
        // A refresh counts a read only once it has answered: "read now", or "reused" when under a minute old.
        const reused = fresh?.asked ? cache.get(rssCacheKey(sources[index]), { storedAfter: fresh.storedAfter }) !== undefined : false;
        const value=await fetchUnifiedRssFeed(sources[index],signal,fresh?.storedAfter,fresh?.asked);
        if (fresh?.asked) fresh.reads[reused ? 'reused' : 'fresh']++;
        results[index] = { status: "fulfilled", value };
        onArticles?.(value);
      } catch (error) {
        signal?.throwIfAborted();
        results[index] = { status: "rejected", reason: error };
      }
    }
  });
  await Promise.all(workers);
  signal?.throwIfAborted();
  return results;
};

const sourcePoolForTopic = (topic: string) => {
  if (String(topic || '').trim().toUpperCase() === 'ALL') return UNIFIED_NEWS_SOURCES;
  const normalizedTopic = topicFromInput(topic);
  if (normalizedTopic === "CUSTOM") return matchedSourcesForQuery(topic);
  return UNIFIED_NEWS_SOURCES.filter((source) => source.topics.includes(normalizedTopic));
};

export const getUnifiedNewsSources = () =>
  UNIFIED_NEWS_SOURCES.map(({ id, name, url, topics, tags, transport, asleep }) => ({
    ...(asleep ? { asleep: true } : {}),
    id,
    name,
    url,
    topics,
    tags,
    profile: getSourceProfile(id, name),
    transport: transport || "rss",
    access: "Public publisher feed/preview; full article access depends on the publisher",
    inferredProfile: inferSourceProfile({ id, name, url, topics, tags }),
    language: sourceLanguage({ id, name, url, tags }),
    region: sourceRegion({ id, name, url, tags }),
  }));

/** World Map only consumes the region, language, tags and IDs of the public catalog.
 * Match the full catalog's projection exactly, without computing unused source profiles. */
export const getRegionalNewsWindows = () => regionalNewsWindows(UNIFIED_NEWS_SOURCES.filter(source => !source.asleep).map(({ id, name, url, tags }) => ({
  id, url, tags, language: sourceLanguage({ id, name, url, tags }), region: sourceRegion({ id, name, url, tags }),
})));

const pagedFeedSessionKey = (topic: string, pageSize: number, options: UnifiedNewsFeedOptions) => JSON.stringify({
  v: "v13-direct-publishers",
  topic: topic.trim().toUpperCase(),
  pageSize,
  region: normalizeFeedRegion(options.region || regionFromTopic(topic)),
  language: normalizeFeedLanguage(options.language),
  includeSources: [...(options.includeSources || [])].sort(),
  excludeSources: [...(options.excludeSources || [])].sort(),
  includeKeywords: [...(options.includeKeywords || [])].map((value) => value.toLowerCase()).sort(),
  excludeKeywords: [...(options.excludeKeywords || [])].map((value) => value.toLowerCase()).sort(),
  topicMatch: options.topicMatch ? { id: options.topicMatch.id, keywords: [...options.topicMatch.keywords].sort(), niche: [...(options.topicMatch.niche || [])].sort(), strict: Boolean(options.topicMatch.strict) } : null,
});

const articlePageKey = (article: UnifiedNewsArticle) => {
  const raw = article.link || article.url;
  const page = normalizeCanonicalNewsUrl(raw);
  // Relative and malformed links remain separate by headline. A bare front
  // page is not an article locator, but a query such as /?id=7 can be.
  if (page) {
    const address = new URL(page);
    if (address.pathname !== "/" || address.search) return page;
  }
  return `${article.title.trim().toLowerCase()}|${page || raw}`;
};

const retirePagedFeedSession = (session: PagedFeedSession) => {
  if (!session.abortController.signal.aborted) {
    session.abortController.abort(Object.assign(new Error('Paged feed session retired.'), { name: 'AbortError' }));
  }
  const work = pagedFeedInFlight.get(session.key);
  if (work?.session === session) pagedFeedInFlight.delete(session.key);
  session.imageEnrichment.clear();
};

const prunePagedFeedSessions = () => {
  const now = Date.now();
  for (const [key, session] of pagedFeedSessions) {
    if (session.expires <= now) {
      retirePagedFeedSession(session);
      pagedFeedSessions.delete(key);
    }
  }
  while (pagedFeedSessions.size >= PAGED_FEED_MAX_SESSIONS) {
    const oldestKey = pagedFeedSessions.keys().next().value;
    if (typeof oldestKey !== "string") break;
    const session = pagedFeedSessions.get(oldestKey);
    if (session) retirePagedFeedSession(session);
    pagedFeedSessions.delete(oldestKey);
  }
};

const getPagedFeedSession = (
  key: string,
  topic: string,
  pageSize: number,
  options: UnifiedNewsFeedOptions,
  fresh?: PagedFeedSession['fresh'],
) => {
  const current = pagedFeedSessions.get(key);
  if (current && current.expires > Date.now()) {
    // Looking at the same page (including image checks) cannot renew its news forever.
    pagedFeedSessions.delete(key);
    pagedFeedSessions.set(key, current);
    return current;
  }
  if (current) {
    retirePagedFeedSession(current);
    pagedFeedSessions.delete(key);
  }

  prunePagedFeedSessions();
  const configuredSources = sourcePoolForFeed(topic, options);
  const session: PagedFeedSession = {
    key,
    expires: Date.now() + NEWS_TTL,
    topic,
    options,
    configuredSources,
    sourceWindowCount: Math.max(1, Math.ceil(configuredSources.length / PAGED_SOURCE_WINDOW_LIMIT)),
    nextSourceWindow: 0,
    pages: [],
    pendingArticles: [],
    seenArticleKeys: new Set<string>(),
    errors: [],
    generatedAt: new Date().toISOString(),
    abortController: new AbortController(),
    firstPageSize: pageSize,
    pageListeners: new Set(),
    imageEnrichment: new Map<number, 'pending' | 'done'>(),
    ...(fresh ? { fresh } : {}),
  };
  pagedFeedSessions.set(key, session);
  if (options.retainedMatches) {
    // One bounded read of what the app already retained; it joins the pending articles like a source that answered.
    void options.retainedMatches(session.abortController.signal).then((articles) => {
      if (pagedFeedSessions.get(session.key) !== session || session.abortController.signal.aborted) return;
      const additions = feedFilteredArticles(articles, session.options)
        .filter(article => session.provisional || !session.seenArticleKeys.has(articlePageKey(article)));
      session.pendingArticles = selectDiverseArticles([...session.pendingArticles, ...additions], PAGED_FEED_MAX_PENDING_ARTICLES);
    }).catch(() => { /* the topic's own sources still answer */ });
  }
  return session;
};

const fetchNextPagedSourceWindow = async (session: PagedFeedSession) => {
  if (session.nextSourceWindow >= session.sourceWindowCount) return;
  const windowIndex = session.nextSourceWindow++;
  const sources = selectSourcesForFetch(
    session.configuredSources,
    session.topic,
    windowIndex,
    PAGED_SOURCE_WINDOW_LIMIT,
  );
  // Even a cold topic can share expired publisher reads with a warm one.
  // Never commit those replies into a new three-minute page.
  const freshness = session.fresh ?? { storedAfter: Date.now() - NEWS_TTL, asked: false, reads: { fresh: 0, reused: 0 } };
  let responders = 0;
  const results = await fetchSourcesWithConcurrency(sources, session.abortController.signal, articles => {
    if (pagedFeedSessions.get(session.key) !== session || session.abortController.signal.aborted) return;
    responders++;
    const additions = feedFilteredArticles(articles, session.options).filter(article =>
      !session.seenArticleKeys.size || session.provisional || !session.seenArticleKeys.has(articlePageKey(article)));
    // Sort the complete window once. Trim on overflow so a large publisher
    // cannot inflate the pending pool while the other sources are reading.
    session.pendingArticles.push(...additions);
    if (session.pendingArticles.length > PAGED_FEED_MAX_PENDING_ARTICLES) {
      session.pendingArticles = selectDiverseArticles(session.pendingArticles, PAGED_FEED_MAX_PENDING_ARTICLES);
    }
    if (session.fresh || session.pages.length || responders < Math.min(4, sources.length)
      || session.pendingArticles.length < session.firstPageSize) return;
    const selected = selectDiverseArticles(session.pendingArticles, session.firstPageSize);
    if (selected.length !== session.firstPageSize || selected.some(isPromotionalNews)) return;
    // A warm refresh can keep the existing list. A cold open serves a quick
    // preview and the existing bounded follow-up rechecks this same window.
    selected.forEach(article => session.seenArticleKeys.add(articlePageKey(article)));
    session.pendingArticles = session.pendingArticles.filter(article => !session.seenArticleKeys.has(articlePageKey(article)));
    session.provisional = true;
    session.pages.push(selected);
    session.pageListeners.forEach(listener => listener());
  }, freshness);
  session.abortController.signal.throwIfAborted();
  if (session.provisional) {
    // This runs before any later page is cut. A displaced preview stays in
    // the pool, and tracking variants of an updated headline stay together.
    const preview = session.pages[0];
    const combined = [...preview, ...session.pendingArticles];
    const now = Date.now(), oldest = publicationTime(preview[preview.length - 1], now);
    if (session.pendingArticles.some(article => publicationTime(article, now) > oldest)) {
      session.pages[0] = selectDiverseArticles(combined, session.firstPageSize);
    }
    session.provisional = false;
    session.seenArticleKeys = new Set(session.pages[0].map(articlePageKey));
    session.pendingArticles = combined.filter(article => !session.seenArticleKeys.has(articlePageKey(article)));
    scheduleUnifiedFeedImageEnrichment(session, 0);
  }
  session.pendingArticles = selectDiverseArticles(session.pendingArticles, PAGED_FEED_MAX_PENDING_ARTICLES);
  session.errors.push(...results.flatMap((result,index)=>result.status==='rejected'?[`${sources[index].id}:${result.reason?.message||'failed'}`]:[]));
};

const fetchPagedSourceWindowBatch = async (session: PagedFeedSession, maxWindows: number) => {
  const remaining = session.sourceWindowCount - session.nextSourceWindow;
  const batchSize = Math.max(0, Math.min(maxWindows, remaining));
  if (!batchSize) return;
  await Promise.all(Array.from({ length: batchSize }, () => fetchNextPagedSourceWindow(session)));
};

/**
 * Hero-image extraction fetches up to IMAGE_ENRICH_LIMIT article pages, each
 * with its own timeout. Awaiting it before the page is published made a cold
 * request wait on external sites. Pages without article-owned media use the
 * source identity visual until this read-model-only upgrade completes.
 */
const scheduleUnifiedFeedImageEnrichment = (session: PagedFeedSession, pageIndex: number) => {
  if (session.imageEnrichment.has(pageIndex)) return;
  session.imageEnrichment.set(pageIndex, 'pending');
  const timer = setTimeout(() => {
    const page = session.pages[pageIndex];
    if (
      !page
      || session.expires <= Date.now()
      || session.abortController.signal.aborted
      || pagedFeedSessions.get(session.key) !== session
    ) {
      session.imageEnrichment.delete(pageIndex);
      return;
    }
    void enrichUnifiedArticleImages(
      page,
      session.topic,
      session.abortController.signal,
      (articleId, image) => {
        const currentPage = session.pages[pageIndex];
        if (currentPage && pagedFeedSessions.get(session.key) === session) {
          const target = currentPage.find((a) => a.id === articleId);
          if (target) target.image = image;
        }
      },
    )
      .then((enriched) => {
        // A refresh may have replaced the page while the upgrade was running.
        if (
          session.pages[pageIndex] !== page
          || session.abortController.signal.aborted
          || pagedFeedSessions.get(session.key) !== session
        ) return;
        session.pages[pageIndex] = enriched;
        session.imageEnrichment.set(pageIndex, 'done');
      })
      .catch(() => {
        if (pagedFeedSessions.get(session.key) === session) session.imageEnrichment.delete(pageIndex);
      });
  }, 0);
  timer.unref?.();
};

const generatePagedFeedThrough = async (session: PagedFeedSession, targetPage: number, pageSize: number) => {
  while (session.pages.length <= targetPage && session.pages.length < PAGED_FEED_MAX_PAGES) {
    while (session.pages.length <= targetPage && session.pendingArticles.filter(article=>!isPromotionalNews(article)).length < pageSize && session.nextSourceWindow < session.sourceWindowCount) {
      await fetchPagedSourceWindowBatch(session, session.pages.length === 0 ? 1 : 2);
    }

    if(session.pages.length > targetPage) break;

    const selected = selectDiverseArticles([...session.pendingArticles], pageSize);
    if (!selected.length) break;
    const selectedKeys = new Set(selected.map(articlePageKey));
    selectedKeys.forEach((key) => session.seenArticleKeys.add(key));
    session.pendingArticles = session.pendingArticles.filter((article) => !selectedKeys.has(articlePageKey(article)));
    session.pages.push(selected);
    scheduleUnifiedFeedImageEnrichment(session, session.pages.length - 1);
  }
};

const startPagedFeedWork = (
  key: string,
  session: PagedFeedSession,
  targetPage: number,
  pageSize: number,
  background: boolean,
) => {
  const generated = generatePagedFeedThrough(session, targetPage, pageSize);
  const work: PagedFeedWork = {
    session,
    promise: background ? generated.catch(() => undefined) : generated,
    consumers: 0,
    settled: false,
    background,
  };
  pagedFeedInFlight.set(key, work);
  void work.promise.then(
    () => {
      work.settled = true;
      if (pagedFeedInFlight.get(key) === work) pagedFeedInFlight.delete(key);
    },
    () => {
      work.settled = true;
      if (pagedFeedInFlight.get(key) === work) pagedFeedInFlight.delete(key);
    },
  );
  return work;
};

const waitForPagedFeedWork = async (
  work: PagedFeedWork,
  signal?: AbortSignal,
  ignoreFailure = false,
  readyPage?: number,
) => {
  work.consumers += 1;
  let notify:(()=>void)|undefined;
  const ready=readyPage===undefined?work.promise:new Promise<void>(resolve=>{
    notify=()=>{if(work.session.pages[readyPage]){work.background=true;resolve();}};
    work.session.pageListeners.add(notify);notify();
  });
  try {
    await awaitWithAbort(Promise.race([work.promise,ready]), signal);
  } catch (error) {
    if (!ignoreFailure) throw error;
  } finally {
    if(notify)work.session.pageListeners.delete(notify);
    work.consumers = Math.max(0, work.consumers - 1);
    if (
      work.consumers === 0
      && !work.settled
      && !work.background
      && pagedFeedSessions.get(work.session.key) === work.session
    ) {
      retirePagedFeedSession(work.session);
      pagedFeedSessions.delete(work.session.key);
    }
  }
};

const shouldPrefetchNextDefaultPage = (
  page: number,
  pageSize: number,
  options: UnifiedNewsFeedOptions,
) => (
  page === 0 &&
  pageSize >= 36 &&
  normalizeFeedRegion(options.region) === "global" &&
  normalizeFeedLanguage(options.language) === "any" &&
  !(options.includeSources || []).length &&
  !(options.excludeSources || []).length &&
  !(options.includeKeywords || []).length &&
  !(options.excludeKeywords || []).length
);

const schedulePagedFeedPrefetch = (
  key: string,
  session: PagedFeedSession,
  targetPage: number,
  pageSize: number,
) => {
  const timer = setTimeout(() => {
    if (
      pagedFeedSessions.get(key) !== session
      || session.expires <= Date.now()
      || session.abortController.signal.aborted
      || session.pages[targetPage]
      || pagedFeedInFlight.has(key)
    ) return;
    startPagedFeedWork(key, session, targetPage, pageSize, true);
  }, 0);
  timer.unref?.();
};

/** Coverage Lens (16 Dec 2026): every report the topic's live feed session has already read, its pages and the reports
 * waiting for later pages, so the Lens groups the whole read rather than one page. Reads no source. */
export const feedSessionArticles = (topic: string, pageSize: number, options: UnifiedNewsFeedOptions) => {
  const session = pagedFeedSessions.get(pagedFeedSessionKey(topic, Math.max(12, Math.min(Math.floor(pageSize), 60)), options));
  if (!session || session.expires <= Date.now()) return null;
  return { generatedAt: session.generatedAt, pages: session.pages.length, articles: [...session.pages.flat(), ...session.pendingArticles] };
};

/** The last first page of each feed, at most sixteen feeds and half a day old. */
const LAST_FIRST_PAGE_MS = 12 * 60 * 60_000;
const LAST_FIRST_PAGE_ENTRIES = 16;
const lastFirstPages = new Map<string, { page: UnifiedNewsFeedPage; at: number }>();

export const getUnifiedNewsFeedPage = async (
  topic = "WORLD",
  page = 0,
  pageSize = 36,
  options: UnifiedNewsFeedOptions = {},
  forceRefresh = false,
  signal?: AbortSignal,
  answerNow = false,
  prefetchNextPage = true,
): Promise<UnifiedNewsFeedPage> => {
  signal?.throwIfAborted();
  const safePage = Math.max(0, Math.min(Math.floor(page), PAGED_FEED_MAX_PAGES - 1));
  const safePageSize = Math.max(12, Math.min(Math.floor(pageSize), 60));
  const key = pagedFeedSessionKey(topic, safePageSize, options);
  // After a quiet spell every source has to be read again (4-10 s on 30 Nov 2026, with an empty page meanwhile). The
  // last first page answers at once, dated as it was read, while the new one is built; `refreshing` tells the page to
  // ask again shortly.
  if (!forceRefresh && safePage === 0 && !answerNow) {
    const live = pagedFeedSessions.get(key), last = lastFirstPages.get(key);
    if (last && !(live && live.expires > Date.now() && live.pages[0]) && Date.now() - last.at < LAST_FIRST_PAGE_MS) {
      void getUnifiedNewsFeedPage(topic, 0, safePageSize, options, false, undefined, true, prefetchNextPage).catch(() => undefined);
      return { ...last.page, diagnostics: { ...last.page.diagnostics, refreshing: true } as UnifiedNewsFeedPage['diagnostics'] };
    }
  }
  if (forceRefresh) {
    // Retire the old generation at once. Waiting for it first let one stalled build hold every refresh (26 Nov 2026).
    const existingSession = pagedFeedSessions.get(key);
    if (existingSession) retirePagedFeedSession(existingSession);
    pagedFeedSessions.delete(key);
  }
  const session = getPagedFeedSession(key, topic, safePageSize, options,
    // A replacement for the last page must wait for expired publisher reads.
    // Otherwise stale-while-revalidate builds another stale page, even after
    // the sources update. Only an explicit refresh bypasses ordinary backoff.
    forceRefresh || answerNow ? {
      storedAfter: Date.now() - (forceRefresh ? FORCED_REFRESH_REUSE_MS : NEWS_TTL),
      asked: forceRefresh,
      reads: { fresh: 0, reused: 0 },
    } : undefined);

  try {
    const existingWork = pagedFeedInFlight.get(key);
    if (existingWork) await waitForPagedFeedWork(existingWork, signal, false, safePage);
    if (!session.pages[safePage]) {
      const work = pagedFeedInFlight.get(key) || startPagedFeedWork(key, session, safePage, safePageSize, false);
      await waitForPagedFeedWork(work, signal, false, safePage);
    }
  } catch (error) {
    // A forced refresh retired this generation while this request waited on it: answer from the new one (below),
    // never leave the request without a reply.
    if (signal?.aborted || pagedFeedSessions.get(key) === session) throw error;
  }

  // A forced refresh can retire this session while a caller is waiting on its
  // shared generation. Never publish the retired page into a newer request.
  if (pagedFeedSessions.get(key) !== session) {
    signal?.throwIfAborted();
    return getUnifiedNewsFeedPage(topic, page, pageSize, options, false, signal, true, prefetchNextPage);
  }

  signal?.throwIfAborted();
  const articles = session.pages[safePage] || [];
  const analysis = buildRouterAnalysis(articles, topic);
  const clusteredArticles = attachClusterIds(articles, analysis);
  const hasMore = Boolean(pagedFeedInFlight.get(key) && !pagedFeedInFlight.get(key)?.settled)
    || safePage + 1 < session.pages.length
    || session.pendingArticles.length > 0
    || session.nextSourceWindow < session.sourceWindowCount;
  if (hasMore && prefetchNextPage && shouldPrefetchNextDefaultPage(safePage, safePageSize, options)) {
    schedulePagedFeedPrefetch(key, session, safePage + 1, safePageSize);
  }

  // An outage must not leave a fully exhausted empty session reusable until
  // its normal TTL. Keep successful pages; let the next foreground retry fetch.
  if (!session.pages.length && session.errors.length && pagedFeedSessions.get(key) === session) {
    retirePagedFeedSession(session);
    pagedFeedSessions.delete(key);
  }

  const answer: UnifiedNewsFeedPage = {
    topic,
    generatedAt: session.generatedAt,
    articles: clusteredArticles,
    analysis,
    diagnostics: {
      sourceCount: Math.min(session.nextSourceWindow * PAGED_SOURCE_WINDOW_LIMIT, session.configuredSources.length),
      configuredSourceCount: session.configuredSources.length,
      sourceWindowCount: session.sourceWindowCount,
      sourceWindowsFetched: session.nextSourceWindow,
      returnedCount: clusteredArticles.length,
      pendingArticleCount: session.pendingArticles.length,
      ...(session.provisional ? { refreshing: true } : {}),
      requestedRegion: normalizeFeedRegion(options.region || regionFromTopic(topic)),
      requestedLanguage: normalizeFeedLanguage(options.language),
      errors: session.errors.slice(-80),
      // A forced refresh reports what it actually did so far: sources that answered now, reads under a minute old that
      // were reused, and sources that failed. Reads still running are in none of these.
      ...(session.fresh?.asked ? { refresh: { sourcesRead: session.fresh.reads.fresh, readsReused: session.fresh.reads.reused, sourcesFailed: session.errors.length } } : {}),
    },
    pagination: {
      page: safePage,
      pageSize: safePageSize,
      hasMore,
      nextPage: hasMore ? safePage + 1 : null,
      // The page is servable before hero images are upgraded, so the client can
      // label freshness honestly instead of implying the page is final.
      imagesEnriched: session.imageEnrichment.get(safePage) === 'done',
      generatedAt: session.generatedAt,
    },
  };
  if (safePage === 0 && clusteredArticles.length) {
    lastFirstPages.delete(key);
    lastFirstPages.set(key, { page: answer, at: Date.now() });
    while (lastFirstPages.size > LAST_FIRST_PAGE_ENTRIES) lastFirstPages.delete(lastFirstPages.keys().next().value!);
  }
  return answer;
};

export const getUnifiedNewsFeed = async (topic = "WORLD", limit = DEFAULT_LIMIT, options: UnifiedNewsFeedOptions & { signal?: AbortSignal } = {}) => {
  const signal = options.signal;
  signal?.throwIfAborted();
  const configuredSources = sourcePoolForFeed(topic, options);
  const sources = selectSourcesForFetch(configuredSources, topic);
  const results = await fetchSourcesWithConcurrency(sources, signal);
  const errors = results.flatMap((result, index) =>
    result.status === "rejected" ? [`${sources[index].id}:${result.reason?.message || "failed"}`] : []
  );
  const selectedArticles = selectDiverseArticles(feedFilteredArticles(results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])), options), limit);
  const imageEnrichedArticles = await enrichUnifiedArticleImages(selectedArticles, topic, signal);
  signal?.throwIfAborted();
  const analysis = buildRouterAnalysis(imageEnrichedArticles, topic);
  const articles = attachClusterIds(imageEnrichedArticles, analysis);

  return {
    topic,
    generatedAt: new Date().toISOString(),
    articles,
    analysis,
    diagnostics: {
      sourceCount: sources.length,
      configuredSourceCount: configuredSources.length,
      sourceWindowed: sources.length < configuredSources.length,
      returnedCount: articles.length,
      requestedRegion: normalizeFeedRegion(options.region || regionFromTopic(topic)),
      requestedLanguage: normalizeFeedLanguage(options.language),
      includeSourceCount: options.includeSources?.length || 0,
      excludeSourceCount: options.excludeSources?.length || 0,
      errors,
    },
  };
};

export const rankUnifiedArticles = <T extends { title?: string; contentSnippet?: string; summary?: string; source?: string; tags?: string[]; pubDate?: string; publishedAt?: string }>(
  articles: T[],
  query: string
) => {
  return articles
    .map((article) => {
      const score = scoreTextForSearch({
        query,
        title: article.title,
        body: `${article.contentSnippet || ""} ${article.summary || ""} ${(article.tags || []).join(" ")}`,
        source: article.source,
        publishedAt: article.pubDate || article.publishedAt,
      });
      const recency = Date.parse(String(article.pubDate || article.publishedAt || "")) || 0;
      return { ...article, score, __recency: recency };
    })
    .filter((article) => article.score > 0)
    .sort((a, b) => compareNewsPromotion(a,b) || b.score - a.score || b.__recency - a.__recency)
    .map(({ __recency, ...article }) => article);
};

export const searchUnifiedNews = async (
  query: string,
  topic = "WORLD",
  limit = 30,
  options: { rapid?: boolean; signal?: AbortSignal } = {},
) =>
  withCache(`unified:search:v6:${topic}:${query}:${limit}:${options.rapid ? "rapid" : "full"}`, SEARCH_TTL, async (signal) => {
    signal.throwIfAborted();
    const feed = options.rapid
      ? { articles: [] as UnifiedNewsArticle[], diagnostics: { rapidConfiguredFeedDeferred: true } }
      : await getUnifiedNewsFeed(topic, 80, { signal });
    const [searchFeed, webDiscovery] = await Promise.all([
      options.rapid || topicFromInput(topic) === "CUSTOM"
        ? Promise.resolve({ articles: [] as UnifiedNewsArticle[], diagnostics: null })
        : getUnifiedNewsFeed(query, 30, { signal }).then((result) => ({ articles: result.articles, diagnostics: result.diagnostics })).catch((error) => {
          signal.throwIfAborted();
          return { articles: [] as UnifiedNewsArticle[], diagnostics: null, error };
        }),
      discoverGlobalFeedWebContent(query, topic, Math.max(limit, 12), { rapid: options.rapid, signal }).catch((error) => {
        signal.throwIfAborted();
        return {
        articles: [] as UnifiedNewsArticle[],
        diagnostics: {
          returnedCount: 0,
          error: error instanceof Error ? error.message : "Global Feed web discovery failed",
        },
        };
      }),
    ]);
    const configuredArticles = dedupeArticles([...feed.articles, ...searchFeed.articles]);
    const webArticles = dedupeArticles(webDiscovery.articles);
    const fullPool = dedupeArticles([...configuredArticles, ...webArticles]);
    const rankedFullPool = rankUnifiedArticles(fullPool, query);
    const rankedArticles = rankedFullPool.length ? rankedFullPool : sortByDate(fullPool);
    const rankedWebArticles = rankUnifiedArticles(webArticles, query);
    const webCandidates = rankedWebArticles.length ? rankedWebArticles : sortByDate(webArticles);
    const selectedArticles = rankedArticles.slice(0, limit);
    const selectedKeys = new Set(selectedArticles.map((article) => `${article.title.toLowerCase()}|${article.link}`));
    const selectedWebCount = selectedArticles.filter((article) => article.provider === "web-discovery").length;
    const webShare = isLikelyPersonSearch(query) ? 0.75 : 0.35;
    const webTarget = webCandidates.length ? Math.min(webCandidates.length, Math.max(2, Math.ceil(limit * webShare))) : 0;

    if (selectedWebCount < webTarget) {
      const additions = webCandidates
        .filter((article) => !selectedKeys.has(`${article.title.toLowerCase()}|${article.link}`))
        .slice(0, webTarget - selectedWebCount);
      selectedArticles.splice(Math.max(0, limit - additions.length), additions.length, ...additions);
    }

    const imageEnrichedArticles = await enrichUnifiedArticleImages(selectedArticles, topic, signal);
    signal.throwIfAborted();
    const analysis = buildRouterAnalysis(imageEnrichedArticles, query);
    const articles = attachClusterIds(imageEnrichedArticles, analysis);

    return {
      query,
      topic,
      generatedAt: new Date().toISOString(),
      articles,
      analysis,
      diagnostics: {
        poolSize: feed.articles.length + searchFeed.articles.length + webDiscovery.articles.length,
        returnedCount: articles.length,
        configuredSourcePoolSize: feed.articles.length + searchFeed.articles.length,
        webDiscoveryReturnedCount: webDiscovery.articles.length,
        webDiscoverySelectedCount: articles.filter((article) => article.provider === "web-discovery").length,
        webDiscovery: webDiscovery.diagnostics,
      },
    };
  }, options.signal);

const parseProviderDate = (value: unknown): string => {
  if (typeof value === "number" && Number.isFinite(value)) {
    const milliseconds = value > 1_000_000_000_000 ? value : value * 1000;
    return new Date(milliseconds).toISOString();
  }

  const parsed = Date.parse(valueToText(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
};

const normalizeYahooArticle = (item: any, symbol = ""): UnifiedNewsArticle | null => {
  const title = normalizeWhitespace(item?.title || item?.headline || item?.name);
  const link = valueToText(item?.link || item?.url || item?.canonicalUrl);
  if (!title || !link) return null;
  const pubDate = item?.providerPublishTime ? parseProviderDate(item.providerPublishTime) : parseProviderDate(item?.pubDate || item?.publishedAt);
  return decorateArticle({
    id: stableId("yahoo", item?.uuid, link, title),
    title,
    link,
    url: link,
    pubDate,
    source: normalizeWhitespace(item?.publisher || item?.source) || "Yahoo Finance",
    sourceId: "yahoo-finance",
    contentSnippet: normalizeWhitespace(item?.summary || item?.description || title),
    image: (() => {
      const res = item?.thumbnail?.resolutions;
      if (Array.isArray(res) && res.length) {
        const orig = res.find((r: any) => r?.tag === "original" && r?.url) || res.find((r: any) => r?.url);
        if (orig?.url && isUsableArticleImage(orig.url)) return orig.url;
      }
      const mainUrl = String(item?.thumbnail?.url || "").trim();
      return (mainUrl && isUsableArticleImage(mainUrl)) ? mainUrl : '';
    })(),
    category: "finance",
    tags: ["finance", "markets", symbol].filter(Boolean),
    provider: "yahoo-finance",
  });
};

const getFallbackMarketNewsFeed = async (symbol = "", limit = 30, signal?: AbortSignal) => {
  signal?.throwIfAborted();
  const query = symbol
    ? `${symbol} stock earnings analyst market catalyst`
    : "stock market Wall Street Nasdaq S&P 500 earnings Federal Reserve equities";
  const fallbackLimit = Math.max(limit * 2, 40);

  if (symbol) {
    const symbolFeed = await getUnifiedNewsFeed(query, fallbackLimit, { signal }).catch(() => {
      signal?.throwIfAborted();
      return { articles: [] as UnifiedNewsArticle[] };
    });
    return sortByDate(dedupeArticles(symbolFeed.articles)).slice(0, limit);
  }

  const [financeFeed, searchFeed] = await Promise.all([
    getUnifiedNewsFeed("FINANCE", fallbackLimit, { signal }).catch(() => {
      signal?.throwIfAborted();
      return { articles: [] as UnifiedNewsArticle[] };
    }),
    searchUnifiedNews(query, "FINANCE", fallbackLimit, { signal }).catch(() => {
      signal?.throwIfAborted();
      return { articles: [] as UnifiedNewsArticle[] };
    }),
  ]);
  const cleanSearchArticles = searchFeed.articles.filter((a) => {
    try {
      const host = new URL(a.link || a.url).hostname.toLowerCase();
      return !/(?:^|\.)(?:wallpapers|stockx|pinterest|instagram|tiktok|etsy|ebay|amazon|shein|aliexpress|youtube)\.[a-z.]+$/.test(host);
    } catch {
      return false;
    }
  });
  const pool = dedupeArticles([...financeFeed.articles, ...cleanSearchArticles]);
  const ranked = rankUnifiedArticles(pool, query);
  return sortByDate(ranked.length ? ranked : pool).slice(0, limit);
};

export type MarketNewsFeedResult = {
  articles: UnifiedNewsArticle[];
  fallbackReason?: string | null;
  fallbackSource?: 'yahoo-finance' | 'unified-finance' | null;
};

export const getMarketNewsFeed = async (symbol?: string, limit = 30, signal?: AbortSignal): Promise<MarketNewsFeedResult> =>
  withCache(`unified:market:${symbol || "market"}:${limit}`, NEWS_TTL, async (ownedSignal) => {
    let rawNews: any[] = [];
    let fallbackReason: string | null = null;

    try {
      ownedSignal.throwIfAborted();
      const yahooOptions = { validateResult: false as const, fetchOptions: { signal: AbortSignal.any([ownedSignal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]) } };
      if (symbol) {
        const result: any = await yahooFinance.search(symbol, { newsCount: Math.max(limit, 20) }, yahooOptions);
        rawNews = result.news || [];
      } else {
        const queries = ["SPY", "QQQ", "DIA", "IWM", "VIX", "BTC-USD", "TSLA", "NVDA", "AAPL", "MSFT"];
        const results = await Promise.all(queries.map((query) => yahooFinance.search(query, { newsCount: 5 }, yahooOptions).catch(() => ({ news: [] }))));
        rawNews = results.flatMap((result: any) => result.news || []);
      }
    } catch (error: any) {
      ownedSignal.throwIfAborted();
      fallbackReason = error?.message || 'Yahoo Finance unavailable';
      console.warn("Yahoo market news unavailable; falling back to unified finance feed:", fallbackReason);
    }

    const yahooArticles = sortByDate(dedupeArticles(rawNews.map((item) => normalizeYahooArticle(item, symbol)).filter(Boolean))).slice(0, limit);
    if (yahooArticles.length) {
      // Yahoo's own thumbnail is part of this response. A separate article-page
      // fetch must not mutate the cached response after it has been returned.
      return { articles: yahooArticles, fallbackSource: 'yahoo-finance', fallbackReason };
    }
    const fallbackArticles = await getFallbackMarketNewsFeed(symbol || "", limit, ownedSignal);
    return {
      articles: fallbackArticles,
      fallbackSource: 'unified-finance',
      fallbackReason: fallbackReason || 'Yahoo Finance returned no articles; using unified finance RSS feeds.',
    };
  }, signal);

export const toLegacyGlobalArticle = (article: UnifiedNewsArticle) => ({
  id: article.id,
  title: article.title,
  link: article.link,
  url: article.url,
  pubDate: article.pubDate,
  source: article.source,
  sourceId: article.sourceId,
  contentSnippet: article.contentSnippet,
  image: isAppStockNewsImageUrl(article.image) ? '' : article.image,
  category: article.category,
  tags: article.tags,
  articleTopics: article.articleTopics,
  articleTopicCandidates: article.articleTopicCandidates,
  feedScopeTags: article.feedScopeTags,
  publisherDisplayName: article.publisherDisplayName,
  publisherResolution: article.publisherResolution,
  rawSourceLabel: article.rawSourceLabel,
  provider: article.provider,
  sourceUrl: article.sourceUrl,
  biasRating: article.biasRating,
  factualityRating: article.factualityRating,
  sourceRatingBasis: article.sourceRatingBasis,
  sourceRatingScope: article.sourceRatingScope,
  sourceRatingConfidence: article.sourceRatingConfidence,
  ownership: article.ownership,
  owner: article.owner,
  sourceProfile: article.sourceProfile,
  embedding: article.embedding,
  coverageClusterId: article.coverageClusterId,
  language: article.language,
  languageConfidence: article.languageConfidence,
  translation: article.translation,
  canonicalObservationId: article.canonicalObservationId,
  canonicalArticleId: article.canonicalArticleId,
  canonicalRevisionId: article.canonicalRevisionId,
  canonicalStoryId: article.canonicalStoryId,
  canonicalProjectionId: article.canonicalProjectionId,
  canonicalProjectionStatus: article.canonicalProjectionStatus,
});

export const toLegacyMarketArticle = (article: UnifiedNewsArticle, related = "") => ({
  category: article.category || "general",
  datetime: Number.isFinite(Date.parse(article.pubDate)) ? Math.floor(Date.parse(article.pubDate) / 1000) : undefined,
  headline: article.title,
  id: hashToNumber(article.id),
  image: isAppStockNewsImageUrl(article.image) ? '' : article.image,
  related,
  source: article.source,
  summary: article.contentSnippet,
  url: article.link,
});
