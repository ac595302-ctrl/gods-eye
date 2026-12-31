import { noJson } from '../../../shared/noJson';
/** External Apps → Google Drive backup. Thin, typed client over /api/integrations/drive-backup. */
export type DriveBackupSettings = { autoSync: boolean; intervalHours: 6 | 12 | 24 | 72 | 168; idleMinutes: 0 | 5 | 15 | 30 | 60; keep: 2 | 3 | 5 | 10 };
export type DriveBackupFile = { id: string; name: string; bytes: number; md5: string; createdAt: string; databaseBytes?: number; kind?: 'archive' | 'snapshot'; addedBytes?: number; rows?: number };
export type DriveBackupAttempt = { at: number; trigger: 'manual' | 'automatic'; outcome: 'succeeded' | 'failed' | 'cancelled' | 'interrupted'; message: string; fileId?: string; bytes?: number; databaseBytes?: number; durationMs?: number };
export type DriveRestoreCheck = { at: number; fileId: string; outcome: 'passed' | 'failed'; message: string; durationMs?: number };
export type DriveBackupJob = { kind: 'backup' | 'restore-check'; trigger: 'manual' | 'automatic'; startedAt: number; phase: string; bytes: number; expectedBytes?: number; fileId?: string };
export type DriveBackupStatus = {
  oauthConfigured: boolean; startUrl: string; connected: boolean; account: string | null; scopeGranted: boolean;
  recoveryKeyReady: boolean; recoveryKeyCreatedAt: number | null; settings: DriveBackupSettings;
  lastSuccessAt: number | null; nextDueAt: number | null; lastActivityAt: number; idleSource: 'computer' | 'saved-changes'; job: DriveBackupJob | null;
  backups: DriveBackupFile[] | null; backupsCheckedAt: number | null; backupsError: string | null;
  attempts: DriveBackupAttempt[]; restoreChecks: DriveRestoreCheck[]; databaseBytes: number | null; coverage: string;
};

const BASE = '/api/integrations/drive-backup';
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const body = await response.json().catch(noJson);
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : `Drive backup request failed (${response.status}).`);
  return body as T;
}
const post = <T>(path: string, body: unknown = {}) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const driveBackupClient = {
  status: (refresh = false, signal?: AbortSignal) => call<DriveBackupStatus>(`/status${refresh ? '?refresh=1' : ''}`, { signal }),
  saveSettings: (settings: Partial<DriveBackupSettings>) => post<{ settings: DriveBackupSettings }>('/settings', settings),
  setUp: () => post<{ created: boolean; recoveryKey?: string }>('/setup'),
  recoveryKey: () => post<{ recoveryKey: string }>('/recovery-key'),
  run: () => post<{ started: boolean }>('/run'),
  restoreCheck: (fileId: string) => post<{ started: boolean }>('/restore-check', { fileId }),
  cancel: () => post<{ cancelled: boolean }>('/cancel'),
  disconnect: () => post<{ ok: boolean }>('/disconnect'),
};
export type DriveBackupClient = typeof driveBackupClient;

export function formatBytes(bytes: number | null | undefined) {
  if (!bytes) return '0 MB';
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}
export function relativeTime(at: number | null | undefined, now = Date.now()) {
  if (!at) return 'never';
  const minutes = Math.round((now - at) / 60_000);
  if (Math.abs(minutes) < 1) return 'just now';
  const future = minutes < 0, value = Math.abs(minutes);
  const text = value < 60 ? `${value} min` : value < 48 * 60 ? `${Math.round(value / 60)} h` : `${Math.round(value / 1440)} days`;
  return future ? `in ${text}` : `${text} ago`;
}
export const INTERVAL_LABELS: Record<DriveBackupSettings['intervalHours'], string> = { 6: 'Every 6 hours', 12: 'Every 12 hours', 24: 'Every day', 72: 'Every 3 days', 168: 'Every week' };
export const IDLE_LABELS: Record<DriveBackupSettings['idleMinutes'], string> = { 0: 'Don’t wait', 5: '5 minutes', 15: '15 minutes', 30: '30 minutes', 60: '1 hour' };
