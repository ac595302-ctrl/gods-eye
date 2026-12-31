import { defineConfig } from '@playwright/test';
import {e2eChromeLaunch} from './helpers/e2eChrome';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const port = 4319;
const results = process.env.NEURAL_FIXTURE_RESULTS_DIR || mkdtempSync(path.join(tmpdir(), 'neural-resilience-results-'));
process.env.NEURAL_FIXTURE_RESULTS_DIR = results;
export default defineConfig({
  testDir: '.',
  testMatch: ['neural-story-relevance.spec.ts', 'neural-story-exit.spec.ts', 'neural-renderer-performance.spec.ts', 'neural-overview.spec.ts', 'neural-resilience-cycles.spec.ts', 'neural-lock-unlock.spec.ts', 'neural-cluster-story.spec.ts', 'neural-story-workspace.spec.ts', 'window-snap.spec.ts', 'neural-load-all.spec.ts', 'neural-connection-revision.spec.ts', 'neural-layout-idb.spec.ts'],
  timeout: 120_000,
  workers: 1,
  outputDir: results,
  use: { baseURL: `http://127.0.0.1:${port}`, headless: true, channel: 'chrome',launchOptions:e2eChromeLaunch(), screenshot: 'only-on-failure' },
  webServer: {
    cwd: new URL('../..', import.meta.url).pathname,
    command: `node tests/e2e/neuralFixtureServer.mjs ${port}`,
    url: `http://127.0.0.1:${port}/tests/e2e/fixtures/${process.env.NEURAL_FIXTURE_WORKSPACE==='1'?'neural-audit':'neural-renderer'}.html`,
    reuseExistingServer: false,
    gracefulShutdown:{signal:'SIGTERM',timeout:10000},
    stdout: 'pipe',
    timeout: 120_000,
  },
});
