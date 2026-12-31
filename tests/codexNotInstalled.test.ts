import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';

// A computer without Codex gets a plain "not installed" status at once, not an endless "still starting" retry.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-codex-missing-'));
try {
  const engine = createCodexResearchEngine({ codexPath: path.join(root, 'no-such-codex'), nativeCodexHome: path.join(root, 'home'), tempRoot: root, sessionRoot: path.join(root, 'durable'), requestTimeoutMs: 300, runTimeoutMs: 600, loginTimeoutMs: 5_000, killGraceMs: 1 });
  const started = Date.now();
  const status = await engine.status();
  assert.equal(status.installed, false);
  assert.equal(status.authenticated, false);
  assert.deepEqual(status.models, []);
  assert.equal((status as { health?: string }).health, 'healthy', 'a missing program is an answer, not a failure to retry');
  assert.match(String(status.error), /not installed/i);
  assert.ok(Date.now() - started < 2_000, 'the answer does not wait for a start-up timeout');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('Codex missing: status says "not installed" at once, with no retry loop.');
