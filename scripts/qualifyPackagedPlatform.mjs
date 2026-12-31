import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright';
import { saveFindBackup, readRetainedNote, prepareRestoredProfile } from './platformRoundTrip.mjs';
import { packagedExecutable, qualificationEnvironment, qualificationArgs, verifyDesktop, closeDesktop } from './packagedQualification.mjs';
import { featureMarkers, sidebarCoverage, waitForFeature } from './platformFeatureCoverage.mjs';

/** Opens the packaged app on this operating system with an empty profile, visits every sidebar feature,
 * and reports start time, first and repeat open times, page errors, memory and idle CPU. No account,
 * no model, no operator data. Used by the desktop-platforms workflow on Windows and Linux; works on macOS too.
 * Usage: node scripts/qualifyPackagedPlatform.mjs [output directory] */
const executable = packagedExecutable();
const output = path.resolve(process.argv[2] || 'platform-report');
await fs.mkdir(output, { recursive: true });
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-platform-'));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = { platform: process.platform, arch: process.arch, os: os.version(), cpu: os.cpus()[0]?.model, memoryGB: Math.round(os.totalmem() / 2 ** 30), executable: path.basename(executable), features: [], samples: [], errors: [], failed: [] };
const BASE = 'http://127.0.0.1:3491';
const launch = (target = profile) => _electron.launch({ executablePath: executable, timeout: 90_000, args: qualificationArgs(), env: qualificationEnvironment(target, 3491) });
const restoredProfile = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-platform-restored-'));
async function openSession(target = profile, label = 'cold') {
  const started = performance.now();
  desktop = await launch(target);
  const page = await desktop.firstWindow({ timeout: 90_000 });
  page.on('pageerror', error => report.errors.push({ at: page.url(), message: String(error.message).slice(0, 300) }));
  await page.context().route('**/*', route => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
  await page.getByRole('button', { name: /INITIATE/ }).waitFor({ timeout: 60_000 });
  const launcherMs = Math.round(performance.now() - started);
  const identity = await verifyDesktop(desktop, page, target, BASE);
  const backendMs = Math.round(performance.now() - started);
  if (label === 'cold-1') report.launcherReadyMs = launcherMs;
  report.starts ??= [];
  const startup = { label, launcherMs, backendMs, executable: identity.executable };
  report.starts.push(startup);
  return { page, startup, started };
}
async function initiate(page, startup, started) {
  await page.getByRole('button', { name: /INITIATE/ }).click();
  await page.getByLabel('Session name').fill('Platform qualification ' + startup.label);
  await page.getByRole('button', { name: 'Start session' }).click();
  await waitForFeature(page, 'dashboard', BASE);
  startup.dashboardReadyMs = Math.round(performance.now() - started);
}
let desktop;
try {
  const { page, startup, started } = await openSession(profile, 'cold-1');
  // Window, screen and page sizes: a page laid out larger than its window shows as a black margin in the captures.
  report.display = { ...await desktop.evaluate(({ screen, BrowserWindow }) => { const display = screen.getPrimaryDisplay(); return { workArea: display.workArea, scale: display.scaleFactor, windows: BrowserWindow.getAllWindows().map(item => ({ bounds: item.getBounds(), content: item.getContentBounds(), zoom: item.webContents.getZoomFactor() })) }; }),
    page: await page.evaluate(() => ({ innerWidth, innerHeight, devicePixelRatio, clientWidth: document.documentElement.clientWidth, clientHeight: document.documentElement.clientHeight })) };
  // The window's own capture (what is on screen): Playwright's page capture cuts a zoomed page (the launcher zoom is 0.9).
  const nativeShot = async file => { const png = await desktop.evaluate(async ({ BrowserWindow }) => { const item = BrowserWindow.getAllWindows().find(each => each.isVisible()); return item ? (await item.webContents.capturePage()).toPNG().toString('base64') : ''; }); if (!png) throw Error('no window'); await fs.writeFile(file, Buffer.from(png, 'base64')); };
  const shot = async (name, targetPage = page) => {
    const file = path.join(output, name + '.png');
    try { await nativeShot(file); return 'native'; }
    catch (error) {
      try { await targetPage.screenshot({ path: file }); return 'page fallback: ' + String(error.message); }
      catch (fallback) { throw Error('Screenshot failed: ' + String(fallback.message)); }
    }
  };
  report.launcherScreenshot = await shot('00-launcher');
  const sample = async (label, seconds) => {
    const metrics = () => desktop.evaluate(({ app }) => app.getAppMetrics().map(m => ({ type: m.type, name: m.serviceName || m.name, cpu: m.cpu.percentCPUUsage, wakeups: m.cpu.idleWakeupsPerSecond, mb: Math.round((m.memory.privateBytes || m.memory.workingSetSize) / 1024) })));
    await metrics(); await delay(seconds * 1000);
    const processes = await metrics();
    const entry = { label, seconds, cpu: +processes.reduce((sum, p) => sum + p.cpu, 0).toFixed(2), mb: processes.reduce((sum, p) => sum + p.mb, 0), processes };
    report.samples.push(entry); console.log(JSON.stringify(entry));
  };
  // Capturing the launcher is separate from the timed operator action.
  const initiating = performance.now();
  await initiate(page, startup, initiating);
  startup.initiateToDashboardMs = startup.dashboardReadyMs;
  startup.dashboardReadyMs += startup.backendMs;
  const ids = await page.locator('[data-testid^="sidebar-nav-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')));
  report.sidebarCoverage = sidebarCoverage(ids);
  for (const [kind, values] of Object.entries(report.sidebarCoverage)) if (values.length) report.failed.push(`sidebar ${kind}: ${values.join(', ')}`);
  const visit = async name => {
    const began = performance.now();
    await page.getByTestId('sidebar-nav-' + name).click({ timeout: 15_000 });
    const state = await waitForFeature(page, name, BASE);
    return { ms: Math.round(performance.now() - began), state, url: new URL(page.url()).pathname };
  };
  let index = 0;
  for (const name of Object.keys(featureMarkers)) {
    const entry = { name };
    if (!ids.includes('sidebar-nav-' + name)) entry.missing = true;
    else try { entry.first = await visit(name); entry.screenshot = await shot(String(++index).padStart(2, '0') + '-' + name); }
    catch (error) { entry.failed = String(error.message).split('\n')[0].slice(0, 200); report.failed.push(name + ': ' + entry.failed); await page.keyboard.press('Escape').catch(() => {}); }
    report.features.push(entry);
  }
  for (const entry of report.features) {
    if (entry.missing) continue;
    try { entry.repeat = await visit(entry.name); }
    catch (error) { entry.repeatFailed = String(error.message).split('\n')[0]; report.failed.push(entry.name + ' repeat: ' + entry.repeatFailed); }
  }
  await sample('after every feature', 20);
  await visit('intel-search');
  await delay(60_000);
  await sample('idle after a minute', 30);
  // Save a note, find it, back Memory up and restore the backup into a separate folder; then quit, start again on the same
  // profile and find the note again. On Windows this is where open-file locks and path rules break things.
  report.roundTrip = await saveFindBackup(page, BASE);
  for (const [name, value] of Object.entries(report.roundTrip)) if (value?.failed) report.failed.push('round trip ' + name + ': ' + value.failed);
  if (report.roundTrip.findInMemory?.id) {
    await closeDesktop(desktop, BASE); desktop = undefined;
    for (const label of ['cold-2', 'cold-3']) {
      const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-platform-cold-'));
      try {
        const cold = await openSession(empty, label);
        await initiate(cold.page, cold.startup, cold.started);
      } finally {
        if (desktop) { await closeDesktop(desktop, BASE); desktop = undefined; }
        await fs.rm(empty, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
      }
    }
    for (const label of ['restart-1', 'restart-2']) {
      const warm = await openSession(profile, label);
      await initiate(warm.page, warm.startup, warm.started);
      const retained = await readRetainedNote(warm.page, BASE, report.roundTrip.findInMemory);
      report.roundTrip[label] = { sameRecord: retained.id === report.roundTrip.findInMemory.id, sameBody: retained.body === report.roundTrip.body };
      if (!report.roundTrip[label].sameRecord || !report.roundTrip[label].sameBody) throw Error('Restart changed retained note');
      await closeDesktop(desktop, BASE); desktop = undefined;
    }
    if (report.roundTrip.backupAndVerifiedRestore?.recovery) {
      await prepareRestoredProfile(profile, restoredProfile, report.roundTrip.backupAndVerifiedRestore.recovery);
      delete report.roundTrip.backupAndVerifiedRestore.recovery;
      const restored = await openSession(restoredProfile, 'restored');
      await initiate(restored.page, restored.startup, restored.started);
      const note = await readRetainedNote(restored.page, BASE, report.roundTrip.findInMemory);
      if (note.id !== report.roundTrip.findInMemory.id || note.body !== report.roundTrip.body) throw Error('Restored profile changed the note');
      report.roundTrip.afterRestore = { exactRecordAndBody: true, screenshot: await shot('99-after-restore', restored.page) };
      await closeDesktop(desktop, BASE); desktop = undefined;
    }
  }
} catch (error) { report.failed.push('run: ' + String(error?.stack || error).slice(0, 1200)); }
finally {
  if (desktop) await closeDesktop(desktop, BASE).catch(error => report.failed.push(String(error.message)));
  if (report.roundTrip?.backupAndVerifiedRestore?.recovery) delete report.roundTrip.backupAndVerifiedRestore.recovery;
  await fs.rm(restoredProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(error => report.failed.push('Restored profile cleanup: ' + String(error.message)));
  report.startupDistributions = Object.fromEntries(['cold', 'restart'].map(group => {
    const values = (report.starts || []).filter(entry => entry.label.startsWith(group) && entry.dashboardReadyMs !== undefined).map(entry => entry.dashboardReadyMs).sort((a, b) => a - b);
    return [group, { count: values.length, minMs: values[0], medianMs: values[Math.floor(values.length / 2)], maxMs: values.at(-1) }];
  }));
  await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, samples: report.samples.map(({ processes, ...rest }) => rest) }, null, 1));
}
process.exitCode = report.failed.length || report.errors.length ? 1 : 0;
