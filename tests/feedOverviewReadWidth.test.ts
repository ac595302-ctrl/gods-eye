import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { readFeedIndex, registerNewsPromotion } from '../src/platform/memory/server/feedIndexReads';

// Isolated synthetic version of the Feed's derived search index. The real overview
// reader must preserve complete payloads after ranking, on both keyword and date-only pages.
const db = new Database(':memory:');
db.pragma('temp_store = MEMORY');
registerNewsPromotion(db);
db.exec(`CREATE TABLE feed_research_articles (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, publisher TEXT NOT NULL, url TEXT NOT NULL,
  date TEXT NOT NULL, summary TEXT NOT NULL, image TEXT NOT NULL, seen_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX feed_research_publication ON feed_research_articles(published_at);
CREATE VIRTUAL TABLE feed_research_fts USING fts5(id UNINDEXED, title, publisher, summary, tokenize='unicode61');`);
const insert = db.prepare('INSERT INTO feed_research_articles VALUES(?,?,?,?,?,?,?,?,?)');
const fts = db.prepare('INSERT INTO feed_research_fts(rowid,id,title,publisher,summary) VALUES(?,?,?,?,?)');
const from = Date.parse('2026-12-01T00:00:00Z');
const to = from + 31 * 86_400_000;
const now = to - 86_400_000;
const summary = 'The regional authority released further details about transportation policy. '.repeat(32);
function add(id: string, title: string, publisher: string, url: string, published: number | null, content = summary) {
  const inserted = insert.run(id, title, publisher, url, published === null ? '' : new Date(published).toISOString(), content,
    `https://example.test/media/${id}/${'x'.repeat(300)}`, now, published);
  fts.run(inserted.lastInsertRowid, id, title, publisher, content);
}
const previous = (words: boolean) => `WITH candidates AS (
  SELECT *,ROW_NUMBER() OVER(PARTITION BY url ORDER BY published_at DESC,id) AS duplicate_rank
  FROM feed_research_articles WHERE published_at>=? AND published_at<? AND published_at<=?
  ${words ? 'AND rowid IN (SELECT rowid FROM feed_research_fts WHERE feed_research_fts MATCH ?)' : ''}
), diverse AS (
  SELECT *,ROW_NUMBER() OVER(PARTITION BY lower(publisher) ORDER BY published_at DESC,id) AS publisher_rank
  FROM candidates WHERE duplicate_rank=1
) SELECT * FROM diverse ORDER BY news_promotion(title,url),publisher_rank,published_at DESC,id LIMIT ? OFFSET ?`;
const elapsed = <T>(read: () => T) => {
  const cpuStart = process.cpuUsage();
  const start = performance.now();
  const result = read();
  const wallMs = performance.now() - start;
  const cpu = process.cpuUsage(cpuStart);
  return { result, wallMs, cpuMs: (cpu.user + cpu.system) / 1000 };
};

try {
  db.transaction(() => {
    add('a', 'Harbour policy', 'Daily', 'https://example.test/a', now);
    add('a2', 'Harbour duplicate', 'Daily', 'https://example.test/a', now);
    add('b', 'Harbour oversight', 'DAILY', 'https://example.test/b', now - 1);
    add('c', 'Harbour discount codes', 'Weekly', 'https://example.test/c', now);
    add('d', 'Harbour works', 'Weekly', 'https://example.test/d', now - 2);
    add('future', 'Future Harbour', 'Weekly', 'https://example.test/future', now + 1);
    add('old', 'Old Harbour', 'Weekly', 'https://example.test/old', from - 1);
    add('undated', 'Undated Harbour', 'Weekly', 'https://example.test/undated', null);
  })();
  const dateParams = [from, to, now];
  for (const query of [false, true]) {
    const args = [...dateParams, ...(query ? ['Harbour'] : [])];
    const kind = query ? 'overviewWords' : 'overview';
    const complete = readFeedIndex(db, kind, [...args, 20, 0]);
    assert.deepEqual(complete.map(row => row.id), ['a', 'b', 'd', 'c']);
    assert.deepEqual(complete.map(row => row.publisher_rank), [1, 2, 2, 1]);
    assert.ok(complete.every(row => row.duplicate_rank === 1 && row.summary === summary));
    assert.deepEqual(readFeedIndex(db, kind, [...args, 2, 1]), complete.slice(1, 3));
  }

  db.transaction(() => {
    for (let index = 0; index < 6000; index++) {
      const title = index % 5 === 0 ? `Harbour development ${index}` : `Regional development ${index}`;
      const published = from + (index % 25) * 86_400_000 + index * 1000;
      add(`scale-${index}`, title, `Publisher ${index % 24}`, `https://example.test/scale/${index % 5550}`, published);
    }
  })();
  for (const query of [false, true]) {
    const kind = query ? 'overviewWords' : 'overview';
    const args = [...dateParams, ...(query ? ['Harbour'] : []), 100, 120];
    const baseline = () => db.prepare(previous(query)).all(...args);
    const candidate = () => readFeedIndex(db, kind, args);
    const initialBaseline = elapsed(baseline), initialCandidate = elapsed(candidate);
    assert.deepEqual(initialCandidate.result, initialBaseline.result, `${kind}: full rows and rank are stable`);
    const prepare = db.prepare.bind(db);
    let queryPlan: string[] = [];
    db.prepare = ((sql: string) => {
      queryPlan = (prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map(row => row.detail);
      return prepare(sql);
    }) as typeof db.prepare;
    try { candidate(); } finally { db.prepare = prepare; }
    assert.ok(queryPlan.includes('MATERIALIZE page'), 'the page limit must apply before loading complete rows');
    assert.ok(queryPlan.some(step => /SEARCH article USING INTEGER PRIMARY KEY \(rowid=\?\)/.test(step)), 'full rows are point reads of selected articles');
    const baselineRuns = [], candidateRuns = [];
    for (let index = 0; index < 5; index++) {
      const current = elapsed(candidate), prior = elapsed(baseline);
      assert.deepEqual(current.result, prior.result);
      candidateRuns.push({ wallMs: current.wallMs, cpuMs: current.cpuMs });
      baselineRuns.push({ wallMs: prior.wallMs, cpuMs: prior.cpuMs });
    }
    console.log(JSON.stringify({ kind, fixture: 6008, first: {
      baseline: { wallMs: initialBaseline.wallMs, cpuMs: initialBaseline.cpuMs },
      current: { wallMs: initialCandidate.wallMs, cpuMs: initialCandidate.cpuMs },
    }, baselineRuns, candidateRuns }));
  }
} finally { db.close(); }
