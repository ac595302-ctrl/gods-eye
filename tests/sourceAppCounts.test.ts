import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createSourceAppCounts, fillSourceAppCounts, sourceAppCountsComplete } from '../src/platform/memory/server/storage/sourceAppCounts';

// Migration 80 on a store that has sources already (22 Dec 2026): it makes only tables and triggers; the sources are counted
// later in slices, a stop keeps the place, and sources that come, change or go in between are counted once.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-source-apps-')), file = path.join(directory, 'runtime.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
let store = new IntelRuntimeStore(file), db = (store as unknown as { db: import('better-sqlite3').Database }).db;
const apps = ['global-feed', 'notepad', 'world-map', 'analytics', 'stock-desk'], kinds = ['feed_item', 'app_data', 'note'];
const columns = 'id, title, source_app, source_kind, scope_key, sensitivity, encryption_state, content_hash, created_at, updated_at, quarantine_status, deleted_at';
const put = (id: number, app = apps[id % 5]) => db.prepare(`INSERT INTO intel_world_memory_sources(${columns}) VALUES (?, 'Synthetic', ?, ?, 'fixture', ?, 'plaintext', ?, ?, ?, ?, ?)`).run(
  `source-${String((id * 7919) % 100_003).padStart(6, '0')}`, app, kinds[id % 3], id % 4 ? 'public' : 'internal', `hash-${id}`, new Date(1_780_000_000_000 + Math.floor(id / 3) * 1000).toISOString(), new Date().toISOString(), id % 11 ? 'clear' : 'quarantined', id % 13 ? null : '2026-12-01');
const counted = () => db.prepare('SELECT source_app, n FROM intel_world_memory_source_apps WHERE n <> 0 ORDER BY source_app').all();
const plain = () => db.prepare("SELECT source_app, COUNT(*) n FROM intel_world_memory_sources WHERE deleted_at IS NULL AND quarantine_status = 'clear' AND source_app > '' GROUP BY source_app ORDER BY source_app").all();
/** As a store from before migration 80 finds itself after it. */
const before80 = () => {
  for (const name of ['ai', 'ad', 'out', 'in']) db.exec(`DROP TRIGGER trg_wm_source_apps_${name}`);
  db.exec('DROP TABLE intel_world_memory_source_apps; DROP TABLE intel_world_memory_source_apps_fill');
};
try {
  assert.equal(sourceAppCountsComplete(db), true, 'an empty store has nothing to count');
  db.transaction(() => { for (let id = 1; id <= 3000; id++) put(id); })();
  assert.deepEqual(counted(), plain(), 'a new store counts with each write');

  before80(); createSourceAppCounts(db);
  assert.equal(sourceAppCountsComplete(db), false); assert.deepEqual(counted(), [], 'the migration itself counts nothing');
  assert.deepEqual(store.readMemoryOrigins().counts, Object.fromEntries((plain() as Array<{ source_app: string; n: number }>).map((row) => [row.source_app, row.n])), 'meanwhile the old way gives the numbers');

  // A few slices, then a stop; the store is closed and opened again.
  const part = await fillSourceAppCounts(db, { sliceRows: 200, pauseMs: 0, maxSlices: 5 });
  assert.deepEqual([part.slices, part.complete], [5, false]);
  store.close(); store = new IntelRuntimeStore(file); db = (store as unknown as { db: import('better-sqlite3').Database }).db;
  assert.equal(sourceAppCountsComplete(db), false, 'the place is kept');

  // Changes on both sides of the place reached, between the slices.
  let state = 5; const random = (n: number) => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
  const ids = db.prepare('SELECT id FROM intel_world_memory_sources').pluck().all() as string[]; let next = 3001, slices = 0;
  for (let done = false; !done;) {
    for (let change = 0; change < 40; change++) {
      const id = ids[random(ids.length)], what = random(8);
      if (what === 0) put(next++, random(2) ? 'a-new-app' : undefined);
      else if (what === 1) db.prepare('DELETE FROM intel_world_memory_sources WHERE id = ?').run(id);
      else db.prepare(`UPDATE intel_world_memory_sources SET ${['', '', "deleted_at = '2026-12-22'", 'deleted_at = NULL', `quarantine_status = '${random(2) ? 'clear' : 'quarantined'}'`, `source_app = '${apps[random(5)]}'`,
        `source_kind = '${kinds[random(3)]}', sensitivity = '${random(2) ? 'public' : 'internal'}'`, 'updated_at = updated_at, source_app = source_app'][what]} WHERE id = ?`).run(id);
    }
    const run = await fillSourceAppCounts(db, { sliceRows: 200, pauseMs: 0, maxSlices: 1 });
    slices += run.slices; done = run.complete;
  }
  assert.ok(slices >= 8 && slices <= 14, `it went on from its place: ${slices} further slices`);
  assert.deepEqual(counted(), plain(), 'every source once');
  assert.equal(store.memoryOriginsKept(), true);
  put(next++); db.prepare("DELETE FROM intel_world_memory_sources WHERE source_app = 'notepad'").run();
  assert.deepEqual(counted(), plain()); assert.equal('notepad' in store.readMemoryOrigins().counts, false);
  assert.deepEqual(await fillSourceAppCounts(db), { slices: 0, longestMs: 0, complete: true }, 'a finished store is not counted again');

  // Quiet-moment upkeep does it, and each slice starts from its place in the index.
  before80(); createSourceAppCounts(db);
  assert.equal((await store.runStorageMaintenance()).sourceApps.complete, true); assert.deepEqual(counted(), plain());
  const plan = JSON.stringify(db.prepare(`EXPLAIN QUERY PLAN SELECT source_app, COUNT(*) FROM intel_world_memory_sources INDEXED BY idx_world_memory_sources_live_summary WHERE deleted_at IS NULL
    AND (source_kind,sensitivity,quarantine_status,source_app,created_at) > ('a','a','a','a','a') AND (source_kind,sensitivity,quarantine_status,source_app,created_at) <= ('b','b','b','b','b') GROUP BY source_app`).all());
  assert.match(plan, /SEARCH intel_world_memory_sources USING (COVERING )?INDEX idx_world_memory_sources_live_summary \(\(source_kind,sensitivity,quarantine_status,source_app,created_at\)>\(\?,\?,\?,\?,\?\) AND /);
  console.log('sourceAppCounts: an existing store is counted in slices, goes on after a stop, and counts changes in between once.');
} finally { store.close(); fs.rmSync(directory, { recursive: true, force: true }); }
