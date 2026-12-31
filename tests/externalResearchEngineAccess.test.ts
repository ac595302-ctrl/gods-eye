import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEngineAccessStore } from '../src/features/ask-ai/server/research/engineAccess';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-engine-access-'));
const file = path.join(directory, 'access.json');
try {
  const store = createEngineAccessStore(file);
  assert.equal(store.forEngine('codex').read(), true);
  store.forEngine('codex').write(false);
  assert.equal(createEngineAccessStore(file).forEngine('codex').read(), false, 'disconnect survives a new server instance');
  assert.equal(store.forEngine('opencode').read(), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { codex: false, opencode: true });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.writeFileSync(file, '{corrupt');
  assert.equal(store.forEngine('codex').read(), false, 'corrupt preferences fail closed');
  assert.equal(store.forEngine('opencode').read(), false);
  store.forEngine('codex').write(true);
  assert.equal(store.forEngine('codex').read(), true);
  assert.equal(store.forEngine('opencode').read(), false, 'reconnect does not enable the other engine');
} finally { fs.rmSync(directory, { recursive: true }); }
console.log('Research engine app-local preferences persist without storing native credentials.');
