import { streamMemoryArchive } from '../../../../platform/memory/server/memoryArchive';
import { BACKUP_KIND, DriveApi } from './driveApi';
import { DriveError, DriveResumableUpload } from './driveUpload';

export type DriveUploadJob = {
  databasePath: string; directory: string; passphrase: string; memoryKey: string | null; workspaceKey?: string | null;
  accessToken: string; folderId: string; name: string; createdAt: string; chunkBytes?: number;
};
export type DriveUploadProgress = { phase: 'connecting' | 'snapshot' | 'uploading' | 'verifying'; bytes?: number };

/** Runs in the archive worker. One consistent snapshot, encrypted and compressed as a standard
 * .gememory archive, streamed to Drive, then checked against Drive's own size and MD5. */
export async function uploadMemoryArchiveToDrive(job: DriveUploadJob, progress: (value: DriveUploadProgress) => void) {
  progress({ phase: 'connecting' });
  // Open the upload session first so a sign-in or API problem fails before the snapshot work.
  const upload = new DriveResumableUpload({ accessToken: job.accessToken, folderId: job.folderId, name: job.name, appProperties: { godsEyeBackup: BACKUP_KIND, createdAt: job.createdAt }, chunkBytes: job.chunkBytes }, undefined, bytes => progress({ phase: 'uploading', bytes }));
  await upload.start();
  progress({ phase: 'snapshot' });
  let started = false;
  const receipt = await streamMemoryArchive(job, async chunk => { if (!started) { started = true; progress({ phase: 'uploading', bytes: 0 }); } await upload.write(chunk); });
  progress({ phase: 'verifying' });
  const file = await upload.finish();
  const api = new DriveApi(job.accessToken);
  if (Number(file.size) !== receipt.bytes || file.md5Checksum !== receipt.md5) {
    const trashed = await api.trash(file.id).then(() => true, () => false);
    throw new DriveError(`Google Drive stored a different file than was sent (${file.size} of ${receipt.bytes} bytes). ${trashed ? 'It was moved to the Drive trash' : `It could not be moved to the Drive trash: remove “${job.name}” in Google Drive yourself`}; the previous backup is unchanged.`);
  }
  await api.setProperties(file.id, { databaseBytes: String(receipt.databaseBytes), sha256: receipt.sha256 }).catch(() => {});
  return { receipt, file: { id: file.id, name: file.name || job.name, bytes: receipt.bytes, md5: receipt.md5, createdAt: file.createdTime || job.createdAt } };
}
