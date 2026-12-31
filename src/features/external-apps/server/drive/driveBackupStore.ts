import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { decryptLocalSecret, encryptLocalSecret } from '../../../../platform/workspace/server/workspaceStore';

/** Local state for Drive backup: settings, the encrypted recovery key, the folder ID and a bounded
 * history. Backups themselves live only in Drive; this file is not research data. */
const SCHEMA = 'gods-eye.drive-backup.v1';
const KEY_SCHEMA = 'gods-eye.drive-backup.recovery-key.v1';
export const INTERVAL_HOURS = [6, 12, 24, 72, 168] as const;
export const IDLE_MINUTES = [0, 5, 15, 30, 60] as const;
export const KEEP_COUNTS = [2, 3, 5, 10] as const;
const MAX_ATTEMPTS = 30;
const MAX_CHECKS = 10;

export type DriveBackupSettings = { autoSync: boolean; intervalHours: typeof INTERVAL_HOURS[number]; idleMinutes: typeof IDLE_MINUTES[number]; keep: typeof KEEP_COUNTS[number] };
export const DEFAULT_SETTINGS: DriveBackupSettings = { autoSync: true, intervalHours: 24, idleMinutes: 15, keep: 3 };
export type BackupTrigger = 'manual' | 'automatic';
/** interrupted: the app quit or crashed while it ran; recorded at the next start from the durable running marker. */
export type BackupAttempt = { at: number; trigger: BackupTrigger; outcome: 'succeeded' | 'failed' | 'cancelled' | 'interrupted'; message: string; fileId?: string; bytes?: number; databaseBytes?: number; durationMs?: number; trashed?: number };
export type RestoreCheck = { at: number; fileId: string; outcome: 'passed' | 'failed'; message: string; counts?: Record<string, number>; originals?: number; durationMs?: number };
/** The job running now, written when it starts and removed when it ends, so a quit or crash mid-run is not silent. */
export type RunningJob = { kind: 'backup' | 'restore'; trigger: BackupTrigger; startedAt: number; pid: number; fileId?: string };
type State = { schema: typeof SCHEMA; settings: DriveBackupSettings; folderId?: string; recoveryKey?: { ciphertext: string; iv: string; tag: string }; recoveryKeyCreatedAt?: number; lastSuccessAt?: number; attempts: BackupAttempt[]; restoreChecks: RestoreCheck[]; running?: RunningJob };

const pick = <T extends readonly number[]>(allowed: T, value: unknown, fallback: T[number]): T[number] => (allowed as readonly number[]).includes(Number(value)) ? Number(value) as T[number] : fallback;
export function normalizeSettings(value: unknown, base: DriveBackupSettings = DEFAULT_SETTINGS): DriveBackupSettings {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    autoSync: typeof input.autoSync === 'boolean' ? input.autoSync : base.autoSync,
    intervalHours: pick(INTERVAL_HOURS, input.intervalHours, base.intervalHours),
    idleMinutes: pick(IDLE_MINUTES, input.idleMinutes, base.idleMinutes),
    keep: pick(KEEP_COUNTS, input.keep, base.keep),
  };
}

/** A recovery key people can write down: 6 groups of 5 from an unambiguous alphabet (~150 bits). */
export function newRecoveryKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(30);
  const chars = [...bytes].map(byte => alphabet[byte % 32]).join('');
  return chars.match(/.{5}/g)!.join('-');
}

export class DriveBackupStore {
  constructor(readonly filePath = godsEyeDataPath('drive-backup.json')) {}

  read(): State {
    let parsed: any = null;
    try { parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')); } catch { /* first use */ }
    if (!parsed || parsed.schema !== SCHEMA) return { schema: SCHEMA, settings: { ...DEFAULT_SETTINGS }, attempts: [], restoreChecks: [] };
    return {
      schema: SCHEMA, settings: normalizeSettings(parsed.settings),
      folderId: typeof parsed.folderId === 'string' ? parsed.folderId : undefined,
      recoveryKey: parsed.recoveryKey && ['ciphertext', 'iv', 'tag'].every(key => typeof parsed.recoveryKey[key] === 'string') ? parsed.recoveryKey : undefined,
      recoveryKeyCreatedAt: Number.isFinite(parsed.recoveryKeyCreatedAt) ? parsed.recoveryKeyCreatedAt : undefined,
      lastSuccessAt: Number.isFinite(parsed.lastSuccessAt) ? parsed.lastSuccessAt : undefined,
      attempts: Array.isArray(parsed.attempts) ? parsed.attempts.slice(0, MAX_ATTEMPTS) : [],
      restoreChecks: Array.isArray(parsed.restoreChecks) ? parsed.restoreChecks.slice(0, MAX_CHECKS) : [],
      ...(parsed.running && (parsed.running.kind === 'backup' || parsed.running.kind === 'restore') && Number.isSafeInteger(parsed.running.pid) && Number.isFinite(parsed.running.startedAt)
        ? { running: { kind: parsed.running.kind, trigger: parsed.running.trigger === 'automatic' ? 'automatic' : 'manual', startedAt: parsed.running.startedAt, pid: parsed.running.pid, ...(typeof parsed.running.fileId === 'string' ? { fileId: parsed.running.fileId } : {}) } as RunningJob }
        : {}),
    };
  }

  private write(state: State) {
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.drive-backup.${process.pid}.${crypto.randomUUID()}.tmp`);
    fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, this.filePath);
  }

  private change(mutate: (state: State) => void) { const state = this.read(); mutate(state); this.write(state); return state; }

  saveSettings(patch: unknown) { return this.change(state => { state.settings = normalizeSettings(patch, state.settings); }).settings; }
  saveFolder(folderId: string) { this.change(state => { state.folderId = folderId; }); }
  hasRecoveryKey() { return Boolean(this.read().recoveryKey); }
  /** Creates the key once. Replacing it would make earlier backups unreadable with the new key, so it is never rotated silently. */
  ensureRecoveryKey() {
    const state = this.read();
    if (state.recoveryKey) return { created: false, key: this.recoveryKey()! };
    const key = newRecoveryKey();
    this.change(next => { next.recoveryKey = encryptLocalSecret(key, KEY_SCHEMA); next.recoveryKeyCreatedAt = Date.now(); });
    return { created: true, key };
  }
  recoveryKey() { const envelope = this.read().recoveryKey; return envelope ? decryptLocalSecret(envelope, KEY_SCHEMA) : null; }
  markRunning(job: RunningJob) { this.change(state => { state.running = job; }); }
  clearRunning(pid: number, startedAt: number) { this.change(state => { if (state.running?.pid === pid && state.running.startedAt === startedAt) delete state.running; }); }
  /** A running marker left by a process that has exited: removed and returned, so it is recorded once. */
  takeInterrupted(alive: (pid: number) => boolean): RunningJob | null {
    const running = this.read().running;
    if (!running || (running.pid !== process.pid && alive(running.pid))) return null;
    if (running.pid === process.pid) return null;
    this.change(state => { delete state.running; });
    return running;
  }
  recordAttempt(attempt: BackupAttempt) {
    this.change(state => { state.attempts = [attempt, ...state.attempts].slice(0, MAX_ATTEMPTS); if (attempt.outcome === 'succeeded') state.lastSuccessAt = attempt.at; });
  }
  recordRestoreCheck(check: RestoreCheck) { this.change(state => { state.restoreChecks = [check, ...state.restoreChecks].slice(0, MAX_CHECKS); }); }
}
