import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import {sweepOldResults} from './scripts/testTempSweep.mjs';
import {fixtureDateStorage} from './tests/e2e/helpers/fixtureDates';
import {e2eChromeLaunch} from './tests/e2e/helpers/e2eChrome';

const results=process.env.APP_BROWSER_RESULTS_DIR||mkdtempSync(path.join(tmpdir(),'gods-eye-app-browser-'));
process.env.APP_BROWSER_RESULTS_DIR=results;
// F-368: results older than three days (failure screenshots and traces) are removed by the next run.
sweepOldResults('gods-eye-app-browser-',{keep:results});
// F-365: on macOS the tests' Chrome starts through scripts/e2eChrome.sh (tests/e2e/helpers/e2eChrome.ts), which writes
// Chrome's output to this run's results folder; a crash handler that outlived Chrome held Playwright's pipes open and
// browser.close() never returned.
process.env.GE_CHROME_STDERR||=path.join(results,'chrome-stderr.log');
const e2ePort = Number(process.env.PLAYWRIGHT_PORT || 3107);
const e2eBaseUrl = `http://127.0.0.1:${e2ePort}`;

export default defineConfig({
  globalSetup: './tests/e2e/warmServer.ts',
  testDir: './tests/e2e',
  outputDir:results,
  // Production-asset sidecars own their builds and servers. Run these with
  // neural-fixture.config.ts / resilience-ui-visual.config.ts, not Express dev.
  // Specs owned by tests/e2e/review-fixes.config.ts (its fixture server); one live owner per spec.
  // neural-controls.spec.ts needs the neural fixture server: run it with tests/e2e/neural-controls.config.ts.
  testIgnore: ['**/journeys/**', '**/neural-controls.spec.ts', '**/news-workflow.spec.ts', '**/research-add-menu.spec.ts', '**/professional-workflow.spec.ts', '**/investigation-scope-reader.spec.ts', '**/investigation-widgets.spec.ts', '**/article-reader-design.spec.ts', '**/article-reader-extraction.spec.ts', '**/reader-model-provenance.spec.ts', '**/review-fixes.spec.ts', '**/professional-workflows.spec.ts', '**/surface-remediation.spec.ts', '**/neural-resilience-cycles.spec.ts', '**/neural-lock-unlock.spec.ts', '**/neural-overview.spec.ts',
    '**/neural-story-exit.spec.ts', '**/neural-story-relevance.spec.ts', '**/neural-story-workspace.spec.ts', '**/neural-renderer-performance.spec.ts', '**/neural-cluster-story.spec.ts', '**/neural-load-all.spec.ts', '**/neural-connection-revision.spec.ts', '**/neural-layout-idb.spec.ts', '**/window-snap.spec.ts', '**/resilience-ui-visual.spec.ts',
    ...['derived-output','analytics-depth','analytics-identity','analytics-modalities','analytics-pdf','analytics-intake','analytics-report-integrity','analytics-ingestion','analytics-design','investigation-widgets','article-reader-design','article-reader-extraction','reader-model-provenance','review-fixes','professional-workflows','professional-workflow','investigation-scope-reader',
      // These start their own server through their own config (-c tests/e2e/<name>.config.ts); map-opening measures built files.
      'world-globe-performance','world-satellite-load','map-opening','editing-together','account-files'].map(name=>`**/${name}.spec.ts`)],
  timeout: 30_000,
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: e2eBaseUrl,
    storageState: fixtureDateStorage(e2eBaseUrl),
    // No film strip: it kept 8,000 pictures (0.7 GB) of passed tests until the end of a long run and filled the disk
    // (24 Dec 2026). A failed test still has its steps, page snapshots and last picture.
    trace: { mode: 'retain-on-failure', screenshots: false },
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: {
    // One tsx-enabled process owns both the server and its temporary state.
    command: `PORT=${e2ePort} DISABLE_HMR=true exec node --import tsx scripts/startPlaywrightServer.mjs`,
    url: e2eBaseUrl,
    reuseExistingServer: false,
    timeout: 45_000,
    // Let the fixture owner close SQLite/runtime resources and run its exact
    // temporary-root exit cleanup before Playwright considers a force kill.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: 'chrome', launchOptions: e2eChromeLaunch() },
    },
  ],
});
