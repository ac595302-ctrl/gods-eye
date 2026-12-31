// Slow steps of 20 and 21 Dec 2026: a word search and the issuer reporting walked every record to find a few index hits,
// and the attention list fetched every waiting article to find the oldest one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-read-speed-'));
process.env.GODS_EYE_DATA_DIR = folder;
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
const { lexicalRecordSearch } = await import('../src/platform/memory/server/search/lexicalRecordSearch');
const { readIssuerNews } = await import('../src/features/stock-desk/server/market/issuerNews');

const store = new IntelRuntimeStore(path.join(folder, 'workspace.sqlite'));
const db = (store as unknown as { db: Database.Database }).db;
const reads = new WorldMemoryReadService(store);
/** The plan of every statement a reader prepares that matches `pick`. */
const plans = (run: (reader: any) => unknown, pick: RegExp) => {
  const seen: string[] = [];
  run({ exec: (sql: string) => db.exec(sql), prepare: (sql: string) => { if (pick.test(sql)) seen.push(sql); return db.prepare(sql); } });
  assert.ok(seen.length, `a statement matched ${pick}`);
  return seen.map(sql => {
    const values = /@query/.test(sql) ? [{ query: 'x' }] : Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => null);
    return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as Array<{ detail: string }>).map(row => row.detail).join('\n');
  });
};

try {
  store.upsertWorldMemoryObject({ id: 'ports', kind: 'event', canonicalKey: 'ports', displayLabel: 'Zelenskyy opens the Acme Widgets port' });
  store.upsertWorldMemoryObject({ id: 'other', kind: 'event', canonicalKey: 'other', displayLabel: 'Zelenskyy speaks about ports' });

  const winnersFirst = /SEARCH o USING INTEGER PRIMARY KEY \(rowid=\?\)/;
  for (const kinds of [undefined, ['event', 'evidence']]) {
    for (const text of plans(reader => lexicalRecordSearch(reader, 'Acme port', { spellings: [], ...(kinds ? { kinds } : {}) }), /^WITH ranked/)) assert.match(text, winnersFirst, text);
  }
  const link = { symbol: 'ACME', issuer: null, instrument: null, identifiers: {} };
  for (const text of plans(reader => readIssuerNews(reader, link, 'Acme Widgets'), /^WITH hits/)) assert.match(text, winnersFirst, text);

  // The word lane on the background reader answers as the server's own connection does, spellings included.
  const own = store.lexicalRecordSearch('Zelensky port', { limit: 10 });
  assert.equal(own.length, 2);
  assert.deepEqual(await reads.lexical('Zelensky port', { limit: 10 }), own);
  const spellings = store.spellingVariants('Zelensky');
  assert.ok(spellings[0]?.variants.length, 'the other spelling is found');
  assert.deepEqual(await reads.spellingVariants('Zelensky'), spellings);

  // Attention: the oldest waiting article comes from the index of waiting articles.
  const attention = fs.readFileSync(new URL('../src/platform/memory/server/attention/memoryAttention.ts', import.meta.url), 'utf8');
  assert.match(attention, /INDEXED BY idx_news_projections_waiting_since/);
  const waiting = "FROM intel_news_memory_projections WHERE status='pending' AND review_status='pending'";
  const text = (db.prepare(`EXPLAIN QUERY PLAN SELECT (SELECT count(*) ${waiting}) n,(SELECT min(created_at) ${waiting.replace(' WHERE', ' INDEXED BY idx_news_projections_waiting_since WHERE')}) since`).all() as Array<{ detail: string }>).map(row => row.detail).join('\n');
  assert.equal(text.match(/COVERING INDEX/g)?.length, 2, text);
  assert.ok(Array.isArray(store.readMemoryAttention().items));

  // The search route uses the background reader for both word reads.
  const routes = fs.readFileSync(new URL('../src/features/intel-search/server/runtime/intelRuntimeRoutes.ts', import.meta.url), 'utf8');
  assert.match(routes, /lexical: \(query, options\) => memoryReads\.lexical\(query, options\)/);
  assert.match(routes, /spellings: \(query\) => memoryReads\.spellingVariants\(query\)/);

  // Stock Desk's alternative sources: the news search (seconds on a first read) holds back no other source.
  const panel = fs.readFileSync(new URL('../src/features/stock-desk/ui/components/AlternativeDataHighlights.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /await Promise/);
  assert.match(panel, /Promise\.allSettled\(\[pageviews, reporting, forum\]\)/);
} finally {
  reads.close();
  store.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log('Memory read speed: word search, issuer reporting, background word lane and attention passed.');
