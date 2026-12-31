import type { ColdStorageTransport } from '../../../../platform/memory/server/coldTier/coldTier';
import { DriveApi } from './driveApi';
import type { DriveBackupStore } from './driveBackupStore';
import type { DriveTokenOwner } from './driveToken';
import { driveError, DriveError, DriveResumableUpload } from './driveUpload';

/** Google Drive transport for the Memory cold tier (27 Nov 2026). External Apps owns the connection: the same
 * drive.file token and app folder as Memory backups, so the cold tier sees only files this app created. Files carry
 * their own appProperties (godsEyeColdSegment / godsEyeColdManifest), so the backup list never shows them as backups.
 * Uploads use the existing resumable upload (small segments go in one final chunk); reads are bounded; removal
 * moves a file to Drive's trash. Returns null while Drive is not connected with file access. */
export function createDriveColdTransport(deps: { tokens: DriveTokenOwner; store: DriveBackupStore; fetcher?: typeof fetch }): () => ColdStorageTransport | null {
  const fetcher = deps.fetcher ?? fetch;
  const session = async (minimumMs = 5 * 60_000) => {
    const token = await deps.tokens.valid(minimumMs);
    const api = new DriveApi(token.accessToken, fetcher);
    return { token, api };
  };
  const folder = async (api: DriveApi, signal?: AbortSignal) => {
    const known = deps.store.read().folderId;
    const id = await api.ensureFolder(known, signal);
    if (id !== known) deps.store.saveFolder(id);
    return id;
  };
  const transport: ColdStorageTransport = {
    provider: 'google-drive',
    async put(name, bytes, properties, signal) {
      const { token, api } = await session();
      const upload = new DriveResumableUpload({ accessToken: token.accessToken, folderId: await folder(api, signal), name, appProperties: properties }, signal, undefined, fetcher);
      await upload.start();
      await upload.write(bytes);
      const file = await upload.finish();
      return { id: file.id, bytes: Number(file.size || 0), md5: file.md5Checksum || '' };
    },
    async get(id, maxBytes, signal) {
      const { token } = await session(60_000);
      const response = await fetcher(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`, { signal, headers: { Authorization: `Bearer ${token.accessToken}` } });
      if (!response.ok || !response.body) throw await driveError(response, 'read a Memory cold-tier file');
      const chunks: Buffer[] = []; let received = 0;
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        received += chunk.length;
        if (received > maxBytes) throw new DriveError('The Memory cold-tier file in Google Drive is larger than recorded.');
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    },
    async trash(id, signal) { const { api } = await session(60_000); await api.trash(id, signal); },
  };
  return () => {
    const token = deps.tokens.current();
    return token?.accessToken && deps.tokens.hasBackupScope(token) ? transport : null;
  };
}
