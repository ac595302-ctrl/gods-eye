import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readExistingLocalVaultKey, readExistingLocalWorldMemoryKey } from '../src/platform/memory/server/localVaultPromotion';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-vault-promotion-'));
const keyPath = path.join(directory, 'workspace-vault.key');
try {
  assert.throws(() => readExistingLocalVaultKey(keyPath), /No existing local vault key/);
  const key = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(keyPath, key, { mode: 0o600 });
  assert.equal(readExistingLocalVaultKey(keyPath), key, 'promotion reuses the exact existing material');
  fs.chmodSync(keyPath, 0o644);
  assert.throws(() => readExistingLocalVaultKey(keyPath), /private regular file/);
  fs.chmodSync(keyPath, 0o600);
  fs.writeFileSync(keyPath, 'short');
  assert.throws(() => readExistingLocalVaultKey(keyPath), /invalid/);
  const other = path.join(directory, 'other.key');
  fs.writeFileSync(other, key, { mode: 0o600 });
  fs.unlinkSync(keyPath);
  fs.symlinkSync(other, keyPath);
  assert.throws(() => readExistingLocalVaultKey(keyPath), /private regular file/, 'symlinks cannot be promoted');
  const worldPath = path.join(directory, 'world-memory.key');
  const worldKey = crypto.randomBytes(32).toString('base64');
  assert.throws(() => readExistingLocalWorldMemoryKey(worldPath), /No existing World Memory key/);
  fs.writeFileSync(worldPath, worldKey, { mode: 0o600 });
  assert.equal(readExistingLocalWorldMemoryKey(worldPath), worldKey, 'World Memory promotion reuses the exact existing key');
  fs.chmodSync(worldPath, 0o644);
  assert.throws(() => readExistingLocalWorldMemoryKey(worldPath), /private regular file/);
  fs.chmodSync(worldPath, 0o600);
  fs.writeFileSync(worldPath, 'invalid');
  assert.throws(() => readExistingLocalWorldMemoryKey(worldPath), /invalid/);
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}

console.log('Local vault promotion preserves the existing key and rejects unsafe files.');
