import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import http from 'node:http';
import express from 'express';
import { registerMemoryStorageRoutes } from '../src/platform/memory/server/storage/storageRoutes';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { ColdSegmentCache, ColdValueUnavailable, type ColdStorageTransport, type ColdTierContext } from '../src/platform/memory/server/coldTier/coldTier';
import { coldTierKey, openManifest } from '../src/platform/memory/server/coldTier/coldSegment';
import { encodePayload } from '../src/platform/memory/server/storage/payloadCodec';
import { stagingBatchPayload } from '../src/platform/memory/server/storage/stagingBatchPayloads';
import { exportMemoryArchive, restoreMemoryArchive } from '../src/platform/memory/server/memoryArchive';
import { createDriveColdTransport } from '../src/features/external-apps/server/drive/driveColdTransport';
import { DRIVE_BACKUP_SCOPE } from '../src/features/external-apps/server/drive/driveApi';
import { DriveError } from '../src/features/external-apps/server/drive/driveUpload';

// Google Drive cold tier, first slice (27 Nov 2026), against a mocked Drive. No network and no operator data.
// Expectations: payload texts captured before offload, the mock's own stored bytes and MD5s, and Drive API shapes.
const md5 = (bytes: Buffer) => createHash('md5').update(bytes).digest('hex');
class MockDrive implements ColdStorageTransport {
  readonly provider = 'google-drive' as const;
  files = new Map<string, { name: string; bytes: Buffer; properties: Record<string, string>; trashed: boolean }>();
  gets = 0; next = 0; offline = false;
  wrongMd5 = false; corruptReads = false; failPut: Error | null = null; duringPut: (() => void) | null = null;
  async put(name: string, bytes: Buffer, properties: Record<string, string>) {
    if (this.failPut) throw this.failPut;
    this.duringPut?.();
    const id = 'file' + (++this.next);
    this.files.set(id, { name, bytes: Buffer.from(bytes), properties, trashed: false });
    return { id, bytes: bytes.length, md5: this.wrongMd5 ? '0'.repeat(32) : md5(bytes) };
  }
  async get(id: string, maxBytes: number) {
    if (this.offline) throw new DriveError('Lost the connection to Google Drive: offline');
    this.gets++;
    const file = this.files.get(id);
    if (!file || file.trashed) throw new DriveError('Google Drive could not read a Memory cold-tier file: File not found', 404);
    if (file.bytes.length > maxBytes) throw new DriveError('larger than recorded');
    const bytes = Buffer.from(file.bytes);
    if (this.corruptReads) bytes[bytes.length >> 1] ^= 0xff;
    return bytes;
  }
  async trash(id: string) { const file = this.files.get(id); if (file) file.trashed = true; }
  live() { return [...this.files.values()].filter((file) => !file.trashed); }
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-cold-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const file = path.join(directory, 'runtime.sqlite');
const LATER = Date.now() + 40 * 86_400_000; // receipts are then older than the 30-day default
try {
  const store = new IntelRuntimeStore(file);
  const db = (store as any).db as Database.Database;
  for (let n = 0; n < 12; n++) {
    const ingested = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'unified-news:cold', url: `https://example.com/cold/${n}`, title: `Transit agency budget hearing ${n} on fares`, summary: `Hearing summary ${n}.`, content: `Hearing evidence ${n}. `.repeat(30), publisher: 'Example News', topic: 'WORLD' });
    store.reviewCanonicalNewsProjection(ingested.projection.id, { decision: 'approve', actor: 'test-operator', reason: 'cold fixture' });
    store.promoteCanonicalNewsProjection(ingested.projection.id, { actor: 'test-operator', reason: 'cold fixture' });
  }
  const receipts = db.prepare("SELECT id FROM intel_world_memory_staging_batches WHERE status = 'completed' AND payload_z IS NOT NULL ORDER BY rowid").all() as Array<{ id: string }>;
  const original = new Map(receipts.map(({ id }) => [id, stagingBatchPayload(db, db.prepare('SELECT * FROM intel_world_memory_staging_batches WHERE id = ?').get(id) as any)!]));
  assert.ok(receipts.length >= 12);
  const memoryKey = Buffer.from(fs.readFileSync(path.join(directory, 'world-memory', '.world-memory-key'), 'utf8').trim(), 'base64');
  const drive = new MockDrive();
  const cacheDir = path.join(directory, 'cache');
  const context = (overrides: Partial<ColdTierContext> = {}): ColdTierContext => ({ transport: drive, memoryKey: Buffer.from(memoryKey), cache: new ColdSegmentCache(cacheDir, 512 * 1024 * 1024), ...overrides });
  const localPayloads = () => Number((db.prepare("SELECT count(*) n FROM intel_world_memory_staging_batches WHERE status = 'completed' AND payload_z IS NOT NULL").get() as { n: number }).n);

  // 1. Off by default; then, when on: not connected, no key, young receipts.
  assert.equal(store.readStorageSettings().coldTier, 'off');
  assert.deepEqual((await store.runStorageMaintenance({ now: LATER, coldTier: () => context() })).coldTier, { state: 'off' });
  assert.equal(drive.files.size, 0, 'nothing is uploaded while the switch is off');
  store.saveStorageSettings({ coldTier: 'on' });
  assert.equal((await store.runStorageMaintenance({ now: LATER, coldTier: () => context({ transport: null }) })).coldTier.state, 'not-connected');
  assert.equal((await store.runStorageMaintenance({ now: LATER, coldTier: () => context({ memoryKey: null }) })).coldTier.state, 'no-key');
  assert.equal((await store.runStorageMaintenance({ coldTier: () => context() })).coldTier.state, 'nothing-to-move', 'receipts younger than 30 days stay local');
  assert.equal((await store.runStorageMaintenance({ maxMs: 0, coldTier: () => context() })).coldTier.state, 'deferred', 'a run out of time before this step says so, not off');

  // 2. A failed upload or verification changes nothing locally; files that reached Drive go to its trash.
  for (const [label, arrange, expected] of [
    ['quota', () => { drive.failPut = new DriveError('Google Drive is full. Free space in Drive or keep fewer backups, then retry.', 403, 'storage_full'); }, /Google Drive is full/],
    ['md5', () => { drive.wrongMd5 = true; }, /different file than was sent/],
    ['read-back', () => { drive.corruptReads = true; }, /content address|authentication|differs/],
  ] as Array<[string, () => void, RegExp]>) {
    arrange();
    const result = (await store.runStorageMaintenance({ now: LATER, coldTier: () => context() })).coldTier;
    assert.equal(result.state, 'failed', label); assert.match(result.message || '', expected, label);
    assert.equal(localPayloads(), receipts.length, `${label}: every payload is still local`);
    assert.equal(drive.live().length, 0, `${label}: no unverified file is left in Drive`);
    drive.failPut = null; drive.wrongMd5 = false; drive.corruptReads = false;
  }

  // 3. Verified offload. One receipt changes while its segment uploads: it stays local.
  const changing = receipts[3].id;
  drive.duringPut = () => {
    drive.duringPut = null;
    db.prepare('UPDATE intel_world_memory_staging_batches SET payload_z = ? WHERE id = ?').run(encodePayload(original.get(changing)!, undefined, 5), changing);
  };
  const offload = (await store.runStorageMaintenance({ now: LATER, coldTier: () => context() })).coldTier;
  assert.equal(offload.state, 'offloaded', offload.message);
  assert.equal(offload.rows, receipts.length - 1);
  assert.equal(localPayloads(), 1, 'only the receipt that changed during the upload is still local');
  const [segmentFile, manifestFile] = drive.live();
  assert.equal(segmentFile.properties.godsEyeColdSegment, offload.segmentId);
  assert.equal(createHash('sha256').update(segmentFile.bytes).digest('hex'), offload.segmentId, 'the Drive name is the content address');
  assert.ok(!segmentFile.bytes.includes(Buffer.from('Transit agency budget hearing')), 'Drive holds ciphertext, not the payload text');
  assert.ok(segmentFile.bytes.length < offload.plainBytes! / 2, `compressed before encryption: ${segmentFile.bytes.length} of ${offload.plainBytes} bytes`);
  const manifest = openManifest(coldTierKey(memoryKey), manifestFile.bytes);
  assert.deepEqual([manifest.version, manifest.segments.length, manifest.segments[0].id, manifest.segments[0].rows], [1, 1, offload.segmentId, receipts.length - 1]);

  // 4. Reads: synchronous readers refuse a cold value; the async read fetches it, verifies it and uses the cache.
  const cold = receipts[0].id;
  assert.throws(() => stagingBatchPayload(db, db.prepare('SELECT * FROM intel_world_memory_staging_batches WHERE id = ?').get(cold) as any), ColdValueUnavailable);
  const gets = drive.gets;
  const first = await store.readStagingBatchPayload(cold, context());
  assert.deepEqual(first, { payload: original.get(cold), location: 'google-drive' });
  assert.equal(drive.gets, gets, 'served from the cache filled at offload, without a Drive request');
  fs.rmSync(cacheDir, { recursive: true, force: true });
  const fetched = await Promise.all(receipts.slice(0, 6).filter(({ id }) => id !== changing).map(({ id }) => store.readStagingBatchPayload(id, context())));
  assert.equal(drive.gets, gets + 1, 'concurrent reads of one segment make one Drive request');
  for (const [index, value] of fetched.entries()) assert.equal(value!.payload, original.get(receipts.filter(({ id }) => id !== changing)[index].id));
  assert.deepEqual(await store.readStagingBatchPayload(changing, context()), { payload: original.get(changing), location: 'local' });
  assert.equal(store.promoteCanonicalNewsProjection((db.prepare('SELECT id FROM intel_news_memory_projections WHERE promotion_batch_id = ?').get(cold) as { id: string }).id, { actor: 'test-operator' }).replayed, true, 'replay does not need the cold payload');
  // Offline: a clear error, nothing lost; a retry after reconnecting works.
  fs.rmSync(cacheDir, { recursive: true, force: true });
  drive.offline = true;
  await assert.rejects(store.readStagingBatchPayload(cold, context()), (error: Error) => error instanceof ColdValueUnavailable && /stored in Google Drive/.test(error.message));
  await assert.rejects(store.readStagingBatchPayload(cold, context({ transport: null })), /Connect Google Drive/);
  drive.offline = false;
  assert.equal((await store.readStagingBatchPayload(cold, context()))!.payload, original.get(cold));

  // 5. A second segment: the manifest moves to v2 and v1 goes to the trash; the cache keeps the most recent segment.
  db.prepare('UPDATE intel_world_memory_staging_batches SET payload_z = ? WHERE id = ?').run(encodePayload(original.get(changing)!), changing);
  const second = (await store.runStorageMaintenance({ now: LATER, coldTier: () => context() })).coldTier;
  assert.equal(second.state, 'offloaded'); assert.equal(second.rows, 1); assert.equal(second.manifestVersion, 2);
  assert.equal(localPayloads(), 0);
  assert.equal([...drive.files.values()].filter((entry) => entry.properties.godsEyeColdManifest && !entry.trashed).length, 1, 'one live manifest');
  assert.equal([...drive.files.values()].find((entry) => entry.properties.godsEyeColdManifest === '1')!.trashed, true);
  const small = new ColdSegmentCache(path.join(directory, 'small-cache'), segmentFile.bytes.length + 64);
  await store.readStagingBatchPayload(cold, context({ cache: small }));
  await store.readStagingBatchPayload(changing, context({ cache: small }));
  assert.deepEqual(small.entries().map((entry) => entry.id), [second.segmentId], 'least recently used segment evicted at the bound');

  // 6. Honest sizes: Drive bytes are the mock's stored segment and manifest bytes; total = local + Drive.
  const usage = store.storageUsage(new ColdSegmentCache(cacheDir, 512 * 1024 * 1024));
  const driveBytes = drive.live().reduce((sum, entry) => sum + entry.bytes.length, 0);
  assert.equal(usage.googleDrive.bytes, driveBytes);
  assert.equal(usage.googleDrive.values, receipts.length);
  assert.equal(usage.googleDrive.segments, 2);
  assert.equal(usage.local.databaseBytes, fs.statSync(file).size);
  assert.equal(usage.totalBytes, usage.local.totalBytes + usage.googleDrive.bytes);
  assert.equal(usage.settings.coldTier, 'on');

  // 6b. Routes: sizes and settings for the local operator; a cold read without Drive is a 503 with a retry hint.
  {
    const app = express(); app.use(express.json());
    const pass: express.RequestHandler = (_req, _res, next) => next();
    registerMemoryStorageRoutes(app, store, pass, pass);
    const server = http.createServer(app); await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const status = await (await fetch(base + '/api/world-memory/storage')).json() as any;
      assert.equal(status.googleDrive.values, receipts.length); assert.equal(status.settings.coldTier, 'on');
      assert.equal(status.googleDrive.connected, false, 'no Drive transport is registered in this test');
      const saved = await (await fetch(base + '/api/world-memory/storage/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coldTierAfterDays: 3, projectionEventRetention: 'on' }) })).json() as any;
      assert.equal(saved.settings.coldTierAfterDays, 30, 'an out-of-range value is refused'); assert.equal(saved.settings.projectionEventRetention, 'on');
      await fetch(base + '/api/world-memory/storage/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectionEventRetention: 'off' }) });
      assert.equal((await fetch(base + '/api/world-memory/storage/receipts/none/payload')).status, 404);
      const denied = await fetch(base + `/api/world-memory/storage/receipts/${encodeURIComponent(cold)}/payload`, { headers: { authorization: 'Bearer gek_v1.token' } });
      assert.equal(denied.status, 403, 'workspace API tokens cannot read storage routes');
      const unavailable = await fetch(base + `/api/world-memory/storage/receipts/${encodeURIComponent(cold)}/payload`);
      assert.equal(unavailable.status, 503, 'no Drive transport is registered in this test');
      assert.deepEqual([(await unavailable.json() as any).retryable], [true]);
    } finally { server.close(); }
  }

  // 7. Disposable-profile restore: export, restore into a new folder, open it as a store, read cold values back.
  db.pragma('wal_checkpoint(TRUNCATE)');
  fs.mkdirSync(path.join(directory, 'export'));
  const exported = await exportMemoryArchive({ databasePath: file, directory: path.join(directory, 'export'), passphrase: 'cold tier restore passphrase', memoryKey: memoryKey.toString('base64') });
  assert.deepEqual(exported.coldValuesNotIncluded, { count: receipts.length, bytes: [...original.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0), segments: 2 });
  const restored = await restoreMemoryArchive({ archive: path.join(directory, 'export', 'memory.gememory'), directory: path.join(directory, 'restore'), passphrase: 'cold tier restore passphrase' });
  process.env.GODS_EYE_WORLD_MEMORY_DIR = restored.worldMemoryRoot;
  const restoredStore = new IntelRuntimeStore(restored.databasePath);
  const restoredKey = Buffer.from(fs.readFileSync(path.join(restored.worldMemoryRoot, '.world-memory-key'), 'utf8').trim(), 'base64');
  for (const { id } of receipts) assert.equal((await restoredStore.readStagingBatchPayload(id, context({ memoryKey: restoredKey, cache: new ColdSegmentCache(path.join(directory, 'restore-cache'), 1 << 30) })))!.payload, original.get(id));
  // Revoked access: a 401 from Drive is a clear unavailable error, and the restored profile is unchanged.
  const revoked: ColdStorageTransport = { ...drive, provider: 'google-drive', put: drive.put.bind(drive), trash: drive.trash.bind(drive), get: async () => { throw new DriveError('Google Drive access was removed or expired. Reconnect Google Drive.', 401, 'unauthorized'); } };
  await assert.rejects(restoredStore.readStagingBatchPayload(receipts[1].id, context({ transport: revoked, memoryKey: restoredKey, cache: new ColdSegmentCache(path.join(directory, 'empty-cache'), 1 << 30) })), /Reconnect Google Drive/);
  (restoredStore as any).db.close();
  db.close();

  // 8. The Drive adapter: drive.file folder, cold appProperties, resumable upload, bounded read, trash; null offline.
  const requests: Array<{ method: string; url: string; body?: string; range?: string }> = [];
  const fakeFetch = (async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET', headers = (init.headers || {}) as Record<string, string>;
    requests.push({ method, url, body: typeof init.body === 'string' ? init.body : undefined, range: headers['Content-Range'] });
    if (url.includes('/files/folder1?fields=id,trashed')) return new Response(JSON.stringify({ id: 'folder1' }), { status: 200 });
    if (method === 'POST' && url.includes('uploadType=resumable')) return new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=u1' } });
    if (method === 'PUT') return new Response(JSON.stringify({ id: 'seg1', size: '5', md5Checksum: md5(Buffer.from('bytes')) }), { status: 200 });
    if (url.endsWith('/files/seg1?alt=media')) return new Response(Buffer.from('bytes'), { status: 200 });
    if (method === 'PATCH') return new Response(JSON.stringify({ id: 'seg1' }), { status: 200 });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  let connected = true;
  const tokens = { current: () => connected ? { accessToken: 't', scope: DRIVE_BACKUP_SCOPE } : undefined, valid: async () => ({ accessToken: 't' }), hasBackupScope: (token: any) => token?.scope === DRIVE_BACKUP_SCOPE } as any;
  const provider = createDriveColdTransport({ tokens, store: { read: () => ({ folderId: 'folder1' }), saveFolder: () => {} } as any, fetcher: fakeFetch });
  const transport = provider()!;
  assert.deepEqual(await transport.put('memory-cold-x.seg', Buffer.from('bytes'), { godsEyeColdSegment: 'x' }), { id: 'seg1', bytes: 5, md5: md5(Buffer.from('bytes')) });
  const start = requests.find((request) => request.method === 'POST')!;
  assert.deepEqual(JSON.parse(start.body!).parents, ['folder1']);
  assert.deepEqual(JSON.parse(start.body!).appProperties, { godsEyeColdSegment: 'x' }, 'not marked as a backup');
  assert.equal(requests.find((request) => request.method === 'PUT')!.range, 'bytes 0-4/5');
  assert.equal((await transport.get('seg1', 5)).toString(), 'bytes');
  await assert.rejects(transport.get('seg1', 4), /larger than recorded/);
  await transport.trash('seg1');
  assert.equal(JSON.parse(requests[requests.length - 1].body!).trashed, true, 'removal moves to the Drive trash');
  connected = false;
  assert.equal(provider(), null, 'no transport while Drive is disconnected');
  console.log(`memoryColdTier: ok (${receipts.length} payloads in 2 verified segments, ${driveBytes} bytes in the mocked Drive)`);
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
