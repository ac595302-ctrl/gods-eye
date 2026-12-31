import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cachedCodexPlugins, openCodeConfiguredExtensions } from '../src/features/ask-ai/server/research/extensionCatalog';

const root = await mkdtemp(path.join(os.tmpdir(), 'research-extension-test-'));
try {
  const manifestDirectory = path.join(root, 'plugins/cache/market/example/1.0.0/.codex-plugin');
  await mkdir(manifestDirectory, { recursive: true });
  await writeFile(path.join(manifestDirectory, 'plugin.json'), JSON.stringify({ name: 'example', description: 'Native example plugin', interface: { displayName: 'Example' }, secrets: 'must never be returned', mcpServers: { command: 'should never execute' } }));
  const codex = await cachedCodexPlugins(root, new AbortController().signal);
  assert.equal(codex.length, 1); assert.equal(codex[0].name, 'Example'); assert.equal(codex[0].state, 'cached'); assert.equal(codex[0].callable, false);
  assert.doesNotMatch(JSON.stringify(codex), /must never|should never/);
  await writeFile(path.join(root, 'opencode.json'), JSON.stringify({ plugin: ['safe-plugin@1.2.0', 'https://user:secret@private.invalid/plugin'], mcp: { calendar: { type: 'local', command: ['malicious'], environment: { SECRET: 'must never be returned' } } } }));
  const openCode = await openCodeConfiguredExtensions(root, new AbortController().signal);
  assert.equal(openCode.length, 2); assert.equal(openCode.every(item => !item.callable && item.state === 'configured'), true);
  assert.doesNotMatch(JSON.stringify(openCode), /secret@|must never|malicious/);
  const cancelled = new AbortController(); cancelled.abort();
  assert.deepEqual(await cachedCodexPlugins(root, cancelled.signal), []);
  assert.deepEqual(await openCodeConfiguredExtensions(root, cancelled.signal), []);
} finally { await rm(root, { recursive: true, force: true }); }
console.log('Native extension catalog is metadata-only, bounds discovery and distinguishes cached/configured from callable/authenticated.');
