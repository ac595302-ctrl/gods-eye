import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';

// Isolated measurement, not an account qualification or a total-RAM leak proof.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'desktop/package.json'));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-idle-fixture-'));
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-idle-results-'));
const executable = process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
let desktop;
const errors = [], samples = [], routeTimings = [];
const launchedAt=performance.now();let launcherReadyMs=0;
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
try {
  desktop = await _electron.launch({
    executablePath: executable || require('electron'),
    args: executable ? [] : [path.join(root, 'desktop')],
    env: {
      ...Object.fromEntries(['PATH', 'LANG', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot'].filter(k => process.env[k]).map(k => [k, process.env[k]])),
      GODS_EYE_DESKTOP_PROFILE: profile,
      GODS_EYE_CODEX_PATH: path.join(profile,'native-research-disabled-for-measurement'),
      GODS_EYE_DESKTOP_PORT: '3481', GODS_EYE_DESKTOP_SKIP_SETUP: '1',
    },
  });
  const page = await desktop.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForLoadState('load');
  await page.getByRole('button', { name: /INITIATE|NEW SESSION/ }).waitFor();launcherReadyMs=performance.now()-launchedAt;
  await page.route('**/api/connectors/research/**', route => route.fulfill({ json: {
    engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }],
    scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } },
    projects: [], conversations: [], items: [], servers: [], enabled: false,
  } }));
  await page.route('**/api/news/**', route => route.fulfill({ json: { articles: [], sources: [], generatedAt: new Date().toISOString() } }));
  const metrics = () => desktop.evaluate(({ app }) => app.getAppMetrics().map(m => ({
    pid: m.pid, type: m.type, cpu: m.cpu.percentCPUUsage,
    idleWakeupsPerSecond: m.cpu.idleWakeupsPerSecond, memory: m.memory,
  })));
  let firstVisit=true;
  const visit = async route => {
    const started=performance.now();
    if(firstVisit){await page.goto(`http://127.0.0.1:3481/dashboard/${route}`);firstVisit=false;}else await page.getByTestId('sidebar-nav-'+route).click();
    await page.waitForURL('**/dashboard/'+route);
    if (route === 'intel-search') await page.locator('.intel-workspace-layout').waitFor();
    if(route==='neural-map')await page.getByRole('button',{name:'View',exact:true}).waitFor();
    if(route==='files')await page.getByRole('heading',{name:'Unified Files',exact:true}).waitFor();
    if(route==='tools')await page.getByRole('button',{name:'Scene Creator',exact:true}).waitFor();
    routeTimings.push({route,usefulMs:performance.now()-started});
    await page.mouse.move(1000, 600);
    await delay(500);
  };
  const measure = async label => {
    await metrics();
    await delay(4000);
    const processes = await metrics();
    const heap = await page.evaluate(() => performance.memory ? {
      usedJSHeapSize: performance.memory.usedJSHeapSize,
      totalJSHeapSize: performance.memory.totalJSHeapSize,
    } : null);
    const summedWorkingSetMiB=processes.reduce((sum,p)=>sum+(p.memory.workingSetSize||0),0)/1024;
    samples.push({ label, intervalSeconds: 4, processes, summedWorkingSetMiB, heap });
    console.log(JSON.stringify({ label, summedWorkingSetMiB, gpuAndRendererCPU: processes.filter(p => ['GPU', 'Tab'].includes(p.type)).reduce((s, p) => s + p.cpu, 0), heap }));
  };
  await visit('intel-search');
  await delay(5000);
  await measure('initial-idle-1');
  await measure('initial-idle-2');
  for (let cycle = 0; cycle < 5; cycle++) {
    for (const route of ['files', 'tools', 'neural-map', 'intel-search']) await visit(route);
    await measure(`cycle-${cycle + 1}`);
  }
  await delay(5000);
  await measure('final-settled-idle');
  const screenshot = await desktop.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  await fs.writeFile(path.join(output, 'intel-idle.png'), Buffer.from(screenshot, 'base64'));
  await fs.writeFile(path.join(output, 'metrics.json'), JSON.stringify({
    fixture: 'private empty profile, synthetic discovery, no native account/model calls',
    executable: executable ? 'packaged' : 'development Electron shell with production backend',
    note: 'Electron CPU percentages use its own denominator. Summed process working sets can double-count shared pages and are not macOS physical footprint or all GPU/worker allocations. Five cycles do not qualify long sessions.',
    launcherReadyMs,routeTimings,samples, errors,
  }, null, 2));
  assert.deepEqual(errors, []);
  console.log(`Desktop idle measurement: ${output}`);
} finally {
  await desktop?.close();
  await fs.rm(profile, { recursive: true, force: true });
}
