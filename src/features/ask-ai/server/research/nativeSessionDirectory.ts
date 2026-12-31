import fs from 'node:fs/promises';
import path from 'node:path';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { coldFiles } from '../../../../platform/memory/server/coldTier/coldFiles';

/** Private app-owned directory. Browser input can never choose a path or native thread. */
export async function nativeSessionDirectory(engine: 'codex' | 'opencode', key: string, configuredBase?: string): Promise<string> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) throw new Error('Invalid native session owner.');
  const base = configuredBase || godsEyeDataPath('research-native');
  for (const directory of [base, path.join(base, engine), path.join(base, engine, key)]) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Native session directory is unsafe.');
    await fs.chmod(directory, 0o700);
  }
  // A thread that nobody used for long waits in Google Drive (coldFiles.ts).
  await coldFiles().ensureUnder(path.join(base, engine, key));
  return path.join(base, engine, key);
}
