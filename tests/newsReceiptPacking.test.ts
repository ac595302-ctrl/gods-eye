import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';

// News receipts packed (5 Dec 2026, coldJson.ts): the actor resolver's results and the details of projection events.
// With packing on, the packing pass fills the coverage column as it packs, every reader returns what it returned before,
// the repair query and the review search still work, new receipts are written packed, and the event retention pass
// records the same digest and summary of a packed event as of its text. Synthetic news only.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-receipts-'));
process.env.GODS_EYE_DATA_DIR = folder;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(folder, 'world-memory');
delete process.env.GODS_EYE_PACK_NEWS_RECEIPTS; // packing is on unless the setting says 0 (6 Dec 2026)
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { coldJson, migrateColdJson, packNewsReceipt } = await import('../src/platform/memory/server/storage/coldJson');
const { NEWS_ACTOR_COVERAGE } = await import('../src/features/global-feed/server/canonical/newsActorMentions');
const { compactProjectionEvents } = await import('../src/platform/memory/server/storage/projectionEventRetention');
const store = new IntelRuntimeStore(path.join(folder, 'runtime.sqlite')), db = (store as any).db as Database.Database;
const all = (sql: string, ...values: unknown[]) => db.prepare(sql).all(...values) as any[];
const one = (sql: string, ...values: unknown[]) => db.prepare(sql).get(...values) as any;
let counter = 0;
const PEOPLE = ['President Trump', 'Tesla CEO Elon Musk', 'Mira Solano', 'Tomas Reyna', 'a harbour official'];
function publication(title: string) {
  const observed = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-receipts', url: `https://example.com/receipts/${++counter}`, title, summary: title, content: title, publisher: 'Synthetic Receipts Wire', topic: 'WORLD' } as any);
  store.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic receipt qualification.' });
  store.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Exercise the real admission path.' });
  store.projectCanonicalNewsActors(observed.projection.id);
  return observed.projection.id as string;
}
try {
  const ids = Array.from({ length: 90 }, (_, n) => publication(`${PEOPLE[n % PEOPLE.length]} discusses the ${['harbour', 'railway', 'market'][n % 3]} plan, report ${n}`));
  const view = () => JSON.stringify({
    details: ids.slice(0, 30).map(id => store.getCanonicalNewsProjectionDetail(id)!.events),
    review: store.listCanonicalNewsActorReview({ includeResolved: true, limit: 25 }),
    search: store.listCanonicalNewsActorReview({ includeResolved: true, limit: 25, query: 'mira solano' }).records.map((row: any) => row.projectionId),
    replays: ids.slice(0, 20).map(id => store.projectCanonicalNewsActors(id)),
  });
  const before = view();
  assert.equal(all("SELECT 1 FROM intel_news_actor_projections WHERE typeof(result_json)!='text'").length, 0, 'nothing is packed before the dictionaries exist');
  const plain = {
    actors: all('SELECT rowid, result_json value FROM intel_news_actor_projections ORDER BY rowid'),
    events: all('SELECT rowid, details_json value FROM intel_news_memory_projection_events ORDER BY rowid'),
  };
  // Rows written before migration 74 have no coverage column yet: the pass fills it from their text.
  const names = Object.fromEntries(all('SELECT rowid, mention_text FROM intel_news_actor_projections').map(row => [row.rowid, row.mention_text]));
  assert.ok(Object.values(names).some(text => String(text).includes('mira solano')), 'a new receipt records its names');
  db.prepare('UPDATE intel_news_actor_projections SET coverage_version=NULL, mention_text=NULL').run();

  const run = await migrateColdJson(db, { pauseMs: 0, minimumSamples: 50, sliceRows: 17 });
  assert.equal(run.complete, true);
  assert.ok(run.storedBytes < run.plainBytes * 0.5, `${run.plainBytes} -> ${run.storedBytes}`);
  for (const purpose of ['actor-result', 'projection-event']) assert.ok(one('SELECT 1 FROM memory_codec_dictionaries WHERE purpose=?', purpose), purpose);
  const packedActors = all('SELECT rowid, result_json value, coverage_version FROM intel_news_actor_projections ORDER BY rowid');
  assert.ok(packedActors.every(row => Buffer.isBuffer(row.value)), 'every actor result is packed');
  const versions = plain.actors.map(row => JSON.parse(row.value).coverageVersion);
  assert.equal(versions.length, ids.length);
  assert.ok(versions.every(version => version === NEWS_ACTOR_COVERAGE), 'original receipts record the current actor policy');
  assert.deepEqual(packedActors.map(row => row.coverage_version), versions, 'the pass restores each coverage from its original receipt');
  assert.deepEqual(Object.fromEntries(all('SELECT rowid, mention_text FROM intel_news_actor_projections').map(row => [row.rowid, row.mention_text])), names, 'and the same names a new receipt records');
  assert.deepEqual(packedActors.map(row => [row.rowid, coldJson(db).text(row.value)]), plain.actors.map(row => [row.rowid, row.value]));
  const packedEvents = all('SELECT rowid, details_json value FROM intel_news_memory_projection_events ORDER BY rowid');
  assert.ok(packedEvents.length > 300 && packedEvents.every((row, n) => Buffer.isBuffer(row.value) || plain.events[n].value.length < 160), 'event details are packed; shorter text stays text');
  assert.deepEqual(packedEvents.map(row => [row.rowid, coldJson(db).text(row.value)]), plain.events.map(row => [row.rowid, row.value]));
  assert.equal(view(), before, 'readers see what they saw');
  assert.equal((await store.repairCanonicalNewsActors({ limit: 25 })).remaining, 0, 'packed current receipts need no repair, and the query reads none of their JSON');

  // New receipts are written packed, with their coverage.
  const fresh = publication('Mira Solano opens a new harbour office');
  const row = one('SELECT result_json, coverage_version FROM intel_news_actor_projections WHERE projection_id=?', fresh);
  assert.ok(Buffer.isBuffer(row.result_json)); assert.equal(row.coverage_version, NEWS_ACTOR_COVERAGE);
  const freshEvents = all('SELECT details_json FROM intel_news_memory_projection_events WHERE projection_id=?', fresh);
  assert.ok(freshEvents.length >= 3 && freshEvents.every(event => Buffer.isBuffer(event.details_json) || event.details_json.length < 160), 'new event details are written packed');
  assert.ok(freshEvents.some(event => Buffer.isBuffer(event.details_json)));
  assert.equal(typeof store.getCanonicalNewsProjectionDetail(fresh)!.events[0].details.revisionId, 'string', 'a packed new event reads with its details');
  // GODS_EYE_PACK_NEWS_RECEIPTS=0 keeps a new receipt as text, read at write time.
  const sample = coldJson(db).text(row.result_json)!;
  process.env.GODS_EYE_PACK_NEWS_RECEIPTS = '0';
  assert.equal(packNewsReceipt(db, 'actor-result', sample), sample, 'the off setting writes text');
  delete process.env.GODS_EYE_PACK_NEWS_RECEIPTS;
  assert.ok(Buffer.isBuffer(packNewsReceipt(db, 'actor-result', sample)), 'with no setting a receipt is packed');

  // Retention reads a packed event as its text: the same digest and summary as before packing.
  // (These synthetic articles were approved by hand; retention compacts only the automatic policy's events, so they are
  // relabelled as that policy's here, in both stores alike.)
  db.prepare("UPDATE intel_news_memory_projection_events SET actor='server-policy:canonical-news-auto-project-v1' WHERE event_type IN ('approved','projection_started','projected')").run();
  const copy = path.join(folder, 'copy.sqlite');
  await db.backup(copy);
  const Sqlite = (await import('better-sqlite3')).default, text = new Sqlite(copy);
  const unpack = text.prepare('UPDATE intel_news_memory_projection_events SET details_json=? WHERE rowid=?');
  for (const event of text.prepare('SELECT rowid, details_json FROM intel_news_memory_projection_events').all() as any[]) unpack.run(coldJson(db).text(event.details_json), event.rowid);
  const options = { olderThanMs: 0, now: Date.now() + 60_000, pauseMs: 0 };
  assert.ok((await compactProjectionEvents(db, options)).removedEvents > 0);
  await compactProjectionEvents(text, options);
  const receipts = (handle: Database.Database) => handle.prepare('SELECT projection_id, sha256, summary_json FROM intel_news_projection_event_compactions ORDER BY projection_id').all();
  assert.deepEqual(receipts(db), receipts(text), 'packed and text events compact to the same receipts');
  assert.ok(String((receipts(db)[0] as any).summary_json).includes('revisionId'), 'the summary keeps the identifiers inside packed details');
  text.close();
  console.log('News receipt packing: coverage column, readers, repair, review search, new writes and retention digests passed.');
} finally {
  store.close();
  fs.rmSync(folder, { recursive: true, force: true });
  delete process.env.GODS_EYE_PACK_NEWS_RECEIPTS;
}
