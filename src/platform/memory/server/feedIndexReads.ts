import type Database from 'better-sqlite3';
import { isPromotionalNews } from '../../../shared/newsPromotion';

/** The Feed's search index (feed-research.sqlite, 173 MB on the operator's Mac) is read by the background reader, not by
 * the server's own thread (20 Dec 2026). A topic's word search over a cold file took 2.4 to 2.8 s with almost no processor
 * time, and every other click waited for it. Only the reads named here exist; the server sends values, never a statement. */
export type FeedIndexRead = { path: string; read: keyof typeof READS; params: unknown[] };
export type FeedIndexRow = Record<string, unknown>;
const overviewWhere = (words: boolean) => 'published_at>=? AND published_at<? AND published_at<=?' + (words ? ' AND rowid IN (SELECT rowid FROM feed_research_fts WHERE feed_research_fts MATCH ?)' : '');
// Carry only the ordering/deduplication keys through the window sorts. The
// selected page alone needs the article's full excerpt and media URL.
const overviewPage = (words: boolean) => `WITH candidates AS (
    SELECT rowid AS article_rowid,id,url,published_at,publisher,title,
      ROW_NUMBER() OVER(PARTITION BY url ORDER BY published_at DESC,id) AS duplicate_rank
    FROM feed_research_articles WHERE ${overviewWhere(words)}
  ), diverse AS (
    SELECT *,ROW_NUMBER() OVER(PARTITION BY lower(publisher) ORDER BY published_at DESC,id) AS publisher_rank
    FROM candidates WHERE duplicate_rank=1
  ), page AS MATERIALIZED (
    SELECT article_rowid,id,published_at,duplicate_rank,publisher_rank,news_promotion(title,url) AS promotion
    FROM diverse ORDER BY promotion,publisher_rank,published_at DESC,id LIMIT ? OFFSET ?
  ) SELECT article.*,page.duplicate_rank,page.publisher_rank
    FROM page CROSS JOIN feed_research_articles article ON article.rowid=page.article_rowid
    ORDER BY page.promotion,page.publisher_rank,page.published_at DESC,page.id`;
const READS = {
  /** match, limit */
  search: `SELECT article.* FROM feed_research_fts fts
      JOIN feed_research_articles article ON article.rowid = fts.rowid
      WHERE feed_research_fts MATCH ? ORDER BY bm25(feed_research_fts), article.seen_at DESC LIMIT ?`,
  /** since, since, match, limit. An article gets its row when it is first seen, which is after it was published: the rows
   * published since a moment start at the lowest such row, and the word lists are read from there only. */
  keywords: `SELECT * FROM feed_research_articles WHERE published_at>=? AND rowid IN (SELECT rowid FROM feed_research_fts
      WHERE rowid>=(SELECT MIN(rowid) FROM feed_research_articles INDEXED BY feed_research_publication WHERE published_at>=?) AND feed_research_fts MATCH ?)
      ORDER BY published_at DESC LIMIT ?`,
  /** from, to, limit, offset */
  published: 'SELECT * FROM feed_research_articles INDEXED BY feed_research_publication WHERE published_at>=? AND published_at<? ORDER BY published_at DESC,id LIMIT ? OFFSET ?',
  /** pattern */
  url: 'SELECT * FROM feed_research_articles WHERE url GLOB ? ORDER BY seen_at DESC LIMIT 21',
  overview: overviewPage(false),
  overviewWords: overviewPage(true),
  overviewCount: 'SELECT COUNT(DISTINCT url) AS n FROM feed_research_articles WHERE ' + overviewWhere(false),
  overviewCountWords: 'SELECT COUNT(DISTINCT url) AS n FROM feed_research_articles WHERE ' + overviewWhere(true),
  totals: 'SELECT COUNT(*) AS indexedArticles,SUM(published_at IS NULL) AS unknownPublicationDates,MAX(seen_at) AS lastRegisteredAt FROM feed_research_articles',
} as const;

export const registerNewsPromotion = (db: Database.Database) => db.function('news_promotion', { deterministic: true }, (title: string, url: string) => Number(isPromotionalNews({ title, url })));
export function readFeedIndex(db: Database.Database, read: keyof typeof READS, params: unknown[]): FeedIndexRow[] {
  const sql = Object.hasOwn(READS, read) ? READS[read] : undefined;
  if (!sql) throw new Error('Unsupported feed index read.');
  return db.prepare(sql).all(...params) as FeedIndexRow[];
}

/** The reader's own connection to the index: opened with the first read, closed when nobody uses the app. */
export function feedIndexConnection(Open: typeof Database) {
  let held: { path: string; db: Database.Database } | undefined;
  const close = () => { try { held?.db.close(); } catch { /* it is closed */ } held = undefined; };
  const open = (path: string) => {
    if (held?.path !== path) {
      close();
      const db = new Open(path, { readonly: true, fileMustExist: true });
      db.pragma('query_only = ON'); db.pragma('busy_timeout = 5000'); db.pragma('cache_size = -8192'); db.pragma('mmap_size = 268435456');
      registerNewsPromotion(db);
      held = { path, db };
    }
    return held.db;
  };
  return { open, read: (query: FeedIndexRead) => readFeedIndex(open(query.path), query.read, query.params), close };
}
