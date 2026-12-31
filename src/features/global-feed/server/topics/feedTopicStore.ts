import type Database from 'better-sqlite3';
import {
  defaultFeedTopicSet, FEED_TOPIC_HISTORY_LIMIT, normalizeFeedTopicSet, summarizeFeedTopicSet,
  type FeedTopicSet, type FeedTopicVersion,
} from '../../shared/feedTopics';

/** The operator's feed topics (shared/feedTopics.ts). A preference in Global Feed's existing settings table, with the
 * last 30 versions for Undo and Restore. One row each; read once and held in memory until the next save. */
const CURRENT = 'feed-topics', HISTORY = 'feed-topics:history';

export class FeedTopicConflict extends Error {
  readonly status = 409;
  constructor(readonly current: FeedTopicSet) { super('The topics changed in another window. The latest version is shown; apply your change again.'); }
}

export function createFeedTopicStore(db: Database.Database, now = () => new Date()) {
  db.exec('CREATE TABLE IF NOT EXISTS news_collector_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  const get = db.prepare('SELECT value FROM news_collector_settings WHERE key=?');
  const put = db.prepare('INSERT INTO news_collector_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const parse = (key: string): unknown => {
    const row = get.get(key) as { value: string } | undefined;
    if (!row) return undefined;
    try { return JSON.parse(row.value); } catch { return undefined; }
  };
  let current: FeedTopicSet | null = null;
  const read = (): FeedTopicSet => {
    if (current) return current;
    const stored = parse(CURRENT);
    current = stored === undefined ? defaultFeedTopicSet() : normalizeFeedTopicSet(stored);
    return current;
  };
  const history = (): FeedTopicSet[] => {
    const stored = parse(HISTORY);
    return (Array.isArray(stored) ? stored : []).slice(0, FEED_TOPIC_HISTORY_LIMIT).map((item) => normalizeFeedTopicSet(item));
  };
  const write = db.transaction((next: FeedTopicSet, previous: FeedTopicSet) => {
    const kept = [previous, ...history().filter((item) => item.revision !== previous.revision)].slice(0, FEED_TOPIC_HISTORY_LIMIT);
    put.run(CURRENT, JSON.stringify(next));
    put.run(HISTORY, JSON.stringify(kept));
  });
  const commit = (input: unknown) => {
    const previous = read();
    const next = normalizeFeedTopicSet({ ...(input as object), revision: previous.revision + 1, savedAt: now().toISOString() });
    if (!next.topics.length) throw Object.assign(Error('Keep at least one topic.'), { status: 400 });
    write(next, previous);
    current = next;
    return next;
  };
  return {
    read,
    versions(): FeedTopicVersion[] { return history().map((item) => ({ revision: item.revision, savedAt: item.savedAt, summary: summarizeFeedTopicSet(item) })); },
    /** Saves a whole set. `baseRevision` must be the version the change was made on, so two windows never overwrite each other. */
    save(input: unknown, baseRevision: number) {
      if (baseRevision !== read().revision) throw new FeedTopicConflict(read());
      return commit(input);
    },
    /** A stored version becomes the newest one; the version it replaces stays in the history. */
    restore(revision: number) {
      const found = history().find((item) => item.revision === revision);
      if (!found) throw Object.assign(Error('That version is no longer kept.'), { status: 404 });
      return commit({ topics: found.topics });
    },
    reset() { return commit({ topics: defaultFeedTopicSet().topics }); },
  };
}
export type FeedTopicStore = ReturnType<typeof createFeedTopicStore>;
