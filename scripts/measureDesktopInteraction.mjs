import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { _electron } from 'playwright';
const root = process.cwd(), require = createRequire(path.join(root, 'desktop/package.json'));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'godseye-interaction-profile-'));
const results = await fs.mkdtemp(path.join(os.tmpdir(), 'godseye-interaction-results-'));
let app;
try {
  const executable = process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
  app = await _electron.launch({ executablePath: executable || require('electron'), args: executable ? [] : [path.join(root, 'desktop')], env: {
    ...Object.fromEntries(['PATH', 'LANG', 'TMPDIR'].filter(key => process.env[key]).map(key => [key, process.env[key]])),
    HOME: profile, USERPROFILE: profile, GODS_EYE_DESKTOP_PROFILE: profile, GODS_EYE_DESKTOP_PORT: '3475', GODS_EYE_DESKTOP_SKIP_SETUP: '1',
  } });
  const page = await app.firstWindow({timeout:35000});
  page.setDefaultTimeout(15000);
  // A window exists before the main process finishes its initial loadURL.
  // Wait for the native launcher instead of racing it with fixture navigation.
  await page.getByRole('button', {name:/INITIATE|NEW SESSION/}).waitFor();
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Private offline measurement fixture' } }));
  await page.goto('http://127.0.0.1:3475/dashboard/notepad');
  await page.getByTestId('sidebar-nav-notepad').waitFor();
  if (process.env.GODS_EYE_INTERACTION_CSS) await page.addStyleTag({content:process.env.GODS_EYE_INTERACTION_CSS});
  const gpu = await app.evaluate(({ app }) => app.getGPUFeatureStatus());
  const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable');
  const metric = async () => (await cdp.send('Performance.getMetrics')).metrics;
  const samples = [];
  const run = async label => {
    const before = await metric();
    await page.evaluate(() => {
      window.interactionFrames = []; window.interactionLast = performance.now();
      const tick = now => { window.interactionFrames.push(now - window.interactionLast); window.interactionLast = now; window.interactionFrame = requestAnimationFrame(tick); };
      window.interactionFrame = requestAnimationFrame(tick);
      window.sidebarResizes = 0;
      window.sidebarObserver = new ResizeObserver(() => window.sidebarResizes++);
      window.sidebarObserver.observe(document.querySelector('.sidebar-glass'));
    });
    for (let index = 0; index < 4; index++) {
      await page.getByRole('button', { name: /(?:Expand|Collapse) Sidebar/ }).click();
      await page.waitForTimeout(350);
    }
    const frames = await page.evaluate(() => { cancelAnimationFrame(window.interactionFrame); window.sidebarObserver.disconnect(); return { frames: window.interactionFrames, sidebarResizes: window.sidebarResizes }; });
    const after = await metric();
    const value = (all, name) => all.find(item => item.name === name)?.value || 0;
    const sorted = [...frames.frames].sort((a,b) => a-b);
    samples.push({ label, sidebarResizes: frames.sidebarResizes, p95FrameMs: sorted[Math.floor(sorted.length*.95)],
      layoutMs: (value(after,'LayoutDuration')-value(before,'LayoutDuration'))*1000,
      styleMs: (value(after,'RecalcStyleDuration')-value(before,'RecalcStyleDuration'))*1000,
      taskMs: (value(after,'TaskDuration')-value(before,'TaskDuration'))*1000,
      heapBytes: value(after,'JSHeapUsedSize'), processes: await app.evaluate(({app}) => app.getAppMetrics().map(m=>({type:m.type,cpu:m.cpu.percentCPUUsage,memory:m.memory}))),
    });
  };
  await run('cold-sidebar');
  await page.getByTestId('sidebar-nav-notepad').locator('[title^="Open "][title$=" in Window"]').click();
  const host = page.locator('[data-window-app="notepad"]');
  const box = await host.boundingBox();
  const beforeResize = await metric();
  await page.mouse.move(box.x+box.width-2, box.y+box.height/2); await page.mouse.down();
  await page.mouse.move(box.x+box.width-202, box.y+box.height/2, {steps:24}); await page.mouse.up();
  const afterResize = await metric();
  const value = (all, name) => all.find(item => item.name === name)?.value || 0;
  samples.push({label:'resize', layoutMs:(value(afterResize,'LayoutDuration')-value(beforeResize,'LayoutDuration'))*1000,
    styleMs:(value(afterResize,'RecalcStyleDuration')-value(beforeResize,'RecalcStyleDuration'))*1000, taskMs:(value(afterResize,'TaskDuration')-value(beforeResize,'TaskDuration'))*1000 });
  await host.getByRole('button',{name:/^Close /}).click();
  await page.waitForTimeout(3000); await run('warm-sidebar');
  await fs.writeFile(path.join(results,'metrics.json'),JSON.stringify({fixture:'Offline clean profile; no user data/accounts; not loaded-workspace or whole-machine RAM',gpu,samples},null,2));
  console.log(JSON.stringify({gpu,samples},null,2)); console.log('Results: '+results);
} finally { await app?.close(); await fs.rm(profile,{recursive:true,force:true}); }
