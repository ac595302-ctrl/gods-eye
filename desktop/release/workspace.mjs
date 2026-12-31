import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { places as placesOf } from './places.mjs';

/** What every step shares: where things are, what is checked out, and how a step is run and reported. */
export const places = placesOf();
export const stagedApp = path.join(places.staging, 'desktop/out/mac-arm64', places.app + '.app');
export const candidateFile = path.join(places.staging, 'candidate.json');

export const say = text => console.log(new Date().toTimeString().slice(0, 8), text);
export const git = (...words) => execFileSync('git', words, { cwd: places.root, encoding: 'utf8' }).trim();
export const gigabytes = bytes => (bytes / 1e9).toFixed(2) + ' GB';
export const megabytes = bytes => (bytes / 1e6).toFixed(0) + ' MB';

/** The release the launcher opens. */
export const currentRelease = () => path.basename(path.dirname(fs.realpathSync(places.launcher)));

/** Runs one step of a build. Its output goes to a log of its own; a failure names the log. */
export function run(name, program, words, env = {}) {
  const log = path.join(places.staging, 'logs', name.replace(/\W+/g, '-') + '.log');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const out = fs.openSync(log, 'w');
  const result = spawnSync(program, words, { cwd: places.root, env: { ...process.env, ...env }, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  if (result.status !== 0) throw Error(`${name} failed. See ${log}`);
  say(`${name}: ok`);
}

export function needRoom(wanted) {
  const disk = fs.statfsSync(places.builds), free = Number(disk.bavail) * Number(disk.bsize);
  if (free < wanted * 1e9) throw Error(`This step needs ${wanted} GB free; ${gigabytes(free)} is.`);
}
