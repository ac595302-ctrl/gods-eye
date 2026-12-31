import { defineConfig } from '@playwright/test';
import {e2eChromeLaunch} from './helpers/e2eChrome';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {fixtureDateStorage} from './helpers/fixtureDates';

const port = Number(process.env.RESILIENCE_UI_VISUAL_PORT || 4327);
const results = process.env.RESILIENCE_UI_VISUAL_RESULTS || mkdtempSync(join(tmpdir(), 'resilience-ui-visual-results-'));
process.env.RESILIENCE_UI_VISUAL_RESULTS = results;
export default defineConfig({
  testDir: '.', testMatch: 'resilience-ui-visual.spec.ts', workers: 1, retries: 0, timeout: 120_000,
  outputDir: join(results, 'playwright'), reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, storageState: fixtureDateStorage(`http://127.0.0.1:${port}`), channel: 'chrome',launchOptions:e2eChromeLaunch(), headless: true, viewport: { width: 1440, height: 1000 }, timezoneId: 'UTC', screenshot: 'only-on-failure' },
  webServer: {
    cwd: new URL('../..', import.meta.url).pathname,
    command: `node tests/e2e/resilience-ui-visual-server.mjs ${port}`,
    url: `http://127.0.0.1:${port}/health`, reuseExistingServer: false, timeout: 60_000,
    stdout: 'pipe', stderr: 'pipe',
  },
});
