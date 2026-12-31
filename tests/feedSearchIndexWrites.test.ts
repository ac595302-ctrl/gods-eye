import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The Feed's search index is written after the reply, a few articles at a time (19 Dec 2026: a page of 60 was written
// inside the feed's own reply, and the first feed after a quiet period ended in a pause of about 2 s for every request).
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-feed-index-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { FeedResearchSourceIndex } = await import('../src/features/ask-ai/server/research/feedSources');
const { default: Database } = await import('better-sqlite3');
const { backgroundWorkDuring } = await import('../src/platform/process/server/backgroundWork');
const file = path.join(root, 'feed.sqlite'), index = new FeedResearchSourceIndex(file);
const article = (n: number, title = `Harbour report ${n}`) => ({ id: `a${n}`, title, source: 'Example Daily', link: `https://example.com/${n}`, pubDate: '2026-12-19T10:00:00Z', contentSnippet: 'Synthetic.' });
const reader = new Database(file, { readonly: true });
const written = () => (reader.prepare('SELECT count(*) n FROM feed_research_articles').get() as { n: number }).n;
const until = async (n: number) => { for (let turn = 0; turn < 300 && written() < n; turn++) await new Promise(resolve => setTimeout(resolve, 10)); return written(); };
try {
  index.register(Array.from({ length: 60 }, (_item, n) => article(n)));
  assert.equal(written(), 0, 'nothing is written while the feed is being answered');
  await new Promise(resolve => setTimeout(resolve, 18));
  assert.ok(written() > 0 && written() < 60, `the first pieces are written, not all at once (${written()})`);
  assert.equal(await until(60), 60, 'all articles follow');
  assert.ok(backgroundWorkDuring(0, performance.now()).some(work => work.name === 'feed-index'), 'the pause log can name this work');

  // A search right after a feed finds what that feed brought.
  index.register([article(61, 'Lighthouse keeper retires')]);
  const found = (index as any).db.prepare("SELECT count(*) n FROM feed_research_fts WHERE feed_research_fts MATCH 'lighthouse'").get() as { n: number };
  assert.equal(found.n, 1, 'a waiting article is written before the index is read');

  // The newest text wins, and an unchanged article costs no write on the next read of its feed.
  index.register([article(1, 'Harbour report one, corrected')]); index.register([article(1, 'Harbour report one, corrected twice')]);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal((reader.prepare("SELECT title FROM feed_research_articles WHERE id='a1'").get() as { title: string }).title, 'Harbour report one, corrected twice');
  const seen = () => (reader.prepare("SELECT seen_at at FROM feed_research_articles WHERE id='a2'").get() as { at: number }).at, before = seen();
  index.register([article(2)]); await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(seen(), before, 'an unchanged article is not written again');

  // Closing keeps what still waits.
  index.register([article(70)]); index.close();
  assert.equal(written(), 62, 'a waiting article is written when the index closes');
  console.log('Feed search index: written in pieces after the reply; reads and closing write the rest first.');
} finally { reader.close(); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(0);
