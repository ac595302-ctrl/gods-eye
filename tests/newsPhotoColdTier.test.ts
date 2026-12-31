import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { ColdSegmentCache, coldKinds, coldLocation, offloadColdPayloads, readColdBytes, registerColdKind, type ColdStorageTransport, type ColdTierContext } from '../src/platform/memory/server/coldTier/coldTier';
import { NEWS_PHOTO_COLD, newsPhotoColdKind } from '../src/platform/memory/server/newsPhotos';

// Article photos as a Google Drive offload kind (owner, 20 Dec 2026: "have the option to offload article photos to Google
// Drive (in that offload folder system-make this robust for every app feature)"). Mocked Drive; synthetic bytes only.
// Expectations: the bytes written before the offload, the owner's days (a copy one day before the card week ends), the
// mock's own stored files.
const md5 = (bytes: Buffer) => createHash('md5').update(bytes).digest('hex');
class MockDrive implements ColdStorageTransport {
  readonly provider = 'google-drive' as const;
  files = new Map<string, { bytes: Buffer; trashed: boolean; properties: Record<string, string> }>();
  next = 0; duringPut: (() => void) | null = null;
  async put(_name: string, bytes: Buffer, properties: Record<string, string>) {
    this.duringPut?.();
    const id = 'file' + (++this.next);
    this.files.set(id, { bytes: Buffer.from(bytes), trashed: false, properties });
    return { id, bytes: bytes.length, md5: md5(bytes) };
  }
  async get(id: string) { const file = this.files.get(id); if (!file || file.trashed) throw Error('File not found'); return Buffer.from(file.bytes); }
  async trash(id: string) { const file = this.files.get(id); if (file) file.trashed = true; }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'news-photo-cold-'));
const previous = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'memory');
const file = path.join(root, 'runtime.sqlite');
const store = new IntelRuntimeStore(file);
const db = new Database(file);
try {
  registerColdKind(newsPhotoColdKind());
  registerColdKind(newsPhotoColdKind());
  assert.deepEqual(coldKinds().map((kind) => kind.name), ['coldStaging', 'coldPhotos'], 'A kind registered twice is listed once, after the first kind');

  const day = 86_400_000, now = Date.parse('2026-12-20T12:00:00.000Z'), ago = (days: number) => new Date(now - days * day).toISOString();
  // Bytes that are not text: a text segment would change them.
  const photo = (seed: number) => Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0xc3, 0x28]), randomBytes(3_000 + seed)]);
  const put = db.prepare("INSERT INTO intel_news_photos(sha256, mime, width, height, bytes, data, encoder, created_at) VALUES (?, 'image/avif', 889, 500, ?, ?, 'test', ?)");
  const step = db.prepare('INSERT INTO intel_news_photo_tiers(sha256, tier, clock_at) VALUES (?, ?, ?)');
  const photos: Record<string, Buffer> = {};
  for (const [name, tier, days] of [['a', 'card', 6.5], ['b', 'card', 2], ['c', 'thumb', 10], ['d', 'card', 6.2], ['e', 'full', 6.8]] as const) {
    const sha = name.repeat(64), bytes = photo(name.charCodeAt(0));
    photos[name] = bytes; put.run(sha, bytes.length, bytes, ago(days)); step.run(sha, tier, ago(days));
  }

  const drive = new MockDrive(), key = randomBytes(32);
  const context = (transport: ColdStorageTransport | null = drive): ColdTierContext => ({ transport, memoryKey: Buffer.from(key), cache: new ColdSegmentCache(path.join(root, 'cache'), 64 * 1024 * 1024) });
  assert.equal((await offloadColdPayloads(db, context(), { now })).state, 'off', 'Nothing moves until the owner turns a switch on');
  store.saveStorageSettings({ coldPhotos: 'on' });
  assert.equal(store.readStorageSettings().coldTier, 'off', 'The photo switch is its own');
  assert.equal((await offloadColdPayloads(db, context(null), { now })).state, 'not-connected');

  // One photo is removed while its segment is on the way: it is not recorded, the others are.
  drive.duringPut = () => { db.prepare('DELETE FROM intel_news_photo_tiers WHERE sha256 = ?').run('d'.repeat(64)); db.prepare('DELETE FROM intel_news_photos WHERE sha256 = ?').run('d'.repeat(64)); };
  const moved = await offloadColdPayloads(db, context(), { now });
  drive.duringPut = null;
  assert.equal(moved.state, 'offloaded', moved.message);
  assert.deepEqual([moved.kind, moved.rows, moved.freedBytes], ['coldPhotos', 2, 0], 'Card and full photos in their last card day get a Drive copy; nothing local is emptied');
  const at = (name: string) => coldLocation(db, NEWS_PHOTO_COLD.table, NEWS_PHOTO_COLD.column, name.repeat(64));
  assert.ok(at('a') && at('e'), 'a (card, 6.5 days) and e (full, 6.8 days) are in Drive');
  assert.equal(at('b'), undefined, 'A card photo with days left in its week waits');
  assert.equal(at('c'), undefined, 'A thumb photo has no larger copy to keep');
  assert.equal(at('d'), undefined, 'A photo removed meanwhile is not recorded');
  assert.ok((db.prepare('SELECT data FROM intel_news_photos WHERE sha256 = ?').get('a'.repeat(64)) as { data: Buffer }).data.equals(photos.a), 'The local photo is untouched');
  const segment = [...drive.files.values()].find((stored) => stored.properties.godsEyeColdKind === 'coldPhotos');
  assert.ok(segment && !segment.trashed, 'The segment is named by its kind in Drive');

  // The Drive copy comes back byte for byte, also when the local copy was made smaller since.
  db.prepare("UPDATE intel_news_photos SET data = x'00', bytes = 1 WHERE sha256 = ?").run('a'.repeat(64));
  const fresh = context();
  fs.rmSync(path.join(root, 'cache'), { recursive: true, force: true });
  const back = await readColdBytes(db, fresh, NEWS_PHOTO_COLD.table, NEWS_PHOTO_COLD.column, 'a'.repeat(64));
  assert.ok(back?.equals(photos.a), 'The bytes read back from Drive are the bytes that went');
  assert.equal(await readColdBytes(db, fresh, NEWS_PHOTO_COLD.table, NEWS_PHOTO_COLD.column, 'b'.repeat(64)), undefined, 'A photo with no Drive copy reads as none');

  // A second run finds nothing more; a day later b is due.
  assert.equal((await offloadColdPayloads(db, context(), { now })).state, 'nothing-to-move');
  const later = await offloadColdPayloads(db, context(), { now: now + 5 * day });
  assert.deepEqual([later.state, later.rows], ['offloaded', 1]);
  assert.ok(at('b'));
  // The collect reads the step table through its index and each copy check through the cold rows' key.
  const plan = (db.prepare(`EXPLAIN QUERY PLAN SELECT t.sha256 FROM intel_news_photo_tiers t INDEXED BY idx_news_photo_tiers_due CROSS JOIN intel_news_photos p ON p.sha256 = t.sha256
    WHERE t.tier = 'card' AND t.clock_at < '9' AND NOT EXISTS (SELECT 1 FROM memory_cold_rows c WHERE c.table_name = 'intel_news_photos' AND c.column_name = 'data' AND c.row_id = t.sha256) ORDER BY t.clock_at LIMIT 5`).all() as { detail: string }[]).map((row) => row.detail).join(' | ');
  assert.match(plan, /idx_news_photo_tiers_due/); assert.match(plan, /sqlite_autoindex_memory_cold_rows_1|PRIMARY KEY/); assert.doesNotMatch(plan, /SCAN c\b|SCAN memory_cold_rows/);
} finally {
  db.close(); store.close();
  if (previous === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR; else process.env.GODS_EYE_WORLD_MEMORY_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('News photo offload: a Drive copy of each photo before it goes below card size, byte for byte, behind the owner\'s own switch.');
process.exit(0);
