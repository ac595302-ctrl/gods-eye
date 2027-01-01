import { spawn, spawnSync } from 'node:child_process';
import { packagedExecutable } from './packagedQualification.mjs';

const executable = packagedExecutable();
const child = spawn(process.execPath, ['scripts/testDesktopPreview.mjs'], {
  stdio: 'inherit',
  env: { ...process.env, GODS_EYE_DESKTOP_TEST_EXECUTABLE: executable },
  detached: process.platform !== 'win32',
});
// Leave room for installer cleanup even when the smoke process itself blocks.
// Terminate only the process tree created for this run, never by app name.
const deadline = setTimeout(() => {
  console.error('[desktop smoke] Exceeded ten minutes. Stopping the test process tree.');
  process.exitCode = 1;
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { timeout: 10_000, stdio: 'inherit' });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
      if (error.code !== 'ESRCH') console.error(error);
    }
  }
  child.kill('SIGKILL');
}, 10 * 60_000);
child.once('error', error => {
  console.error('[desktop smoke] Child process error', error);
  process.exitCode = 1;
});
child.once('close', (code, signal) => {
  clearTimeout(deadline);
  if (signal) console.error('[desktop smoke] Child terminated by ' + signal);
  if (code !== 0) process.exitCode = code ?? 1;
});
