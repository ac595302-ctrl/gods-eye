import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { repairMarketRecordPresentation } from '../src/features/stock-desk/server/market/workspaceMemory';

// One-time maintenance passes remember how far they got, so a restart does not repeat a pass that changed nothing.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-markers-')); const dbPath = path.join(dir, 'memory.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(dir, 'world-memory');
let store = new IntelRuntimeStore(dbPath); store.close();
// Two records: an untyped News article (to be typed) and an unrelated record.
const seed = new Database(dbPath); const now = new Date().toISOString();
const insert = seed.prepare('INSERT INTO intel_world_memory_objects(id,canonical_key,kind,display_label,normalized_label,metadata_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
insert.run('a1', 'upstream:evidence:canonical-news-article:a1', 'evidence', 'Article', 'article', JSON.stringify({ upstreamId: 'canonical-news-article:a1' }), now, now);
insert.run('n1', 'note:n1', 'evidence', 'Note', 'note', '{}', now, now); seed.close();
store = new IntelRuntimeStore(dbPath);
const high = store.objectsHighWatermark(); assert.equal(high, 2);
assert.equal(store.typeNewsArticleRecords(2000), 1, 'the untyped article is typed');
while (store.typeNewsArticleRecords(2000) > 0) { /* converge */ }
assert.equal(store.maintenanceMarker('newsArticleTypingThrough'), String(high), 'the typing pass records how far it checked');
assert.deepEqual(repairMarketRecordPresentation(store, 60), { snapshots: 0, instruments: 0, more: false });
assert.equal(store.maintenanceMarker('marketRepairThrough'), String(high), 'an empty repair records the watermark');
store.close();
store = new IntelRuntimeStore(dbPath);
const calls: string[] = []; const spy = new Proxy(store, { get: (target, key) => { if (key === 'listMarketPresentationRepairs') calls.push('scan'); const value = (target as any)[key]; return typeof value === 'function' ? value.bind(target) : value; } });
assert.equal(store.typeNewsArticleRecords(2000), 0, 'after a restart with no new records the typing pass does nothing');
repairMarketRecordPresentation(spy as never, 60);
assert.deepEqual(calls, [], 'after a restart with no new records the Stock Desk repair does not scan');
store.close(); fs.rmSync(dir, { recursive: true, force: true });
console.log('Maintenance marker tests passed.');
