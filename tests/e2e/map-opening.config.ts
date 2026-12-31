import { defineConfig } from '@playwright/test';
import app from '../../playwright.config';

/** Opening times on the built page files, because the development server compiles each file on its first request and
 * doubles most numbers. It uses the built files in dist, or in MAP_OPENING_DIST, and builds them when there are none.
 * Run: playwright test --config tests/e2e/map-opening.config.ts */
const server = app.webServer as { command: string }, dist = process.env.MAP_OPENING_DIST || 'dist';
export default defineConfig({ ...app, testDir: '.', testIgnore: [], testMatch: 'map-opening.spec.ts', globalSetup: undefined,
  webServer: { ...server, cwd: new URL('../..', import.meta.url).pathname, timeout: 300_000,
    command: `[ -f "${dist}/index.html" ] || node_modules/.bin/vite build --outDir "${dist}" --logLevel warn; NODE_ENV=production GODS_EYE_CLIENT_DIST_DIR="${dist}" ${server.command}` } as typeof app.webServer });
