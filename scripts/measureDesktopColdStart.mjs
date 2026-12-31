import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { _electron } from 'playwright';

// Controlled production-shell comparison. Never opens the operator's profile,
// fetches publishers, discovers an account, or submits a model request.
const root = process.cwd(), require = createRequire(path.join(root, 'desktop/package.json'));
const executable = process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'godseye-cold-start-results-'));
const samples = [], errors = [];
const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#14354b"/></svg>');
const articles = Array.from({ length: 36 }, (_, index) => ({ id: `fixture-${index}`, title: `Cold start report ${index}: verified fixture headline`, link: `https://example.test/${index}`, source: 'Fixture Publisher', category: 'WORLD', language: 'en', pubDate: new Date().toISOString(), image, contentSnippet: 'This controlled article caption preserves complete words and detailed context while its card adapts to the available display width. '.repeat(7) }));
const delays = (process.env.GODS_EYE_COLD_START_DELAYS || '0,180000').split(',').map(Number);
if(delays.some(value => !Number.isInteger(value) || value < 0 || value > 180000)) throw Error('Invalid isolated comparison delays.');
for (const idleMs of delays) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'godseye-cold-start-profile-'));
  let app, page;
  try {
    app = await _electron.launch({ executablePath: executable || require('electron'), args: executable ? [] : [path.join(root, 'desktop')], env: {
      ...Object.fromEntries(['PATH', 'LANG', 'TMPDIR'].filter(key => process.env[key]).map(key => [key, process.env[key]])),
      HOME: profile, USERPROFILE: profile, GODS_EYE_DESKTOP_PROFILE: profile, GODS_EYE_DESKTOP_PORT: '3476', GODS_EYE_DESKTOP_SKIP_SETUP: '1',
    } });
    page = await app.firstWindow();
    page.on('close', () => console.log(`Fixture window closed (${idleMs} ms arm).`));
    page.on('pageerror', error => errors.push(error.message));
    const requests = [], navigation = [];
    page.on('request', request => { const url = new URL(request.url()); if (url.protocol.startsWith('http')) requests.push({ path: url.pathname, at: Date.now() }); });
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/news/feed') {
        await new Promise(resolve => setTimeout(resolve, 150));
        return route.fulfill({ json: { articles, pagination: { page: 0, pageSize: 36, hasMore: false, imagesEnriched: true } } });
      }
      if (url.pathname === '/api/news' || url.pathname.startsWith('/api/calendar/')) return route.fulfill({ json: [] });
      if (url.pathname === '/api/sports/league/HOME') return route.fulfill({ json: { feed: { news: [], headlines: [], videos: [] } } });
      return route.fulfill({ json: { sources: [], keys: [], providers: [], items: [], engines: [], projects: [], conversations: [], scope: { gmail: { granted:false, labelIds:[] }, x: { granted:false } } } });
    });
    await page.getByRole('button', { name: /INITIATE|NEW SESSION/ }).waitFor();
    const processMetrics = () => app.evaluate(({ app }) => app.getAppMetrics().map(metric => ({ type: metric.type, cpu: metric.cpu.percentCPUUsage, memory: metric.memory })));
    const atLauncher = await processMetrics();
    console.log(`Launcher comparison: waiting ${idleMs} ms in an isolated profile.`);
    if (idleMs) await new Promise(resolve => setTimeout(resolve, idleMs));
    const beforeStart = await processMetrics(), beforeRequests = requests.slice();
    await page.evaluate(() => {
      document.addEventListener('click', event => {
        if (event.target.closest('button')?.textContent.match(/INITIATE|NEW SESSION/)) window.startClickAt = performance.now();
      }, { once:true, capture:true });
    });
    const start = Date.now();
    await page.getByRole('button', { name: /INITIATE|NEW SESSION/ }).click();await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Refresh Command Center feeds', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('img').length > 3);
    const dashboardMs = Date.now() - start;
    const dashboardAfterClickMs = await page.evaluate(() => performance.now() - window.startClickAt);
    const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable');
    const measure = async (label, action) => {
      const before = (await cdp.send('Performance.getMetrics')).metrics;
      await page.evaluate(() => {
        window.coldFrames = []; window.coldFrameLast = performance.now(); window.captionProbes = 0;
        window.coldProbeObserver = new MutationObserver(records => { for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1 && node.matches('[data-caption-probe]')) window.captionProbes++; });
        window.coldProbeObserver.observe(document.body, { childList: true });
        const tick = now => { window.coldFrames.push(now - window.coldFrameLast); window.coldFrameLast = now; window.coldFrame = requestAnimationFrame(tick); }; window.coldFrame = requestAnimationFrame(tick);
      });
      const began = Date.now(); await action(); await page.waitForTimeout(400);
      const frames = await page.evaluate(() => { cancelAnimationFrame(window.coldFrame); window.coldProbeObserver.disconnect(); return { frames: window.coldFrames, captionProbes: window.captionProbes }; });
      const after = (await cdp.send('Performance.getMetrics')).metrics;
      const value = (all, key) => all.find(item => item.name === key)?.value || 0;
      const sorted = frames.frames.sort((a,b) => a-b);
      const result = { label, elapsedMs: Date.now() - began, p95FrameMs: sorted[Math.floor(sorted.length * .95)], frameCount: sorted.length, captionProbes: frames.captionProbes,
        layoutMs: (value(after,'LayoutDuration') - value(before,'LayoutDuration')) * 1000,
        taskMs: (value(after,'TaskDuration') - value(before,'TaskDuration')) * 1000, heapBytes: value(after,'JSHeapUsedSize') };
      navigation.push(result); console.log(JSON.stringify({idleMs, ...result}));
    };
    await measure('enter-global-feed', async () => { await page.getByTestId('sidebar-nav-global-feed').click(); await page.locator('.global-article-card').first().waitFor(); });
    await measure('global-feed-sidebar', async () => {
      for(let index=0;index<4;index++) { await page.getByRole('button',{name:/(?:Expand|Collapse) Sidebar/}).click(); await page.waitForTimeout(350); }
    });
    await measure('ask-feed-open', async () => { await page.getByTitle('Ask Feed about Global News', { exact:true }).click(); await page.locator('.ask-feed-pane-slot[data-open="true"]').waitFor(); });
    await page.getByRole('button', { name: 'Back to feed', exact: true }).click();
    await page.getByTestId('sidebar-nav-global-feed').locator('[title^="Open "][title$=" in Window"]').click();
    const host = page.locator('[data-window-app="global-feed"]'); await host.locator('.global-article-card').first().waitFor();
    const box = await host.boundingBox();
    await measure('global-feed-resize', async () => { await page.mouse.move(box.x+box.width-2,box.y+box.height/2); await page.mouse.down(); await page.mouse.move(box.x+box.width-202,box.y+box.height/2,{steps:24}); await page.mouse.up(); });
    await measure('global-feed-restore', async () => { await host.getByRole('button',{name:/^Close /}).click(); await page.locator('.global-article-card').first().waitFor(); });
    await page.getByTestId('sidebar-nav-notepad').click(); await page.getByTestId('sidebar-nav-notepad').waitFor();
    await measure('sidebar-smooth-no-backdrop', async () => {
      await page.addStyleTag({content:'.sidebar-glass-parent {transition:width 300ms cubic-bezier(.22,1,.36,1)}'});
      await page.evaluate(() => document.querySelector('.sidebar-glass').parentElement.classList.add('sidebar-glass-parent'));
      for(let i=0;i<4;i++){await page.getByRole('button',{name:/(?:Expand|Collapse) Sidebar/}).click();await page.waitForTimeout(350);}
    });
    samples.push({ idleMs, dashboardMs, dashboardAfterClickMs, requestsBeforeStart: beforeRequests, atLauncher, beforeStart, after: await processMetrics(), navigation });
    await fs.writeFile(path.join(output,'metrics.json'), JSON.stringify({ fixture:'Fresh private profiles, packaged production shell, 36 local image/caption fixtures, fixed 150 ms news response. No live networks/accounts. One sequential sample per arm; not a real-session or total-RAM qualification.', samples, errors }, null, 2));
    console.log(`Dashboard after ${idleMs} ms idle: ${dashboardMs} ms (${dashboardAfterClickMs} ms from actual click). Results: ${output}`);
  } catch(error) {
    console.error('Fixture failure:', error.message, 'page errors:', errors);
    if(page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(0,2200));
    throw error;
  } finally { await app?.close(); await fs.rm(profile, { recursive:true, force:true }); }
}
if(errors.length) throw Error(`Fixture page errors: ${errors.join('; ')}`);
