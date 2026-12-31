import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runningShells } from './runningApp.mjs';

/** The first time a build shows a kind of drawing, macOS prepares a program for it: 70 to 200 ms each without a picture,
 * some 80 of them between the launcher and the first moves of the sidebar (measured in packaged copies, 24 Dec 2026).
 * macOS keeps them for the app's identity: a later build, in any folder, uses them from its first picture.
 *
 * So the new package takes the person's way once, on an empty profile of its own, while an install stores the closed
 * profile: launcher, start screen, every feature in both looks, the sidebar and a few panels. It must run while no other
 * copy of the app does: a second copy is given a store of its own, which the app never reads. */
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const KEPT_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'USER', 'LOGNAME', 'SHELL'];

/** The walk in a process of its own: storing the profile keeps the installing process busy for minutes, and a walk in the
 * same process got no turn (24 Dec 2026: "not finished in 150 s"). Answers with one line and never fails. */
export function practiseBeside(app, name) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), app, name], { stdio: ['ignore', 'pipe', 'ignore'] });
    let said = '';
    child.stdout.on('data', part => { said += part; });
    child.once('error', error => resolve(`drawings not practised: ${error.message}`));
    child.once('close', code => resolve(said.trim().split('\n').at(-1) || `drawings not practised: ended with ${code}`));
  });
}

/** Returns what was walked, or throws. */
export async function practiseDrawings(app, name, { seconds = 150, port = 3476, running = runningShells } = {}) {
  if (running(name).length) throw Error('another copy of the app is running');
  const { _electron } = createRequire(import.meta.url)('playwright');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-practice-'));
  const env = { ...Object.fromEntries(KEPT_ENV.filter(key => process.env[key]).map(key => [key, process.env[key]])),
    GODS_EYE_DESKTOP_PROFILE: profile, GODS_EYE_DESKTOP_PORT: String(port), GODS_EYE_DESKTOP_SKIP_SETUP: '1' };
  let shell, timer;
  try {
    shell = await _electron.launch({ executablePath: path.join(app, 'Contents', 'MacOS', name), args: [], env, timeout: 60_000 });
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`not finished in ${seconds} s`)), seconds * 1000); });
    return await Promise.race([walk(shell), late]);
  } finally {
    clearTimeout(timer);
    const program = shell?.process();
    await Promise.race([shell?.close().catch(() => undefined), wait(15_000)]);
    if (program && program.exitCode === null && program.signalCode === null) { program.kill('SIGKILL'); await wait(500); }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

async function walk(shell) {
  const page = await shell.firstWindow({ timeout: 60_000 }), did = { screens: 0, moves: 0, panels: 0 };
  await shell.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 40, width: 1440, height: 900 }));
  await page.locator('#continue, .launch-card').first().waitFor({ timeout: 60_000 });
  const origin = new URL(page.url()).origin;
  const press = async (place, ms) => {
    const box = await page.locator(place).first().boundingBox({ timeout: 3_000 }).catch(() => null);
    if (!box) return false;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 }); await wait(120);
    await page.mouse.down(); await page.mouse.up(); await wait(ms); return true;
  };
  for (const look of ['blue', 'dark']) {
    await page.evaluate(look => localStorage.setItem('ge-app-look', look), look);
    await page.goto(`${origin}/launcher`); await wait(2_500);
    await press('#continue', 1_200); await press('.launch-card:not(:disabled)', 700); await press('.launch-card-go', 1_200);
    if (!await page.locator('[data-testid="sidebar-toggle"]').count()) await page.goto(`${origin}/dashboard`);
    await page.locator('[data-testid="sidebar-toggle"]').waitFor({ timeout: 30_000 }); await wait(2_500);
    const moves = async count => { for (let move = 0; move < count; move++) if (await press('[data-testid="sidebar-toggle"]', 550)) did.moves++; };
    await moves(4);
    const rows = await page.$$eval('[data-testid^="sidebar-nav-"]', all => all.map(row => row.getAttribute('data-testid')));
    for (const row of rows) {
      if (!await press(`[data-testid="${row}"]`, 1_300)) continue;
      did.screens++; await page.mouse.move(900, 520); await page.mouse.wheel(0, 700); await wait(250); await page.mouse.wheel(0, -700); await wait(150);
    }
    await press('[data-testid="sidebar-nav-dashboard"]', 900);
    for (const foot of ['sidebar-notifications', 'sidebar-shortcuts', 'sidebar-investigations', 'sidebar-settings']) if (await press(`[data-testid="${foot}"]`, 700)) { did.panels++; await press(`[data-testid="${foot}"]`, 400); }
    await moves(4);
  }
  return did;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , app, name] = process.argv;
  const line = await practiseDrawings(app, name).then(did => `drawings practised: ${did.screens} screens, ${did.moves} sidebar moves, ${did.panels} panels`,
    error => `drawings not practised: ${String(error.message).split('\n')[0]}`);
  console.log(line);
  process.exit(0);
}
