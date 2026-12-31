// Builds fixture pages in a process of its own: the build tool held up to 2 GB for as long as its fixture server ran.
// buildFixturePages(folder, pages) in a server; `node buildFixturePages.mjs <folder> <page>...` is the child.
// Servers that ask for the same pages of the same source share one build (22 Dec 2026: the intake set built one page three
// times at once, 2.7 GB each): the first one builds, the others wait and copy.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shareCopy } from '../../../scripts/shareCopy.mjs';
const self = fileURLToPath(import.meta.url), PREFIX = 'gods-eye-fixture-pages-', KEEP_MS = 30 * 60_000, WAIT_MS = 240_000;
const rest = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** The source as it is on disk: names, sizes and times of everything that a page can load. */
function sourceMark(pages) {
  const mark = createHash('sha256').update(process.cwd() + '\n' + pages.join('\n'));
  const add = name => {
    const stat = fs.statSync(name, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isDirectory()) { for (const child of fs.readdirSync(name).sort()) add(path.join(name, child)); return; }
    mark.update(`${name}:${stat.size}:${stat.mtimeMs}\n`);
  };
  for (const name of ['src', 'tests/e2e/fixtures', 'public', 'package-lock.json', self]) add(name);
  return mark.digest('hex').slice(0, 24);
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
export function buildFixturePages(folder, pages) {
  const root = path.join(os.tmpdir(), PREFIX + sourceMark(pages)), done = path.join(root, 'done'), built = path.join(root, 'ui'), owner = path.join(root, 'owner'), end = Date.now() + WAIT_MS;
  for (const name of fs.readdirSync(os.tmpdir())) if (name.startsWith(PREFIX)) {
    const other = path.join(os.tmpdir(), name), stat = fs.statSync(other, { throwIfNoEntry: false });
    if (other !== root && stat && Date.now() - stat.mtimeMs > KEEP_MS) fs.rmSync(other, { recursive: true, force: true });
  }
  while (!fs.existsSync(done)) {
    let mine = false;
    try { fs.mkdirSync(root); mine = true; } catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (mine) {
      fs.writeFileSync(owner, String(process.pid));
      const child = spawnSync(process.execPath, [self, built, ...pages], { cwd: process.cwd(), stdio: 'inherit' });
      if (child.status !== 0) { fs.rmSync(root, { recursive: true, force: true }); throw Error(`The fixture pages were not built (exit ${child.status ?? child.signal}).`); }
      fs.writeFileSync(done, '');
      break;
    }
    rest(300);
    // A builder that ended without a result leaves its folder: the next one builds again.
    const pid = Number(fs.existsSync(owner) && fs.readFileSync(owner, 'utf8'));
    if (pid && !alive(pid) && !fs.existsSync(done)) fs.rmSync(root, { recursive: true, force: true });
    if (Date.now() > end) throw Error('The fixture pages were not ready in time.');
  }
  shareCopy(built, folder);
}
if (process.argv[1] === self) {
  const [{ build }, { default: react }, { default: tailwindcss }] = await Promise.all([import('vite'), import('@vitejs/plugin-react'), import('@tailwindcss/vite')]);
  const [folder, ...pages] = process.argv.slice(2);
  await build({ configFile: false, envFile: false, plugins: [react(), tailwindcss()], resolve: { alias: { '@': process.cwd() } }, logLevel: 'warn', build: { target: 'esnext', outDir: folder, emptyOutDir: true, copyPublicDir: false, reportCompressedSize: false, rollupOptions: { input: pages } } });
  if (fs.existsSync('public')) shareCopy('public', folder);
}
