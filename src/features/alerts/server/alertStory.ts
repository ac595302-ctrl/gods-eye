import type Database from 'better-sqlite3';
import { coldJson } from '../../../platform/memory/server/storage/coldJson';
import { isCanonicalNewsJunkStory } from '../../global-feed/runtime/canonical-news/canonicalNewsStoryAuthority';
import { normalizeCanonicalNewsPublisher } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { lookupNewsSourceProfile } from '../../global-feed/runtime/sources-review/newsSourceCatalog';
import type { AlertFactuality, AlertStorySide } from '../shared/alertRanking';
import type { AlertArticle } from './alertRules';
import type { StoryCoverageRead } from './alertEngine';
import type { StoryTimeline, StoryTimelines } from '../shared/developingPreview';

/** The story an article belongs to and the independent publishers that carried it in the last day (7 Dec 2026), read
 * from the Feed's canonical story tables. Point reads through the member indexes: the article's stories (at most four),
 * then up to 400 members of the chosen story first seen in the last day. A topic placeholder or a story with more than
 * 2,000 articles is a subject, not an event, and gives no coverage. Repeated receipts of one publisher count once; the
 * publisher key is the canonical one ("BBC News" and "bbc" are one publisher). Each publisher carries the side of its
 * catalogue rating (18 Dec 2026), or none when it is not rated. No model, no network.
 *
 * The article table keeps the publisher as a key ("kcbx-org"), so the name to show is read from the report's own details
 * (22 Dec 2026: an alert named "kcbx-org, kyuk-org"). `text` is the report's headline without the publisher: stations
 * that print one agency's text have the same one, and the ranking then counts that text once. Both are read for a story
 * with two or more publishers only, once for each report. */
const DAY = 86_400_000;
const NAMED = 60, KEPT_NAMES = 3000;

/** The headline that several publishers of one agency text share: no publisher at its end, no case, no punctuation. */
export const sharedHeadline = (title: string, publisher = '') => {
  const bare = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(), end = /\s[-|\u2013\u2014]\s([^-|\u2013\u2014]{2,60})$/.exec(title);
  const tail = end && bare(end[1]), names = bare(publisher);
  return bare(tail && names && (names.includes(tail) || tail.includes(names)) ? title.slice(0, end!.index) : title);
};

export function createStoryCoverageReader(db: () => Database.Database, now: () => number = Date.now) {
  let statements: { stories: Database.Statement; members: Database.Statement; report: Database.Statement } | null = null;
  const names = new Map<string, { name: string; text: string }>();
  const prepare = () => statements ??= {
    stories: db().prepare(`SELECT story.id, story.story_key, story.label, story.topic, story.first_observed_at, story.article_count
      FROM intel_news_story_members member JOIN intel_news_stories story ON story.id = member.story_id
      WHERE member.article_id = ? ORDER BY member.last_observed_at DESC LIMIT 4`),
    members: db().prepare(`SELECT article.id, article.publisher, member.first_observed_at
      FROM intel_news_story_members member JOIN intel_news_articles article ON article.id = member.article_id
      WHERE member.story_id = ? AND member.first_observed_at >= ? LIMIT 400`),
    report: db().prepare(`SELECT revision.title, revision.metadata_json FROM intel_news_articles article
      JOIN intel_news_article_revisions revision ON revision.id = article.current_revision_id WHERE article.id = ?`),
  };
  const described = (articleId: string, key: string) => {
    const known = names.get(articleId);
    if (known) return known;
    const row = prepare().report.get(articleId) as { title: string; metadata_json: string | Buffer } | undefined;
    let details: { publisherDisplayName?: unknown; rawSourceLabel?: unknown } = {};
    try { details = JSON.parse(coldJson(db()).text(row?.metadata_json as string) || '{}'); } catch { /* the key stays the name */ }
    const name = String(details.publisherDisplayName || details.rawSourceLabel || key).trim().slice(0, 160) || key;
    const value = { name, text: sharedHeadline(String(row?.title || ''), name) };
    names.set(articleId, value);
    if (names.size > KEPT_NAMES) names.delete(names.keys().next().value!);
    return value;
  };
  return (article: AlertArticle): StoryCoverageRead | null => {
    try {
      const { stories, members } = prepare();
      const rows = stories.all(article.articleId) as Array<{ id: string; story_key: string; label: string; topic: string | null; first_observed_at: string; article_count: number }>;
      const story = rows.find(row => Number(row.article_count) <= 2000 && !isCanonicalNewsJunkStory({ id: row.id, storyKey: row.story_key, label: row.label, topic: row.topic }));
      if (!story) return null;
      const since = new Date(now() - DAY).toISOString();
      const seen = new Map<string, { articleId: string; name: string; firstSeenAt: string; side?: AlertStorySide; text?: string }>();
      for (const row of members.all(story.id, since) as Array<{ id: string; publisher: string; first_observed_at: string }>) {
        const name = String(row.publisher || '').trim();
        const key = normalizeCanonicalNewsPublisher(name.toLowerCase());
        if (!key) continue;
        const earlier = seen.get(key);
        if (earlier && row.first_observed_at >= earlier.firstSeenAt) continue;
        const side = earlier?.side ?? publisherSide(name);
        seen.set(key, { articleId: row.id, name, firstSeenAt: row.first_observed_at, ...(side ? { side } : {}) });
      }
      const found = [...seen.values()].sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt));
      const publishers = found.map(({ articleId, ...publisher }, index) => found.length < 2 || index >= NAMED ? publisher : { ...publisher, ...described(articleId, publisher.name) });
      return { id: story.id, label: story.label, topic: story.topic, firstSeenAt: story.first_observed_at, publishers };
    } catch { return null; }
  };
}

/** The reports of an alert's story for Coverage Lens (22 Dec 2026): the alert's own, then the story's newest others, as
 * article IDs. Up to 120; the caller reads the articles in the background reader and leaves out what was withdrawn. */
export function createStoryReportIds(db: () => Database.Database) {
  let members: Database.Statement | null = null;
  return (alert: { storyId: string | null; sources: Array<{ articleId: string }> }, limit = 120): string[] => {
    const own = alert.sources.map(source => source.articleId);
    if (!alert.storyId) return own;
    members ??= db().prepare('SELECT article_id FROM intel_news_story_members WHERE story_id = ? ORDER BY last_observed_at DESC LIMIT ?');
    return [...new Set([...own, ...(members.all(alert.storyId, limit) as Array<{ article_id: string }>).map(row => row.article_id)])].slice(0, limit);
  };
}

/** Each story of the last seven days with the time that each publisher first carried it: what the Rules page counts to
 * show how often the developing-story rule would have opened an alert (20 Dec 2026). The same junk and size limits as the
 * reader above. The store keeps no index of stories by time, so this walks the table back from its newest row, 1,000 rows
 * a step, to the stories of the last 30 days or 40,000 rows. Then the 600 with the most reports, 400 members each. It
 * gives way after each step that took 12 ms, so that nothing else waits, and its answer is kept for five minutes. */
/** The headlines of the newest reports of the last day, oldest first, read once after a start in small parts. */
export async function readRecentHeadlines(db: () => Database.Database, now = Date.now(), pause: () => Promise<unknown> = () => new Promise(resolve => setImmediate(resolve))): Promise<Array<{ title: string; summary: string }>> {
  const since = new Date(now - DAY).toISOString(), found: Array<{ title: string; summary: string }> = [];
  const step = db().prepare(`SELECT article.rowid AS row, article.first_observed_at AS seen, revision.title, substr(revision.summary, 1, 600) AS summary FROM intel_news_articles article
    JOIN intel_news_article_revisions revision ON revision.id = article.current_revision_id WHERE article.rowid < ? ORDER BY article.rowid DESC LIMIT 60`);
  for (let from = Number.MAX_SAFE_INTEGER; found.length < 2400;) {
    const part = step.all(from) as Array<{ row: number; seen: string; title: string; summary: string }>;
    found.push(...part.filter(row => row.seen >= since).map(({ title, summary }) => ({ title, summary: summary || '' })));
    if (part.length < 60 || part[part.length - 1].seen < since) break;
    from = part[part.length - 1].row;
    await pause();
  }
  return found.reverse();
}

export function createStoryTimelines(db: () => Database.Database, now: () => number = Date.now, pause: () => Promise<unknown> = () => new Promise(resolve => setImmediate(resolve))) {
  const DAYS = 7, STORIES = 600, KEEP = 5 * 60_000;
  let kept: { at: number; read: Promise<StoryTimelines> } | null = null;
  const read = async (): Promise<StoryTimelines> => {
    const until = now(), since = new Date(until - (DAYS + 1) * DAY).toISOString();
    type Row = { row: number; id: string; story_key: string; label: string; topic: string | null; article_count: number; last_observed_at: string; created_at: string };
    const step = db().prepare(`SELECT rowid AS row, id, story_key, label, topic, article_count, last_observed_at, created_at FROM intel_news_stories
      WHERE rowid < ? ORDER BY rowid DESC LIMIT 1000`);
    const oldest = new Date(until - 30 * DAY).toISOString(), rows: Row[] = [];
    let last = performance.now(), from = Number.MAX_SAFE_INTEGER, read = 0, cut = false;
    const giveWay = async () => { if (performance.now() - last > 12) { await pause(); last = performance.now(); } };
    for (;;) {
      const part = step.all(from) as Row[];
      rows.push(...part.filter(row => row.last_observed_at >= since));
      if (part.length < 1000 || part[part.length - 1].created_at < oldest) break;
      if ((read += part.length) >= 40_000) { cut = true; break; }
      from = part[part.length - 1].row;
      await giveWay();
    }
    const wanted = rows.filter(row => Number(row.article_count) > 1 && Number(row.article_count) <= 2000 && !isCanonicalNewsJunkStory({ id: row.id, storyKey: row.story_key, label: row.label, topic: row.topic }))
      .sort((a, b) => b.article_count - a.article_count);
    const members = db().prepare(`SELECT article.publisher, member.first_observed_at FROM intel_news_story_members member JOIN intel_news_articles article ON article.id = member.article_id
      WHERE member.story_id = ? AND member.first_observed_at >= ? LIMIT 400`);
    const stories: StoryTimeline[] = [];
    for (const row of wanted.slice(0, STORIES)) {
      await giveWay();
      const seen = new Map<string, number>();
      for (const member of members.all(row.id, since) as Array<{ publisher: string; first_observed_at: string }>) {
        const key = normalizeCanonicalNewsPublisher(String(member.publisher || '').trim().toLowerCase()), at = Date.parse(member.first_observed_at);
        if (key && Number.isFinite(at)) seen.set(key, Math.min(at, seen.get(key) ?? Infinity));
      }
      if (seen.size > 1) stories.push({ id: row.id, label: row.label, topic: row.topic, seen: [...seen.values()].sort((a, b) => a - b), sources: [...seen].map(([publisher, at]) => ({publisher, at})) });
    }
    return { days: DAYS, until, stories, limited: wanted.length > STORIES || cut };
  };
  return () => {
    if (!kept || now() - kept.at > KEEP) { const mine = { at: now(), read: read() }; kept = mine; mine.read.catch(() => { if (kept === mine) kept = null; }); }
    return kept.read;
  };
}

/** The side of the publisher's overall bias rating in the app's source catalogue (the Coverage Lens buckets), or
 * undefined when it is not rated. */
export function publisherSide(publisher: string): AlertStorySide | undefined {
  const bias = lookupNewsSourceProfile([publisher])?.bias;
  if (bias === 'far-left' || bias === 'left' || bias === 'lean-left') return 'left';
  if (bias === 'center') return 'center';
  if (bias === 'lean-right' || bias === 'right' || bias === 'far-right') return 'right';
  return undefined;
}

/** The publisher's rated factuality from the app's source catalogue, or 'unknown'. */
export function publisherFactuality(publisher: string): AlertFactuality {
  const profile = lookupNewsSourceProfile([publisher]);
  return profile?.factuality || 'unknown';
}
