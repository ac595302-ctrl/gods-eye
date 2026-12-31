import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ASK_MAP_DEFAULT_WIDTH } from '../src/features/world-map/ui/askMapLayout';

// Asset-only Vite listener on an OS-selected port. No server.ts, live data,
// account engines, .env loading, or localhost:3000. Every API response is synthetic.
test('Restored Ask Feed eager loading and intent-owned Ask Map preserve discovery and controls', { timeout: 90_000 }, async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'research-ui-fixture-cache-'));
  const server = await createServer({ configFile: false, envDir: false, cacheDir, root: process.cwd(), logLevel: 'error', plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': process.cwd() }, dedupe: ['react', 'react-dom'] },
    optimizeDeps: { entries: ['tests/e2e/fixtures/research-ui-intent.html'] },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: ['**/.git/**', '**/tests/**', '**/src/server/**'] } },
  });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await server.listen();
    const base = server.resolvedUrls!.local[0].replace(/\/$/, '');
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const surface of ['feed', 'map']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      page.setDefaultTimeout(10_000);
      const modules: string[] = [];
      const mutations: string[] = [];
      const errors: string[] = [];
      let finishDownload!: () => void;
      let markStarted!: () => void;
      const downloaded = new Promise<void>(yes => { finishDownload = yes; });
      const started = new Promise<void>(yes => { markStarted = yes; });
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { modules.push(new URL(request.url()).pathname); });
      await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== new URL(base).origin) return route.abort();
        if (surface === 'map' && url.pathname.endsWith('/ResearchPanel.tsx')) { markStarted(); await downloaded; return route.continue(); }
        if (!url.pathname.startsWith('/api/')) return route.continue();
        if (request.method() !== 'GET') mutations.push(url.pathname);
        const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
        return route.fulfill({ json: { ...engines, projects: [], conversations: [], text: '', enabled: false, tasks: [], servers: [], tools: [], items: [], articles: [] } });
      });
      try {
        const warm = surface === 'feed' ? page.waitForResponse(response => response.url().includes('/research/engines?')) : null;
        await page.goto(`${base}/tests/e2e/fixtures/research-ui-intent.html${surface === 'map' ? '?map' : ''}`);
        if (warm) await warm;
        assert.equal(modules.some(path => path.endsWith('/ResearchPanel.tsx')), surface === 'feed', 'rollback restores eager Feed loading while Map remains intent-owned');
        const discovery = surface === 'map' ? page.waitForResponse(response => response.url().includes('/research/engines?')) : null;
        await page.getByRole('button', { name: surface === 'map' ? 'Ask Map' : 'Toggle fixture Feed', exact: true }).click();
        if (surface === 'map') {
          await started;
          if (discovery) await discovery;
          await page.getByRole('status', { name: 'Opening research' }).waitFor({ state: 'visible' });
          finishDownload();
        }
        const question = page.getByRole('textbox', { name: 'Research question' });
        await question.waitFor(); await question.fill(`Unsent ${surface} draft`);
        for (const name of ['PluginPanel', 'ConversationPanel', 'AutomationPanel', 'InstructionEditor']) assert.ok(!modules.some(path => path.endsWith(`/${name}.tsx`)), `${name} stays deferred`);
        await page.getByRole('button', { name: 'Sources picker' }).click();
        assert.ok(await page.getByRole('region', { name: 'Choose sources' }).getByText(surface === 'map' ? /records? on \d+ of \d+ layers?,/ : /All indexed stories are searchable/).isVisible());
        await page.getByRole('button', { name: 'Close picker' }).click();
        await page.getByRole('button', { name: 'Model and reasoning picker' }).click();
        await page.getByRole('button', { name: 'Choose model' }).waitFor({state:'visible'});
        await page.getByRole('button', { name: 'Close picker' }).click();
        // Tasks stand with the saved chats (22 Dec 2026), so the header keeps to what the open chat needs.
        await page.getByRole('button', { name: 'Saved chats and projects' }).click();
        await page.getByRole('button', { name: 'Tasks and schedules' }).click();
        await page.getByRole('region', { name: 'Research automations' }).waitFor();
        assert.equal(await page.getByRole('button', { name: 'Tasks and schedules' }).evaluate(element => element === document.activeElement), true, 'lazy Tasks restores original trigger focus');
        await page.getByRole('button', { name: 'Close automations' }).click();
        // The title that opened the chats is the way back.
        await page.getByRole('button', { name: 'Saved chats and projects' }).click();
        assert.equal(await question.inputValue(), `Unsent ${surface} draft`);
        await page.getByRole('button', { name: 'Expand research chat' }).click();
        const dock = page.locator('.research-panel-header').getByRole('button', { name: 'Dock research sidebar' });
        await dock.waitFor({state:'visible'});
        assert.ok(await dock.isVisible());
        await dock.click();
        if (surface === 'feed') {
          await page.getByRole('button', { name: 'Back to feed' }).click();
          await page.getByRole('button', { name: 'Toggle fixture Feed' }).click();
          assert.equal(await question.inputValue(), 'Unsent feed draft', 'Feed keeps the original controller on close/reopen');
        } else {
          const separator = page.getByRole('separator', { name: 'Resize Ask Map' });
          await separator.focus(); await page.keyboard.press('ArrowRight');
          assert.equal(await separator.getAttribute('aria-valuenow'), String(ASK_MAP_DEFAULT_WIDTH + 30));
          const motion = await page.locator('.ask-map-dock').evaluate(element => {
            const style = getComputedStyle(element);
            return { properties: style.transitionProperty.split(', '), durations: style.transitionDuration.split(', ').map(seconds => parseFloat(seconds)), behavior: style.transitionBehavior.split(', ') };
          });
          assert.deepEqual(motion.properties, ['transform', 'opacity', 'visibility', 'display'], 'dock geometry commits without interpolating width, height or left');
          assert.ok(motion.durations.every(duration => duration > 0 && duration <= .18), 'dock motion settles within 180ms');
          assert.equal(motion.behavior[motion.properties.indexOf('display')], 'allow-discrete', 'the dock leaves paint and layout when it closes');
          await page.getByRole('button', { name: 'Back to map' }).click();
          await page.getByRole('button', { name: 'Ask Map', exact: true }).click();
          assert.equal(await question.inputValue(), 'Unsent map draft', 'Map keeps the intent-opened controller across close/reopen');
        }
        assert.deepEqual(mutations, [], 'opening UI never runs tasks or account writes');
        assert.deepEqual(errors, []);
      } finally { finishDownload(); await page.close(); }
    }
  } finally { await browser?.close(); await server.close(); rmSync(cacheDir, { recursive: true, force: true }); }
});
