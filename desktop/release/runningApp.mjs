import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Process IDs of every running build: the shell programs only, not their helpers. */
export function runningShells(app) {
  const listed = spawnSync('pgrep', ['-f', `${app}.app/Contents/MacOS/${app}$`], { encoding: 'utf8' }).stdout;
  return listed.split('\n').filter(Boolean).map(Number);
}
/** Asks every running build to quit and waits for it. Never forces one: a build that stays is an error to look at. */
export async function quitAll(app, seconds = 40) {
  const asked = runningShells(app);
  for (const pid of asked) process.kill(pid, 'SIGTERM');
  for (let left = seconds; left > 0 && runningShells(app).length; left--) await wait(1000);
  if (runningShells(app).length) throw Error('The app is still running. Nothing was changed.');
  return asked;
}
/** Opens a build and waits until it shows its own running program and has said that its backend started. */
export async function launch(places, release, seconds = 300) {
  const since = new Date().toISOString();
  execFileSync('open', [places.launcher]);
  for (let left = seconds; left > 0; left--) {
    const program = runningShells(places.app).map(pid => spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()).find(command => command.includes(path.sep + release + path.sep));
    const booted = program && lastBoot(places.diagnostics, since);
    if (booted) return { program, bootMs: booted.uptimeMs };
    await wait(1000);
  }
  throw Error('The new build did not report its backend within five minutes.');
}
function lastBoot(file, since) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(row => row.kind === 'backend-boot' && row.at >= since).at(-1); } catch { return undefined; }
}
/** Seconds since the last key or pointer, or 0 when it cannot be read: unknown counts as in use. */
export function idleSeconds() {
  const match = /"HIDIdleTime" = (\d+)/.exec(spawnSync('ioreg', ['-c', 'IOHIDSystem'], { encoding: 'utf8' }).stdout || '');
  return match ? Number(match[1]) / 1e9 : 0;
}
