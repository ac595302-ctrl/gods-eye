/** Feed topics (owner, 4 Dec 2026): the buttons above Global Feed (World, Tech, Finance, Sports, Cyber …) are the
 * operator's own list. Each topic has up to 20 keywords that widen it beyond its own sources, and niches (Sports →
 * Barcelona, Buffalo Bills) that narrow it. One definition serves the feed, Watch, Radio, Live Wire and Coverage Lens.
 *
 * Owner: Global Feed. Stored as a preference in Global Feed's settings table (news_collector_settings, keys
 * `feed-topics` and `feed-topics:history`), never as research data: no new store. Bounded by the limits below.
 * Shared by the server and the browser: no CSS, no Node or DOM imports. */

export const FEED_TOPICS_SCHEMA = 'gods-eye.feed-topics/v1';
export const FEED_TOPIC_LIMIT = 12;
export const FEED_TOPIC_LABEL_MAX = 18;
export const FEED_KEYWORD_LIMIT = 20;
export const FEED_KEYWORD_MAX = 40;
export const FEED_NICHE_LIMIT = 12;
export const FEED_NICHE_LABEL_MAX = 24;
export const FEED_NICHE_KEYWORD_LIMIT = 10;
export const FEED_TOPIC_HISTORY_LIMIT = 30;

/** The server's source pools a topic may start from. `NONE`: only sources whose names match the keywords. */
export const FEED_TOPIC_BASES = ['WORLD', 'TECHNOLOGY', 'FINANCE', 'SPORTS', 'CYBERSECURITY', 'ENTERTAINMENT', 'SCIENCE', 'HEALTH', 'CLIMATE', 'NONE'] as const;
export type FeedTopicBase = typeof FEED_TOPIC_BASES[number];
export const FEED_TOPIC_BASE_LABELS: Record<FeedTopicBase, string> = {
  WORLD: 'World sources', TECHNOLOGY: 'Technology sources', FINANCE: 'Finance sources', SPORTS: 'Sports sources',
  CYBERSECURITY: 'Cybersecurity sources', ENTERTAINMENT: 'Entertainment sources', SCIENCE: 'Science sources',
  HEALTH: 'Health sources', CLIMATE: 'Climate sources', NONE: 'Keyword matches only',
};

export interface FeedNiche { id: string; label: string; keywords: string[] }
export interface FeedTopic {
  /** Stable across renames. Built-in topics keep their old values (WORLD …) so saved views and other features still read them. */
  id: string;
  label: string;
  base: FeedTopicBase;
  keywords: string[];
  niches: FeedNiche[];
}
export interface FeedTopicSet { schema: typeof FEED_TOPICS_SCHEMA; revision: number; savedAt: string; topics: FeedTopic[] }
export interface FeedTopicVersion { revision: number; savedAt: string; summary: string }

/** Curated starting keywords (4 Dec 2026). Drawn from the article classifier's aliases and the owner's examples;
 * several languages so a topic also finds Spanish, French and Portuguese reporting. All-capital short words (AI, NFL)
 * match only in capitals, so "ai" in another language is not read as AI. */
export const DEFAULT_FEED_TOPICS: FeedTopic[] = [
  { id: 'WORLD', label: 'World', base: 'WORLD', niches: [], keywords: ['world', 'global', 'international', 'foreign minister', 'foreign policy', 'diplomacy', 'diplomat', 'United Nations', 'NATO', 'summit', 'sanctions', 'ceasefire', 'embassy', 'treaty', 'geopolitics', 'refugees', 'internacional', 'mundial', 'monde', 'mundo'] },
  { id: 'TECHNOLOGY', label: 'Tech', base: 'TECHNOLOGY', niches: [], keywords: ['technology', 'tech', 'artificial intelligence', 'AI', 'software', 'semiconductor', 'chipmaker', 'smartphone', 'startup', 'cloud computing', 'robotics', 'quantum computing', 'data center', 'Silicon Valley', 'large language model', 'chatbot', 'app store', 'gadget', 'tecnología', 'technologie'] },
  { id: 'FINANCE', label: 'Finance', base: 'FINANCE', niches: [], keywords: ['finance', 'markets', 'stocks', 'stock market', 'earnings', 'Wall Street', 'Federal Reserve', 'interest rates', 'inflation', 'bond yields', 'Treasury', 'IPO', 'merger', 'acquisition', 'S&P 500', 'Nasdaq', 'Dow Jones', 'bitcoin', 'economy', 'mercados'] },
  { id: 'SPORTS', label: 'Sports', base: 'SPORTS', niches: [
    { id: 'N-BARCA', label: 'Barcelona', keywords: ['FC Barcelona', 'Barça', 'Barca', 'Blaugrana', 'Camp Nou', 'Barcelona'] },
    { id: 'N-RMADRID', label: 'Real Madrid', keywords: ['Real Madrid', 'Los Blancos', 'Merengues', 'Bernabéu', 'Madridista'] },
    { id: 'N-BILLS', label: 'Buffalo Bills', keywords: ['Buffalo Bills', 'Bills Mafia', 'Josh Allen', 'Highmark Stadium', 'Orchard Park'] },
    { id: 'N-FANTASY', label: 'NFL fantasy', keywords: ['fantasy football', 'NFL fantasy', 'waiver wire', 'start/sit', 'fantasy rankings', 'DFS', 'DraftKings', 'FanDuel', 'PPR'] },
  ], keywords: ['sports', 'deportes', 'soccer', 'fútbol', 'football', 'NFL', 'NBA', 'MLB', 'NHL', 'baseball', 'basketball', 'hockey', 'tennis', 'golf', 'Formula 1', 'UFC', 'Premier League', 'La Liga', 'Champions League', 'Olympics'] },
  { id: 'CYBERSECURITY', label: 'Cyber', base: 'CYBERSECURITY', niches: [], keywords: ['cybersecurity', 'cyberattack', 'hacker', 'hackers', 'ransomware', 'malware', 'phishing', 'data breach', 'vulnerability', 'zero-day', 'exploit', 'CVE', 'CISA', 'botnet', 'DDoS', 'spyware', 'infosec', 'threat actor', 'ciberseguridad', 'cyberattaque'] },
];

/** Ready-made topics for the Add menu. They start as copies; the operator edits them like any other topic. */
export const FEED_TOPIC_PRESETS: Array<Omit<FeedTopic, 'id'>> = [
  { label: 'Breaking', base: 'NONE', niches: [], keywords: ['breaking', 'breaking news', 'just in', 'developing', 'urgent', 'live updates', 'alert', 'confirmed dead', 'evacuation', 'explosion', 'shooting', 'earthquake', 'state of emergency', 'última hora', 'urgente', 'en directo', 'dernière minute', 'flash'] },
  { label: 'Science', base: 'SCIENCE', niches: [], keywords: ['science', 'scientists', 'study', 'research', 'NASA', 'space', 'astronomy', 'physics', 'biology', 'genetics', 'climate science', 'telescope', 'discovery', 'ciencia', 'science news'] },
  { label: 'Health', base: 'HEALTH', niches: [], keywords: ['health', 'medicine', 'hospital', 'outbreak', 'vaccine', 'virus', 'disease', 'public health', 'WHO', 'CDC', 'FDA', 'clinical trial', 'mental health', 'salud', 'santé'] },
  { label: 'Climate', base: 'CLIMATE', niches: [], keywords: ['climate', 'climate change', 'emissions', 'heatwave', 'wildfire', 'hurricane', 'flooding', 'drought', 'renewable energy', 'carbon', 'COP', 'extreme weather', 'clima', 'climat'] },
  { label: 'Culture', base: 'ENTERTAINMENT', niches: [], keywords: ['entertainment', 'film', 'movie', 'box office', 'music', 'album', 'celebrity', 'television', 'streaming', 'Hollywood', 'Grammy', 'Oscars', 'festival', 'cultura'] },
];

const collapse = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const clip = (value: string, max: number) => [...value].slice(0, max).join('');
export const cleanFeedLabel = (value: unknown, max = FEED_TOPIC_LABEL_MAX) => clip(collapse(value), max);
export function cleanFeedKeywords(values: unknown, limit = FEED_KEYWORD_LIMIT) {
  const seen = new Set<string>(), out: string[] = [];
  for (const raw of Array.isArray(values) ? values : []) {
    const keyword = clip(collapse(raw).replace(/[,;]+/g, ' ').trim(), FEED_KEYWORD_MAX);
    const key = keyword.toLowerCase();
    if (!keyword || seen.has(key)) continue;
    seen.add(key); out.push(keyword);
    if (out.length >= limit) break;
  }
  return out;
}
const ID = /^[A-Z][A-Z0-9-]{0,39}$/;
const isBase = (value: unknown): value is FeedTopicBase => (FEED_TOPIC_BASES as readonly string[]).includes(String(value));

/** Validates and bounds a set from the browser or from storage. Drops what cannot be kept; never throws on content. */
export function normalizeFeedTopicSet(input: unknown, revision = 0, savedAt = new Date(0).toISOString()): FeedTopicSet {
  const value = input && typeof input === 'object' ? input as Partial<FeedTopicSet> : {};
  const ids = new Set<string>(), topics: FeedTopic[] = [];
  for (const raw of Array.isArray(value.topics) ? value.topics : []) {
    if (topics.length >= FEED_TOPIC_LIMIT || !raw || typeof raw !== 'object') continue;
    const item = raw as Partial<FeedTopic>, id = collapse(item.id).toUpperCase(), label = cleanFeedLabel(item.label);
    if (!ID.test(id) || id === 'ALL' || ids.has(id) || !label) continue;
    ids.add(id);
    const nicheIds = new Set<string>(), niches: FeedNiche[] = [];
    for (const rawNiche of Array.isArray(item.niches) ? item.niches : []) {
      if (niches.length >= FEED_NICHE_LIMIT || !rawNiche || typeof rawNiche !== 'object') continue;
      const niche = rawNiche as Partial<FeedNiche>, nicheId = collapse(niche.id).toUpperCase(), nicheLabel = cleanFeedLabel(niche.label, FEED_NICHE_LABEL_MAX);
      if (!ID.test(nicheId) || nicheIds.has(nicheId) || !nicheLabel) continue;
      nicheIds.add(nicheId);
      const keywords = cleanFeedKeywords(niche.keywords, FEED_NICHE_KEYWORD_LIMIT);
      niches.push({ id: nicheId, label: nicheLabel, keywords: keywords.length ? keywords : [nicheLabel] });
    }
    topics.push({ id, label, base: isBase(item.base) ? item.base : 'NONE', keywords: cleanFeedKeywords(item.keywords), niches });
  }
  return { schema: FEED_TOPICS_SCHEMA, revision: Math.max(0, Math.trunc(Number(value.revision ?? revision)) || revision), savedAt: typeof value.savedAt === 'string' ? value.savedAt : savedAt, topics };
}

export const defaultFeedTopicSet = (): FeedTopicSet => normalizeFeedTopicSet({ topics: DEFAULT_FEED_TOPICS });

/** New IDs: a letter prefix and six random characters, so renaming never changes what a saved view points at. */
export function newFeedTopicId(prefix: 'T' | 'N', taken: Iterable<string> = []) {
  const used = new Set(taken);
  for (;;) {
    const id = `${prefix}-${Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0')}`;
    if (!used.has(id)) return id;
  }
}

/** Short words in capitals (AI, NFL, CVE) match only in capitals; everything else ignores case and accents. */
const caseSensitive = (keyword: string) => keyword.length <= 4 && /^[A-Z0-9&]+$/.test(keyword);
const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}+/gu, '');
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** One compiled matcher per keyword list: whole words only, so "AI" does not match "said" and "war" not "award". */
export function feedKeywordMatcher(keywords: string[]) {
  const loose = keywords.filter((keyword) => !caseSensitive(keyword)).map((keyword) => escape(fold(keyword)));
  const strict = keywords.filter(caseSensitive).map(escape);
  const looseRe = loose.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${loose.join('|')})(?![\\p{L}\\p{N}])`, 'iu') : null;
  const strictRe = strict.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${strict.join('|')})(?![\\p{L}\\p{N}])`, 'u') : null;
  return (text: string) => Boolean((looseRe && looseRe.test(fold(text))) || (strictRe && strictRe.test(text)));
}

/** Whether a retained article from any source may join a topic that has its own source pool. One incidental word is not
 * enough (14 Dec 2026: a G20 summit story "at his golf resort" joined Sports through "golf"): a keyword must be in the
 * title, or two different keywords must be in the title and summary. A keyword-only topic (base NONE) and a niche keep
 * their single-keyword rule: there the keywords are the whole definition. */
export function feedTopicWidenMatcher(keywords: string[]) {
  const inTitle = feedKeywordMatcher(keywords);
  const each = keywords.map((keyword) => feedKeywordMatcher([keyword]));
  return (title: string, summary: string) => {
    if (inTitle(title)) return true;
    const text = `${title} ${summary}`;
    let found = 0;
    for (const test of each) if (test(text) && ++found >= 2) return true;
    return false;
  };
}

/** What a feed request for one topic (and an optional niche) asks the server to read. */
export interface FeedTopicRequest { topicId: string; label: string; base: FeedTopicBase; keywords: string[]; niche?: FeedNiche }
export function resolveFeedTopic(set: FeedTopicSet, topicId: string, nicheId?: string | null): FeedTopicRequest | null {
  const topic = set.topics.find((item) => item.id === topicId.trim().toUpperCase());
  if (!topic) return null;
  const niche = nicheId ? topic.niches.find((item) => item.id === nicheId.trim().toUpperCase()) : undefined;
  return { topicId: topic.id, label: topic.label, base: topic.base, keywords: topic.keywords, ...(niche ? { niche } : {}) };
}

/** A built-in category other features understand (Watch, Live Now, Timeline). Custom topics fall back to their base. */
export const feedCategoryForTopic = (topic: Pick<FeedTopic, 'id' | 'base'> | undefined, fallback = 'ALL') =>
  !topic ? fallback : (FEED_TOPIC_BASES as readonly string[]).includes(topic.id) && topic.id !== 'NONE' ? topic.id : topic.base !== 'NONE' ? topic.base : fallback;

/** A one-line description of a version for the history list ("6 topics · Sports: 3 niches"). */
export function summarizeFeedTopicSet(set: FeedTopicSet) {
  const niches = set.topics.reduce((sum, topic) => sum + topic.niches.length, 0);
  return `${set.topics.map((topic) => topic.label).join(', ')}${niches ? ` · ${niches} niche${niches === 1 ? '' : 's'}` : ''}`;
}
