import { providerText as fetchText, sportsFailure, sportsFlights,checkSportsRead } from './resources';
import { calendarDay, sportsNumber, sportsScalar, sportsYear, sportsInstant, uniqueSportsStats } from '../../contracts/sportsObservations';
import type { SportsCheck, SportsStat } from '../../contracts/sportsObservations';
import {captureSchedule, scheduleEvidence, type ScheduleAcquisition} from './scheduleEvidence';
import Parser from "rss-parser";
import { BoundedJsonTtlCache } from "../../../../platform/cache/server/boundedJsonTtlCache";
import { rankUnifiedArticles } from "../ingestion/unifiedNewsService";
import { reportsInjury } from "../../runtime/sports/sportsHeadlines";
import {normalizeCanonicalNewsUrl} from "../../runtime/canonical-news/canonicalNewsIdentity";

export type SportsLeagueId =
  | "NFL"
  | "NBA"
  | "MLB"
  | "NHL"
  | "PL"
  | "LL"
  | "UCL"
  | "F1"
  | "MLS"
  | "WNBA"
  | "CFB"
  | "HOME";

export type SportsLeagueConfig = {
  id: SportsLeagueId | "CUSTOM";
  label: string;
  endpoint: string;
  rssFeeds?: string[];
  includeTerms?: string[];
  excludeTerms?: string[];
  supportsSummary?: boolean;
};

export type SportsNewsItem = {
  id: string;
  title: string;
  summary: string;
  url: string;
  apiUrl?: string;
  imageUrl?: string;
  source: string;
  publishedAt: string;
  observedAt?:string;
  category: "sports";
  tacticalContext: string;
  leagueId?: string;
};

export type SportsMatch = {
    observation?: SportsCheck;
  id: string;
  name: string;
  status: string;
  statusDetail: string;
  venue: string;
  startTime?: string;
  clock?: string;
  period?: number;
  home: { id: string; name: string; score: string; badge?: string; record?: string };
  away: { id: string; name: string; score: string; badge?: string; record?: string };
  league?: string;
  /** Preseason or Postseason when the provider says so; a regular-season game has none. */
  phase?: string;
  /** False when the provider lists the day but not the start time. */
  timeSet?: boolean;
  /** A race weekend: one event with many entrants, never two sides. */
  race?: { name: string; circuit: string; place: string; session: string; sessions: Array<{ name: string; time: string; status: string }>; order: Array<{ position: number; name: string; team?: string }> };
};

export type SportsScoringEvent = {
  id: string;
  sport: string;
  type: string;
  label: string;
  teamId?: string;
  teamName?: string;
  teamLogo?: string;
  period?: string;
  clock?: string;
  score?: string;
  scoreValue?: number;
  text: string;
  primary?: { id?: string; name: string; role?: string; headshot?: string; stat?: string };
  secondary?: Array<{ id?: string; name: string; role?: string; headshot?: string; stat?: string }>;
  metadata?: Array<{ label: string; value: string }>;
};

export type SportsStanding = {
  id: string;
  rank: number;
  team: { name: string; abbreviation: string; logo: string };
  record: string;
  points?: string;
  group?: string;
  pct?: number;
  clinch?: string;
  /** The league's own table columns, as the provider reports them. */
  columns?: Array<{ key: string; label: string; title: string; value: string }>;
};

export type SportsTeamProfile = {
  id: string;
  name: string;
  shortName: string;
  abbreviation: string;
  logo: string;
  color?: string;
  alternateColor?: string;
  recordSummary?: string;
  standingSummary?: string;
  venue?: string;
  leagueId?: string;
};

export type SportsAthleteProfile = {
  id: string;
  name: string;
  shortName?: string;
  jersey?: string;
  position?: string;
  headshot?: string;
  age?: number;
  height?: string;
  weight?: string;
  experience?: string;
  college?: string;
  birthPlace?: string;
  status?: string;
  salary?: string;
  statsScope?: string;
  availability?: { profile: boolean; statistics: boolean };
  checkedAt?: Partial<Record<'profile' | 'statistics', string>>;
  listedTeam?: { id: string; name: string };
  quickStats?: Array<{ label: string; value: string; rank?: string }>;
  stats?: SportsStat[];
};

export type SportsTeamDetail = {
  team: SportsTeamProfile;
  stats: SportsStat[];
  roster: Array<{ group: string; athletes: SportsAthleteProfile[] }>;
  schedule: Array<{
    id: string;
    date: string;
    name: string;
    status: string;
    statusDetail?: string;
    opponent: string;
    opponentId?: string;
    opponentLogo?: string;
    homeAway?: string;
    score?: string;
    teamScore?: string;
    opponentScore?: string;
    result?: string;
    venue?: string;
    seasonYear?: number;
  }>;
  seasonYear?: number;
  requestedSeason?: number;
  scheduleOmitted?: number;
  [scheduleEvidence]?: ScheduleAcquisition;
  checkedAt?: Partial<Record<'profile' | 'roster' | 'statistics' | 'schedule', string>>;
  leaders: Array<{ label: string; value: string; athlete?: string; headshot?: string }>;
  diagnostics: { generatedAt: string; errors: string[] };
};

export type SportsMatchProbability = {
  home: number;
  away: number;
  tie?: number;
  source: "live-win-probability" | "espn-predictor" | "market-odds" | "score-final" | "record-model" | "baseline";
  detail: string;
};

export type SportsFeedBundle = {
  news: SportsNewsItem[];
  headlines: SportsNewsItem[];
  videos: SportsNewsItem[];
  checks?: SportsCheck[];
};

export type SportsLeagueBundle = {
  league: Pick<SportsLeagueConfig, "id" | "label" | "endpoint">;
  feed: SportsFeedBundle;
  matches: SportsMatch[];
  standings: SportsStanding[];
  diagnostics: {
    checks?: SportsCheck[];
    generatedAt: string;
    source: "espn" | "espn+rss" | "rss" | "empty";
    newsCount: number;
    matchCount: number;
    standingCount: number;
    errors: string[];
  };
};

const ESPN_SITE_BASE = "https://site.api.espn.com/apis/site/v2/sports";
const ESPN_CORE_BASE = "https://site.api.espn.com/apis/v2/sports";
const ESPN_CORE_PUBLIC_BASE = "https://sports.core.api.espn.com/v2/sports";

const SCOREBOARD_TTL = 30_000;
const NEWS_TTL = 2 * 60_000;
const STANDINGS_TTL = 5 * 60_000;
const SUMMARY_TTL = 90_000;
const RSS_TTL = 3 * 60_000;
const TEAM_TTL = 10 * 60_000;
const ATHLETE_TTL = 10 * 60_000;
const SPORTS_CACHE_MAX_ENTRIES = 500;
const SPORTS_CACHE_MAX_BYTES = 32 * 1024 * 1024;

const sportsCache = new BoundedJsonTtlCache<unknown>({ maxEntries: SPORTS_CACHE_MAX_ENTRIES, maxBytes: SPORTS_CACHE_MAX_BYTES });
const { read: withCache, clear: clearSportsCache } = sportsFlights(sportsCache);
// A bounded observation-only health view. It never acquires a provider resource.
const lastCurrentChecks=new Map<string,SportsCheck>();
function rememberChecks(checks:SportsCheck[]){
  for(const check of checks){
    if(check.scope!=='current')continue;
    const key=JSON.stringify([check.endpoint,check.resource,check.provider]);
    lastCurrentChecks.delete(key);lastCurrentChecks.set(key,check);
    while(lastCurrentChecks.size>160)lastCurrentChecks.delete(lastCurrentChecks.keys().next().value!);
  }
}
export const releaseSportsCache=()=>{clearSportsCache();lastCurrentChecks.clear();};

const parser = new Parser({
  customFields: {
    item: [
      ["media:content", "mediaContent"],
      ["media:thumbnail", "mediaThumbnail"],
      "enclosure",
    ],
  },
});

export const SPORTS_LEAGUES: Record<Exclude<SportsLeagueId, "HOME">, SportsLeagueConfig> = {
  NFL: {
    id: "NFL",
    label: "NFL",
    endpoint: "football/nfl",
    rssFeeds: ["https://www.cbssports.com/rss/headlines/nfl/"],
  },
  NBA: {
    id: "NBA",
    label: "NBA",
    endpoint: "basketball/nba",
    rssFeeds: ["https://www.cbssports.com/rss/headlines/nba/"],
  },
  MLB: {
    id: "MLB",
    label: "MLB",
    endpoint: "baseball/mlb",
    rssFeeds: ["https://www.cbssports.com/rss/headlines/mlb/"],
  },
  NHL: {
    id: "NHL",
    label: "NHL",
    endpoint: "hockey/nhl",
    rssFeeds: ["https://www.cbssports.com/rss/headlines/nhl/"],
  },
  PL: {
    id: "PL",
    label: "Premier League",
    endpoint: "soccer/eng.1",
    rssFeeds: ["https://www.skysports.com/rss/12040"],
    includeTerms: [
      "premier league",
      "arsenal",
      "aston villa",
      "chelsea",
      "everton",
      "liverpool",
      "manchester city",
      "man city",
      "manchester united",
      "man utd",
      "newcastle",
      "nottingham forest",
      "spurs",
      "tottenham",
      "west ham",
      "wolves",
      "brighton",
      "brentford",
      "fulham",
      "crystal palace",
      "leeds",
      "sunderland",
    ],
  },
  LL: {
    id: "LL",
    label: "La Liga",
    endpoint: "soccer/esp.1",
    rssFeeds: ["https://e00-marca.uecdn.es/rss/futbol/primera-division.xml"],
    includeTerms: [
      "la liga",
      "laliga",
      "real madrid",
      "barcelona",
      "atleti",
      "atletico",
      "athletic club",
      "betis",
      "sevilla",
      "valencia",
      "villarreal",
      "sociedad",
      "osasuna",
    ],
  },
  UCL: {
    id: "UCL",
    label: "Champions League",
    endpoint: "soccer/uefa.champions",
    includeTerms: [
      "champions league",
      "ucl",
      "uefa champions",
      "psg",
      "real madrid",
      "barcelona",
      "bayern",
      "arsenal",
      "liverpool",
      "inter milan",
      "manchester city",
      "man city",
      "dortmund",
      "atletico",
    ],
  },
  F1: {
    id: "F1",
    label: "Formula 1",
    endpoint: "racing/f1",
    rssFeeds: ["https://www.skysports.com/rss/12433"],
    includeTerms: [
      "formula 1",
      "formula one",
      "f1",
      "grand prix",
      "verstappen",
      "hamilton",
      "leclerc",
      "norris",
      "piastri",
      "ferrari",
      "mclaren",
      "mercedes",
      "red bull",
    ],
    supportsSummary: false,
  },
  MLS: {
    id: "MLS",
    label: "MLS",
    endpoint: "soccer/usa.1",
    rssFeeds: ["https://www.cbssports.com/rss/headlines/soccer/"],
    includeTerms: [
      "major league soccer",
      "mls",
      "inter miami",
      "la galaxy",
      "lafc",
      "sounders",
      "portland timbers",
      "atlanta united",
      "dc united",
      "new york red bulls",
      "new york city fc",
      "austin fc",
      "fc dallas",
      "columbus crew",
      "nashville sc",
      "sporting kc",
      "real salt lake",
      "st. louis city",
      "toronto fc",
      "vancouver whitecaps",
    ],
  },
  WNBA: {
    id: "WNBA",
    label: "WNBA",
    endpoint: "basketball/wnba",
    rssFeeds: ["https://www.cbssports.com/rss/headlines/wnba/"],
    includeTerms: [
      "wnba",
      "aces",
      "liberty",
      "fever",
      "wings",
      "sky",
      "lynx",
      "sun",
      "storm",
      "mercury",
      "sparks",
      "mystics",
      "valkyries",
    ],
  },
  CFB: {
    id: "CFB",
    label: "College FB",
    endpoint: "football/college-football",
    rssFeeds: ["https://www.cbssports.com/rss/headlines/college-football/"],
    includeTerms: [
      "college football",
      "ncaa football",
      "cfb",
      "buckeyes",
      "bulldogs",
      "crimson tide",
      "longhorns",
      "notre dame",
      "michigan",
      "bucknell football",
    ],
  },
};

const globalSports:SportsLeagueConfig={id:'HOME',label:'Global Home',endpoint:'all'};
const HOME_LEAGUES: Exclude<SportsLeagueId, "HOME">[] = ["NFL", "NBA", "MLB", "NHL", "PL", "F1"];

const normalizeWhitespace = (value: unknown) =>
  String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const makeStableId = (...parts: Array<string | undefined>) =>
  parts
    .filter(Boolean)
    .join(":")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 140) || crypto.randomUUID();

/** "16" -> "16th", so a standing reads "16th in National Football Conference". */
const ordinal = (value: number) => { const n = Math.round(value), tens = n % 100; return `${n}${tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`; };

const leagueToken = (league: SportsLeagueConfig) => (league.id === "CUSTOM" ? league.endpoint : String(league.id));

const fetchJson = async <T>(url: string, timeoutMs = 7_000) => {
  const text = await fetchText(url, timeoutMs);
  try { return JSON.parse(text) as T; }
  catch { throw sportsFailure('The sports response was incomplete.'); }
};

const sanitizeEndpoint = (rawEndpoint: string) => {
  const endpoint = String(rawEndpoint || "").trim().toLowerCase();
  if (!/^[a-z0-9.-]+\/[a-z0-9.-]+$/.test(endpoint)) return "";
  if (endpoint.includes("..") || endpoint.includes("//")) return "";
  return endpoint;
};

const endpointParts = (endpoint: string) => {
  const safeEndpoint = sanitizeEndpoint(endpoint);
  const [sport, league] = safeEndpoint.split("/");
  return { sport: sport || "", league: league || "", endpoint: safeEndpoint };
};

export function sportsSalary(raw: unknown, currency?: unknown) {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined;
  const display = sportsScalar(source?.displayValue);
  if (display) return display;
  const value = sportsScalar(source?.amount ?? source?.value ?? raw);
  const amount = sportsNumber(value);
  if (amount === undefined || amount < 0) return '';
  const code = sportsScalar(source?.currency ?? currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return `${value} · Currency unspecified`;
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: code, currencyDisplay: 'code', maximumFractionDigits: 6,
  }).format(amount);
}

export function normalizeStatCategories(categories: any[] = []): SportsStat[] {
  if (!Array.isArray(categories)) return [];
  const rows: SportsStat[] = [];
  for (const category of categories) {
    if (!Array.isArray(category?.stats)) continue;
    const categoryKey = sportsScalar(category.name) || sportsScalar(category.id) || undefined;
    const name = sportsScalar(category.displayName) || categoryKey || 'Stats';
    for (const stat of category.stats) {
      const value = sportsScalar(stat?.displayValue) || sportsScalar(stat?.value?.displayValue) ||
        sportsScalar(stat?.value) || sportsScalar(stat?.summary);
      if (!value) continue;
      const sample = sportsNumber(stat.sampleSize);
      const short = sportsScalar(stat.shortDisplayName) || sportsScalar(stat.abbreviation) || undefined;
      const metric = sportsScalar(stat.name) || sportsScalar(stat.id) || undefined;
      const label = sportsScalar(stat.displayName) || short || metric;
      if (!label) continue;
      rows.push({
        category: name, categoryKey, label, short, metric, value,
        unit: sportsScalar(stat.unit) || (value.endsWith('%') ? '%' : undefined),
        numericValue: sportsNumber(stat.value) ?? sportsNumber(value.replace(/%$/, '')),
        sampleSize: sample !== undefined && Number.isSafeInteger(sample) && sample >= 0 ? sample : undefined,
        rank: sportsScalar(stat.rankDisplayValue) || sportsScalar(stat.rank) || undefined,
      });
    }
  }
  return uniqueSportsStats(rows);
}

export const resolveSportsLeague = (rawLeague: string, customEndpoint?: string): SportsLeagueConfig | null => {
  const token = String(rawLeague || "").trim();
  const upperToken = token.toUpperCase() as SportsLeagueId;
  if (upperToken === "HOME") return {...globalSports};
  if (Object.hasOwn(SPORTS_LEAGUES, upperToken)) return SPORTS_LEAGUES[upperToken as Exclude<SportsLeagueId, "HOME">];

  const endpoint = sanitizeEndpoint(customEndpoint || token);
  if (!endpoint) return null;

  const known = Object.values(SPORTS_LEAGUES).find(league => league.endpoint === endpoint);
  if (known) return known;
  const label = endpoint
    .split("/")
    .pop()
    ?.replace(/[.-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) || "Custom League";

  return { id: "CUSTOM", label, endpoint };
};

export const isAllowedSportsFeedUrl = (rawUrl: string) => {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    const allowedConfiguredFeed = Object.values(SPORTS_LEAGUES)
      .flatMap((league) => league.rssFeeds || [])
      .some((feedUrl) => feedUrl === rawUrl);

    if (allowedConfiguredFeed) return true;
    if (host === "www.cbssports.com") return path.startsWith("/rss/headlines/");
    if (host === "www.skysports.com") return path.startsWith("/rss/");
    if (host === "e00-marca.uecdn.es") return path.startsWith("/rss/");
    return false;
  } catch {
    return false;
  }
};

const itemText = (item: Pick<SportsNewsItem, "title" | "summary">) =>
  `${item.title} ${item.summary}`.toLowerCase();

const matchesLeagueFilter = (item: SportsNewsItem, league: SportsLeagueConfig) => {
  const text = itemText(item);
  if (league.excludeTerms?.some((term) => text.includes(term.toLowerCase()))) return false;
  if (!league.includeTerms?.length) return true;
  return league.includeTerms.some((term) => text.includes(term.toLowerCase()));
};

const dedupeNews = (items: SportsNewsItem[]) => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key=normalizeCanonicalNewsUrl(item.url)||item.url;
    if (seen.has(key)) return false;
    seen.add(key);
    return Boolean(item.title && item.url);
  });
};

const normalizeEspnArticle = (article: any, league: SportsLeagueConfig): SportsNewsItem | null => {
  const title = normalizeWhitespace(article?.headline || article?.title);
  const summary = normalizeWhitespace(article?.description || article?.story || article?.type || "");
  const url = article?.links?.web?.href || article?.link || article?.url;
  if (!title || !url) return null;

  const imageUrl =
    article?.images?.[0]?.url ||
    article?.images?.[0]?.href ||
    article?.image ||
    undefined; // no stock photo in place of the story's own

  return {
    id: makeStableId("espn", league.id, article?.id, title),
    title,
    // A headline repeated as its own summary says nothing more.
    summary: summary && summary.trim().toLowerCase() !== String(title).trim().toLowerCase() ? summary : "",
    url,
    apiUrl: article?.links?.api?.news?.href || article?.links?.api?.self?.href || article?.links?.api?.href || "",
    imageUrl,
    source: article?.source || article?.byline || "ESPN",
    publishedAt: sportsScalar(article?.published),
    category: "sports",
    tacticalContext: "LEAGUE WIRE",
    leagueId: leagueToken(league),
  };
};

const normalizeRssArticle = (item: any, source: string, league: SportsLeagueConfig): SportsNewsItem | null => {
  const title = normalizeWhitespace(item?.title);
  const summary = normalizeWhitespace(item?.contentSnippet || item?.description || item?.content || title);
  const url = item?.link || item?.guid;
  if (!title || !url) return null;

  const rawContent = String(item?.content || item?.description || "");
  const mediaContent = Array.isArray(item?.mediaContent) ? item.mediaContent[0] : item?.mediaContent;
  const mediaThumbnail = Array.isArray(item?.mediaThumbnail) ? item.mediaThumbnail[0] : item?.mediaThumbnail;
  const enclosure = Array.isArray(item?.enclosure) ? item.enclosure[0] : item?.enclosure;
  const embeddedImage = rawContent.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1];
  const imageUrl =
    mediaContent?.$?.url ||
    mediaContent?.url ||
    mediaThumbnail?.$?.url ||
    mediaThumbnail?.url ||
    enclosure?.url ||
    enclosure?.link ||
    embeddedImage ||
    undefined;

  return {
    id: makeStableId("rss", league.id, item?.guid, title),
    title,
    summary,
    url,
    imageUrl,
    source,
    publishedAt: item?.isoDate || item?.pubDate || '',
    category: "sports",
    tacticalContext: "RSS WIRE",
    leagueId: leagueToken(league),
  };
};

const getRssSourceName = (feedUrl: string) => {
  const host = new URL(feedUrl).hostname.toLowerCase();
  if (host.includes("skysports")) return "Sky Sports";
  if (host.includes("marca")) return "MARCA";
  if (host.includes("cbssports")) return "CBS Sports";
  return host.replace(/^www\./, "");
};

export const getSportsRssFeed = async (feedUrl: string) => {
  if (!isAllowedSportsFeedUrl(feedUrl)) {
    const error = new Error("Unsupported sports feed URL") as Error & { status?: number };
    error.status = 400;
    throw error;
  }
  return withCache(`rss:${feedUrl}`, RSS_TTL, async () => {
    const requestedAt=new Date().toISOString();
    const xml = await fetchText(feedUrl, 8_000);
    const feed=await parser.parseString(xml);
    return {...feed,requestedAt,checkedAt:new Date().toISOString()};
  });
};

type NewsRead={items:SportsNewsItem[];checks:SportsCheck[]};
const fetchEspnNews = async (league: SportsLeagueConfig):Promise<NewsRead> => {
  const endpoint = sanitizeEndpoint(league.endpoint);
  if (!endpoint) throw sportsFailure('Choose a supported league.',400);
  return withCache(`espn:news:${endpoint}`, NEWS_TTL, async () => {
    const requestedAt=new Date().toISOString();
    const data = await fetchJson<any>(`${ESPN_SITE_BASE}/${endpoint}/news?limit=18`, 7_000);
    const articles = data?.articles ?? data?.headlines;
    if(!Array.isArray(articles))throw sportsFailure('The provider did not supply a headlines list.');
    const items=dedupeNews(articles.map((article:any)=>normalizeEspnArticle(article,league)).filter(Boolean)
      .filter((item:SportsNewsItem)=>matchesLeagueFilter(item,league))).slice(0,18);
    const check=providerCheck(league,'headlines','current',requestedAt,NEWS_TTL,items.length,Math.max(0,articles.length-items.length));
    return {items:items.map(item=>({...item,observedAt:check.checkedAt})),checks:[check]};
  });
};

const fetchRssNews = async (league: SportsLeagueConfig):Promise<NewsRead> => {
  const feeds=league.rssFeeds||[];
  const reads=await Promise.allSettled(feeds.map(async feedUrl=>{
    const source=getRssSourceName(feedUrl),feed=await getSportsRssFeed(feedUrl);
    if(!Array.isArray(feed.items)||!feed.checkedAt)throw sportsFailure('The publisher did not supply a news list.');
    const items=feed.items.map((item:any)=>normalizeRssArticle(item,source,league)).filter(Boolean)
      .filter((item:SportsNewsItem)=>matchesLeagueFilter(item,league)).slice(0,18);
    const check=providerCheck(league,'headlines','current',feed.requestedAt,RSS_TTL,items.length,Math.max(0,feed.items.length-items.length),source,feed.checkedAt);
    return {items:items.map(item=>({...item,observedAt:check.checkedAt})),check};
  }));
  checkSportsRead();
  return {items:dedupeNews(reads.flatMap(result=>result.status==='fulfilled'?result.value.items:[])).slice(0,18),
    checks:reads.map((result,index)=>result.status==='fulfilled'?result.value.check:providerIssue(league,'headlines','current',result.reason,getRssSourceName(feeds[index])))};
};
function newsFeed(items:SportsNewsItem[],checks:SportsCheck[],limit=15):SportsFeedBundle{
  const publicationTime=(item:SportsNewsItem)=>sportsInstant(item.publishedAt)??Number.NEGATIVE_INFINITY;
  // Keep undated reports visible after timestamped reporting. Do not give
  // unknown dates a new retrieval timestamp or a fabricated publication order.
  const stories=dedupeNews([...items].sort((a,b)=>(Date.parse(b.observedAt||'')||0)-(Date.parse(a.observedAt||'')||0))).sort((a,b)=>publicationTime(b)-publicationTime(a)||a.id.localeCompare(b.id)).slice(0,24);
  const headlines=stories.slice(0,limit),news=stories.filter(item=>item.imageUrl).slice(0,12);
  return {news:news.length?news:headlines.slice(0,12),headlines,videos:[],checks};
}
export const getSportsNews = async (league: SportsLeagueConfig):Promise<SportsFeedBundle> => {
  if(league.id==='HOME'){
    const rows=await Promise.all(HOME_LEAGUES.map(id=>getSportsNews(SPORTS_LEAGUES[id])));
    checkSportsRead();
    return newsFeed(rows.flatMap(row=>[...row.headlines,...row.news]),rows.flatMap(row=>row.checks||[]),24);
  }
  let espn:NewsRead={items:[],checks:[]},rss:NewsRead={items:[],checks:[]};
  let pause=false;
  try{espn=await fetchEspnNews(league);}catch(error:any){
    checkSportsRead();
    espn.checks=[providerIssue(league,'headlines','current',error)];
    // An access refusal or backoff is not a reason to fan out other requests.
    pause=[403,429,503].includes(error?.status);
  }
  if(!pause&&espn.items.length<8)rss=await fetchRssNews(league);
  checkSportsRead();
  const feed=newsFeed([...espn.items,...rss.items],[...espn.checks,...rss.checks]);
  rememberChecks(feed.checks||[]);
  return feed;
};

const normalizeStatus = (status: any) => {
  const state = String(status?.type?.state || status?.type?.description || "unknown").toUpperCase();
  const name = String(status?.type?.name || status?.type?.description || state).toUpperCase();
  for (const stop of ["CANCEL", "POSTPON", "DELAY", "SUSPEND", "ABANDON"]) {
    if ([name, status?.type?.description, status?.type?.detail].some(text => sportsScalar(text).toUpperCase().includes(stop))) {
      return ({ CANCEL: "CANCELLED", POSTPON: "POSTPONED", DELAY: "DELAYED", SUSPEND: "SUSPENDED", ABANDON: "ABANDONED" })[stop];
    }
  }
  if (state === "IN" || name.includes("IN_PROGRESS")) return "LIVE";
  if (state === "POST" || status?.type?.completed === true) return "FINAL";
  if (state === "PRE") return "SCHEDULED";
  return state || "UNKNOWN";
};

/** The provider's mark drawn for dark backgrounds, where it publishes one; several team marks are dark blue on black otherwise. */
const onDark = (url: string) => url.replace(/(\/i\/teamlogos\/(?:nfl|nba|mlb|nhl|wnba|ncaa)\/)500\/(?:scoreboard\/)?/, "$1500-dark/");
export const teamLogo = (team: any) => onDark(String((team?.logos || []).find((logo: any) => (logo?.rel || []).includes("dark"))?.href || team?.logo || team?.logos?.[0]?.href || ""));

const normalizeTeamProfile = (team: any, league?: SportsLeagueConfig): SportsTeamProfile => ({
  id: String(team?.id || ""),
  name: team?.displayName || team?.name || team?.shortDisplayName || "Unknown Team",
  shortName: team?.shortDisplayName || team?.name || team?.abbreviation || "Team",
  abbreviation: team?.abbreviation || "",
  logo: teamLogo(team),
  color: team?.color,
  alternateColor: team?.alternateColor,
  recordSummary: team?.recordSummary || team?.record?.items?.[0]?.summary || team?.record?.summary,
  standingSummary: team?.standingSummary,
  venue: team?.venue?.fullName || team?.venue?.name,
  leagueId: league ? leagueToken(league) : undefined,
});

const athleteName = (athlete: any) =>
  sportsScalar(athlete?.displayName) || sportsScalar(athlete?.fullName) || sportsScalar(athlete?.name);
const validAthlete = (athlete: any) => Boolean(sportsScalar(athlete?.id) && athleteName(athlete));

const normalizeAthleteProfile = (athlete: any, stats: any[] = []): SportsAthleteProfile => {
  const birthPlace = [
    athlete?.birthPlace?.city,
    athlete?.birthPlace?.state,
    athlete?.birthPlace?.country,
  ].filter(Boolean).join(", ");
  const salary =
    sportsSalary(athlete?.contract?.salary, athlete?.contract?.currency) ||
    sportsSalary(athlete?.salary, athlete?.currency) ||
    sportsSalary(athlete?.contracts?.[0]?.salary, athlete?.contracts?.[0]?.currency);
  const experienceYears = athlete?.experience?.years ?? athlete?.experience;
  const experience = sportsNumber(experienceYears) !== undefined ? `${experienceYears} yrs` : athlete?.experience?.displayValue;

  return {
    id: String(athlete?.id || ""),
    name: athleteName(athlete),
    shortName: athlete?.shortName,
    jersey: athlete?.jersey,
    position: athlete?.position?.abbreviation || athlete?.position?.displayName || athlete?.position?.name || sportsScalar(athlete?.position),
    headshot: sportsScalar(athlete?.headshot?.href) || sportsScalar(athlete?.headshot),
    age: sportsNumber(athlete?.age),
    height: athlete?.displayHeight,
    weight: athlete?.displayWeight,
    experience,
    college: athlete?.college?.name || athlete?.college?.shortName,
    birthPlace,
    status: athlete?.status?.name || athlete?.status?.type || athlete?.injuries?.[0]?.status,
    salary,
    stats,
    quickStats: stats.slice(0, 5),
  };
};

const rosterGroupsFromPayload = (payload: any): Array<{ group: string; athletes: SportsAthleteProfile[] }> => {
  const athletes = Array.isArray(payload?.athletes) ? payload.athletes : [];
  if (!athletes.length) return [];

  const groupRows = athletes.filter((row: any) => Array.isArray(row?.items));
  if (groupRows.length) {
    return groupRows
      .map((row: any) => ({
        group: row?.position || row?.displayName || row?.name || "Roster",
        athletes: row.items.filter(validAthlete).map((athlete: any) => normalizeAthleteProfile(athlete)),
      }))
      .filter((group) => group.athletes.length > 0);
  }

  const grouped = athletes.filter(validAthlete).reduce((acc: Record<string, SportsAthleteProfile[]>, athlete: any) => {
    const key =
      athlete?.position?.displayName ||
      athlete?.position?.name ||
      athlete?.position?.abbreviation ||
      "Roster";
    acc[key] = acc[key] || [];
    acc[key].push(normalizeAthleteProfile(athlete));
    return acc;
  }, Object.create(null));

  return Object.entries(grouped).map(([group, groupAthletes]) => ({ group, athletes: groupAthletes as SportsAthleteProfile[] }));
};

const textValue = (value: any, fallback = ""): string => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object") {
    return textValue(
      value.displayValue ??
      value.shortDisplayValue ??
      value.value ??
      value.name ??
      value.description ??
      value.abbreviation,
      fallback
    );
  }
  return fallback;
};

const scoreValue = (score: any) => {
  const value = score && typeof score === "object"
    ? [score.displayValue, score.shortDisplayValue, score.value].map(item => textValue(item).trim()).find(Boolean) || ""
    : textValue(score).trim();
  return value === "undefined" || value === "null" ? "" : value;
};

export const normalizeTeamScheduleEvent = (event: any, teamId: string) => {
  const competition = event?.competitions?.[0];
  const id = sportsScalar(event?.id) || sportsScalar(competition?.id);
  const competitors = Array.isArray(competition?.competitors) ? competition.competitors : [];
  if (!id || !teamId || competitors.length !== 2) return null;
  const teamSide = competitors.find((competitor: any) => String(competitor?.team?.id || competitor?.id) === String(teamId));
  const opponent = competitors.find((competitor: any) => competitor !== teamSide);
  const opponentId = sportsScalar(opponent?.team?.id ?? opponent?.id);
  if (!teamSide || !opponentId || opponentId === teamId) return null;
  const status = competition?.status || event?.status;
  const phase = normalizeStatus(status);
  const started = phase === "LIVE" || phase === "FINAL";
  const teamScore = started ? scoreValue(teamSide?.score) : "";
  const opponentScore = started ? scoreValue(opponent?.score) : "";
  const hasScore = teamScore !== "" && opponentScore !== "";
  const score = hasScore ? `${teamScore}-${opponentScore}` : "";
  const result = phase !== "FINAL" ? "" : teamSide?.winner === true ? "W" :
    opponent?.winner === true ? "L" : hasScore && teamScore === opponentScore ? "D" :
    "";

  const rawDate=sportsScalar(event?.date)||sportsScalar(competition?.date);
  const noTime=competition?.timeValid===false||event?.timeValid===false||
    /\b(?:TBD|TBA)\b/i.test(sportsScalar(status?.type?.shortDetail)||sportsScalar(status?.type?.detail));
  const day=rawDate.slice(0,10);
  const date=calendarDay(rawDate)?rawDate:sportsInstant(rawDate)===undefined?'':noTime?day:rawDate;
  return {
    id, opponentId, date,
    name: textValue(event?.shortName || event?.name, "Event"),
    status: normalizeStatus(status),
    statusDetail: textValue(status?.type?.shortDetail || status?.type?.detail || event?.status?.type?.detail || event?.status?.type?.description),
    opponent: textValue(opponent?.team?.displayName || opponent?.team?.shortDisplayName || opponent?.athlete?.displayName, "Opponent"),
    opponentLogo: teamLogo(opponent?.team),
    homeAway: textValue(teamSide?.homeAway),
    score,
    teamScore,
    opponentScore,
    result,
    venue: textValue(competition?.venue?.fullName || competition?.venue?.displayName),
    seasonYear: sportsYear(event?.season?.year),
  };
};

export const makeTeamLeaders = (stats: Array<{ category: string; label: string; value: string; rank?: string }>) =>
  stats
    .filter((stat) => /per game|percentage|rating|goals|points|yards|runs|rebounds|assists|wins/i.test(stat.label) && Boolean(sportsScalar(stat.value)))
    .slice(0, 8)
    .map((stat) => ({
      label: stat.label,
      value: stat.value,
      athlete: stat.rank ? `League rank ${stat.rank}` : undefined,
    }));

/** The directory is a separate provider resource. A standings read is neither
 * a required directory dependency nor a source of team identity by abbreviation. */
export async function readSportsTeams(league:SportsLeagueConfig):Promise<{teams:SportsTeamProfile[];checks:SportsCheck[]}>{
  const endpoint=sanitizeEndpoint(league.endpoint);
  if(league.id==='HOME')return {teams:[],checks:[]};
  if(!endpoint)throw sportsFailure('Choose a supported league.',400);
  try{
    const result=await withCache(`espn:teams:${endpoint}`,TEAM_TTL,async()=>{
      const requestedAt=new Date().toISOString();
      const data=await fetchJson<any>(`${ESPN_SITE_BASE}/${endpoint}/teams`,8_000);
      const raw=data?.sports?.[0]?.leagues?.[0]?.teams??data?.teams;
      if(!Array.isArray(raw))throw sportsFailure('The provider did not supply a team directory.');
      const items=new Map<string,SportsTeamProfile>();
      for(const entry of raw){
        const team=normalizeTeamProfile(entry?.team||entry,league);
        if(!team.id||!team.name||items.has(team.id))continue;
        items.set(team.id,team);
      }
      const teams=[...items.values()].sort((a,b)=>a.name.localeCompare(b.name)).slice(0,512);
      return {teams,checks:[providerCheck(league,'teams','current',requestedAt,TEAM_TTL,teams.length,Math.max(0,raw.length-teams.length))]};
    });
    checkSportsRead();rememberChecks(result.checks);return result;
  }catch(error){checkSportsRead();rememberChecks([providerIssue(league,'teams','current',error)]);throw error;}
}
export const getSportsTeams=async(league:SportsLeagueConfig):Promise<SportsTeamProfile[]> => (await readSportsTeams(league)).teams;

export type SportsAvailabilityItem = {
  kind: "injury" | "move";
  id: string;
  /** As the provider dates it: injuries to the minute, roster moves to the day. */
  date: string;
  teamId?: string;
  teamName: string;
  teamLogo?: string;
  athleteId?: string;
  athleteName?: string;
  position?: string;
  /** Injuries: the listed status (Out, Questionable, Injured Reserve, Active ...). */
  status?: string;
  text: string;
};
export type SportsLeagueMoves = { injuries: SportsAvailabilityItem[]; moves: SportsAvailabilityItem[]; generatedAt: string; errors: string[] };

const MOVES_TTL = 20 * 60_000;
const athleteIdFrom = (athlete: any) => {
  const href = [athlete?.headshot?.href, ...(athlete?.links || []).map((link: any) => link?.href)].find((value) => /\/(?:id\/|players\/full\/)(\d{1,12})/.test(String(value || "")));
  return href ? /\/(?:id\/|players\/full\/)(\d{1,12})/.exec(String(href))![1] : undefined;
};
const logoOf = (team: any) => teamLogo(team);

/** The league's latest injury updates and roster moves, as the provider lists them (owner, 28 Nov 2026: Headlines
 * "injuries and roster moves strip"). The injury list is large (NFL about 8.7 MB, every listed player), so it is read
 * at most every 20 minutes and only the newest updates are kept; a league the provider has no list for answers empty
 * with the reason. */
export const getSportsLeagueMoves = async (league: SportsLeagueConfig, limit = 12): Promise<SportsLeagueMoves> => {
  const endpoint = sanitizeEndpoint(league.endpoint);
  if (!endpoint || league.id === "HOME") return { injuries: [], moves: [], generatedAt: new Date().toISOString(), errors: ["Choose a league to see its injuries and roster moves."] };
  return withCache(`espn:moves:${endpoint}:${limit}`, MOVES_TTL, async () => {
    const [injuryData, moveData] = await Promise.allSettled([
      fetchJson<any>(`${ESPN_SITE_BASE}/${endpoint}/injuries`, 15_000),
      fetchJson<any>(`${ESPN_SITE_BASE}/${endpoint}/transactions`, 8_000),
    ]);
    const errors: string[] = [];
    const injuries: SportsAvailabilityItem[] = injuryData.status === "fulfilled"
      ? (injuryData.value?.injuries || []).flatMap((team: any) => (team?.injuries || []).map((entry: any): SportsAvailabilityItem => ({
          kind: "injury", id: String(entry?.id || makeStableId(team?.id, entry?.athlete?.displayName, entry?.date)), date: String(entry?.date || ""),
          teamId: entry?.athlete?.team?.id ? String(entry.athlete.team.id) : team?.id ? String(team.id) : undefined,
          teamName: String(entry?.athlete?.team?.displayName || team?.displayName || ""), teamLogo: logoOf(entry?.athlete?.team) || undefined,
          athleteId: athleteIdFrom(entry?.athlete), athleteName: String(entry?.athlete?.displayName || "") || undefined,
          position: String(entry?.athlete?.position?.abbreviation || "") || undefined, status: String(entry?.status || entry?.type?.description || "") || undefined,
          text: String(entry?.shortComment || entry?.longComment || "").replace(/\s+/g, " ").trim().slice(0, 400),
        })))
      : [];
    if (injuryData.status === "rejected") errors.push("The provider's injury list did not answer.");
    const moves: SportsAvailabilityItem[] = moveData.status === "fulfilled"
      ? (moveData.value?.transactions || []).map((entry: any, index: number): SportsAvailabilityItem => ({
          kind: "move", id: makeStableId(entry?.team?.id, entry?.date, String(index), String(entry?.description || "").slice(0, 40)), date: String(entry?.date || ""),
          teamId: entry?.team?.id ? String(entry.team.id) : undefined, teamName: String(entry?.team?.displayName || ""), teamLogo: logoOf(entry?.team) || undefined,
          text: String(entry?.description || "").replace(/\s+/g, " ").trim().slice(0, 400),
        }))
      : [];
    if (moveData.status === "rejected") errors.push("The provider's roster moves did not answer.");
    const newest = (items: SportsAvailabilityItem[]) => items.filter((item) => item.text && item.teamName).sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
    return { injuries: newest(injuries.filter((item) => reportsInjury(item.status))), moves: newest(moves), generatedAt: new Date().toISOString(), errors };
  });
};

// Each section has its own receipt. A schedule selector never selects a roster or career statistics.
type Section<T> = { value: T; checkedAt: string };
function section<T>(key: string, ttl: number, url: string, normalize: (body: any) => T): Promise<Section<T>> {
  return withCache(key, ttl, async () => {
    const value = normalize(await fetchJson<any>(url, 8_000));
    return { value, checkedAt: new Date().toISOString() };
  });
}

function checkedSeason(body: any) {
  return sportsYear(body?.season?.year) ?? sportsYear(body?.seasonYear);
}

function checkedAthleteStats(body: any, athleteId: string) {
  const id = sportsScalar(body?.athlete?.id) || sportsScalar(body?.athleteId);
  const categories = body?.splits?.categories ?? body?.categories;
  if ((id && id !== athleteId) || !Array.isArray(categories)) throw new Error('Athlete statistics did not match.');
  const year = checkedSeason(body);
  const scope = sportsScalar(body?.splits?.name ?? body?.scope);
  return { rows: normalizeStatCategories(categories), scope: year ? String(year) : /^career$/i.test(scope) ? 'career' : 'unspecified' };
}

export const getSportsAthleteDetails = async (league: SportsLeagueConfig, athleteId: string): Promise<SportsAthleteProfile | null> => {
  const { sport, league: leagueSlug, endpoint } = endpointParts(league.endpoint);
  if (!sport || !leagueSlug || !/^\d{1,20}$/.test(athleteId)) return null;
  const key = `espn:athlete:${endpoint}:${athleteId}`;
  const url = `${ESPN_CORE_PUBLIC_BASE}/${sport}/leagues/${leagueSlug}/athletes/${athleteId}`;
  const [profile, statistics] = await Promise.all([
    section(key, ATHLETE_TTL, url + '?lang=en&region=us', body => {
      if (sportsScalar(body?.id) !== athleteId || !validAthlete(body)) throw new Error('Athlete identity did not match.');
      const teamId = sportsScalar(body.team?.id);
      const teamName = sportsScalar(body.team?.displayName ?? body.team?.name);
      return { ...normalizeAthleteProfile(body), listedTeam: teamId && teamName ? { id: teamId, name: teamName } : undefined };
    }).catch(() => null),
    section(key + ':statistics', ATHLETE_TTL, url + '/statistics?lang=en&region=us', body => checkedAthleteStats(body, athleteId)).catch(() => null),
  ]);
  if (!profile && !statistics) return null;
  const stats = statistics?.value.rows;
  return {
    ...(profile?.value ?? { id: athleteId, name: '' }), stats, quickStats: stats?.slice(0, 5),
    statsScope: statistics?.value.scope,
    availability: { profile: Boolean(profile), statistics: Boolean(statistics) },
    checkedAt: { profile: profile?.checkedAt, statistics: statistics?.checkedAt },
  };
};

export function teamSeasonSchedule(body: any, teamId: string, requested?: number, now = Date.now()) {
  if (!Array.isArray(body?.events)) throw new Error('No schedule supplied.');
  const fixtures = new Map<string, NonNullable<ReturnType<typeof normalizeTeamScheduleEvent>>>();
  const conflicts = new Set<string>();
  let invalid = 0;
  for (const row of body.events) {
    const game = normalizeTeamScheduleEvent(row, teamId);
    if (!game) { invalid++; continue; }
    if (conflicts.has(game.id)) continue;
    const previous = fixtures.get(game.id);
    if (!previous) fixtures.set(game.id, game);
    else if (JSON.stringify(previous) !== JSON.stringify(game)) {
      fixtures.delete(game.id);
      conflicts.add(game.id);
    }
  }
  const rows = Array.from(fixtures.values());
  const years = new Set(rows.map(row => row.seasonYear).filter(Boolean));
  const seasonYear = checkedSeason(body) ?? (years.size === 1 ? years.values().next().value : undefined);
  const errors: string[] = [];
  if (conflicts.size) errors.push('schedule:conflicting-duplicates');
  if (requested && requested !== seasonYear) errors.push(seasonYear ? 'schedule:season-mismatch' : 'schedule:season-unknown');
  const mixed=years.size>1||Boolean(seasonYear&&[...years].some(year=>year!==seasonYear));
  if(mixed)errors.push('schedule:mixed-seasons');
  const candidates=rows.filter(game=>(!requested||seasonYear===requested)&&(!mixed||!!seasonYear&&game.seasonYear===seasonYear)&&
    (!game.seasonYear||!seasonYear||game.seasonYear===seasonYear));
  const time = (row: typeof rows[number]) => sportsInstant(row.date) ?? Number.POSITIVE_INFINITY;
  // A long season should retain both the next fixture and the latest result.
  candidates.sort((a, b) => time(a) - time(b));
  const limit = 220;
  const pivot = candidates.findIndex(row => time(row) >= now);
  const start = Math.max(0, Math.min(candidates.length - limit, (pivot < 0 ? candidates.length : pivot) - limit / 2));
  const schedule = candidates.slice(start, start + limit);
  const scheduleOmitted = rows.length + conflicts.size + invalid - schedule.length;
  if (scheduleOmitted) errors.push('schedule:partial');
  return { schedule, seasonYear, scheduleOmitted, errors };
}

export const getSportsTeamDetails = async (league: SportsLeagueConfig, teamId: string, season?: number,scheduleOnly=false): Promise<SportsTeamDetail | null> => {
  const endpoint = sanitizeEndpoint(league.endpoint);
  if (!endpoint || !/^\d{1,20}$/.test(teamId) || league.id === "HOME" ||
      (season !== undefined && sportsYear(season) === undefined)) return null;
  const key = `espn:team:${endpoint}:${teamId}:`;
  const root = `${ESPN_SITE_BASE}/${endpoint}/teams/${teamId}`;
  const check = (body: any) => {
    const actual = sportsScalar(body?.team?.id ?? body?.teamId);
    if (!body || (actual && actual !== teamId)) throw new Error('Team did not match.');
    const team = body.team;
    return actual === teamId && sportsScalar(team?.displayName ?? team?.name ?? team?.shortDisplayName)
      ? normalizeTeamProfile(team, league) : undefined;
  };
  const profileRead=()=>section(key+'profile',TEAM_TTL,root,body=>{
    const team=check(body);if(!team)throw Error('No team profile.');return team;
  }).catch(()=>null);
  const scheduleRead=()=>withCache(key+'schedule:'+(season??'current'),SCOREBOARD_TTL,async()=>{
    const url=root+'/schedule'+(season?'?season='+season:'');
    const text=await fetchText(url,8_000);
    const checkedAt=new Date().toISOString();
    const body=JSON.parse(text);
    const value={team:check(body),...teamSeasonSchedule(body,teamId,season)};
    checkSportsRead();
    const evidence=await captureSchedule(url,text);
    checkSportsRead();
    return {value,checkedAt,evidence};
  }).catch(()=>null);
  const scheduleQualified=(games:Awaited<ReturnType<typeof scheduleRead>>)=>Boolean(games&&(!season||games.value.seasonYear===season)&&
    !(games.value.errors.includes('schedule:mixed-seasons')&&!games.value.seasonYear));
  if(scheduleOnly){
    const games=await scheduleRead();checkSportsRead();
    if(!games)return null;
    const team=games.value.team||(await profileRead())?.value;checkSportsRead();
    if(!team)return null;
    return {team,stats:[],roster:[],leaders:[],schedule:games.value.schedule,seasonYear:games.value.seasonYear,requestedSeason:season,
      [scheduleEvidence]:games.evidence,scheduleOmitted:games.value.scheduleOmitted,checkedAt:{schedule:scheduleQualified(games)?games.checkedAt:undefined},
      diagnostics:{generatedAt:games.checkedAt,errors:games.value.errors}};
  }
  const [profile, players, statistics, games] = await Promise.all([
    profileRead(),
    section(key + 'roster', TEAM_TTL, root + '/roster', body => {
      if (!Array.isArray(body?.athletes)) throw new Error('No roster supplied.');
      return { team: check(body), roster: rosterGroupsFromPayload(body) };
    }).catch(() => null),
    section(key + 'statistics', TEAM_TTL, root + '/statistics', body => {
      const categories = body?.results?.stats?.categories ?? body?.stats?.categories;
      if (!Array.isArray(categories)) throw new Error('No statistics supplied.');
      return { team: check(body), stats: normalizeStatCategories(categories) };
    }).catch(() => null),
    scheduleRead(),
  ]);
  const team = profile?.value ?? players?.value.team ?? statistics?.value.team ?? games?.value.team;
  if (!team) return null;
  checkSportsRead();
  const checkedAt={profile:profile?.checkedAt,roster:players?.checkedAt,statistics:statistics?.checkedAt,schedule:scheduleQualified(games)?games?.checkedAt:undefined};
  const errors = Object.entries(checkedAt).filter(([, at]) => !at).map(([kind]) => kind + ':unavailable');
  errors.push(...(games?.value.errors ?? []));
  const stats = statistics?.value.stats ?? [];
  return {
    team, roster: players?.value.roster ?? [], stats, leaders: makeTeamLeaders(stats),
    schedule: games?.value.schedule ?? [], seasonYear: games?.value.seasonYear, requestedSeason: season,
    [scheduleEvidence]:games?.evidence, scheduleOmitted: games?.value.scheduleOmitted, checkedAt,
    diagnostics: { generatedAt: Object.values(checkedAt).filter(Boolean).sort().at(-1)!, errors },
  };
};

const normalizeCompetitor = (competitor: any) => ({
  id: String(competitor?.team?.id || competitor?.id || ""),
  name: competitor?.team?.displayName || competitor?.team?.name || competitor?.athlete?.displayName || "TBD",
  score: scoreValue(competitor?.score),
  badge: teamLogo(competitor?.team),
  record: sportsScalar(competitor?.records?.[0]?.summary) || sportsScalar(competitor?.record),
});

const RACE_SESSIONS: Record<string, string> = { FP1: "Practice 1", FP2: "Practice 2", FP3: "Practice 3", SQ: "Sprint qualifying", SS: "Sprint", Sprint: "Sprint", Qual: "Qualifying", Race: "Race" };
const seasonPhase = (event: any) => Number(event?.season?.type) === 1 ? "Preseason" : Number(event?.season?.type) === 3 ? "Postseason" : undefined;
const normalizeRaceEvent = (event: any, league: SportsLeagueConfig): SportsMatch => {
  const sessions: any[] = Array.isArray(event?.competitions) ? event.competitions : [];
  // The session to show: the one under way, else the last one finished, else the first still to come.
  const firstCompetition = sessions.find((item) => item?.status?.type?.state === "in") || [...sessions].reverse().find((item) => item?.status?.type?.state === "post") || sessions[0];
  const status = firstCompetition?.status || event?.status;
  const sessionName = (item: any) => RACE_SESSIONS[String(item?.type?.abbreviation || "")] || textValue(item?.type?.text || item?.type?.abbreviation, "Session");
  const circuit = event?.circuit || {};
  const venue = textValue(circuit.fullName) || firstCompetition?.venue?.fullName || firstCompetition?.venue?.displayName || "Circuit not listed";
  const race = {
    name: textValue(event?.name || event?.shortName, "Race"), circuit: venue,
    place: [textValue(circuit?.address?.city), textValue(circuit?.address?.country)].filter(Boolean).join(", "),
    session: sessionName(firstCompetition),
    sessions: sessions.map((item) => ({ name: sessionName(item), time: textValue(item?.date), status: textValue(item?.status?.type?.shortDetail || item?.status?.type?.description) })).slice(0, 8),
    order: status?.type?.state === "pre" ? [] : (Array.isArray(firstCompetition?.competitors) ? firstCompetition.competitors : []).filter((item: any) => Number.isSafeInteger(Number(item?.order)) && Number(item.order)>0).sort((a: any, b: any) => Number(a.order) - Number(b.order)).slice(0, 24)
      .map((item: any) => ({ position: Number(item.order), name: textValue(item?.athlete?.displayName || item?.team?.displayName, "Entrant"), ...(textValue(item?.team?.displayName || item?.vehicle?.manufacturer) ? { team: textValue(item?.team?.displayName || item?.vehicle?.manufacturer) } : {}) })),
  };

  return {
    id: sportsScalar(event?.id) || sportsScalar(firstCompetition?.id),
    name: event?.shortName || event?.name || "Race Event",
    status: normalizeStatus(status),
    statusDetail: status?.type?.shortDetail || status?.type?.detail || "",
    ...(sportsInstant(firstCompetition?.date || event?.date) !== undefined ? { startTime: firstCompetition?.date || event.date } : {}),
    ...(typeof firstCompetition?.timeValid === 'boolean' ? { timeSet: firstCompetition.timeValid } : {}),
    race,
    venue,
    home: {
      id: `${leagueToken(league)}-series`,
      name: league.label,
      score: "",
      badge: "",
      record: event?.season?.year ? String(event.season.year) : "",
    },
    away: {
      id: `${leagueToken(league)}-event`,
      name: event?.shortName || event?.name || "Grand Prix",
      score: "",
      badge: "",
      record: firstCompetition?.broadcast || "",
    },
    league: leagueToken(league),
  };
};

export const normalizeEvent = (event: any, league: SportsLeagueConfig): SportsMatch | null => {
  const competition = event?.competitions?.[0];
  const id = sportsScalar(event?.id) || sportsScalar(competition?.id);
  if (!competition || !id || id.length > 64 || !/^[\w.-]+$/.test(id)) return null;
  if (/^racing\//i.test(league.endpoint || "")) return normalizeRaceEvent(event, league);
  const competitors = competition.competitors;
  if (!Array.isArray(competitors) || competitors.length !== 2) return null;
  const home = competitors.find((side: any) => side?.homeAway === "home");
  const away = competitors.find((side: any) => side?.homeAway === "away");
  const homeId = sportsScalar(home?.team?.id ?? home?.id);
  const awayId = sportsScalar(away?.team?.id ?? away?.id);
  if (!homeId || !awayId || homeId === awayId || home === away) return null;

  const status = competition.status || event.status;
  return {
    id,
    name: event.shortName || event.name || "Match",
    status: normalizeStatus(status),
    statusDetail: status?.type?.shortDetail || status?.type?.detail || "",
    ...(sportsInstant(event.date ?? competition.date) !== undefined ? { startTime: event.date ?? competition.date } : {}),
    ...(typeof status?.displayClock === 'string' ? {clock:status.displayClock} : {}),
    ...(Number.isSafeInteger(status?.period) ? {period:status.period} : {}),
    ...(seasonPhase(event) ? { phase: seasonPhase(event) } : {}),
    ...(/^TBD$/i.test(String(status?.type?.shortDetail || "")) ? { timeSet: false } : typeof competition.timeValid === 'boolean' ? { timeSet: competition.timeValid } : {}),
    venue: sportsScalar(competition.venue?.fullName) || sportsScalar(competition.venue?.displayName),
    home: { ...normalizeCompetitor(home), id: homeId },
    away: { ...normalizeCompetitor(away), id: awayId },
    league: leagueToken(league),
  };
};

type ScoreboardRead = { matches: SportsMatch[]; checks: SportsCheck[] };

export function providerCheck(league: SportsLeagueConfig, resource: SportsCheck['resource'], scope: string, requestedAt: string,
  ttl: number, count: number, omitted = 0, provider = 'ESPN',checkedAt?:string): SportsCheck {
  const now = checkedAt?Date.parse(checkedAt):Date.now();
  return {
    league: leagueToken(league), endpoint: league.endpoint, scope, provider, resource, count, omitted, requestedAt,
    state: omitted ? 'partial' : count ? 'ok' : 'empty',
    checkedAt: new Date(now).toISOString(), expiresAt: new Date(now + ttl).toISOString(),
  };
}

function providerIssue(league: SportsLeagueConfig, resource: SportsCheck['resource'], scope: string, error: unknown, provider = 'ESPN'): SportsCheck {
  const reason = error as { status?: number; retryAt?: number };
  return {
    league: leagueToken(league), endpoint: league.endpoint, resource, scope, provider, state: 'unavailable', count: 0,
    issue: reason?.status === 429 ? 'Provider paused requests' : reason?.status === 403 ? 'Access refused'
      : reason?.status === 504 ? 'Timed out' : 'Source unavailable',
    retryAt: reason?.retryAt,
  };
}

function homeGames(boards: SportsMatch[][]) {
  // Home shows a sample across competitions. Within each league put live and nearest games first.
  const now = Date.now();
  const distance = (match: SportsMatch) => Math.abs((sportsInstant(match.startTime) ?? Infinity) - now);
  const result: SportsMatch[] = [];
  const leagues = boards.map(rows => [...rows].sort((a, b) =>
    Number(b.status === 'LIVE') - Number(a.status === 'LIVE') || distance(a) - distance(b)));
  for (let index = 0; result.length < 18; index++) {
    const row = leagues.flatMap(games => games[index] ? [games[index]] : []);
    if (!row.length) break;
    result.push(...row.slice(0, 18 - result.length));
  }
  return result;
}

export async function readSportsScoreboard(league: SportsLeagueConfig, day?: string): Promise<ScoreboardRead> {
  if (day !== undefined && !calendarDay(day)) throw sportsFailure('Invalid calendar day.', 400);
  const scope = day ?? 'current';
  if (league.id === 'HOME') {
    const boards = await Promise.all(HOME_LEAGUES.map(async id => {
      const selected = SPORTS_LEAGUES[id];
      try { return await readSportsScoreboard(selected, day); }
      catch (error) { checkSportsRead();return { matches: [], checks: [providerIssue(selected, 'scoreboard', scope, error)] }; }
    }));
    checkSportsRead();return { matches: homeGames(boards.map(result => result.matches)), checks: boards.flatMap(result => result.checks) };
  }
  const endpoint = sanitizeEndpoint(league.endpoint);
  if (!endpoint) throw sportsFailure('Choose a supported league.', 400);
  const dates = day?.replace(/-/g, '');
  try{const result=await withCache(`espn:scoreboard:${endpoint}:${scope}`, SCOREBOARD_TTL, async () => {
    const requestedAt = new Date().toISOString();
    const data = await fetchJson<any>(`${ESPN_SITE_BASE}/${endpoint}/scoreboard${dates ? `?dates=${dates}` : ""}`);
    if (!Array.isArray(data?.events)) throw sportsFailure('The provider did not supply a scoreboard.');
    const matches = new Map<string, SportsMatch>();
    const conflicts = new Set<string>();
    for (const event of data.events) {
      const match = normalizeEvent(event, league);
      if (!match || conflicts.has(match.id)) continue;
      const previous = matches.get(match.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(match)) {
        matches.delete(match.id);
        conflicts.add(match.id);
      } else matches.set(match.id, match);
    }
    const observation = providerCheck(league, 'scoreboard', scope, requestedAt, SCOREBOARD_TTL, matches.size, data.events.length - matches.size);
    return { matches: Array.from(matches.values(), match => ({ ...match, observation })), checks: [observation] };
  });
  checkSportsRead();rememberChecks(result.checks);return result;
  }catch(error){checkSportsRead();rememberChecks([providerIssue(league,'scoreboard',scope,error)]);throw error;}
}

export const getSportsScoreboard = async (league: SportsLeagueConfig, day?: string): Promise<SportsMatch[]> =>
  (await readSportsScoreboard(league, day)).matches;

const statValue = (stats: any[] = [], names: string[]) => {
  const normalizedNames = names.map((name) => name.toLowerCase());
  return stats.find((stat) => {
    const candidates = [stat?.name, stat?.type, stat?.abbreviation, stat?.shortDisplayName, stat?.displayName]
      .filter(Boolean)
      .map((value) => String(value).toLowerCase());
    return candidates.some((candidate) => normalizedNames.includes(candidate));
  });
};

const standingsEntriesFromNode = (node: any, groupName = "League Table"): Array<{ entry: any; groupName: string }> => {
  if (!node || typeof node !== "object") return [];
  const entries: Array<{ entry: any; groupName: string }> = [];
  const localGroup = node.name || node.displayName || node.abbreviation || groupName;

  if (Array.isArray(node.entries)) {
    entries.push(...node.entries.map((entry: any) => ({ entry, groupName: localGroup })));
  }

  if (Array.isArray(node.standings?.entries)) {
    entries.push(...node.standings.entries.map((entry: any) => ({ entry, groupName: localGroup })));
  }

  if (Array.isArray(node.children)) {
    entries.push(...node.children.flatMap((child: any) => standingsEntriesFromNode(child, localGroup)));
  }

  return entries;
};

/** Each kind of league's usual columns. Only those the provider fills are shown. Its `points` is a real total in
 * football and hockey; in basketball, baseball and American football it is a games-behind figure and is not shown. */
const STANDING_COLUMNS: Array<[RegExp, Array<[string, string, string]>]> = [
  [/^soccer\//, [["gamesPlayed", "GP", "Games played"], ["wins", "W", "Wins"], ["ties", "D", "Draws"], ["losses", "L", "Losses"], ["pointsFor", "GF", "Goals for"], ["pointsAgainst", "GA", "Goals against"], ["pointDifferential", "GD", "Goal difference"], ["points", "Pts", "Points"]]],
  [/^hockey\//, [["gamesPlayed", "GP", "Games played"], ["wins", "W", "Wins"], ["losses", "L", "Losses"], ["otLosses", "OTL", "Overtime losses"], ["points", "Pts", "Points"], ["pointsFor", "GF", "Goals for"], ["pointsAgainst", "GA", "Goals against"], ["pointDifferential", "Diff", "Goal difference"], ["Last Ten Games", "L10", "Last ten games"], ["streak", "Strk", "Current streak"]]],
  [/^basketball\//, [["wins", "W", "Wins"], ["losses", "L", "Losses"], ["winPercent", "Pct", "Win percentage"], ["gamesBehind", "GB", "Games behind the leader"], ["avgPointsFor", "PPG", "Points per game"], ["avgPointsAgainst", "Opp", "Opponent points per game"], ["pointDifferential", "Diff", "Point difference"], ["Last Ten Games", "L10", "Last ten games"], ["streak", "Strk", "Current streak"]]],
  [/^baseball\//, [["wins", "W", "Wins"], ["losses", "L", "Losses"], ["winPercent", "Pct", "Win percentage"], ["gamesBehind", "GB", "Games behind the leader"], ["pointsFor", "RS", "Runs scored"], ["pointsAgainst", "RA", "Runs against"], ["pointDifferential", "Diff", "Run difference"], ["Last Ten Games", "L10", "Last ten games"], ["streak", "Strk", "Current streak"]]],
  [/^football\//, [["wins", "W", "Wins"], ["losses", "L", "Losses"], ["ties", "T", "Ties"], ["winPercent", "Pct", "Win percentage"], ["pointsFor", "PF", "Points for"], ["pointsAgainst", "PA", "Points against"], ["pointDifferential", "Diff", "Point difference"], ["divisionRecord", "Div", "Division record"], ["vs. Conf.", "Conf", "Conference record"], ["streak", "Strk", "Current streak"]]],
  [/^racing\//, [["championshipPts", "Pts", "Championship points"], ["points", "Pts", "Championship points"]]],
];
const standingColumns = (stats: any[], endpoint: string) => {
  const wanted = STANDING_COLUMNS.find(([pattern]) => pattern.test(endpoint))?.[1] || [];
  const seen = new Set<string>();
  return wanted.flatMap(([key, label, title]) => {
    const stat = stats.find((item) => item?.name === key), value = String(stat?.displayValue ?? "").replace(/,\s*\d+\s*PTS$/i, "").trim();
    if (!stat || !value || seen.has(label)) return [];
    seen.add(label);
    return [{ key, label, title, value }];
  });
};
export const normalizeStanding = (entry: any, groupName: string, fallbackRank: number, endpoint = ""): SportsStanding | null => {
  const subject = entry?.team || entry?.athlete;
  if (!subject) return null;

  const stats = Array.isArray(entry?.stats) ? entry.stats : [];
  const rank =
    Number(statValue(stats, ["rank", "playoffSeed", "seed"])?.value) ||
    Number(entry?.rank) ||
    fallbackRank;
  const record =
    statValue(stats, ["overall", "record", "total"])?.displayValue ||
    statValue(stats, ["wins"])?.displayValue ||
    entry?.record ||
    "";
  const pct = Number(statValue(stats, ["winPercent", "percentage"])?.value);
  const points = /^(soccer|hockey|racing)\//.test(endpoint) ? statValue(stats, ["points", "championshipPts", "pointTotal", "pts", "p"])?.displayValue : undefined;
  const columns = standingColumns(stats, endpoint);
  const clinch = statValue(stats, ["clincher", "clinched"])?.displayValue;

  return {
    id: String(subject.id || makeStableId(subject.displayName || subject.name, groupName)),
    rank,
    team: {
      name: subject.displayName || subject.fullName || subject.name || "Unknown",
      abbreviation: subject.abbreviation || subject.shortName || "",
      logo: teamLogo(subject),
    },
    record: String(record).replace(/,\s*\d+\s*PTS$/i, ""),
    points,
    ...(columns.length ? { columns } : {}),
    group: groupName,
    pct: Number.isFinite(pct) ? pct : undefined,
    clinch,
  };
};

export async function readSportsStandings(league:SportsLeagueConfig):Promise<{standings:SportsStanding[];checks:SportsCheck[]}>{
  const endpoint=sanitizeEndpoint(league.endpoint);
  if(league.id==='HOME')return {standings:[],checks:[]};
  if(!endpoint)throw sportsFailure('Choose a supported league.',400);
  try{
    const result=await withCache(`espn:standings:${endpoint}`,STANDINGS_TTL,async()=>{
      const requestedAt=new Date().toISOString();
      const data=await fetchJson<any>(`${ESPN_CORE_BASE}/${endpoint}/standings`,8_000);
      if(!data||typeof data!=='object'||!Array.isArray(data.entries)&&!Array.isArray(data.standings?.entries)&&!Array.isArray(data.children))throw sportsFailure('The provider did not supply standings.');
      const raw=standingsEntriesFromNode(data),seen=new Set<string>();
      const standings=raw.map(({entry,groupName},index)=>normalizeStanding(entry,groupName,index+1,endpoint))
        .filter((row):row is SportsStanding=>Boolean(row)).filter(row=>{const key=JSON.stringify([row.group,row.id]);if(seen.has(key))return false;seen.add(key);return true;})
        .sort((a,b)=>String(a.group||'').localeCompare(String(b.group||''))||a.rank-b.rank).slice(0,1024);
      return {standings,checks:[providerCheck(league,'standings','current',requestedAt,STANDINGS_TTL,standings.length,Math.max(0,raw.length-standings.length))]};
    });
    checkSportsRead();rememberChecks(result.checks);return result;
  }catch(error){checkSportsRead();rememberChecks([providerIssue(league,'standings','current',error)]);throw error;}
}
export const getSportsStandings=async(league:SportsLeagueConfig):Promise<SportsStanding[]> => (await readSportsStandings(league)).standings;

const clampProbability = (value: number) => Math.max(1, Math.min(99, Math.round(value)));

const parseRecordPct = (record?: string) => {
  const match = String(record || "").match(/(\d+)\s*[-–]\s*(\d+)/);
  if (!match) return null;
  const wins = Number(match[1]);
  const losses = Number(match[2]);
  if (!Number.isFinite(wins) || !Number.isFinite(losses) || wins + losses === 0) return null;
  return wins / (wins + losses);
};

const americanOddsToProbability = (moneyLine: unknown) => {
  const value = Number(moneyLine);
  if (!Number.isFinite(value) || value === 0) return null;
  return value < 0 ? Math.abs(value) / (Math.abs(value) + 100) : 100 / (value + 100);
};

const inferProbabilityFromMarket = (pickcenter: any[] = [], homeTeamId?: string): SportsMatchProbability | null => {
  const market = pickcenter.find((entry) => entry?.homeTeamOdds || entry?.awayTeamOdds);
  if (!market) return null;

  let homeOdds = market.homeTeamOdds;
  let awayOdds = market.awayTeamOdds;
  if (homeTeamId && String(homeOdds?.teamId) !== String(homeTeamId) && String(awayOdds?.teamId) === String(homeTeamId)) {
    [homeOdds, awayOdds] = [awayOdds, homeOdds];
  }

  const homeRaw = americanOddsToProbability(homeOdds?.moneyLine);
  const awayRaw = americanOddsToProbability(awayOdds?.moneyLine);
  if (homeRaw === null || awayRaw === null) return null;
  const total = homeRaw + awayRaw;
  if (!total) return null;

  const home = clampProbability((homeRaw / total) * 100);
  return {
    home,
    away: 100 - home,
    source: "market-odds",
    detail: `${market.provider?.name || "Market"} moneyline ${homeOdds?.moneyLine ?? "n/a"} / ${awayOdds?.moneyLine ?? "n/a"}`,
  };
};

const inferProbabilityFromRecords = (match?: SportsMatch | null): SportsMatchProbability => {
  const homePct = parseRecordPct(match?.home.record);
  const awayPct = parseRecordPct(match?.away.record);
  if (homePct !== null && awayPct !== null) {
    const home = clampProbability(50 + (homePct - awayPct) * 38 + 3);
    return {
      home,
      away: 100 - home,
      source: "record-model",
      detail: `Record model: ${match?.home.record || "n/a"} home, ${match?.away.record || "n/a"} away, plus home-field adjustment.`,
    };
  }

  return {
    home: 50,
    away: 50,
    source: "baseline",
    detail: "No live win probability, market odds, or usable records were available.",
  };
};

const inferMatchProbability = (data: any, match?: SportsMatch | null): SportsMatchProbability => {
  const homeScore = Number(match?.home.score);
  const awayScore = Number(match?.away.score);
  if (match?.status === "FINAL" && Number.isFinite(homeScore) && Number.isFinite(awayScore) && homeScore !== awayScore) {
    const home = homeScore > awayScore ? 100 : 0;
    return {
      home,
      away: 100 - home,
      source: "score-final",
      detail: "Final score outcome.",
    };
  }

  const liveNode = Array.isArray(data?.winprobability) ? data.winprobability.at(-1) : null;
  const liveHome = Number(liveNode?.homeWinPercentage);
  if (Number.isFinite(liveHome)) {
    const home = clampProbability(liveHome * 100);
    const tie = Number(liveNode?.tiePercentage || 0);
    return {
      home,
      away: Math.max(0, 100 - home - Math.round(tie * 100)),
      tie: tie > 0 ? Math.round(tie * 100) : undefined,
      source: "live-win-probability",
      detail: "Latest ESPN live win probability sample.",
    };
  }

  const predictorHome = Number(data?.predictor?.homeTeam?.gameProjection);
  if (Number.isFinite(predictorHome)) {
    const home = clampProbability(predictorHome > 1 ? predictorHome : predictorHome * 100);
    return {
      home,
      away: 100 - home,
      source: "espn-predictor",
      detail: "ESPN predictor projection.",
    };
  }

  const homeTeamId = data?.header?.competitions?.[0]?.competitors?.find((competitor: any) => competitor.homeAway === "home")?.team?.id || match?.home.id;
  return inferProbabilityFromMarket(data?.pickcenter || data?.odds || [], homeTeamId) || inferProbabilityFromRecords(match);
};

type EntityIndexEntry = { id?: string; name: string; shortName?: string; logo?: string; headshot?: string };

const buildEntityIndexes = (data: any) => {
  const athletes = new Map<string, EntityIndexEntry>();
  const teams = new Map<string, EntityIndexEntry>();
  const seen = new WeakSet<object>();

  const rememberAthlete = (athlete: any) => {
    const id = String(athlete?.id || "").trim();
    const name = normalizeWhitespace(athlete?.displayName || athlete?.fullName || athlete?.name || athlete?.shortName);
    if (!id || !name) return;
    const existing = athletes.get(id);
    athletes.set(id, {
      id,
      name: existing?.name || name,
      shortName: existing?.shortName || textValue(athlete?.shortName),
      headshot: existing?.headshot || athlete?.headshot?.href || athlete?.headshot,
    });
  };

  const rememberTeam = (team: any) => {
    const id = String(team?.id || "").trim();
    const name = normalizeWhitespace(team?.displayName || team?.shortDisplayName || team?.name || team?.abbreviation);
    if (!id || !name) return;
    const existing = teams.get(id);
    teams.set(id, {
      id,
      name: existing?.name || name,
      shortName: existing?.shortName || textValue(team?.abbreviation || team?.shortDisplayName),
      logo: existing?.logo || teamLogo(team),
    });
  };

  const visit = (node: any, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 9 || seen.has(node)) return;
    seen.add(node);
    if (node.athlete) rememberAthlete(node.athlete);
    if (node.team) rememberTeam(node.team);
    rememberAthlete(node);
    rememberTeam(node);
    Object.values(node).forEach((value) => {
      if (value && typeof value === "object") visit(value, depth + 1);
    });
  };

  visit(data);
  return { athletes, teams };
};

const athleteFromParticipant = (
  participant: any,
  athletes: Map<string, EntityIndexEntry>,
  fallbackRole = "",
): SportsScoringEvent["primary"] => {
  const athlete = participant?.athlete || participant;
  const id = String(athlete?.id || "").trim();
  const indexed = id ? athletes.get(id) : undefined;
  const name = normalizeWhitespace(athlete?.displayName || athlete?.fullName || athlete?.name || athlete?.shortName || indexed?.name);
  if (!name) return undefined;
  const role = textValue(participant?.type || fallbackRole);
  const ytdGoals = textValue(participant?.ytdGoals);
  const ytdAssists = textValue(participant?.ytdAssists);
  return {
    id: id || indexed?.id,
    name: normalizeWhitespace(indexed?.name || name),
    role,
    headshot: athlete?.headshot?.href || indexed?.headshot,
    stat: ytdGoals ? `${ytdGoals} season goals` : ytdAssists ? `${ytdAssists} season assists` : undefined,
  };
};

const parseFootballScoringActors = (text: string) => {
  const passer = text.match(/\bfrom\s+(.+?)(?:\s*\(|$)/i)?.[1]?.trim();
  const scorer =
    text.match(/^(.+?)\s+\d+\s+Yd\b/i)?.[1]?.trim() ||
    text.match(/^(.+?)\s+(?:field goal|extra point|kick|interception|fumble|punt|kickoff)/i)?.[1]?.trim() ||
    text.split("(")[0]?.replace(/\d+\s+Yd.*$/i, "").trim();
  return {
    scorer: scorer && scorer.length > 1 ? scorer : "",
    passer: passer && passer.length > 1 ? passer : "",
  };
};

const scoringEventTypeLabel = (endpoint: string, play: any) => {
  if (endpoint.startsWith("soccer/")) return play?.penaltyKick ? "Penalty Goal" : play?.ownGoal ? "Own Goal" : "Goal";
  if (endpoint.startsWith("basketball/")) return `${textValue(play?.scoreValue || play?.pointsAttempted, "0")} Point Play`;
  if (endpoint.startsWith("baseball/")) return textValue(play?.alternativeType?.text || play?.type?.text, "Run Scoring Play");
  if (endpoint.startsWith("hockey/")) return textValue(play?.type?.text, "Goal");
  if (endpoint.startsWith("football/")) return textValue(play?.scoringType?.displayName || play?.type?.text, "Scoring Play");
  return textValue(play?.type?.text || play?.scoringType?.displayName, "Scoring Play");
};

const normalizeScoringEvent = (
  play: any,
  endpoint: string,
  indexes: ReturnType<typeof buildEntityIndexes>,
  index: number,
): SportsScoringEvent | null => {
  if (!play) return null;
  const participants = Array.isArray(play?.participants) ? play.participants : [];
  const teamId = String(play?.team?.id || "").trim();
  const indexedTeam = teamId ? indexes.teams.get(teamId) : undefined;
  const teamName = normalizeWhitespace(play?.team?.displayName || play?.team?.name || indexedTeam?.name);
  const teamLogoValue = play?.team?.logo || indexedTeam?.logo || teamLogo(play?.team);
  const text = normalizeWhitespace(play?.text || play?.shortText);
  const homeScore = scoreValue(play?.homeScore), awayScore = scoreValue(play?.awayScore);
  const score = homeScore !== "" && awayScore !== "" ? `${awayScore}-${homeScore}` : "";
  const sport = endpoint.split("/")[0] || "sports";
  const period = textValue(play?.period?.displayValue || (play?.period?.number ? `P${play.period.number}` : ""));
  const clock = textValue(play?.clock?.displayValue || play?.time?.displayValue || play?.addedClock?.displayValue);
  const type = scoringEventTypeLabel(endpoint, play);
  let primary: SportsScoringEvent["primary"];
  let secondary: SportsScoringEvent["secondary"] = [];
  const metadata: Array<{ label: string; value: string }> = [];

  if (endpoint.startsWith("soccer/")) {
    primary = athleteFromParticipant(participants[0], indexes.athletes, play?.ownGoal ? "own goal" : "scorer");
    const assist = athleteFromParticipant(participants[1], indexes.athletes, "assist");
    if (assist && !play?.ownGoal) secondary.push(assist);
    if (play?.penaltyKick) metadata.push({ label: "Finish", value: "Penalty" });
    if (play?.ownGoal) metadata.push({ label: "Finish", value: "Own goal" });
  } else if (endpoint.startsWith("basketball/")) {
    primary = athleteFromParticipant(participants[0], indexes.athletes, "scorer");
    const assist = athleteFromParticipant(participants[1], indexes.athletes, "assist");
    if (assist) secondary.push(assist);
    if (play?.pointsAttempted || play?.scoreValue) metadata.push({ label: "Value", value: `${play.scoreValue || play.pointsAttempted} pts` });
  } else if (endpoint.startsWith("hockey/")) {
    primary =
      athleteFromParticipant(participants.find((participant: any) => participant?.type === "scorer"), indexes.athletes, "scorer") ||
      athleteFromParticipant(participants[0], indexes.athletes, "scorer");
    secondary = participants
      .filter((participant: any) => participant?.type === "assister")
      .map((participant: any) => athleteFromParticipant(participant, indexes.athletes, "assist"))
      .filter(Boolean) as NonNullable<SportsScoringEvent["secondary"]>;
    if (play?.strength?.text) metadata.push({ label: "Strength", value: play.strength.text });
  } else if (endpoint.startsWith("baseball/")) {
    primary =
      athleteFromParticipant(participants.find((participant: any) => participant?.type === "batter"), indexes.athletes, "batter") ||
      athleteFromParticipant(participants[0], indexes.athletes, "batter");
    const pitcher = athleteFromParticipant(participants.find((participant: any) => participant?.type === "pitcher"), indexes.athletes, "pitcher");
    if (pitcher) secondary.push(pitcher);
    if (play?.scoreValue) metadata.push({ label: "Runs", value: String(play.scoreValue) });
    if (play?.outs !== undefined) metadata.push({ label: "Outs", value: String(play.outs) });
  } else if (endpoint.startsWith("football/")) {
    primary = athleteFromParticipant(participants[0], indexes.athletes, "scorer");
    if (!primary && text) {
      const parsed = parseFootballScoringActors(text);
      if (parsed.scorer) primary = { name: parsed.scorer, role: /field goal/i.test(text) ? "kicker" : "scorer" };
      if (parsed.passer) secondary.push({ name: parsed.passer, role: "passer" });
    }
    if (play?.scoringType?.displayName) metadata.push({ label: "Scoring", value: play.scoringType.displayName });
  }

  secondary = secondary.filter((item, itemIndex, list) => item?.name && list.findIndex((candidate) => candidate.name === item.name) === itemIndex);
  const label = normalizeWhitespace(
    endpoint.startsWith("soccer/")
      ? `${primary?.name || "Unknown scorer"}${secondary.length ? ` assisted by ${secondary.map((item) => item.name).join(", ")}` : ""}`
      : text || `${primary?.name || teamName || "Team"} ${type}`
  );

  return {
    id: String(play?.id || `${sport}-score-${index}`),
    sport,
    type,
    label,
    teamId: teamId || indexedTeam?.id,
    teamName,
    teamLogo: teamLogoValue,
    period,
    clock,
    score,
    scoreValue: Number.isFinite(Number(play?.scoreValue)) ? Number(play.scoreValue) : undefined,
    text: normalizeWhitespace(text || label),
    primary,
    secondary,
    metadata,
  };
};

const getScoringSourcePlays = (data: any, endpoint: string) => {
  const soccerDetails = data?.header?.competitions?.[0]?.details;
  if (endpoint.startsWith("soccer/") && Array.isArray(soccerDetails)) {
    // Discipline and penalty attempts are not goals. Only accept a positive
    // scoring designation (or an explicitly identified own goal).
    return soccerDetails.filter((detail: any) => !detail?.redCard &&
      (detail?.scoringPlay === true || (detail?.ownGoal === true && detail?.scoringPlay !== false)));
  }
  if (Array.isArray(data?.scoringPlays)) return data.scoringPlays;
  if (Array.isArray(data?.plays)) return data.plays.filter((play: any) => play?.scoringPlay);
  return [];
};

export const normalizeScoringEvents = (data: any, endpoint: string) => {
  const indexes = buildEntityIndexes(data);
  const events = getScoringSourcePlays(data, endpoint)
    .map((play: any, index: number) => normalizeScoringEvent(play, endpoint, indexes, index))
    .filter(Boolean)
    .slice(-160);
  // Only the provider can supply a running score. The event list can be
  // incomplete, out of order or identify the defending team on an own goal.
  return events;
};

const getFallbackMatchDetails = async (league: SportsLeagueConfig, matchId: string, day?:string) => {
  const match = (await getSportsScoreboard(league,day)).find(candidate => candidate.id === matchId);
  if (!match) return null;
  const probabilityModel = inferProbabilityFromRecords(match);

  return {
    match, observation: match.observation,
    probability: probabilityModel.home,
    probabilityModel,
    stats: [],
    gameInfo: {
      venue: { fullName: match?.venue || league.label },
      note: match?.statusDetail || "Event detail feed unavailable",
    },
    rosters: { home: [], away: [] },
    scoringEvents: [],
    news: [],
    videos: [],
    fallback: true,
  };
};

const rosterPlayer = (athlete: any, starter?: unknown) => ({
  id: String(athlete?.id || ""),
  name: athlete?.displayName,
  jersey: athlete?.jersey,
  position: athlete?.position?.abbreviation,
  ...(typeof starter === "boolean" ? { starter } : {}),
  headshot: athlete?.headshot?.href,
});

/** Each side's players for a game: the provider's line-up, else the box score's players (each once). */
export const gameRosters = (data: any, homeTeamId: unknown, awayTeamId?: unknown) => {
  const onSide = (id: unknown, home: boolean) => {
    const value = sportsScalar(id);
    if (!value || !sportsScalar(homeTeamId)) return false;
    return home ? value === String(homeTeamId) : awayTeamId != null ? value === String(awayTeamId) : value !== String(homeTeamId);
  };
  const lineup = (home: boolean) => data?.rosters?.find((roster: any) => onSide(roster?.team?.id, home))?.roster?.map((player: any) => rosterPlayer(player?.athlete, player?.starter)) || [];
  const boxscore = (home: boolean) => {
    const side = (data?.boxscore?.players || []).find((entry: any) => onSide(entry?.team?.id, home));
    const seen = new Set<string>();
    return (side?.statistics || []).flatMap((group: any) => group?.athletes || []).flatMap((entry: any) => {
      const id = String(entry?.athlete?.id || "");
      if (!id || seen.has(id)) return [];
      seen.add(id);
      return [rosterPlayer(entry.athlete, entry?.starter)];
    });
  };
  const home = lineup(true), away = lineup(false);
  if (home.length || away.length) return { home, away, basis: "lineup" as const };
  const boxHome = boxscore(true), boxAway = boxscore(false);
  return { home: boxHome, away: boxAway, basis: boxHome.length || boxAway.length ? ("boxscore" as const) : ("none" as const) };
};

export const getSportsMatchDetails = async (league: SportsLeagueConfig, matchId: string, day?:string) => {
  const endpoint = sanitizeEndpoint(league.endpoint);
  if (!endpoint || !/^[a-zA-Z0-9_.-]{1,64}$/.test(matchId)) return null;
  if (league.supportsSummary === false) return getFallbackMatchDetails(league, matchId, day);

  return withCache(`espn:summary:${endpoint}:${matchId}:${day??"current"}`, SUMMARY_TTL, async () => {
    const requestedAt = new Date().toISOString();
    const data = await fetchJson<any>(`${ESPN_SITE_BASE}/${endpoint}/summary?event=${encodeURIComponent(matchId)}`, 8_000);
    const selected = normalizeEvent(data?.header, league);
    if (!selected || selected.id !== matchId) throw sportsFailure('This summary did not identify the selected game.', 409);
    const observation = providerCheck(league, 'summary', matchId, requestedAt, SUMMARY_TTL, 1);
    const match = { ...selected, observation };
    const probabilityModel = inferMatchProbability(data, match);

    return {
      match, observation,
      probability: probabilityModel.home,
      probabilityModel,
      stats: data?.boxscore?.teams || [],
      leaders: data?.leaders || [],
      injuries: data?.injuries || [],
      odds: data?.pickcenter || data?.odds || [],
      broadcasts: data?.broadcasts || [],
      plays: (data?.plays || data?.scoringPlays || []).slice(-15),
      scoringEvents: normalizeScoringEvents(data, endpoint),
      gameInfo: data?.gameInfo || data?.header,
      // Line-ups where the provider gives them (football/soccer); otherwise the players with recorded statistics in the
      // box score (American football, basketball, hockey), labelled as such, so the Roster tab is not empty.
      rosters: gameRosters(data, match.home.id, match.away.id),
      news: data?.news?.articles || [],
      videos: data?.videos || [],
      standings: data?.standings || [],
    };
  }).catch(error => {
    if (error?.name === 'AbortError' || [403, 409, 429, 503].includes(error?.status)) throw error;
    return getFallbackMatchDetails(league, matchId, day).then(fallback => {
      if (!fallback) throw error;
      return fallback;
    });
  });
};

export const getSportsLeagueBundle = async (league: SportsLeagueConfig): Promise<SportsLeagueBundle> => {
  const [feedResult,boardResult,tableResult]=await Promise.allSettled([
    getSportsNews(league),readSportsScoreboard(league),readSportsStandings(league),
  ]);
  checkSportsRead();
  const feed=feedResult.status==='fulfilled'?feedResult.value:{news:[],headlines:[],videos:[],checks:[providerIssue(league,'headlines','current',feedResult.reason)]};
  const board=boardResult.status==='fulfilled'?boardResult.value:{matches:[],checks:[providerIssue(league,'scoreboard','current',boardResult.reason)]};
  const table=tableResult.status==='fulfilled'?tableResult.value:{standings:[],checks:[providerIssue(league,'standings','current',tableResult.reason)]};
  const checks=[...(feed.checks||[]),...board.checks,...table.checks];
  const errors=checks.filter(check=>check.state==='unavailable').map(check=>(check.resource==='headlines'?'news':check.resource)+':'+(check.issue||'unavailable'));
  return {league:{id:league.id,label:league.label,endpoint:league.endpoint},feed,matches:board.matches,standings:table.standings,
    diagnostics:{checks,generatedAt:checks.flatMap(check=>check.checkedAt?[check.checkedAt]:[]).sort()[0]||'',
      source:feed.headlines.length?(feed.checks?.some(check=>check.provider!=='ESPN'&&check.state!=='unavailable')?'espn+rss':'espn'):'empty',
      newsCount:feed.headlines.length,matchCount:board.matches.length,standingCount:table.standings.length,errors}};
};
export const getSportsHomeBundle=()=>getSportsLeagueBundle(globalSports);

/** Health is a snapshot of bounded current resource observations. A diagnostic
 * query never performs provider acquisitions or records a new check time. */
export const getSportsHealthReport=async()=>{
  const generatedAt=new Date().toISOString();
  const entries=[globalSports,...Object.values(SPORTS_LEAGUES)].map(league=>{
    const checks=[...lastCurrentChecks.values()].filter(check=>league.id==='HOME'?HOME_LEAGUES.some(id=>SPORTS_LEAGUES[id].endpoint===check.endpoint):check.endpoint===league.endpoint);
    const endpoints=league.id==='HOME'?HOME_LEAGUES.map(id=>SPORTS_LEAGUES[id].endpoint):[league.endpoint];
    const resources:SportsCheck['resource'][]=league.id==='HOME'?['headlines','scoreboard']:['headlines','scoreboard','standings','teams'];
    const current=(check:SportsCheck)=>Boolean(check.checkedAt&&check.expiresAt&&Date.parse(check.expiresAt)>Date.now()&&check.state!=='unavailable');
    const covered=endpoints.every(endpoint=>resources.every(resource=>checks.some(check=>check.endpoint===endpoint&&check.resource===resource&&current(check))));
    return {id:league.id,label:league.label,endpoint:league.endpoint,ok:covered&&!checks.some(check=>check.state==='unavailable'),checks,
      generatedAt:checks.flatMap(check=>check.checkedAt?[check.checkedAt]:[]).sort().at(-1)||'',coverage:covered?'checked':'incomplete',
      errors:checks.filter(check=>check.state==='unavailable').map(check=>check.resource+':'+(check.issue||'unavailable'))};
  });
  return {generatedAt,ok:entries.every(entry=>entry.ok),leagues:entries};
};

export const searchSportsNews = async (query: string, limit = 30, league?: SportsLeagueConfig | null) => {
  const normalizedQuery = String(query || "").trim();
  if (!normalizedQuery) {
    return {
      query: normalizedQuery,
      generatedAt: new Date().toISOString(),
      articles: [],
      diagnostics: { poolSize: 0, returnedCount: 0, leagueScope: league?.id || "ALL" },
    };
  }

  const leaguePool =
    league && league.id !== "HOME"
      ? [league]
      : Object.values(SPORTS_LEAGUES).filter(candidate=>candidate.id!=='HOME');

  const bundleResults = await Promise.allSettled(leaguePool.map(candidate=>getSportsNews(candidate)));
  checkSportsRead();
  const pool = dedupeNews(
    bundleResults.flatMap((result) => {
      if (result.status !== "fulfilled") return [];
      return [...result.value.headlines,...result.value.news];
    })
  );

  const articles = rankUnifiedArticles(pool, normalizedQuery).slice(0, limit);

  return {
    query: normalizedQuery,
    generatedAt: new Date().toISOString(),
    articles,
    diagnostics: {
      poolSize: pool.length,
      returnedCount: articles.length,
      leagueScope: league?.id || "ALL",
      checks:bundleResults.flatMap((result,index)=>result.status==='fulfilled'?result.value.checks||[]:[providerIssue(leaguePool[index],'headlines','current',result.reason)]),
    },
  };
};
