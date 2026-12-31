import fs from 'node:fs';

export class LocalVaultPromotionError extends Error {}

/** Reuse the exact key already protecting local data; never rotate it as a setup shortcut. */
export function readExistingLocalVaultKey(keyPath: string): string {
  let file: fs.Stats;
  try {
    file = fs.lstatSync(keyPath);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new LocalVaultPromotionError('No existing local vault key was found; nothing was changed.');
    }
    throw error;
  }
  if (!file.isFile() || (file.mode & 0o077) !== 0) {
    throw new LocalVaultPromotionError('The local vault key must be a private regular file before it can be reused.');
  }
  const key = fs.readFileSync(keyPath, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(key)) {
    throw new LocalVaultPromotionError('The existing local vault key is invalid; nothing was changed.');
  }
  return key;
}

/** Promote the exact local-dev World Memory key, never a newly generated replacement. */
export function readExistingLocalWorldMemoryKey(keyPath: string): string {
  let file: fs.Stats;
  try {
    file = fs.lstatSync(keyPath);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new LocalVaultPromotionError('No existing World Memory key was found; nothing was changed.');
    }
    throw error;
  }
  if (!file.isFile() || (file.mode & 0o077) !== 0) {
    throw new LocalVaultPromotionError('The World Memory key must be a private regular file before it can be reused.');
  }
  const key = fs.readFileSync(keyPath, 'utf8').trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(key) || Buffer.from(key, 'base64').length !== 32) {
    throw new LocalVaultPromotionError('The existing World Memory key is invalid; nothing was changed.');
  }
  return key;
}
