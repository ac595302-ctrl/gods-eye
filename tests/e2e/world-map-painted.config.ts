import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { e2eChromeLaunch } from './helpers/e2eChrome';

// Explicit opt-in: playwright test --config tests/e2e/world-map-painted.config.ts
// A fresh Chrome process per project. Single worker, no retries, no retained browser images.
const baseURL = 'http://127.0.0.1:4329';
export default defineConfig({
  testDir: '.', testMatch: 'world-map-painted.measure.ts', timeout: 90_000, workers: 1, retries: 0, reporter: 'list',
  outputDir: mkdtempSync(path.join(tmpdir(), 'world-map-paint-results-')),
  use: { baseURL, channel: 'chrome', headless: true, viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' },
  projects: ['default', 'software'].flatMap(mode => [1, 4, 6].map(rate => ({
    name: mode + '-' + rate + 'x', metadata: { rate, mode },
    use: { launchOptions: e2eChromeLaunch(mode === 'software'
      ? ['--use-angle=swiftshader', '--disable-gpu-compositing']
      : ['--enable-gpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])]) },
  }))),
  webServer: {
    cwd: new URL('../..', import.meta.url).pathname, env: { WORLD_MAP_PAINTS: '1' },
    command: 'node tests/e2e/world-globe-performance-server.mjs',
    url: baseURL + '/tests/e2e/fixtures/world-map-painted.html', timeout: 120_000, reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
});
