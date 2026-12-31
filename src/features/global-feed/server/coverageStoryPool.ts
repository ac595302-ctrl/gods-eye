import type { Article } from '../../../store/useNewsStore';
import { buildLocalNewsRouterLayer, enrichArticleForCoverage, type NewsRouterLayer } from '../runtime/sources-review/newsCoverageLens';
import type { FeedResearchSource } from '../../ask-ai/server/research/feedSources';
import { retainedFeedArticle } from './retainedFeedArticle';

/**
 * Coverage Lens pool (owner, 16 Dec 2026: "many stories have only 1 source ... extract the data from the news sources
 * much better and in a more exhaustive (yet somehow better perf efficient way)").
 *
 * The Lens used to group one feed page (36 reports). This groups every report the topic's feed session has already
 * read (its pages and the reports waiting for later pages) together with the reports this app retained in the last
 * 48 hours from any section, so a finance story can show the world desk's coverage of it too. It reads no source and
 * runs no model: the session's reports are in memory, and the retained ones come from one bounded read of the feed
 * index by publication date (withdrawn reports leave through its canonical check).
 *
 * Only stories that hold at least one of this topic's reports are returned. Disposition: a bounded presentation
 * projection, rebuilt per feed generation; it stores nothing. At most 3 sections of 2,340 reports are held (title, first
 * sentences and addresses, no article text), 5 minutes each, and none while nobody uses the app (`releaseCoveragePools`).
 */
export const COVERAGE_POOL_HOURS = 48;
const RETAINED_LIMIT = 1_440;
const RETAINED_PAGE = 120;
const SEED_LIMIT = 900;
const STORY_LIMIT = 240;
const KEEP_MS = 5 * 60_000;
const ENTRIES = 3;

export type CoveragePool = {
  articles: Article[];
  analysis: NewsRouterLayer;
  coverage: { hours: number; topicReports: number; retainedReports: number; stories: number; multiPublisherStories: number; groupMs: number; readMs: number };
};
type PublishedBetween = (from: number, to: number, offset: number, limit: number, signal?: AbortSignal) =>
  Promise<{ sources: FeedResearchSource[]; nextOffset: number | null }>;

const linkKey = (article: Pick<Article, 'link' | 'url' | 'id'>) => {
  const raw = String(article.link || article.url || '');
  try { const url = new URL(raw); return (url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/+$/, '')).toLowerCase(); } catch { return 'id:' + article.id; }
};

export async function readRetainedReports(published: PublishedBetween, now: number, signal?: AbortSignal) {
  const from = now - COVERAGE_POOL_HOURS * 3_600_000, found: Article[] = [];
  for (let offset: number | null = 0; offset !== null && found.length < RETAINED_LIMIT;) {
    signal?.throwIfAborted();
    const page = await published(from, now + 60_000, offset, RETAINED_PAGE, signal);
    for (const source of page.sources) found.push(retainedFeedArticle(source) as unknown as Article);
    offset = page.nextOffset;
  }
  return found.slice(0, RETAINED_LIMIT);
}

/** Pure part, testable without a server: groups the topic's reports with the retained ones and keeps the topic's stories. */
export function groupCoveragePool(topic: string, topicReports: Article[], retained: Article[]) {
  const seen = new Set<string>(), seeds = new Set<string>(), pool: Article[] = [];
  for (const [list, seed] of [[topicReports.slice(0, SEED_LIMIT), true], [retained, false]] as const) for (const article of list) {
    const key = linkKey(article);
    if (!article?.id || !article.title || seen.has(key)) continue;
    seen.add(key); pool.push(article);
    if (seed) seeds.add(article.id);
  }
  const started = performance.now();
  const layer = buildLocalNewsRouterLayer(pool, topic);
  const clusters = layer.clusters.filter(cluster => cluster.articleIds.some(id => seeds.has(id))).slice(0, STORY_LIMIT);
  const wanted = new Set(clusters.flatMap(cluster => cluster.articleIds));
  // A report that is read but not yet in Memory has no stored rating: it gets the catalogue's, as on a feed card (22 Dec
  // 2026: five of nine publishers of one story said "Not rated"). A kept report keeps the rating stored with it.
  const articles = pool.filter(article => wanted.has(article.id)).map(enrichArticleForCoverage);
  return {
    articles,
    analysis: { ...layer, clusters, blindSpots: clusters.filter(cluster => cluster.blindSpot !== 'none').slice(0, 8), engine: 'local', method: 'Rare-word and headline grouping of retained reports' } as NewsRouterLayer,
    groupMs: Math.round(performance.now() - started),
    retainedUsed: pool.length - seeds.size,
    multi: clusters.filter(cluster => cluster.sourceCount > 1).length,
  };
}

const kept = new Map<string, { at: number; value: Promise<CoveragePool> }>();
/** The kept reports of the last two days, one list for every topic, page and refresh (23 Dec 2026: each of them read the
 * same 1,440 reports again, 2 to 5 s on the owner's store). No older than KEEP_MS, so a withdrawn report leaves as soon
 * as before. By the owner of the reports. */
let retainedReports = new WeakMap<object, { at: number; value: Promise<Article[]> }>();
function sharedRetainedReports(owner: object | undefined, published: PublishedBetween, now: number) {
  const held = owner && retainedReports.get(owner);
  if (held && now - held.at <= KEEP_MS) return held;
  const read = { at: now, value: readRetainedReports(published, now) };
  if (owner) {
    retainedReports.set(owner, read);
    read.value.catch(() => { if (retainedReports.get(owner) === read) retainedReports.delete(owner); });
  }
  return read;
}
/** An entry otherwise leaves only when the next one is asked for. */
export const releaseCoveragePools = () => { kept.clear(); retainedReports = new WeakMap(); };

/** One build per topic, options and feed generation; callers arriving meanwhile share it. */
export function coverageStoryPool(input: {
  key: string; topic: string; topicReports: () => Article[]; published?: PublishedBetween;
  /** Only what this app already keeps: every kept report counts as the topic's own. */
  keptOnly?: boolean;
  /** Whose reports `published` reads: calls with the same owner share one read. */
  owner?: object;
  register?: (articles: Article[]) => void; now?: number;
}): Promise<CoveragePool> {
  const now = input.now ?? Date.now();
  for (const [key, entry] of kept) if (now - entry.at > KEEP_MS) kept.delete(key);
  const existing = kept.get(input.key);
  if (existing) return existing.value;
  // Stories are as old as the kept reports in them, so a shared read does not make them live longer.
  const shared = input.published ? sharedRetainedReports(input.owner, input.published, now) : null;
  const value = (async () => {
    const started = performance.now();
    // Not tied to one request: a closed tab must not cancel the build that the next request will share.
    const retained = shared ? await shared.value.catch(() => []) : [];
    const readMs = Math.round(performance.now() - started);
    const reports = input.keptOnly ? retained : input.topicReports();
    const grouped = groupCoveragePool(input.topic, reports, input.keptOnly ? [] : retained);
    input.register?.(grouped.articles);
    return { articles: grouped.articles, analysis: grouped.analysis, coverage: {
      hours: COVERAGE_POOL_HOURS, topicReports: Math.min(reports.length, SEED_LIMIT), retainedReports: grouped.retainedUsed,
      stories: grouped.analysis.clusters.length, multiPublisherStories: grouped.multi, groupMs: grouped.groupMs, readMs } };
  })();
  kept.set(input.key, { at: shared?.at ?? now, value });
  value.catch(() => kept.delete(input.key));
  while (kept.size > ENTRIES) kept.delete(kept.keys().next().value!);
  return value;
}
