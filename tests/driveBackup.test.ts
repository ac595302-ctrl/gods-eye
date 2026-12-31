import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

// Isolated data directory and vault key before any server module loads.
const root = await mkdtemp(path.join(os.tmpdir(), 'godseye-drive-test-'));
process.env.GODS_EYE_DATA_DIR = path.join(root, 'data');
process.env.GODS_EYE_VAULT_KEY = crypto.randomBytes(32).toString('hex');

const { DriveBackupStore, normalizeSettings, newRecoveryKey } = await import('../src/features/external-apps/server/drive/driveBackupStore');
const { DriveBackupService, driveBackupActivity } = await import('../src/features/external-apps/server/drive/driveBackupService');
const { createDriveTokenOwner } = await import('../src/features/external-apps/server/drive/driveToken');
const { OAuthTokenStore } = await import('../src/features/external-apps/server/oauth/oauthTokenStore');
const { checkSnapshotInDrive, uploadSnapshotToDrive } = await import('../src/features/external-apps/server/drive/driveSnapshots');
const { uploadMemoryArchiveToDrive } = await import('../src/features/external-apps/server/drive/driveArchiveUpload');
const { restoreMemoryArchive } = await import('../src/platform/memory/server/memoryArchive');
const { DriveApi, DRIVE_BACKUP_SCOPE } = await import('../src/features/external-apps/server/drive/driveApi');

/** A small, faithful fake of the Drive v3 endpoints the connector uses, with injectable failures. */
class FakeDrive {
  files = new Map<string, { id: string; name: string; parents: string[]; appProperties: Record<string, string>; mimeType: string; bytes: Buffer; trashed: boolean; createdTime: string }>();
  sessions = new Map<string, { meta: any; chunks: Buffer[]; received: number; fileId?: string }>();
  failPuts = 0; partialNext = false; quotaFull = false; corruptNext = false; clock = Date.parse('2026-11-11T10:00:00Z'); puts = 0;
  private next = 0;
  private id(prefix: string) { return `${prefix}${String(++this.next).padStart(12, '0')}`; }
  private json(body: unknown, status = 200, headers: Record<string, string> = {}) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } }); }
  private fileJson(file: any) { return { id: file.id, name: file.name, size: String(file.bytes.length), md5Checksum: crypto.createHash('md5').update(file.bytes).digest('hex'), createdTime: file.createdTime, trashed: file.trashed, appProperties: file.appProperties }; }
  fetch = async (input: any, init: any = {}): Promise<Response> => {
    const url = new URL(String(input)); const method = init.method || 'GET';
    if (url.hostname === 'oauth2.googleapis.com') {
      assert.equal(method, 'POST');
      assert.equal(init.body.get('grant_type'), 'refresh_token');
      return this.json({ access_token: 'token-refreshed', expires_in: 3600, scope: DRIVE_BACKUP_SCOPE });
    }
    assert.match(String(init.headers?.Authorization || ''), /^Bearer token-/, 'every Drive call carries the access token');
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      if (this.quotaFull) return this.json({ error: { message: "The user's Drive storage quota has been exceeded.", errors: [{ reason: 'storageQuotaExceeded' }] } }, 403);
      const session = this.id('session'); this.sessions.set(session, { meta: JSON.parse(init.body), chunks: [], received: 0 });
      return new Response(null, { status: 200, headers: { location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${session}` } });
    }
    if (url.pathname === '/upload/drive/v3/files' && method === 'PUT') {
      const session = this.sessions.get(url.searchParams.get('upload_id') || ''); if (!session) return this.json({ error: { message: 'gone' } }, 404);
      const range = String(init.headers['Content-Range']); const held = () => session.received ? { range: `bytes=0-${session.received - 1}` } : {};
      if (session.fileId) return this.json(this.fileJson(this.files.get(session.fileId)));
      if (/^bytes \*\//.test(range)) {
        const total = range.split('/')[1];
        if (total !== '*' && Number(total) === session.received) return this.finish(session);
        return new Response(null, { status: 308, headers: held() });
      }
      this.puts++;
      if (this.failPuts > 0) { this.failPuts--; return this.json({ error: { message: 'backend error' } }, 503); }
      const [, start, , total] = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(range)!;
      assert.equal(Number(start), session.received, 'each chunk starts where Drive holds bytes');
      let body = Buffer.from(init.body as Uint8Array);
      if (this.partialNext && body.length > 2) { this.partialNext = false; body = body.subarray(0, Math.floor(body.length / 2)); session.chunks.push(body); session.received += body.length; return new Response(null, { status: 308, headers: held() }); }
      session.chunks.push(body); session.received += body.length;
      if (total !== '*' && Number(total) === session.received) return this.finish(session);
      return new Response(null, { status: 308, headers: held() });
    }
    if (url.pathname === '/drive/v3/about') return this.json({ user: { emailAddress: 'owner@example.test' } });
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const list = [...this.files.values()].filter(file => !file.trashed && (q.includes('godsEyeBackupRoot') ? file.appProperties.godsEyeBackupRoot === '1' : file.appProperties.godsEyeBackup === /key='godsEyeBackup' and value='([^']+)'/.exec(q)?.[1] && q.includes(`'${file.parents[0]}' in parents`)));
      list.sort((a, b) => b.createdTime.localeCompare(a.createdTime));
      return this.json({ files: list.map(file => this.fileJson(file)) });
    }
    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const meta = JSON.parse(init.body); const id = this.id('folder');
      this.files.set(id, { id, name: meta.name, parents: [], appProperties: meta.appProperties || {}, mimeType: meta.mimeType, bytes: Buffer.alloc(0), trashed: false, createdTime: new Date(this.clock).toISOString() });
      return this.json({ id });
    }
    const match = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (match) {
      const file = this.files.get(decodeURIComponent(match[1])); if (!file) return this.json({ error: { message: 'File not found' } }, 404);
      if (method === 'PATCH') { const patch = JSON.parse(init.body); if (patch.trashed) file.trashed = true; if (patch.appProperties) Object.assign(file.appProperties, patch.appProperties); return this.json({ id: file.id }); }
      if (url.searchParams.get('alt') === 'media') return new Response(new Uint8Array(file.bytes), { status: 200 });
      return this.json(this.fileJson(file));
    }
    return this.json({ error: { message: `unexpected ${method} ${url}` } }, 400);
  };
  private finish(session: { meta: any; chunks: Buffer[]; received: number; fileId?: string }) {
    const id = this.id('file'); this.clock += 60_000;
    let bytes = Buffer.concat(session.chunks);
    if (this.corruptNext) { this.corruptNext = false; bytes = Buffer.concat([bytes.subarray(0, -1), Buffer.from([bytes.at(-1)! ^ 1])]); }
    this.files.set(id, { id, name: session.meta.name, parents: session.meta.parents, appProperties: { ...session.meta.appProperties }, mimeType: session.meta.mimeType, bytes, trashed: false, createdTime: new Date(this.clock).toISOString() });
    session.fileId = id;
    return this.json(this.fileJson(this.files.get(id)));
  }
}

try {
  // A sample Memory database with a credential table that must never travel.
  const databasePath = path.join(root, 'memory.sqlite');
  const db = new Database(databasePath);
  db.exec('CREATE TABLE intel_world_memory_objects(id TEXT PRIMARY KEY, text TEXT); CREATE TABLE workspace_api_tokens(secret TEXT)');
  const insert = db.prepare('INSERT INTO intel_world_memory_objects VALUES(?,?)');
  for (let index = 0; index < 400; index++) insert.run(`record-${index}`, crypto.randomBytes(1500).toString('base64'));
  db.prepare('INSERT INTO workspace_api_tokens VALUES(?)').run('credential must not travel');
  db.close();

  const drive = new FakeDrive();
  globalThis.fetch = drive.fetch as typeof fetch;
  const tokenStore = new OAuthTokenStore(path.join(root, 'data', 'oauth-tokens.json'));
  let now = Date.parse('2026-11-11T12:00:00Z');
  const tokens = createDriveTokenOwner({ getEnv: () => 'unused', store: tokenStore, fetcher: drive.fetch as typeof fetch, now: () => now });
  const store = new DriveBackupStore(path.join(root, 'data', 'drive-backup.json'));
  let systemIdle: number | null = null; // null: no computer reading, so saved changes decide
  const worker = async (operation: string, input: any, _signal: AbortSignal, options: any = {}) => operation === 'drive-upload' ? uploadMemoryArchiveToDrive({ ...input, chunkBytes: 256 * 1024 }, options.onProgress || (() => {})) : operation === 'drive-snapshot' ? uploadSnapshotToDrive({ ...input, chunkBytes: 256 * 1024, packBytes: 128 * 1024 }, options.onProgress || (() => {})) : operation === 'drive-snapshot-check' ? checkSnapshotInDrive(input, options.onProgress || (() => {})) : restoreMemoryArchive(input);
  const service = new DriveBackupService({
    store, tokens, worker: worker as any, now: () => now, tempRoot: () => root, recoveryRoot: () => path.join(root, 'recoveries'),
    memory: () => ({ databasePath, databaseBytes: 1_000_000, memoryKey: null, workspaceKey: null }), freeBytes: async () => 50 * 1024 ** 3,
    systemIdleMs: async () => systemIdle,
  });

  // Settings are clamped to the offered choices; the recovery key is readable and strong.
  assert.deepEqual(normalizeSettings({ autoSync: false, intervalHours: 7, idleMinutes: 15, keep: 99 }), { autoSync: false, intervalHours: 24, idleMinutes: 15, keep: 3 });
  assert.match(newRecoveryKey(), /^([A-HJ-NP-Z2-9]{5}-){5}[A-HJ-NP-Z2-9]{5}$/);

  // Not connected and not set up: nothing runs, and the reasons are explicit.
  assert.equal(service.nextDueAt(), null);
  assert.throws(() => service.begin('manual'), /Connect Google Drive first/);
  tokens.save({ accessToken: 'token-1', refreshToken: 'refresh', expiresAt: now + 3600_000 * 10, scope: DRIVE_BACKUP_SCOPE, connectedAt: now });
  assert.throws(() => service.begin('manual'), /Set up backups first/);
  const setup = service.setUp();
  assert.equal(setup.created, true);
  assert.equal(service.setUp().created, false, 'the recovery key is created once, never silently replaced');
  assert.equal(service.revealRecoveryKey(), setup.key);
  assert.equal(JSON.stringify(store.read()).includes(setup.key), false, 'the key is stored encrypted');

  // Manual backup with a transient 503 and a half-accepted chunk: it resumes and Drive's checksum matches.
  drive.failPuts = 1; drive.partialNext = true;
  await service.begin('manual');
  let state = store.read();
  assert.equal(state.attempts[0].outcome, 'succeeded', state.attempts[0].message);
  assert.match(state.attempts[0].message, /checksum matches/);
  const first = state.attempts[0].fileId!;
  const stored = drive.files.get(first)!;
  assert.equal([...drive.files.values()].some(file => file.bytes.includes(Buffer.from('credential must not travel')) || file.bytes.includes(Buffer.from('record-1'))), false, 'the upload is encrypted');
  assert.equal(stored.appProperties.godsEyeBackup, 'memory-v3');
  assert.equal(Number(stored.appProperties.rows), 400, 'the credential table is not part of it');
  const packs = () => [...drive.files.values()].filter(file => file.appProperties.godsEyeBackup === 'memory-v3-pack' && !file.trashed);
  const firstPacks = packs().length;
  assert.ok(firstPacks > 1);
  assert.equal((await (await import('node:fs/promises')).readdir(root)).some(name => /drive-backup-/.test(name)), false, 'no copy of the store is made here');
  assert.ok([...drive.files.values()].some(file => file.appProperties.godsEyeBackupRoot === '1'), 'one marked backup folder');

  // The stored file restores with the recovery key: the same rows, without the credential table rows.
  await service.beginRestoreCheck(first);
  state = store.read();
  assert.equal(state.restoreChecks[0].outcome, 'passed', state.restoreChecks[0].message);
  assert.equal(state.restoreChecks[0].counts?.intel_world_memory_objects, 400);
  assert.match(state.restoreChecks[0].message, /live profile was not changed/);

  // A restore check says when it could read only a sample.
  const cramped = new DriveBackupService({ store, tokens, worker: worker as any, now: () => now, tempRoot: () => root, recoveryRoot: () => path.join(root, 'recoveries'), memory: () => ({ databasePath, databaseBytes: 1, memoryKey: null, workspaceKey: null }), freeBytes: async () => 0 });
  await cramped.beginRestoreCheck(first);
  assert.match(store.read().restoreChecks[0].message, /Opened \d+ of \d+ stored packs.*needs more free disk space/);

  // Automatic schedule: due after the interval, and only after the idle wait since the last saved change.
  store.saveSettings({ intervalHours: 6, idleMinutes: 15, keep: 2 });
  now += 6 * 3600_000 + 1;
  driveBackupActivity.lastChangeAt = now - 5 * 60_000;
  assert.equal(await service.tick(), false, 'a recent change postpones the automatic backup');
  driveBackupActivity.lastChangeAt = now - 20 * 60_000;
  assert.equal(await service.tick(), true);
  now += 6 * 3600_000 + 1;
  assert.equal(await service.tick(), true);
  state = store.read();
  assert.deepEqual(state.attempts.slice(0, 3).map(attempt => [attempt.trigger, attempt.outcome]), [['automatic', 'succeeded'], ['automatic', 'succeeded'], ['manual', 'succeeded']]);
  const live = [...drive.files.values()].filter(file => file.appProperties.godsEyeBackup === 'memory-v3' && !file.trashed);
  assert.equal(packs().length, firstPacks, 'an unchanged store sends no pack');
  assert.ok(state.attempts[0].bytes! < 20_000, `only the list is sent (${state.attempts[0].bytes})`);
  assert.equal(live.length, 2, 'keeps the newest two');
  assert.equal(drive.files.get(first)!.trashed, true, 'the oldest goes to the Drive trash, not deleted');
  assert.match(state.attempts[0].message, /Moved 1 older file to the Drive trash/);

  // With the computer's idle time available, it decides: background saves do not block a backup, recent input does.
  now += 6 * 3600_000 + 1; driveBackupActivity.lastChangeAt = now;
  systemIdle = 2 * 60_000;
  assert.equal(await service.tick(), false, 'someone used the computer two minutes ago');
  assert.equal(service.status().idleSource, 'computer');
  systemIdle = 20 * 60_000;
  assert.equal(await service.tick(), true, 'idle for 20 minutes, despite a background save just now');
  systemIdle = null;

  // Turning automatic backup off stops the schedule.
  store.saveSettings({ autoSync: false });
  assert.equal(service.nextDueAt(), null);
  store.saveSettings({ autoSync: true });

  // A corrupted upload is refused and trashed; the previous backups stay.
  drive.corruptNext = true;
  await assert.rejects(service.begin('manual'), /different file than was sent/);
  assert.equal([...drive.files.values()].filter(file => file.appProperties.godsEyeBackup === 'memory-v3' && !file.trashed).length, 2);

  // A full Drive fails before any snapshot work, with an actionable message, and an automatic retry waits an hour.
  drive.quotaFull = true;
  now += 6 * 3600_000 + 1; driveBackupActivity.lastChangeAt = now - 60 * 60_000;
  assert.equal(await service.tick(), false);
  assert.match(store.read().attempts[0].message, /Google Drive is full/);
  assert.ok(service.nextDueAt()! >= now + 59 * 60_000, 'no immediate automatic retry after a failure');
  drive.quotaFull = false;

  // A changed row sends its own group and nothing else; a full disk does not stop a backup.
  { const change = new Database(databasePath); change.prepare('UPDATE intel_world_memory_objects SET text=? WHERE id=?').run('changed', 'record-7'); change.exec('VACUUM'); change.close(); }
  await cramped.begin('manual');
  assert.equal(packs().length, firstPacks + 1, 'one pack for one changed group, after the file was written again');
  await service.beginRestoreCheck(store.read().attempts[0].fileId!);
  assert.equal(store.read().restoreChecks[0].outcome, 'passed', store.read().restoreChecks[0].message);

  // One job at a time.
  const running = service.begin('manual');
  assert.throws(() => service.begin('manual'), /already running/);
  await running;

  // A quit mid-backup leaves its snapshot behind. The sweep removes only folders whose owning
  // process has exited (or unnamed ones older than a day); a live owner's folder stays.
  {
    const { mkdir: makeDir, utimes, readdir: list } = await import('node:fs/promises');
    const recoveries = path.join(root, 'recoveries');
    await makeDir(recoveries, { recursive: true });
    const dead = 2_147_483_000; // no such process
    const names = {
      deadBackup: `godseye-drive-backup-pid${dead}-abc123`, deadRestore: `godseye-drive-restore-pid${dead}-abc123`,
      liveBackup: `godseye-drive-backup-pid${process.ppid}-abc123`, ownBackup: `godseye-drive-backup-pid${process.pid}-abc123`,
      freshLegacy: 'godseye-drive-backup-Xy12ab', oldLegacy: 'godseye-drive-backup-Zz99zz', unrelated: 'something-else',
    };
    for (const name of Object.values(names)) await makeDir(path.join(root, name));
    await makeDir(path.join(recoveries, `drive-check-pid${dead}-0000`));
    await makeDir(path.join(recoveries, `drive-check-pid${process.pid}-0000`));
    const longAgo = (now - 2 * 24 * 3600_000) / 1000;
    await utimes(path.join(root, names.oldLegacy), longAgo, longAgo);
    const removed = (await service.sweepAbandoned()).sort();
    assert.deepEqual(removed, [names.deadBackup, `drive-check-pid${dead}-0000`, names.deadRestore, names.oldLegacy].sort());
    const left = await list(root);
    for (const name of [names.liveBackup, names.ownBackup, names.freshLegacy, names.unrelated]) assert.ok(left.includes(name), `${name} stays`);
    assert.deepEqual(await list(recoveries), [`drive-check-pid${process.pid}-0000`]);
  }

  // A response from the old Drive account must never replace the new account's backup list.
  {
    const oldFile = { id: 'old-backup-id', name: 'Previous account', bytes: 10, md5: '', createdAt: '' };
    const newFile = { ...oldFile, id: 'new-backup-id', name: 'New account' };
    let startOld!: () => void;
    let finishOld!: (files: typeof oldFile[]) => void;
    const oldStarted = new Promise<void>(resolve => { startOld = resolve; });
    const oldReply = new Promise<typeof oldFile[]>(resolve => { finishOld = resolve; });
    const racing = new DriveBackupService({
      store, tokens, worker: worker as any, now: () => now,
      recoveryRoot: () => root, memory: () => ({ databasePath, databaseBytes: 1, memoryKey: null, workspaceKey: null }),
      api: accessToken => {
        const api = new DriveApi(accessToken);
        api.ensureFolder = async () => 'folder-for-' + accessToken;
        api.listBackups = async () => {
          if (accessToken !== 'token-old') return [newFile];
          startOld();
          return oldReply;
        };
        return api;
      },
    });
    tokens.save({ accessToken: 'token-old', expiresAt: now + 3600_000, scope: DRIVE_BACKUP_SCOPE, connectedAt: now, accountEmail: 'old@example.test' });
    const oldList = racing.refreshRemote(true);
    await oldStarted;
    tokens.save({ accessToken: 'token-new', expiresAt: now + 3600_000, scope: DRIVE_BACKUP_SCOPE, connectedAt: now, accountEmail: 'new@example.test' });
    assert.equal(racing.status().backups, null);
    await racing.refreshRemote(true);
    assert.deepEqual(racing.status().backups, [newFile]);
    finishOld([oldFile]);
    await oldList;
    assert.deepEqual(racing.status().backups, [newFile], 'late list cannot publish across accounts');
    assert.equal(store.read().folderId, 'folder-for-token-new');
  }

  // Disconnect clears only the Drive connection.
  tokenStore.save('gmail', { accessToken: 'gmail-token', connectedAt: now });
  service.disconnect();
  assert.equal(tokenStore.read()['google-drive'], undefined);
  assert.equal(tokenStore.read().gmail?.accessToken, 'gmail-token');
  // A backup the previous session left running (quit or crash) is recorded once as interrupted at the next start;
  // a marker owned by this process, or by a live one, is left alone.
  store.markRunning({ kind: 'backup', trigger: 'automatic', startedAt: now - 60_000, pid: 999_999_99 });
  const attemptsBefore = store.read().attempts.length;
  assert.equal(service.reconcileInterrupted()?.kind, 'backup');
  const interrupted = store.read().attempts[0];
  assert.deepEqual([interrupted.outcome, interrupted.trigger], ['interrupted', 'automatic']);
  assert.match(interrupted.message, /^Interrupted: the app quit or stopped during the backup/);
  assert.equal(store.read().attempts.length, attemptsBefore + 1);
  assert.equal(store.read().running, undefined);
  assert.equal(service.reconcileInterrupted(), null, 'recorded once');
  store.markRunning({ kind: 'backup', trigger: 'manual', startedAt: now, pid: process.pid });
  assert.equal(service.reconcileInterrupted(), null, 'this process still owns its job');
  store.clearRunning(process.pid, now); assert.equal(store.read().running, undefined);
  console.log('driveBackup ok');
} finally {
  await rm(root, { recursive: true, force: true });
}
