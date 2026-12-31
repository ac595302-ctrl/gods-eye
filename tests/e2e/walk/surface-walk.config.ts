import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../../playwright.config';

// A person's walk through the app with made-up data: every tab of a feature with a picture and its layout faults ("tabs"), or
// every control pressed once with what it did ("press"). It reports and never fails, so it is no part of the normal suites.
//   zsh ../cispec.sh --config tests/e2e/walk/surface-walk.config.ts surface-walk -g "stock-desk tabs dark 1111"
export default defineConfig({ ...base, globalSetup: '../warmServer.ts', testDir: '.', testMatch: 'surface-walk.measure.ts', testIgnore: [], timeout: 15 * 60_000,
  webServer: { ...(base.webServer as { command: string }), cwd: fileURLToPath(new URL('../../..', import.meta.url)) }, use: { ...base.use, trace: 'off', screenshot: 'off' } });
