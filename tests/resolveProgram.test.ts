import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveProgram } from '../src/features/ask-ai/server/programPath';

// Windows: `npm install -g` leaves .cmd shims, which Node cannot start by name or without a shell.
const root = await mkdtemp(path.join(os.tmpdir(), 'resolve-program-'));
const put = async (...parts: string[]) => { const file = path.join(root, ...parts.slice(0, -1)); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, parts.at(-1)!); };
const shim = (target: string, prefix: string) => `@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\nendLocal & ${prefix} "%dp0%\\${target}" %*\r\n`;
try {
  await put('npm', 'codex', '#!/bin/sh\n'); // npm's shell script beside the shim
  await put('npm', 'codex.cmd', shim('node_modules\\@openai\\codex\\bin\\codex.js', '"%_prog%" '));
  await put('npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js', '');
  await put('npm', 'opencode.cmd', shim('node_modules\\opencode-ai\\bin\\opencode.exe', ''));
  await put('npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe', '');
  await put('npm', 'broken.cmd', '@echo off\r\n');
  await put('tools', 'native.exe', '');
  const env = { PATH: [path.join(root, 'none'), path.join(root, 'npm'), path.join(root, 'tools')].join(path.delimiter), PATHEXT: '.exe;.cmd', GODS_EYE_EMBEDDING_NODE: 'bundled-node.exe' };
  assert.deepEqual(resolveProgram('codex', env, 'win32'), { command: 'bundled-node.exe', args: [path.join(root, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js')] });
  assert.deepEqual(resolveProgram('codex', { ...env, GODS_EYE_EMBEDDING_NODE: '' }, 'win32').command, 'node');
  assert.deepEqual(resolveProgram('opencode', env, 'win32'), { command: path.join(root, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'), args: [] });
  assert.deepEqual(resolveProgram('native', env, 'win32'), { command: path.join(root, 'tools', 'native.exe'), args: [] });
  assert.deepEqual(resolveProgram('broken', env, 'win32'), { command: 'broken', args: [] }, 'an unknown shim is never handed to spawn');
  assert.deepEqual(resolveProgram('absent', env, 'win32'), { command: 'absent', args: [] });
  assert.deepEqual(resolveProgram('codex', env, 'darwin'), { command: 'codex', args: [] });
} finally { await rm(root, { recursive: true, force: true }); }
console.log('resolveProgram: npm .cmd shims on Windows resolve to the program they run.');
