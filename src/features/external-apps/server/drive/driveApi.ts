import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { driveError, DriveError } from './driveUpload';

/** Drive calls for the backup folder. The drive.file scope only reaches files and folders this
 * app created, so nothing else in the person's Drive is listed, read or changed. */
export const DRIVE_BACKUP_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const BACKUP_FOLDER_NAME = "God's Eye Memory backups";
export const BACKUP_KIND = 'memory-v2';
const API = 'https://www.googleapis.com/drive/v3';

/** A snapshot of groups of rows (backup/storeSnapshot.ts), its packs, and the one file that says how they are encrypted. */
export const SNAPSHOT_KIND = 'memory-v3', PACK_KIND = 'memory-v3-pack', REPOSITORY_KIND = 'memory-v3-repository';

/** `bytes` is what a backup needs in Drive; `addedBytes` is what it added. */
export type DriveBackupFile = { id: string; name: string; bytes: number; md5: string; createdAt: string; databaseBytes?: number; sha256?: string; kind?: 'archive' | 'snapshot'; addedBytes?: number; rows?: number };
export type DriveKindFile = { id: string; name: string; bytes: number; md5: string; createdAt: string; properties: Record<string, string> };
type Fetcher = typeof fetch;

export class DriveApi {
  constructor(private readonly accessToken: string, private readonly fetcher: Fetcher = fetch) {}

  private async json<T>(url: string, init: RequestInit, action: string): Promise<T> {
    const response = await this.fetcher(url, { ...init, headers: { Authorization: `Bearer ${this.accessToken}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) } });
    if (!response.ok) throw await driveError(response, action);
    return await response.json() as T;
  }

  async accountEmail(signal?: AbortSignal) {
    const about = await this.json<{ user?: { emailAddress?: string } }>(`${API}/about?fields=user(emailAddress)`, { signal }, 'read the account');
    return about.user?.emailAddress || '';
  }

  /** The app's one backup folder; created on first use. A folder the person renamed is still found by its marker. */
  async ensureFolder(knownId: string | undefined, signal?: AbortSignal) {
    if (knownId) {
      const found = await this.json<{ id: string; trashed?: boolean }>(`${API}/files/${encodeURIComponent(knownId)}?fields=id,trashed`, { signal }, 'open the backup folder').catch(() => null);
      if (found && !found.trashed) return found.id;
    }
    const q = encodeURIComponent("mimeType='application/vnd.google-apps.folder' and appProperties has { key='godsEyeBackupRoot' and value='1' } and trashed=false");
    const list = await this.json<{ files?: Array<{ id: string }> }>(`${API}/files?q=${q}&fields=files(id)&pageSize=5&spaces=drive`, { signal }, 'find the backup folder');
    if (list.files?.[0]?.id) return list.files[0].id;
    const created = await this.json<{ id: string }>(`${API}/files?fields=id`, { method: 'POST', signal, body: JSON.stringify({ name: BACKUP_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', appProperties: { godsEyeBackupRoot: '1' } }) }, 'create the backup folder');
    return created.id;
  }

  /** Every file of one kind in the folder, newest first. */
  async listKind(folderId: string, kind: string, signal?: AbortSignal): Promise<DriveKindFile[]> {
    const q = encodeURIComponent(`'${folderId.replace(/'/g, '')}' in parents and trashed=false and appProperties has { key='godsEyeBackup' and value='${kind}' }`), files: DriveKindFile[] = [];
    for (let page = ''; ;) {
      const list = await this.json<{ nextPageToken?: string; files?: Array<{ id: string; name: string; size?: string; md5Checksum?: string; createdTime?: string; appProperties?: Record<string, string> }> }>(
        `${API}/files?q=${q}&orderBy=createdTime desc&pageSize=1000&fields=nextPageToken,files(id,name,size,md5Checksum,createdTime,appProperties)&spaces=drive${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, { signal }, 'list backups');
      for (const file of list.files || []) files.push({ id: file.id, name: file.name, bytes: Number(file.size || 0), md5: file.md5Checksum || '', createdAt: file.createdTime || '', properties: file.appProperties || {} });
      if (!list.nextPageToken) return files;
      page = list.nextPageToken;
    }
  }

  /** Backups in the folder, newest first: snapshots, and the whole archives of earlier versions. */
  async listBackups(folderId: string, signal?: AbortSignal): Promise<DriveBackupFile[]> {
    const snapshots = (await this.listKind(folderId, SNAPSHOT_KIND, signal)).map(({ properties, ...file }) => ({ ...file, kind: 'snapshot' as const, bytes: Number(properties.storedBytes) || file.bytes, addedBytes: Number(properties.addedBytes) || 0, databaseBytes: Number(properties.databaseBytes) || undefined, rows: Number(properties.rows) || undefined }));
    const archives = (await this.listKind(folderId, BACKUP_KIND, signal)).map(({ properties, ...file }) => ({ ...file, kind: 'archive' as const, databaseBytes: Number(properties.databaseBytes) || undefined, sha256: properties.sha256 || undefined }));
    return [...snapshots, ...archives].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  /** A small file, whole. */
  async downloadBytes(id: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
    const response = await this.fetcher(`${API}/files/${encodeURIComponent(id)}?alt=media`, { signal, headers: { Authorization: `Bearer ${this.accessToken}` } });
    if (!response.ok || !response.body) throw await driveError(response, 'download the backup');
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) { size += part.length; if (size > maxBytes) throw new DriveError('The stored file is larger than expected.'); parts.push(Buffer.from(part)); }
    return Buffer.concat(parts);
  }

  async fileReceipt(id: string, signal?: AbortSignal) {
    return this.json<{ id: string; size?: string; md5Checksum?: string; trashed?: boolean }>(`${API}/files/${encodeURIComponent(id)}?fields=id,size,md5Checksum,trashed`, { signal }, 'check the backup');
  }

  async setProperties(id: string, appProperties: Record<string, string>, signal?: AbortSignal) {
    await this.json(`${API}/files/${encodeURIComponent(id)}?fields=id`, { method: 'PATCH', signal, body: JSON.stringify({ appProperties }) }, 'label the backup');
  }

  /** Move to Drive's trash, where the person can still restore it for 30 days. */
  async trash(id: string, signal?: AbortSignal) {
    await this.json(`${API}/files/${encodeURIComponent(id)}?fields=id`, { method: 'PATCH', signal, body: JSON.stringify({ trashed: true }) }, 'move an old backup to the trash');
  }

  /** Download into `file`, refusing more than `maxBytes`. */
  async download(id: string, file: string, maxBytes: number, signal?: AbortSignal, onProgress?: (bytes: number) => void) {
    const response = await this.fetcher(`${API}/files/${encodeURIComponent(id)}?alt=media`, { signal, headers: { Authorization: `Bearer ${this.accessToken}` } });
    if (!response.ok || !response.body) throw await driveError(response, 'download the backup');
    let received = 0;
    const bound = new Transform({ transform(chunk, _encoding, callback) { received += chunk.length; onProgress?.(received); callback(received > maxBytes ? new DriveError('The backup is larger than Drive reported.') : null, chunk); } });
    await pipeline(Readable.fromWeb(response.body as any), bound, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal });
    return received;
  }
}
