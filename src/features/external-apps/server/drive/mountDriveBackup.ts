import type { BackupFile } from '../../../../platform/memory/server/backup/storeSnapshot';
import { coldFiles } from '../../../../platform/memory/server/coldTier/coldFiles';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, RequestHandler } from 'express';
import { getIntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { runArchiveWorker } from '../../../../platform/memory/server/memoryArchiveWorker';
import { workspaceRecoveryContext } from '../../../../platform/workspace/server/workspaceStore';
import { godsEyeDataDirectory, godsEyeDataPath } from '../../../../server/dataDirectory';
import { LARGE_ORIGINALS_DIRECTORY } from '../../../../platform/workspace/server/largeOriginalChunks';
import { DriveBackupStore } from './driveBackupStore';
import { DriveBackupService, driveBackupActivity } from './driveBackupService';
import { driveBackupAuthorization, registerDriveBackupRoutes } from './driveBackupRoutes';
import { createDriveTokenOwner } from './driveToken';
import { createDriveColdTransport } from './driveColdTransport';
import { registerColdStorageTransport } from '../../../../platform/memory/server/coldTier/coldTier';

/** Counts saved changes (not reads, not Drive backup's own calls) for the idle rule. Register before other routes. */
export const driveBackupActivityTracker: RequestHandler = (req, _res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && req.path.startsWith('/api/') && !req.path.startsWith('/api/integrations/drive-backup')) driveBackupActivity.note();
  next();
};

/** External Apps → Google Drive: encrypted, verified Memory backups in a folder only this app can see. */
export function mountDriveBackup(app: Express, deps: {
  getEnv(...names: string[]): string | undefined; getAppBaseUrl(req: Request): string;
  requireSensitiveRead: RequestHandler; requireLocalMutation: RequestHandler;
  exchangeGoogleCode(code: string, redirectUri: string, verifier: string): Promise<any>;
  /** Files kept with Memory in each backup: src/server/bootstrap/backupFiles.ts names them all. */
  files?(): BackupFile[];
}) {
  const tokens = createDriveTokenOwner({ getEnv: deps.getEnv });
  const store = new DriveBackupStore();
  // The Memory cold tier reaches Drive only through this connection (off until the owner turns it on in Memory).
  registerColdStorageTransport(createDriveColdTransport({ tokens, store }));
  const service = new DriveBackupService({
    store, tokens, worker: runArchiveWorker,
    recoveryRoot: () => path.join(godsEyeDataDirectory(), 'memory-recoveries'),
    memory: () => {
      const store = getIntelRuntimeStore();
      const key = store.worldMemoryRecallReaderContext().key;
      const memoryKey = key?.toString('base64') || null; key?.fill(0);
      const workspace = workspaceRecoveryContext();
      const bytes = (file: string) => { try { return fs.statSync(file).size; } catch { return 0; } };
      // A list that cannot be read stops the backup: one without the chats must not look like a whole one.
      const files = deps.files?.() ?? [];
      const shared = path.resolve(store.path) === path.resolve(workspace.databasePath);
      // Large originals (files over 32 MiB) travel as their chunk files with the store that indexes them (F-250).
      return { files, inDrive: coldFiles().away(), databasePath: store.path, databaseBytes: bytes(store.path) + bytes(`${store.path}-wal`), memoryKey, workspaceKey: shared ? workspace.keyMaterial : null, largeOriginalsRoot: shared ? godsEyeDataPath(LARGE_ORIGINALS_DIRECTORY) : undefined };
    },
  });
  registerDriveBackupRoutes(app, { service, tokens, ...deps });
  service.start();
  return { service, authorization: driveBackupAuthorization({ tokens, service, exchangeGoogleCode: deps.exchangeGoogleCode }) };
}
