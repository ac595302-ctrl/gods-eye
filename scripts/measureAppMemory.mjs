import { execFile, spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { _electron } from 'playwright';

/** What macOS counts for each process of the packaged app (the number of "Force Quit"), at the same steps each time:
 * after the start, after two rounds through every feature, at rest, after another program filled the computer's memory,
 * and after more work and rest. An empty profile, no account, no model. `ps` hides compressed pages: on 22 Dec 2026 it
 * said 361 MB for a server that the system counted at 1,216 MB.
 * Usage: node scripts/measureAppMemory.mjs [--keep-freed] [--quiet-minutes 4] [--app path/to/App.app]
 * `--keep-freed` switches the part off that gives freed pages back (desktop/memory/giveback.c). */
if (process.platform !== 'darwin') throw Error('The system tool that this check needs exists on macOS only.');
const run = promisify(execFile), option = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const keepFreed = process.argv.includes('--keep-freed'), quietMs = Number(option('--quiet-minutes') || 4) * 60_000, PORT = 3494, BASE = `http://127.0.0.1:${PORT}`;
const out = path.resolve('desktop/out'), app = option('--app') || fsSync.readdirSync(out).flatMap(folder => fsSync.statSync(path.join(out, folder)).isDirectory() ? fsSync.readdirSync(path.join(out, folder)).filter(name => name.endsWith('.app')).map(name => path.join(out, folder, name)) : [])[0];
if (!app) throw Error('No packaged app under desktop/out.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms)), profile = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-memory-'));
const env = Object.fromEntries(['PATH', 'LANG', 'TMPDIR', 'HOME'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const desktop = await _electron.launch({ executablePath: path.join(app, 'Contents/MacOS', path.basename(app, '.app')), timeout: 90_000,
  env: { ...env, GODS_EYE_DESKTOP_PROFILE: profile, GODS_EYE_CODEX_PATH: path.join(profile, 'disabled'), GODS_EYE_DESKTOP_PORT: String(PORT), GODS_EYE_DESKTOP_SKIP_SETUP: '1', ...(keepFreed ? { GODS_EYE_KEEP_FREED_MEMORY: '1' } : {}) } });
const steps = [];
const counted = async pid => { const { stdout } = await run('/usr/bin/footprint', ['-p', String(pid)], { maxBuffer: 1 << 24 }); const found = /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(stdout); return found ? Math.round(Number(found[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[found[2]]) : null; };
const measure = async label => {
  const row = { step: label, server: 0, window: 0, graphics: 0, other: 0, total: 0 };
  for (const item of await desktop.evaluate(({ app }) => app.getAppMetrics().map(({ pid, type, serviceName, name }) => ({ pid, type, name: serviceName || name || '' })))) {
    const mb = await counted(item.pid).catch(() => null);
    if (mb === null) continue;
    const at = item.type === 'Tab' ? 'window' : item.type === 'GPU' ? 'graphics' : item.type === 'Utility' && !/network|audio|storage|video/i.test(item.name) ? 'server' : 'other';
    row[at] += mb; row.total += mb;
  }
  steps.push(row); console.log(JSON.stringify(row));
};
try {
  const page = await desktop.firstWindow({ timeout: 90_000 });
  await page.getByText('Preview', { exact: true }).first().waitFor({ timeout: 60_000 });
  await page.goto(BASE + '/dashboard/intel-search');
  await page.locator('[data-testid^="sidebar-nav-"]').first().waitFor({ timeout: 60_000 });
  await delay(10_000); await measure('started');
  const ids = await page.locator('[data-testid^="sidebar-nav-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')));
  const round = async () => { for (const id of ids) { await page.locator(`[data-testid="${id}"]`).first().click({ timeout: 15_000 }).catch(() => page.keyboard.press('Escape')); await delay(2_500); } await page.locator('[data-testid="sidebar-nav-intel-search"]').first().click().catch(() => {}); };
  await round(); await round(); await measure('every feature, twice');
  await delay(quietMs); await measure('at rest');
  // Another program takes the computer's memory, so macOS compresses what the app holds.
  const megabytes = Math.round(os.totalmem() / 2 ** 20 * 0.9), hog = spawn(process.execPath, ['--max-old-space-size=512', '-e', `const kept=[];for(let i=0;i<${Math.ceil(megabytes / 256)};i++)kept.push(require('crypto').randomBytes(256*2**20));setTimeout(()=>console.log(kept.length),20000)`], { stdio: 'ignore' });
  await new Promise(resolve => hog.on('exit', resolve)); await measure('after another program took the memory');
  await round(); await measure('every feature again');
  await delay(quietMs); await measure('at rest again');
  console.table(steps);
} finally {
  await desktop.close().catch(() => {});
  await fs.readFile(path.join(profile, 'diagnostics/backend.jsonl'), 'utf8').then(text => console.log(text.split('\n').filter(line => line.includes('idle-memory')).slice(-8).join('\n'))).catch(() => {});
  await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
}
