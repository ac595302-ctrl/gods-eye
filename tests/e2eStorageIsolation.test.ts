import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { godsEyeDataDirectory, godsEyeDataPath } from '../src/server/dataDirectory';

const original = process.env.GODS_EYE_DATA_DIR;
const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-data-directory-test-'));

try {
  process.env.GODS_EYE_DATA_DIR = isolatedRoot;
  assert.equal(godsEyeDataDirectory(), isolatedRoot);
  assert.equal(godsEyeDataPath('nested', 'state.sqlite'), path.join(isolatedRoot, 'nested', 'state.sqlite'));
} finally {
  if (original == null) delete process.env.GODS_EYE_DATA_DIR;
  else process.env.GODS_EYE_DATA_DIR = original;
  fs.rmSync(isolatedRoot, { recursive: true, force: true });
}

const root = path.resolve(import.meta.dirname, '..');
const playwrightConfig = fs.readFileSync(path.join(root, 'playwright.config.ts'), 'utf8');
const serverRunner = fs.readFileSync(path.join(root, 'scripts', 'startPlaywrightServer.mjs'), 'utf8');

assert.match(playwrightConfig, /startPlaywrightServer\.mjs/, 'Playwright must start through the isolated server owner');
assert.match(playwrightConfig, /exec node --import tsx scripts\/startPlaywrightServer\.mjs/, 'Playwright must signal the server owner directly');
assert.match(serverRunner, /process\.env\.GODS_EYE_DATA_DIR\s*=\s*dataRoot/, 'the server owner must redirect all default local state');

const persistenceSources = [
  'server.ts',
  'src/server/bootstrap/application.ts',
  'src/server/bootstrap/createApplicationRuntime.ts',
  'src/server/bootstrap/mountFeatureRoutes.ts',
  ...fs.readdirSync(path.join(root, 'src', 'server'))
    .filter((name) => name.endsWith('.ts') && name !== 'dataDirectory.ts')
    .map((name) => path.join('src', 'server', name)),
];

const directDataPath = /path\.(?:join|resolve)\(process\.cwd\(\),\s*['"]\.data(?:\/|['"])/;
for (const relativePath of persistenceSources) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
  assert.doesNotMatch(source, directDataPath, `${relativePath} bypasses the GODS_EYE_DATA_DIR authority`);
}

console.log('E2E storage isolation checks passed.');
