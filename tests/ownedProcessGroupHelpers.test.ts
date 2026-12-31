/** A child that exits by itself must not leave a helper running in its process group, even a helper that ignores
 * SIGTERM (2 Dec 2026: Linux CI found such a helper orphaned, because the group was forgotten right after SIGTERM). */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { spawnOwned } from '../src/platform/process/server/ownedProcesses';

if (process.platform === 'win32') { console.log('Skipped: POSIX process groups.'); process.exit(0); }
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Alive and not a zombie (a zombie has exited and holds nothing). */
const running = (pid: number) => {
  try { process.kill(pid, 0); } catch { return false; }
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return state !== '' && !state.startsWith('Z');
};

const stubborn = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)";
const leader = spawnOwned(process.execPath, ['-e', `const { spawn } = require('node:child_process');
const helper = spawn(process.execPath, ['-e', ${JSON.stringify(stubborn)}], { stdio: 'ignore' });
console.log(helper.pid);
setTimeout(() => process.exit(0), 300);`], { stdio: ['ignore', 'pipe', 'ignore'] });
let text = '';
leader.stdout!.on('data', chunk => { text += chunk; });
await new Promise<void>(resolve => leader.once('exit', () => resolve()));
const helper = Number(text.trim());
assert.ok(helper > 0, 'the leader reported its helper');
try {
  const deadline = Date.now() + 5_000;
  while (running(helper) && Date.now() < deadline) await pause(100);
  assert.equal(running(helper), false, `helper ${helper} still runs after its group leader exited`);
} finally {
  if (running(helper)) process.kill(helper, 'SIGKILL');
}
console.log('Owned process groups: a helper that ignores SIGTERM is stopped after its leader exits.');
