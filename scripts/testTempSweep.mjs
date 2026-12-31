import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * F-368 (7 Dec 2026): browser test runs keep their fixture data and results in folders in the system temp folder. A
 * completed run removes its own fixture data on exit, but a run stopped hard (a force kill, a closed terminal) cannot,
 * and 7 folders (826 MB) were left on 4-5 Dec. Each run now records its owner process, and the next run removes the
 * folders whose owner has ended. Only folders with these exact prefixes in the system temp folder are touched.
 */
export const OWNER_FILE = 'owner.pid';
/** @typedef {{keep?:string;maxAgeMs?:number;now?:number;tmp?:string}} SweepOptions */

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

/** Remove fixture roots whose owner process has ended (or, for a root from before owner files, older than maxAgeMs). */
/** @param {string} prefix @param {SweepOptions} [options] */
export function sweepEndedRoots(prefix, options = {}) {
  const { keep, maxAgeMs = 12 * 3_600_000, now = Date.now(), tmp = os.tmpdir() } = options;
  /** @type {string[]} */
  const removed = [];
  /** @type {import('node:fs').Dirent[]} */
  let entries = [];
  try { entries = fs.readdirSync(tmp, { withFileTypes: true }); } catch { return removed; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const folder = path.join(tmp, entry.name);
    if (keep && path.resolve(keep) === folder) continue;
    let ended = false;
    try {
      const pid = Number(fs.readFileSync(path.join(folder, OWNER_FILE), 'utf8').trim());
      ended = Number.isInteger(pid) && pid > 0 && !alive(pid);
    } catch {
      try { ended = now - fs.statSync(folder).mtimeMs > maxAgeMs; } catch { ended = false; }
    }
    if (!ended) continue;
    fs.rmSync(folder, { recursive: true, force: true });
    removed.push(folder);
  }
  return removed;
}

/** Remove results folders older than maxAgeMs. They hold failure screenshots and traces worth a few days, not weeks. */
/** @param {string} prefix @param {SweepOptions} [options] */
export function sweepOldResults(prefix, options = {}) {
  const { keep, maxAgeMs = 3 * 86_400_000, now = Date.now(), tmp = os.tmpdir() } = options;
  /** @type {string[]} */
  const removed = [];
  /** @type {import('node:fs').Dirent[]} */
  let entries = [];
  try { entries = fs.readdirSync(tmp, { withFileTypes: true }); } catch { return removed; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const folder = path.join(tmp, entry.name);
    if (keep && path.resolve(keep) === folder) continue;
    try { if (now - fs.statSync(folder).mtimeMs <= maxAgeMs) continue; } catch { continue; }
    fs.rmSync(folder, { recursive: true, force: true });
    removed.push(folder);
  }
  return removed;
}
