// Faults found in real use on 21 Dec 2026: each one held the app for seconds, or stopped a feature for good.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-read-paths-'));
process.env.GODS_EYE_DATA_DIR = folder;
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { ReaderAnalysisStore } = await import('../src/features/article-reader/server/analysisStore');
const { dropDeletedKeys } = await import('../src/features/ask-ai/server/research/conversationStore');
const { RETIRED_INDEXES } = await import('../src/platform/memory/server/storage/retiredIndexes');

const store = new IntelRuntimeStore(path.join(folder, 'workspace.sqlite'));
const db = (store as unknown as { db: Database.Database }).db;
const plan = (sql: string) => {
  const values = Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => null);
  return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as Array<{ detail: string }>).map(row => row.detail).join('\n');
};
const source = fs.readFileSync(new URL('../src/platform/memory/server/intelRuntimeStore.ts', import.meta.url), 'utf8');
const statement = (start: string) => { const at = source.indexOf(start); assert.ok(at > 0, `the store still has: ${start}`); return source.slice(at, source.indexOf('`', at)); };

try {
  // One article picture: found by its revision, never by the status that nearly every row has.
  const image = "metadata_json=json_set(metadata_json,'$.imageUrl',?,'$.imageDiscovery',json(?)),updated_at=?";
  for (const table of ['sources', 'objects']) {
    const text = plan(statement(`UPDATE intel_world_memory_${table} SET ${image}`));
    assert.match(text, /SEARCH (p|intel_news_memory_projections) USING .*\(revision_id=\?/, `${table}: ${text}`);
    assert.match(text, new RegExp(`SEARCH intel_world_memory_${table} USING .*\\(id=\\?`), `${table}: ${text}`);
    assert.doesNotMatch(text, /queue_keyset|objects_kind|SCAN (p|intel_)/, `${table}: ${text}`);
  }

  // Deleting a source for good: no table that refers to it is read whole.
  assert.doesNotMatch(plan('DELETE FROM intel_world_memory_sources WHERE id=?'), /SCAN (intel_world_memory_relations|intel_reader|intel_news_actor)/);
  for (const table of ['intel_world_memory_relations', 'intel_reader_analysis_versions', 'intel_reader_article_analysis', 'intel_news_actor_review_decisions']) {
    const column = table === 'intel_world_memory_relations' ? 'origin_source_id' : 'source_id';
    assert.match(plan(`SELECT 1 FROM ${table} WHERE ${column}=?`), /SEARCH/, `${table}.${column} has an index`);
  }

  // The two ends of a table are two lookups. MIN and MAX in one SELECT read every row.
  for (const file of ['stagingDictionary.ts', 'coldJson.ts']) {
    const text = fs.readFileSync(new URL(`../src/platform/memory/server/storage/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /SELECT (COALESCE\()?MIN\(rowid\)(, 0\))? first/, file);
  }

  // A retired index is gone from a new store.
  for (const { name } of RETIRED_INDEXES) assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name=?").get(name), undefined, name);

  assert.equal(store.hasLiveMemorySource(), false, 'an empty Memory says so');

  // The article reader's list: 384 finished and 128 failed jobs used to fill it for good.
  const reader = new ReaderAnalysisStore(path.join(folder, 'reader-analysis.sqlite'));
  try {
    const jobs = (reader as unknown as { db: Database.Database }).db;
    const add = jobs.prepare("INSERT INTO jobs VALUES(?,?,?,?,NULL,?)");
    for (let n = 0; n < 512; n++) add.run(`old-${n}`, `r-${n}`, 'Title', n < 128 ? 'failed' : 'completed', new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString());
    reader.enqueue('new', 'r-new', 'A new article');
    assert.equal((jobs.prepare("SELECT state FROM jobs WHERE id='new'").get() as { state: string } | undefined)?.state, 'queued', 'a new article can always be queued');
    assert.equal((jobs.prepare("SELECT count(*) n FROM jobs WHERE state='failed'").get() as { n: number }).n, 128, 'failed jobs stay for Retry while there is room');
    assert.equal((jobs.prepare('SELECT count(*) n FROM jobs').get() as { n: number }).n, 385);
  } finally { reader.close(); }

  // Requests of deleted chats make room; the others never do.
  const state: { keys: Array<[string, string | null]> } = { keys: [['1', null], ['2', 'a'], ['3', null], ['4', 'b']] };
  dropDeletedKeys(state, 2); assert.equal(state.keys.length, 4, 'there is room: nothing leaves');
  dropDeletedKeys(state, 1); assert.deepEqual(state.keys.map(([key]) => key), ['2', '3', '4'], 'the oldest deleted one leaves first');
  dropDeletedKeys(state, 0); assert.deepEqual(state.keys.map(([key]) => key), ['2', '4'], 'a live request is never dropped');
} finally {
  store.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log('Database read paths: picture updates, source deletes, table ends, full job list and deleted requests passed.');
