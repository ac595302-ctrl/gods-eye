import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The part that gives freed memory back to macOS (desktop/memory/giveback.c): it finds the engine's one reference, freed
// pages leave the process's account, and compiled code, workers and later work go on as before.
const root = path.resolve(import.meta.dirname, '..');
// The app's own engine: plain Node asks the system in another way and does not need this part.
const engine = path.join(root, 'desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
if (process.platform !== 'darwin' || !existsSync(engine) || spawnSync('xcrun', ['--find', 'clang']).status) console.log('Freed memory: macOS with its compiler and the app’s engine only; nothing to test here.');
else {
  const folder = mkdtempSync(path.join(tmpdir(), 'gods-eye-giveback-')), part = path.join(folder, 'giveback.node');
  try {
    const built = spawnSync(process.execPath, ['desktop/buildMemory.mjs', part], { cwd: root, encoding: 'utf8' });
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const child = spawnSync(engine, ['--expose-gc', '-e', `
      const { Worker } = require('node:worker_threads'), part = { exports: {} };
      process.dlopen(part, ${JSON.stringify(part)});
      const { stats } = part.exports, strong = () => gc({ type: 'major', execution: 'sync', flavor: 'last-resort' });
      const objects = count => Array.from({ length: count }, (_, i) => ({ i, name: 'record ' + i, parts: [i, i + 1] }));
      const code = count => { let sum = 0; const made = Array.from({ length: count }, (_, i) => new Function('a', 'let t=' + i + ';for(let k=0;k<300;k++)t=(t*31+a+k)%' + (100003 + i) + ';return t')); for (let r = 0; r < 60; r++) for (const run of made) sum += run(r); return sum; };
      const expected = code(200), before = stats();
      let held = objects(600000); const full = stats().footprint; held = null; strong(); const after = stats();
      for (let round = 0; round < 4; round++) { if (code(200) !== expected) throw Error('Compiled code changed'); strong(); if (objects(100000).at(-1).parts[1] !== 100000) throw Error('Objects changed'); }
      new Worker("let k=[];for(let i=0;i<100000;i++)k.push({i});require('node:worker_threads').parentPort.postMessage(k.length)", { eval: true }).once('message', count => {
        strong(); console.log(JSON.stringify({ slots: before.slots, start: before.footprint, full, after: after.footprint, givenBack: after.givenBack + after.unlocked, count }));
      });`], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    assert.equal(child.status, 0, child.stdout + child.stderr);
    const seen = JSON.parse(child.stdout.trim().split('\n').at(-1)!) as Record<'slots' | 'start' | 'full' | 'after' | 'givenBack' | 'count', number>, mb = (bytes: number) => Math.round(bytes / 2 ** 20);
    assert.ok(seen.slots >= 1, 'the engine asks the system through this part');
    assert.equal(seen.count, 100000);
    assert.ok(seen.givenBack > 0);
    assert.ok(seen.after < seen.start + (seen.full - seen.start) / 3, `freed objects leave the account: ${mb(seen.start)} → ${mb(seen.full)} → ${mb(seen.after)} MB`);
    console.log(`Freed memory goes back to macOS: ${mb(seen.start)} → ${mb(seen.full)} → ${mb(seen.after)} MB; compiled code and workers stay right.`);
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
