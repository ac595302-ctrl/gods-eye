import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { e2eChromeLaunch } from './helpers/e2eChrome';

/** Editing together needs two running copies of the app, each with its own data folder: ANN on the first port, BEN on
 * the second. They meet on this computer's own address; nothing goes out. */
const results = process.env.APP_BROWSER_RESULTS_DIR || mkdtempSync(path.join(tmpdir(), 'gods-eye-app-browser-'));
process.env.APP_BROWSER_RESULTS_DIR = results;
process.env.GE_CHROME_STDERR ||= path.join(results, 'chrome-stderr.log');
const first = Number(process.env.PLAYWRIGHT_PORT || 3107), ports = [first, first + 10];
process.env.TOGETHER_PORTS = ports.join(',');

export default defineConfig({
  testDir: '.', testMatch: ['editing-together.spec.ts'], outputDir: results, timeout: 240_000, fullyParallel: false, retries: 0, workers: 1, reporter: [['list']],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'off' },
  webServer: ports.map(port => ({
    command: `PORT=${port} DISABLE_HMR=true GODSEYE_TOGETHER_ADDRESS=127.0.0.1 NODE_OPTIONS=--max-old-space-size=900 exec node --import tsx scripts/startPlaywrightServer.mjs`,
    cwd: process.cwd(), url: `http://127.0.0.1:${port}`, reuseExistingServer: false, timeout: 90_000, gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
  })),
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chrome', launchOptions: e2eChromeLaunch() } }],
});
