import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// F-368: the next browser run removes the fixture roots and old results that a stopped run left; nothing else.
const { OWNER_FILE, sweepEndedRoots, sweepOldResults } = await import('../scripts/testTempSweep.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-sweep-check-'));
try {
  const folder = (name: string, pid?: number, ageMs = 0) => {
    const at = path.join(tmp, name); fs.mkdirSync(at); fs.writeFileSync(path.join(at, 'data.bin'), 'x');
    if (pid !== undefined) fs.writeFileSync(path.join(at, OWNER_FILE), String(pid));
    if (ageMs) { const when = new Date(Date.now() - ageMs); fs.utimesSync(at, when, when); }
    return at;
  };
  const ended = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  const deadPid = Number(ended.stdout);
  const own = folder('gods-eye-playwright-own', process.pid);
  const stopped = folder('gods-eye-playwright-stopped', deadPid);
  const running = folder('gods-eye-playwright-running', process.ppid);
  const oldUnowned = folder('gods-eye-playwright-old', undefined, 13 * 3_600_000);
  const newUnowned = folder('gods-eye-playwright-new');
  const unrelated = folder('another-tool-folder', deadPid, 30 * 86_400_000);
  const removed = sweepEndedRoots('gods-eye-playwright-', { keep: own, tmp }).sort();
  assert.deepEqual(removed, [oldUnowned, stopped].sort(), 'only roots whose owner ended, or old roots from before owner files');
  for (const kept of [own, running, newUnowned, unrelated]) assert.ok(fs.existsSync(kept), kept + ' is kept');

  const oldResults = folder('gods-eye-app-browser-old', undefined, 4 * 86_400_000);
  const recentResults = folder('gods-eye-app-browser-recent', undefined, 86_400_000);
  const current = folder('gods-eye-app-browser-current', undefined, 10 * 86_400_000);
  assert.deepEqual(sweepOldResults('gods-eye-app-browser-', { keep: current, tmp }), [oldResults]);
  assert.ok(fs.existsSync(recentResults) && fs.existsSync(current));
  console.log('testTempSweep: ended and old roots removed; running, current and unrelated folders kept');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
