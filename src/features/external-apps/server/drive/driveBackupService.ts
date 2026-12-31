import type { BackupFile } from '../../../../platform/memory/server/backup/storeSnapshot';
import { namedBackgroundWork } from '../../../../platform/process/server/backgroundWork';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat, statfs } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ArchiveOperation } from '../../../../platform/memory/server/memoryArchiveWorker';
import { DriveApi, type DriveBackupFile } from './driveApi';
import type { DriveSnapshotProgress } from './driveSnapshots';
import type { BackupTrigger, DriveBackupStore } from './driveBackupStore';
import type { DriveTokenOwner } from './driveToken';
import { DriveError } from './driveUpload';

/** Saved changes anywhere in the app (reads do not count). Used for the idle rule only when the
 * computer's own input-idle time cannot be read. */
export const driveBackupActivity = { lastChangeAt: Date.now(), note() { this.lastChangeAt = Date.now(); } };

/** How the desktop shell reports "away": no input on the computer for five minutes (desktop/main.cjs). */
const SHELL_AWAY_AFTER_MS = 5 * 60_000;

/** The computer's input-idle time from the desktop shell, on macOS, Windows and Linux alike (3 Dec 2026). The shell reads
 * Electron's powerMonitor and reports "away" after five minutes without input and "present" when input returns; while
 * present the idle time counts as none, which can only wait longer. Null where no shell reports (browser, tests). */
export function createShellIdle(emitter: NodeJS.EventEmitter = process, desktop = Boolean(process.env.GODS_EYE_DESKTOP_TOKEN), now = () => Date.now()) {
  let awayAt = 0, reporting = desktop;
  const back = () => { reporting = true; awayAt = 0; };
  emitter.on('gods-eye-away', () => { reporting = true; if (!awayAt) awayAt = now(); });
  emitter.on('gods-eye-present', back);
  emitter.on('gods-eye-returned', back);
  return (): number | null => (!reporting ? null : awayAt ? now() - awayAt + SHELL_AWAY_AFTER_MS : 0);
}
const shellIdleMs = createShellIdle();

/** How long since the last keyboard or mouse input on this Mac (macOS HIDIdleTime), or null. Spawns a process, so it is
 * read only without a desktop shell and only when a backup is otherwise due. */
export function macIdleMs(): Promise<number | null> {
  if (process.platform !== 'darwin') return Promise.resolve(null);
  return new Promise(resolve => {
    execFile('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4', '-k', 'HIDIdleTime'], { timeout: 2000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      const match = !error && /"HIDIdleTime" = (\d+)/.exec(stdout);
      resolve(match ? Math.floor(Number(match[1]) / 1e6) : null);
    });
  });
}

const UPLOAD_TIMEOUT_MS = 3 * 60 * 60_000;
const RESTORE_TIMEOUT_MS = 60 * 60_000;
const DISK_MARGIN = 512 * 1024 ** 2;
const FAILED_AUTOMATIC_RETRY_MS = 60 * 60_000;
const REMOTE_TTL_MS = 60_000;
const REMOTE_TIMEOUT_MS = 10_000;
const IDLE_SAMPLE_TTL_MS = 3 * 60_000;

type MemoryContext = { databasePath: string; databaseBytes: number; memoryKey: string | null; workspaceKey: string | null; files?: BackupFile[]; inDrive?: string[]; largeOriginalsRoot?: string };
type Worker = (operation: ArchiveOperation, input: unknown, signal: AbortSignal, options?: { timeoutMs?: number; onProgress?: (progress: unknown) => void }) => Promise<any>;
export type DriveBackupJob = { kind: 'backup' | 'restore-check'; trigger: BackupTrigger; startedAt: number; phase: string; bytes: number; expectedBytes?: number; fileId?: string };

const TEMP_PREFIXES = { backup: 'godseye-drive-backup-', restore: 'godseye-drive-restore-', check: 'drive-check-' } as const;
const LEGACY_TEMP_AGE_MS = 24 * 3600_000;
function processAlive(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

export class DriveBackupService {
  private job: (DriveBackupJob & { controller: AbortController }) | null = null;
  private remote: { connection: number; at: number; files: DriveBackupFile[]; error?: string } | null = null;
  private remoteFlight: { connection: number; controller: AbortController; done: Promise<void> } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private idleSample: { at: number; idleMs: number } | null = null;

  constructor(private readonly deps: {
    store: DriveBackupStore; tokens: DriveTokenOwner; memory(): MemoryContext; worker: Worker;
    recoveryRoot(): string; tempRoot?(): string; now?(): number; api?(accessToken: string): DriveApi; freeBytes?(folder: string): Promise<number>;
    /** Input-idle time of the computer; defaults to macOS HIDIdleTime. Null falls back to saved changes. */
    systemIdleMs?(): Promise<number | null>;
  }) {}

  /** Sample the computer's idle time (cheap; once a minute from the scheduler and on status reads). */
  async sampleIdle() {
    const fromShell = this.deps.systemIdleMs ? null : shellIdleMs();
    const idleMs = fromShell ?? await (this.deps.systemIdleMs ?? macIdleMs)().catch(() => null);
    this.idleSample = idleMs === null ? null : { at: this.now(), idleMs };
  }

  /** The last moment the person used the computer, or (without that reading) the last saved change. */
  private lastActivity() {
    const sample = this.idleSample;
    if (sample && this.now() - sample.at < IDLE_SAMPLE_TTL_MS) return { at: sample.at - sample.idleMs, source: 'computer' as const };
    return { at: driveBackupActivity.lastChangeAt, source: 'saved-changes' as const };
  }

  private now() { return this.deps.now?.() ?? Date.now(); }
  private api(token: string) { return this.deps.api?.(token) ?? new DriveApi(token); }
  private async free(folder: string) { if (this.deps.freeBytes) return this.deps.freeBytes(folder); const value = await statfs(folder); return value.bavail * value.bsize; }

  start(intervalMs = 60_000) {
    if (this.timer) return;
    try { this.reconcileInterrupted(); } catch { /* unreadable state is reported by status() */ }
    this.timer = setInterval(() => { void namedBackgroundWork('drive-backup', () => this.tick()); }, intervalMs); this.timer.unref?.();
    void this.sweepAbandoned().catch(() => undefined);
  }

  /** A backup cut short by a quit or crash leaves its snapshot (about the size of Memory) behind.
   * Remove only folders this service created whose owning process has exited; another running
   * app or test keeps its own. Older unnamed folders are removed only after a day. */
  async sweepAbandoned() {
    const removed: string[] = [];
    const sweep = async (folder: string, prefixes: string[]) => {
      const names = await readdir(folder).catch(() => [] as string[]);
      for (const name of names) {
        const prefix = prefixes.find(candidate => name.startsWith(candidate));
        if (!prefix) continue;
        const owner = /^pid(\d+)-/.exec(name.slice(prefix.length));
        const full = path.join(folder, name);
        if (owner) { if (Number(owner[1]) === process.pid || processAlive(Number(owner[1]))) continue; }
        else { const info = await stat(full).catch(() => null); if (!info || this.now() - info.mtimeMs < LEGACY_TEMP_AGE_MS) continue; }
        if (this.job) return; // never race a job that started meanwhile
        await rm(full, { recursive: true, force: true }); removed.push(name);
      }
    };
    if (this.job) return removed;
    await sweep(this.deps.tempRoot?.() || os.tmpdir(), [TEMP_PREFIXES.backup, TEMP_PREFIXES.restore]);
    await sweep(this.deps.recoveryRoot(), [TEMP_PREFIXES.check]);
    return removed;
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.job?.controller.abort(); this.remoteFlight?.controller.abort(); }

  /** When the interval and a failed run's wait allow the next automatic backup, before the idle rule; null when automatic
   * backup cannot run. */
  private dueBeforeIdle(state = this.deps.store.read()) {
    if (!state.settings.autoSync || !state.recoveryKey || !this.deps.tokens.current()) return null;
    const due = (state.lastSuccessAt || 0) + state.settings.intervalHours * 3600_000;
    const failure = state.attempts.find(attempt => attempt.trigger === 'automatic');
    const retry = failure && failure.outcome === 'failed' ? failure.at + FAILED_AUTOMATIC_RETRY_MS : 0;
    return Math.max(due, retry);
  }

  /** When the next automatic backup is due, or null when automatic backup cannot run. */
  nextDueAt() {
    const state = this.deps.store.read();
    const due = this.dueBeforeIdle(state);
    if (due === null) return null;
    const idleUntil = this.lastActivity().at + state.settings.idleMinutes * 60_000;
    return Math.max(due, idleUntil, this.now());
  }

  status() {
    const state = this.deps.store.read();
    const token = this.deps.tokens.current();
    const remote = this.remote?.connection === token?.connectedAt ? this.remote : null;
    const { controller: _controller, ...job } = this.job || ({} as any);
    return {
      connected: Boolean(token), account: token?.accountEmail || null, scopeGranted: token ? this.deps.tokens.hasBackupScope(token) : false,
      recoveryKeyReady: Boolean(state.recoveryKey), recoveryKeyCreatedAt: state.recoveryKeyCreatedAt || null,
      settings: state.settings, lastSuccessAt: state.lastSuccessAt || null, nextDueAt: this.nextDueAt(), lastActivityAt: this.lastActivity().at, idleSource: this.lastActivity().source,
      job: this.job ? job as DriveBackupJob : null,
      backups: remote?.files || null, backupsCheckedAt: remote?.at || null, backupsError: remote?.error || null,
      attempts: state.attempts.slice(0, 12), restoreChecks: state.restoreChecks.slice(0, 5),
      databaseBytes: (() => { try { return this.deps.memory().databaseBytes; } catch { return null; } })(),
    };
  }

  /** Read the backup list from Drive (bounded to once a minute unless forced). */
  async refreshRemote(force = false) {
    const connection = this.deps.tokens.current()?.connectedAt;
    if (connection === undefined) { this.remote = null; return; }
    if (!force && this.remote?.connection === connection && this.now() - this.remote.at < REMOTE_TTL_MS) return;
    if (this.remoteFlight?.connection === connection) return this.remoteFlight.done;
    this.remoteFlight?.controller.abort();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(REMOTE_TIMEOUT_MS)]);
    const isCurrent = () => !controller.signal.aborted && this.deps.tokens.current()?.connectedAt === connection;
    const done = (async () => {
      try {
        const token = await this.deps.tokens.valid(60_000);
        if (!isCurrent()) return;
        const api = this.api(token.accessToken);
        const folderId = await api.ensureFolder(this.deps.store.read().folderId, signal);
        if (!isCurrent()) return;
        const files = await api.listBackups(folderId, signal);
        if (!isCurrent()) return;
        this.deps.store.saveFolder(folderId);
        this.remote = { connection, at: this.now(), files };
        if (!token.accountEmail) {
          const email = await api.accountEmail(signal).catch(() => '');
          if (email && isCurrent()) this.deps.tokens.update(token, { accountEmail: email });
        }
      } catch (error) {
        if (isCurrent()) this.remote = { connection, at: this.now(), files: this.remote?.connection === connection ? this.remote.files : [], error: error instanceof Error ? error.message : 'Could not read backups from Google Drive.' };
      } finally {
        if (this.remoteFlight?.controller === controller) this.remoteFlight = null;
      }
    })();
    this.remoteFlight = { connection, controller, done };
    return done;
  }

  saveSettings(patch: unknown) { return this.deps.store.saveSettings(patch); }

  /** Create the recovery key once; it is returned so the person can save it. */
  setUp() { return this.deps.store.ensureRecoveryKey(); }
  revealRecoveryKey() { return this.deps.store.recoveryKey(); }

  disconnect() { this.job?.controller.abort(); this.remoteFlight?.controller.abort(); this.remoteFlight = null; this.deps.tokens.clear(); this.remote = null; }

  cancel() { if (!this.job) return false; this.job.controller.abort(); return true; }

  private claim(kind: DriveBackupJob['kind'], trigger: BackupTrigger, fileId?: string) {
    if (this.job) throw new DriveError(this.job.kind === 'backup' ? 'A backup is already running.' : 'A restore check is already running.', 409, 'busy');
    const job = { kind, trigger, startedAt: this.now(), phase: 'starting', bytes: 0, fileId, controller: new AbortController() };
    this.job = job;
    // Durable marker: a quit or crash before release() is recorded as interrupted at the next start.
    try { this.deps.store.markRunning({ kind: kind === 'backup' ? 'backup' : 'restore', trigger, startedAt: job.startedAt, pid: process.pid, ...(fileId ? { fileId } : {}) }); } catch { /* status still shows the job */ }
    return job;
  }
  private release(job: DriveBackupJob & { controller: AbortController }) {
    if (this.job === job) this.job = null;
    try { this.deps.store.clearRunning(process.pid, job.startedAt); } catch { /* the next start reconciles it */ }
  }
  /** Records a job the previous app session left running (quit or crash) as interrupted, once. */
  reconcileInterrupted() {
    const lost = this.deps.store.takeInterrupted(processAlive);
    if (!lost) return null;
    const started = new Date(lost.startedAt).toISOString();
    if (lost.kind === 'backup') this.deps.store.recordAttempt({ at: this.now(), trigger: lost.trigger, outcome: 'interrupted', message: `Interrupted: the app quit or stopped during the backup that started ${started}. Nothing from it was kept as a complete backup in Drive; the next backup starts fresh.` });
    else if (lost.fileId) this.deps.store.recordRestoreCheck({ at: this.now(), fileId: lost.fileId, outcome: 'failed', message: `Interrupted: the app quit or stopped during the restore check that started ${started}. Run it again.` });
    return lost;
  }

  private preconditions() {
    const token = this.deps.tokens.current();
    if (!token) throw new DriveError('Connect Google Drive first.', 401, 'not_connected');
    if (!this.deps.tokens.hasBackupScope(token)) throw new DriveError('Google Drive did not grant file access. Reconnect Google Drive.', 403, 'scope');
    const key = this.deps.store.recoveryKey();
    if (!key) throw new DriveError('Set up backups first (this creates your recovery key).', 400, 'no_key');
    return key;
  }

  /** Start a backup and return at once; progress is read from status(). */
  begin(trigger: BackupTrigger) {
    const passphrase = this.preconditions();
    const job = this.claim('backup', trigger);
    const done = this.backup(job, passphrase);
    void done.catch(() => {});
    return done;
  }

  private async backup(job: DriveBackupJob & { controller: AbortController }, passphrase: string) {
    try {
      const memory = this.deps.memory();
      job.expectedBytes = memory.databaseBytes;
      job.phase = 'connecting';
      const token = await this.deps.tokens.valid(50 * 60_000);
      const stillConnected = () => this.deps.tokens.current()?.connectedAt === token.connectedAt;
      job.controller.signal.throwIfAborted();
      if (!stillConnected()) throw new DriveError('The Google Drive connection changed before backup. Retry.');
      const api = this.api(token.accessToken);
      const folderId = await api.ensureFolder(this.deps.store.read().folderId, job.controller.signal);
      job.controller.signal.throwIfAborted();
      if (!stillConnected()) throw new DriveError('The Google Drive connection changed before backup. Retry.');
      this.deps.store.saveFolder(folderId);
      const createdAt = new Date(this.now()).toISOString(), keep = this.deps.store.read().settings.keep;
      // One moment of the store is read and only what Drive does not hold is sent: no copy here, no room needed for one.
      const result = await this.deps.worker('drive-snapshot', {
        databasePath: memory.databasePath, files: memory.files, inDrive: memory.inDrive, largeOriginalsRoot: memory.largeOriginalsRoot, passphrase, memoryKey: memory.memoryKey, workspaceKey: memory.workspaceKey,
        accessToken: token.accessToken, folderId, createdAt, keep, cachePath: path.join(path.dirname(this.deps.store.filePath), 'drive-backup-last.gesnap'),
      }, job.controller.signal, { timeoutMs: UPLOAD_TIMEOUT_MS, onProgress: value => { const progress = value as DriveSnapshotProgress; job.phase = progress.phase; if (typeof progress.bytes === 'number') job.bytes = progress.bytes; } });
      const files = !job.controller.signal.aborted && stillConnected() ? await api.listBackups(folderId, job.controller.signal).catch(() => null) : null;
      if (files && stillConnected()) this.remote = { connection: token.connectedAt, at: this.now(), files };
      const { receipt } = result;
      this.deps.store.recordAttempt({ at: this.now(), trigger: job.trigger, outcome: 'succeeded', message: `Backed up ${receipt.rows.toLocaleString()} rows (${gib(receipt.databaseBytes)})${receipt.files ? ` and ${receipt.files.toLocaleString()} file${receipt.files === 1 ? '' : 's'}` : ''}${receipt.largeOriginals?.count ? `, with ${receipt.largeOriginals.count.toLocaleString()} large original${receipt.largeOriginals.count === 1 ? '' : 's'} (${gib(receipt.largeOriginals.bytes)})` : ''}.${receipt.largeOriginals?.missing ? ` ${receipt.largeOriginals.missing.toLocaleString()} large original${receipt.largeOriginals.missing === 1 ? ' was' : 's were'} left out: ${receipt.largeOriginals.missing === 1 ? 'its' : 'their'} files are not on this computer.` : ''} Sent ${gib(receipt.bytes)}; Drive holds ${gib(receipt.storedBytes)}, and its checksum matches.${receipt.trashed ? ` Moved ${receipt.trashed} older ${receipt.trashed === 1 ? 'file' : 'files'} to the Drive trash.` : ''}`, fileId: result.file.id, bytes: receipt.bytes, databaseBytes: receipt.databaseBytes, durationMs: this.now() - job.startedAt, trashed: receipt.trashed });
    } catch (error) {
      const cancelled = job.controller.signal.aborted;
      this.deps.store.recordAttempt({ at: this.now(), trigger: job.trigger, outcome: cancelled ? 'cancelled' : 'failed', message: cancelled ? 'Cancelled. Nothing was kept in Drive from this attempt.' : error instanceof Error ? error.message : 'Backup failed.', durationMs: this.now() - job.startedAt });
      throw error;
    } finally {
      this.release(job);
    }
  }

  /** Download one backup and restore it into a private folder to prove it opens, then remove that copy.
   * The live profile is never touched. */
  beginRestoreCheck(fileId: string) {
    const passphrase = this.preconditions();
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(fileId)) throw new DriveError('Choose a backup from the list.', 400, 'bad_id');
    const job = this.claim('restore-check', 'manual', fileId);
    const done = this.restoreCheck(job, fileId, passphrase);
    void done.catch(() => {});
    return done;
  }

  private async restoreCheck(job: DriveBackupJob & { controller: AbortController }, fileId: string, passphrase: string) {
    let temporary = '', recovery = '';
    try {
      const token = await this.deps.tokens.valid(30 * 60_000);
      const api = this.api(token.accessToken);
      const folderId = this.deps.store.read().folderId;
      const listed = folderId ? await api.listBackups(folderId, job.controller.signal) : [];
      const file = listed.find(item => item.id === fileId);
      if (!file) throw new DriveError('That backup is no longer in the backup folder.', 404, 'missing');
      job.expectedBytes = file.bytes;
      if (file.kind === 'snapshot') {
        const root = this.deps.recoveryRoot();
        await mkdir(root, { recursive: true, mode: 0o700 });
        recovery = path.join(root, `${TEMP_PREFIXES.check}pid${process.pid}-${crypto.randomUUID()}`);
        job.phase = 'verifying';
        const checked = await this.deps.worker('drive-snapshot-check', { accessToken: token.accessToken, folderId, fileId, passphrase, directory: recovery, freeBytes: await this.free(root) - DISK_MARGIN }, job.controller.signal, { timeoutMs: RESTORE_TIMEOUT_MS, onProgress: value => { const progress = value as { phase: string; bytes?: number }; job.phase = progress.phase; if (typeof progress.bytes === 'number') job.bytes = progress.bytes; } });
        const records = (checked.counts.intel_world_memory_objects || 0).toLocaleString();
        this.deps.store.recordRestoreCheck({ at: this.now(), fileId, outcome: 'passed', durationMs: this.now() - job.startedAt, counts: checked.counts,
          message: checked.complete ? `Restored and compared: ${checked.rows.toLocaleString()} rows, ${records} records${checked.files ? ` and ${checked.files.toLocaleString()} files` : ''}, the same. The live profile was not changed.` : `Opened ${checked.checkedPacks} of ${checked.packs} stored packs and the list of ${checked.rows.toLocaleString()} rows. A full restore check needs more free disk space. The live profile was not changed.` });
        return;
      }
      const tempRoot = this.deps.tempRoot?.() || os.tmpdir();
      const needed = file.bytes * 2 + (file.databaseBytes || file.bytes * 3) + DISK_MARGIN;
      const free = await this.free(tempRoot);
      if (free < needed) throw new DriveError(`Not enough free disk space to check this backup: ${gib(free)} free, about ${gib(needed)} needed.`, 507, 'disk');
      temporary = await mkdtemp(path.join(tempRoot, `${TEMP_PREFIXES.restore}pid${process.pid}-`));
      const archive = path.join(temporary, 'backup.gememory');
      job.phase = 'downloading';
      await api.download(fileId, archive, file.bytes, job.controller.signal, bytes => { job.bytes = bytes; });
      job.phase = 'verifying';
      if (file.md5 && await md5(archive) !== file.md5) throw new DriveError('The downloaded backup does not match Drive\'s checksum.', 0, 'checksum');
      const root = this.deps.recoveryRoot();
      await mkdir(root, { recursive: true, mode: 0o700 });
      recovery = path.join(root, `${TEMP_PREFIXES.check}pid${process.pid}-${crypto.randomUUID()}`);
      job.phase = 'restoring';
      const receipt = await this.deps.worker('restore', { archive, directory: recovery, passphrase }, job.controller.signal, { timeoutMs: RESTORE_TIMEOUT_MS });
      const counts = receipt?.counts || {};
      this.deps.store.recordRestoreCheck({ at: this.now(), fileId, outcome: 'passed', message: `Opened and checked: ${(counts.intel_world_memory_objects || 0).toLocaleString()} records, ${(counts.intel_world_memory_relations || 0).toLocaleString()} links, ${(counts.intel_news_article_revisions || 0).toLocaleString()} article revisions, ${receipt?.originals || 0} originals. Your live profile was not changed.`, counts, originals: receipt?.originals || 0, durationMs: this.now() - job.startedAt });
    } catch (error) {
      this.deps.store.recordRestoreCheck({ at: this.now(), fileId, outcome: 'failed', message: job.controller.signal.aborted ? 'Cancelled.' : error instanceof Error ? error.message : 'Restore check failed.', durationMs: this.now() - job.startedAt });
      throw error;
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
      if (recovery) await rm(recovery, { recursive: true, force: true });
      this.release(job);
    }
  }

  /** Automatic backup: due, idle long enough, set up, and not right after an automatic failure. */
  async tick() {
    if (this.job) return false;
    // The idle time is read only when a backup is otherwise due (3 Dec 2026: the reading spawned a process every minute,
    // also with automatic backup off or not set up).
    const ready = this.dueBeforeIdle();
    if (ready === null || ready > this.now()) return false;
    await this.sampleIdle();
    const due = this.nextDueAt();
    if (due === null || due > this.now()) return false;
    try { await this.begin('automatic'); return true; } catch { return false; }
  }
}

function gib(bytes: number) { return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`; }
async function md5(file: string) { const hash = crypto.createHash('md5'); for await (const chunk of createReadStream(file)) hash.update(chunk); return hash.digest('hex'); }
