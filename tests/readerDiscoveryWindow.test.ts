import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
// Background Reader discovery (7 Dec 2026). On the installed build the first scan after the daily budget reset stalled
// the server thread 12 to 20 s every day: the scan read every projected revision in the whole history on the server
// thread. It now reads only the window's projections from their (status, updated_at) index, in a pinned join order,
// on the read-only long-scan worker. The candidates are the same as the direct read.
const root = await mkdtemp(path.join(os.tmpdir(), 'gods-eye-reader-discovery-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite') });
const [{ IntelRuntimeStore }, { WorldMemoryReadService }, { DEFAULT_BACKGROUND_READER }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/platform/memory/server/worldMemoryReadService'), import('../src/shared/backgroundReader')]);
const memory = new IntelRuntimeStore(path.join(root, 'fixture.sqlite'));
const db = (memory as unknown as { db: import('better-sqlite3').Database }).db;
let n = 0;
function publication(publisher: string) {
  const observed = memory.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-reader-discovery', url: `https://example.com/discovery/${++n}`,
    title: 'Harbor council update ' + n, summary: 'Public pier update.', publisher, topic: 'WORLD' });
  memory.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic discovery check.' });
  memory.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Synthetic discovery check.' });
  return observed;
}
const reads = new WorldMemoryReadService(memory);
try {
  const recent = [publication('Fixture News'), publication('Fixture News'), publication('Second Desk')];
  // An article from three weeks ago: its revision and projection are both older than the one-week window.
  const old = publication('Fixture News'), weeksAgo = new Date(Date.now() - 21 * 86_400_000).toISOString();
  db.prepare('UPDATE intel_news_article_revisions SET created_at=? WHERE id=?').run(weeksAgo, old.revision.id);
  db.prepare('UPDATE intel_news_memory_projections SET created_at=?, updated_at=? WHERE id=?').run(weeksAgo, weeksAgo, old.projection.id);
  const settings = { ...DEFAULT_BACKGROUND_READER, enabled: true, maxAgeHours: 168 };

  const direct = memory.readerAnalysisCandidates(settings);
  assert.deepEqual(direct.map(row => row.revisionId).sort(), recent.map(item => item.revision.id).sort(), 'the window holds the three recent articles');
  const fromWorker = await reads.readerCandidates(settings);
  assert.deepEqual(fromWorker, direct, 'the long-scan worker returns the same candidates in the same order');
  const balanced = await reads.readerCandidates({ ...settings, priority: 'balanced' });
  assert.equal(balanced.length, 3);
  // Publishers are stored as their normalized ids.
  assert.deepEqual((await reads.readerCandidates({ ...settings, publishers: ['second-desk'] })).map(row => row.publisher), ['second-desk']);

  // The plan starts from the window's projections in their index; no table is scanned whole.
  let sql = '';
  const prepare = db.prepare.bind(db);
  (db as unknown as { prepare: typeof db.prepare }).prepare = ((text: string) => { if (text.includes('WITH candidates')) sql = text; return prepare(text); }) as typeof db.prepare;
  try { memory.readerAnalysisCandidates(settings); } finally { (db as unknown as { prepare: typeof db.prepare }).prepare = prepare; }
  const since = new Date(Date.now() - 168 * 3_600_000).toISOString();
  const plan = (db.prepare('EXPLAIN QUERY PLAN ' + sql).all(since, since) as Array<{ detail: string }>).map(row => row.detail);
  const first = plan.find(line => /\b(SCAN|SEARCH) p\b/.test(line)) || '';
  assert.match(first, /SEARCH p USING (COVERING )?INDEX idx_news_projections_status_order \(status=\? AND updated_at>\?\)/, plan.join('\n'));
  assert.ok(!plan.some(line => /^SCAN (p|r|a|s)\b/.test(line)), 'no whole-table scan: ' + plan.join(' | '));
  for (const alias of ['r', 'a', 's']) assert.ok(plan.some(line => new RegExp(`SEARCH ${alias} USING (INTEGER PRIMARY KEY|INDEX|COVERING INDEX|PRIMARY KEY)`).test(line)), alias + ' is read by key: ' + plan.join(' | '));

  // 22 Dec 2026: one read service for each store, whoever asks; and a scan only when it can add work.
  const { memoryReadsFor } = await import('../src/platform/memory/server/sharedMemoryReads');
  assert.equal(memoryReadsFor(memory), memoryReadsFor(memory));
  const { BackgroundReaderAnalysis } = await import('../src/features/article-reader/server/backgroundAnalysis');
  const { ReaderAnalysisStore } = await import('../src/features/article-reader/server/analysisStore');
  const cache = new ReaderAnalysisStore(path.join(root, 'analysis.sqlite'));
  let scans = 0;
  const background = new BackgroundReaderAnalysis({ memory, cache, service: { isBusy: false } as any, resourceAvailable: async () => true,
    publisherText: async () => { throw new Error('Unexpected publisher request'); }, discover: async () => { scans++; return []; } });
  cache.configure({ ...settings, batchSize: 2 } as any);
  const tick = async () => { (background as any).nextScan = 0; await (background as any).tick(); };
  try {
    await tick(); assert.equal(scans, 1, 'at the start');
    await tick(); await tick(); assert.equal(scans, 1, 'no News joined Memory since: the same candidates');
    publication('Third Desk'); await tick(); assert.equal(scans, 2, 'an article joined');
    await background.configure({ ...settings, batchSize: 3 }); await tick(); assert.equal(scans, 3, 'the selection changed');
  } finally { await background.dispose(); }
  console.log('readerDiscoveryWindow: window index, pinned order, worker parity');
} finally {
  reads.close();
  memory.close?.();
  await rm(root, { recursive: true, force: true });
}
