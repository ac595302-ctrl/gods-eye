import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { e2eChromeLaunch } from './helpers/e2eChrome';

/** Files from Google Drive and OneDrive, against invented accounts in the server's own process (accountFilesServer.mjs). */
const results = process.env.APP_BROWSER_RESULTS_DIR || mkdtempSync(path.join(tmpdir(), 'gods-eye-app-browser-'));
process.env.APP_BROWSER_RESULTS_DIR = results;
process.env.GE_CHROME_STDERR ||= path.join(results, 'chrome-stderr.log');
const port = Number(process.env.PLAYWRIGHT_PORT || 3107), baseURL = `http://127.0.0.1:${port}`;
process.env.ACCOUNTS_PORT = String(port + 20);

export default defineConfig({
  testDir: '.', testMatch: ['account-files.spec.ts'], outputDir: results, timeout: 180_000, fullyParallel: false, retries: 0, workers: 1, reporter: [['list']],
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'off' },
  webServer: {
    command: `PORT=${port} ACCOUNTS_PORT=${port + 20} DISABLE_HMR=true VITE_GOOGLE_CLIENT_ID=google-id GOOGLE_CLIENT_SECRET=google-secret MICROSOFT_CLIENT_ID=ms-id exec node --import tsx tests/e2e/accountFilesServer.mjs`,
    cwd: process.cwd(), url: baseURL, reuseExistingServer: false, timeout: 90_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], deviceScaleFactor: Number(process.env.GE_SHARP || 1), channel: 'chrome', launchOptions: e2eChromeLaunch() } }],
});
