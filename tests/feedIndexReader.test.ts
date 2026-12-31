import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The Feed's search index is read by the background reader (20 Dec 2026): a word search over the cold 173 MB file held the
// server's thread for 2.4 s, and every other click waited.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-feed-reader-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { FeedResearchSourceIndex } = await import('../src/features/ask-ai/server/research/feedSources');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { readFeedIndex, feedIndexConnection } = await import('../src/platform/memory/server/feedIndexReads');
const { installDatabaseReadLog, takeDatabaseReads } = await import('../src/platform/process/server/databaseReadLog');
const { default: Database } = await import('better-sqlite3');
const file = path.join(root, 'feed.sqlite'), store = new IntelRuntimeStore(path.join(root, 'runtime.sqlite')), index = new FeedResearchSourceIndex(file, () => store);
const at = (hours: number) => new Date(Date.parse('2026-12-19T12:00:00Z') - hours * 3_600_000).toISOString();
try {
  index.register(Array.from({ length: 40 }, (_item, n) => ({ id: `a${n}`, title: n % 2 ? `Harbour report ${n}` : `Library notes ${n}`, source: 'Example Daily', link: `https://example.com/${n}`, pubDate: at(200 - n * 5), contentSnippet: 'Synthetic' })));
  // The main thread runs no statement on the index for a search; what waits to be written is written a few at a time first.
  const main = (index as unknown as { file: import('better-sqlite3').Database }).file, prepare = main.prepare.bind(main), statements: string[] = [];
  main.prepare = ((sql: string) => { statements.push(sql); return prepare(sql); }) as never;
  const since = Date.parse(at(50));
  const found = await index.keywordScan(['harbour'], since);
  assert.deepEqual(found.map(item => item.id), ['a39', 'a37', 'a35', 'a33', 'a31'], 'newest first, inside the time window only, with what was registered a moment ago');
  assert.deepEqual((await index.search('library 38', 12, false, false)).map(item => item.id), ['a38']);
  assert.equal((await index.publishedBetween(Date.parse(at(30)), Date.parse(at(0)))).sources.length, 6);
  assert.equal((await index.overview(Date.parse(at(60)), Date.parse(at(0)), 0, 24, 'harbour', Date.parse(at(0)))).matchedArticles, 6);
  assert.equal((await index.scope({ queries: ['harbour'], urls: ['https://example.com/4'], limit: 30 })).sources.length, 21);
  assert.deepEqual(statements, [], 'the server\'s own thread prepared no read');
  // The same answers as a plain word search without the row bound.
  const plain = new Database(file, { readonly: true });
  const all = (plain.prepare("SELECT id FROM feed_research_articles WHERE published_at>=? AND rowid IN (SELECT rowid FROM feed_research_fts WHERE feed_research_fts MATCH 'harbour') ORDER BY published_at DESC").all(since) as { id: string }[]).map(row => row.id);
  assert.deepEqual(all, found.map(item => item.id));
  assert.throws(() => readFeedIndex(plain, 'DROP TABLE feed_research_articles' as never, []), /Unsupported/);
  plain.close();
  const reader = feedIndexConnection(Database);
  assert.equal(reader.read({ path: file, read: 'totals', params: [] })[0].indexedArticles, 40); reader.close(); reader.close();
  assert.equal(reader.read({ path: file, read: 'totals', params: [] })[0].indexedArticles, 40, 'it opens again after the caches were given back'); reader.close();
  assert.equal(installDatabaseReadLog(main), true); takeDatabaseReads();
  console.log('Feed index reads: in the background reader, with the rows just registered, and the same answers.');
} finally { index.close(); store.close(); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(0);
