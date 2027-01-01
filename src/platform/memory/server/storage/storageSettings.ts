import type Database from 'better-sqlite3';

/** Memory storage policy settings and maintenance cursors (27 Nov 2026), in the Memory database itself so they travel
 * with the profile and its recovery archive. Table created by intel runtime migration 70.
 *
 * Switches that change or move real data are off by default; the owner turns them on:
 * - `projectionEventRetention`: prune superseded automatic projection lifecycle events into a counted receipt.
 * - `coldTier`: offload old payloads to Google Drive (External Apps owns the connection).
 * - `coldPhotos`: keep a Google Drive copy of each article photo before it is made smaller (20 Dec 2026; newsPhotos.ts).
 * - `coldFiles`: move chats, their Codex threads, generated pictures and large files that nobody opened for
 *   `coldTierAfterDays` to Google Drive; each comes back when it is opened (27 Dec 2026; coldFiles.ts).
 * Lossless work (vector compaction, the codec migration) needs no switch. */
export type StorageSettings = {
  backupGB: number;
  databaseGB: number;
  unreadDays: number;
  projectionEventRetention: 'off' | 'on';
  /** Events older than this many days are eligible (after durable promotion). */
  projectionEventRetentionDays: number;
  coldTier: 'off' | 'on';
  coldPhotos: 'off' | 'on';
  coldFiles: 'off' | 'on';
  /** Payloads of records older than this many days are cold-tier candidates. */
  coldTierAfterDays: number;
  /** Bounded local cache for segments fetched back from Drive. */
  coldCacheBytes: number;
};
export const DEFAULT_STORAGE_SETTINGS: StorageSettings = {
  backupGB: 4, databaseGB: 4, unreadDays: 0,
  projectionEventRetention: 'off', projectionEventRetentionDays: 7,
  coldTier: 'off', coldPhotos: 'off', coldFiles: 'off', coldTierAfterDays: 30, coldCacheBytes: 512 * 1024 * 1024,
};
const BOUNDS: Partial<Record<keyof StorageSettings, [number, number]>> = {
  backupGB: [1, 128], databaseGB: [1, 128], unreadDays: [0, 3650],
  projectionEventRetentionDays: [1, 365], coldTierAfterDays: [7, 3650], coldCacheBytes: [64 * 1024 * 1024, 8 * 1024 ** 3],
};

const hasTable = (db: Database.Database) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_storage_settings'").get());

export function normalizeStorageSettings(value: unknown, base: StorageSettings = DEFAULT_STORAGE_SETTINGS): StorageSettings {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const next = { ...base };
  for (const key of ['projectionEventRetention', 'coldTier', 'coldPhotos', 'coldFiles'] as const) if (input[key] === 'on' || input[key] === 'off') next[key] = input[key];
  for (const [key, [min, max]] of Object.entries(BOUNDS) as Array<[keyof StorageSettings, [number, number]]>) {
    const number = Number(input[key]);
    if (input[key] !== undefined && Number.isInteger(number) && number >= min && number <= max) (next as Record<string, unknown>)[key] = number;
  }
  return next;
}

export function readStorageSettings(db: Database.Database): StorageSettings {
  if (!hasTable(db)) return { ...DEFAULT_STORAGE_SETTINGS };
  const rows = db.prepare("SELECT key, value FROM memory_storage_settings WHERE key NOT LIKE 'cursor.%'").all() as Array<{ key: string; value: string }>;
  const raw: Record<string, unknown> = {};
  for (const row of rows) { try { raw[row.key] = JSON.parse(row.value); } catch { /* an unreadable value keeps its default */ } }
  return normalizeStorageSettings(raw);
}

export function saveStorageSettings(db: Database.Database, patch: unknown): StorageSettings {
  const next = normalizeStorageSettings(patch, readStorageSettings(db));
  const write = db.prepare('INSERT INTO memory_storage_settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
  const at = new Date().toISOString();
  db.transaction(() => { for (const [key, value] of Object.entries(next)) write.run(key, JSON.stringify(value), at); })();
  return next;
}

export function readCursor(db: Database.Database, name: string): number {
  if (!hasTable(db)) return 0;
  const row = db.prepare('SELECT value FROM memory_storage_settings WHERE key = ?').get('cursor.' + name) as { value: string } | undefined;
  const value = Number(row?.value);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function saveCursor(db: Database.Database, name: string, value: number) {
  if (!hasTable(db)) return;
  db.prepare('INSERT INTO memory_storage_settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE value IS NOT excluded.value').run('cursor.' + name, String(value), new Date().toISOString());
}
