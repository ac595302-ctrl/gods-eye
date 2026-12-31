import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { PackReader, repositoryKeys, seal, unseal, type RepositoryKeys } from '../../../../platform/memory/server/backup/repository';
import { compareWithSnapshot, createSnapshot, packUse, restoreFiles, restoreSnapshot, type BackupFile, type StoreSnapshot } from '../../../../platform/memory/server/backup/storeSnapshot';
import { DriveApi, PACK_KIND, REPOSITORY_KIND, SNAPSHOT_KIND, type DriveBackupFile, type DriveKindFile } from './driveApi';
import { DriveError, DriveResumableUpload } from './driveUpload';
import { LARGE_ORIGINALS_DIRECTORY } from '../../../../platform/workspace/server/largeOriginalChunks';

/** Memory backups in Google Drive, kept as groups of rows (platform/memory/server/backup/).
 *
 * A backup reads one moment of the store, sends only the groups Drive does not hold, in encrypted packs, and then one small
 * encrypted list of what it consists of. It makes no copy of the store on this computer and needs no room for one. A pack
 * counts only when Drive's own size and checksum match; the list is sent last, so an unfinished backup is never listed. */
const MAGIC = Buffer.from('GEMEM03\n'), LIST_NAME = 'snapshot', MAX_LIST = 256 * 1024 * 1024, MAX_PACK = 128 * 1024 * 1024;
const CREDENTIAL_TABLES = ['workspace_api_tokens', 'workspace_vault_secrets', 'workspace_webhooks', 'workspace_auth_sessions'];
/** A pack that holds less than this share of the present is written again, at most a few per backup. */
const SPARSE = 0.5, RETIRED_AT_ONCE = 8;
type Secrets = { memoryKey: string | null; workspaceKey: string | null };
const isLargeChunk = (file: string) => file.startsWith(`${LARGE_ORIGINALS_DIRECTORY}/`);
type Stored = StoreSnapshot & { secrets: Secrets; databaseBytes: number };
export type DriveSnapshotJob = Secrets & { databasePath: string; files?: BackupFile[]; inDrive?: string[]; largeOriginalsRoot?: string; passphrase: string; accessToken: string; folderId: string; createdAt: string; keep: number; cachePath?: string; packBytes?: number; chunkBytes?: number };
export type DriveSnapshotProgress = { phase: 'connecting' | 'reading' | 'uploading' | 'verifying' | 'tidying'; bytes?: number };

async function put(job: { accessToken: string; folderId: string; chunkBytes?: number }, name: string, properties: Record<string, string>, bytes: Buffer) {
  const upload = new DriveResumableUpload({ accessToken: job.accessToken, folderId: job.folderId, name, appProperties: properties, chunkBytes: job.chunkBytes }, undefined);
  await upload.start();
  await upload.write(bytes);
  const file = await upload.finish();
  if (Number(file.size) !== bytes.length || file.md5Checksum !== createHash('md5').update(bytes).digest('hex')) {
    await new DriveApi(job.accessToken).trash(file.id).catch(() => {});
    throw new DriveError('Google Drive stored a different file than was sent. It was moved to the Drive trash; earlier backups are unchanged.');
  }
  return file;
}

/** The keys of this folder's backups. The salt is public; the passphrase never leaves this computer. */
async function openRepository(api: DriveApi, job: { accessToken: string; folderId: string; passphrase: string; chunkBytes?: number }, create: boolean): Promise<NonNullable<RepositoryKeys>> {
  const [existing] = (await api.listKind(job.folderId, REPOSITORY_KIND)).reverse();
  if (existing) {
    const value = JSON.parse((await api.downloadBytes(existing.id, 4096)).toString('utf8'));
    if (value.schema !== 'gods-eye.backup-repository/v1' || typeof value.salt !== 'string') throw new DriveError('The backup folder was written by another version of the app.');
    return repositoryKeys(job.passphrase, Buffer.from(value.salt, 'base64'));
  }
  if (!create) throw new DriveError('The backup folder has no key file.', 404, 'missing');
  const salt = randomBytes(16);
  await put(job, 'gods-eye-backup.json', { godsEyeBackup: REPOSITORY_KIND }, Buffer.from(JSON.stringify({ schema: 'gods-eye.backup-repository/v1', salt: salt.toString('base64') })));
  return repositoryKeys(job.passphrase, salt);
}

const readList = (keys: RepositoryKeys, bytes: Buffer): Stored => {
  if (!bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new DriveError('This is not a Memory backup.');
  try { return JSON.parse(unseal(keys, LIST_NAME, bytes.subarray(MAGIC.length)).toString('utf8')); }
  catch { throw new DriveError('The backup could not be opened. Check the recovery key.', 0, 'key'); }
};

/** The newest backup's list: from the copy on this computer when it is the one Drive has, else from Drive. */
async function newestList(api: DriveApi, keys: RepositoryKeys, snapshots: DriveKindFile[], cachePath?: string): Promise<Stored | null> {
  for (const file of snapshots) {
    try {
      const cached = cachePath && fs.existsSync(cachePath) ? fs.readFileSync(cachePath) : null;
      const bytes = cached && createHash('md5').update(cached).digest('hex') === file.md5 ? cached : await api.downloadBytes(file.id, MAX_LIST);
      return readList(keys, bytes);
    } catch (error) { if (error instanceof DriveError && error.reason === 'key') throw error; /* an unreadable list: the one before */ }
  }
  return null;
}

export async function uploadSnapshotToDrive(job: DriveSnapshotJob, progress: (value: DriveSnapshotProgress) => void) {
  progress({ phase: 'connecting' });
  const api = new DriveApi(job.accessToken), keys = await openRepository(api, job, true);
  const snapshots = await api.listKind(job.folderId, SNAPSHOT_KIND), previous = await newestList(api, keys, snapshots, job.cachePath);
  // A pack counts as held only while Drive lists it with the size it was sent with.
  const held = new Map((await api.listKind(job.folderId, PACK_KIND)).map(file => [file.id, file.bytes]));
  if (previous) for (const [pack, entry] of Object.entries(previous.packs)) if (held.get(pack) !== entry.bytes) delete previous.packs[pack];
  const retire = previous ? new Set(packUse(previous).filter(pack => pack.used < pack.bytes * SPARSE).sort((a, b) => a.used - b.used).slice(0, RETIRED_AT_ONCE).map(pack => pack.pack)) : undefined;
  progress({ phase: 'reading' });
  let sent = 0;
  const result = await createSnapshot({
    file: job.databasePath, keys, previous, retire, withoutCredentials: CREDENTIAL_TABLES, packBytes: job.packBytes, files: job.files, inDrive: new Set(job.inDrive), largeOriginalsRoot: job.largeOriginalsRoot,
    writePack: async bytes => {
      progress({ phase: 'uploading', bytes: sent });
      const file = await put(job, `pack-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.gepack`, { godsEyeBackup: PACK_KIND }, bytes);
      sent += bytes.length;
      progress({ phase: 'reading', bytes: sent });
      return file.id;
    },
  });
  progress({ phase: 'verifying', bytes: sent });
  const databaseBytes = fs.statSync(job.databasePath).size, storedBytes = Object.values(result.snapshot.packs).reduce((sum, pack) => sum + pack.bytes, 0);
  const list: Stored = { ...result.snapshot, createdAt: job.createdAt, databaseBytes, secrets: { memoryKey: job.memoryKey, workspaceKey: job.workspaceKey } };
  const bytes = Buffer.concat([MAGIC, seal(keys, LIST_NAME, Buffer.from(JSON.stringify(list)))]);
  const file = await put(job, `gods-eye-memory-${job.createdAt.replace(/[:.]/g, '-')}.gesnap`, { godsEyeBackup: SNAPSHOT_KIND, createdAt: job.createdAt, databaseBytes: String(databaseBytes), rows: String(result.rows), storedBytes: String(storedBytes), addedBytes: String(sent + bytes.length) }, bytes);
  if (job.cachePath) { fs.writeFileSync(job.cachePath + '.partial', bytes, { mode: 0o600 }); fs.renameSync(job.cachePath + '.partial', job.cachePath); }
  progress({ phase: 'tidying', bytes: sent });
  const tidied = await tidySnapshots(api, keys, job.folderId, job.keep, file.id).catch(() => ({ trashed: 0 }));
  return {
    receipt: { databaseBytes, files: (result.snapshot.files || []).filter(item => !isLargeChunk(item.path)).length, fileBytes: (result.snapshot.files || []).filter(item => !isLargeChunk(item.path)).reduce((sum, item) => sum + item.bytes, 0), largeOriginals: result.largeOriginals, bytes: sent + bytes.length, rows: result.rows, chunks: result.chunks, addedChunks: result.addedChunks, storedBytes, readMs: result.ms, trashed: tidied.trashed },
    file: { id: file.id, name: file.name || '', bytes: storedBytes, addedBytes: sent + bytes.length, md5: file.md5Checksum || '', createdAt: file.createdTime || job.createdAt, databaseBytes, rows: result.rows, kind: 'snapshot' as const } satisfies DriveBackupFile,
  };
}

/** Older snapshots than `keep` go to Drive's trash, then the packs no kept snapshot needs. Only after the new one is there,
 * and nothing when a kept snapshot cannot be read. */
async function tidySnapshots(api: DriveApi, keys: RepositoryKeys, folderId: string, keep: number, newest: string) {
  const snapshots = await api.listKind(folderId, SNAPSHOT_KIND);
  if (snapshots[0]?.id !== newest) return { trashed: 0 };
  const kept = snapshots.slice(0, Math.max(1, keep)), needed = new Set<string>();
  for (const file of kept) for (const pack of Object.keys(readList(keys, await api.downloadBytes(file.id, MAX_LIST)).packs)) needed.add(pack);
  let trashed = 0;
  for (const file of snapshots.slice(kept.length)) { await api.trash(file.id); trashed++; }
  for (const pack of await api.listKind(folderId, PACK_KIND)) if (!needed.has(pack.id)) { await api.trash(pack.id); trashed++; }
  return { trashed };
}

/** Reads a backup back. With room for a whole store it is restored, compared group by group and checked by SQLite; without,
 * the list and a sample of packs are read and every group in them is opened. Says which of the two it was. */
export async function checkSnapshotInDrive(job: { accessToken: string; folderId: string; fileId: string; passphrase: string; directory: string; freeBytes: number; sample?: number; keepRestored?: boolean }, progress: (value: { phase: string; bytes?: number }) => void) {
  const api = new DriveApi(job.accessToken), keys = await openRepository(api, job, false), list = readList(keys, await api.downloadBytes(job.fileId, MAX_LIST));
  const packs = Object.entries(list.packs), read = (pack: string) => api.downloadBytes(pack, MAX_PACK), counts = Object.fromEntries(list.tables.map(table => [table.plan.name, table.rows]));
  let bytes = 0;
  if (job.freeBytes < list.databaseBytes * 1.2) {
    const names = new Set(new Array(Math.min(packs.length, Math.max(3, Math.ceil(packs.length * (job.sample ?? 0.05))))).fill(0).map((_, at, all) => Math.floor((at + Math.random()) * packs.length / all.length)));
    for (const at of names) {
      const [pack, entry] = packs[at], reader = new PackReader(keys, { [pack]: entry }, read);
      for (const [id] of entry.chunks) await reader.get(id);
      progress({ phase: 'checking', bytes: bytes += entry.bytes });
    }
    return { complete: false, counts, packs: packs.length, checkedPacks: names.size, rows: list.tables.reduce((sum, table) => sum + table.rows, 0) };
  }
  fs.mkdirSync(job.directory, { recursive: true, mode: 0o700 });
  const target = path.join(job.directory, 'intel-runtime.sqlite');
  const restored = await restoreSnapshot({ snapshot: list, keys, target, readPack: async pack => { const value = await read(pack); progress({ phase: 'restoring', bytes: bytes += value.length }); return value; } });
  compareWithSnapshot(target, list, keys);
  // Saved chats, pictures, settings and the other files of backupFiles.ts come back too, each checked against its hash; written only for a kept restore.
  const files = await restoreFiles({ snapshot: list, keys, readPack: read, directory: job.keepRestored ? job.directory : undefined });
  const db = new Database(target, { readonly: true });
  try { const health = db.pragma('quick_check(1)', { simple: true }); if (health !== 'ok') throw new DriveError(`The restored store is not sound: ${health}`); } finally { db.close(); }
  if (job.keepRestored) {
    if (list.secrets.workspaceKey) fs.writeFileSync(path.join(job.directory, 'workspace-vault.key'), list.secrets.workspaceKey, { mode: 0o600, flag: 'wx' });
    const world = path.join(job.directory, 'world-memory');
    fs.mkdirSync(world, { mode: 0o700 });
    if (list.secrets.memoryKey) fs.writeFileSync(path.join(world, '.world-memory-key'), list.secrets.memoryKey, { mode: 0o600, flag: 'wx' });
  }
  return { complete: true, counts, packs: packs.length, checkedPacks: packs.length, rows: restored.rows, databaseBytes: fs.statSync(target).size, files: files.files };
}
