import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The trackpad's light tap (24 Dec 2026): read once at the start, bounded, and silent where there is no such trackpad.
const root = path.resolve(import.meta.dirname, '..');
const { trackpad } = createRequire(import.meta.url)('../desktop/touch.cjs') as { trackpad(folder: string, parts?: object): { (kind: string): boolean; ready(): void } };
let clock = 1_000, loads = 0; const felt: number[] = [];
const tap = trackpad('/app', { platform: 'darwin', now: () => clock, load: (file: string) => { loads += 1; assert.equal(file, path.join('/app', 'touch.node')); return (pattern: number) => felt.push(pattern); } });
assert.equal(loads, 0); tap.ready(); tap.ready(); assert.equal(loads, 1, 'read once, while the app starts'); assert.deepEqual(felt, [], 'reading taps nothing');
for (const kind of ['step', 'done', 'stop']) { assert.equal(tap(kind), true); clock += 100; }
assert.deepEqual(felt, [1, 0, 2]); assert.equal(loads, 1);
assert.equal(tap('buzz'), false); assert.equal(tap('constructor'), false);
for (let step = 0; step < 100; step += 1) { tap('step'); clock += 4; }
assert.equal(felt.length - 3, 10, 'a fast slider: 400 ms are ten taps, not a hundred');
const none = trackpad('/app', { platform: 'darwin', load: () => { loads += 1; throw new Error('not built'); }, now: () => (clock += 100) });
assert.equal(none('done'), false); assert.equal(none('done'), false); assert.equal(loads, 2, 'a missing part is looked for once');
assert.equal(trackpad('/app', { platform: 'win32', load: () => { throw new Error('never read'); } })('done'), false);

const engine = path.join(root, 'desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
if (process.platform === 'darwin' && existsSync(engine) && !spawnSync('xcrun', ['--find', 'clang']).status) {
  const folder = mkdtempSync(path.join(tmpdir(), 'gods-eye-touch-'));
  try {
    const built = spawnSync(process.execPath, ['desktop/buildTouch.mjs', path.join(folder, 'touch.node')], { cwd: root, encoding: 'utf8' });
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const child = spawnSync(engine, ['-e', `const tap=require(${JSON.stringify(path.join(root, 'desktop/touch.cjs'))}).trackpad(${JSON.stringify(folder)});tap.ready();console.log(JSON.stringify({ok:tap('done')}))`],
      { encoding: 'utf8', timeout: 30_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    assert.equal(child.status, 0, child.stdout + child.stderr);
    const { ok } = JSON.parse(child.stdout) as { ok: boolean }; assert.equal(ok, true, 'the app’s own engine reads the part and the system takes the call');
    console.log(`desktopTouch: read once, bounded, silent without a trackpad`);
  } finally { rmSync(folder, { recursive: true, force: true }); }
} else console.log('desktopTouch: bounded and silent without a trackpad; the native part needs macOS with its compiler');
