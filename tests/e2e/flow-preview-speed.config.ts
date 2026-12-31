import { defineConfig } from '@playwright/test';

// The time of the live result beside a workflow step, on a made-up store of real size. It takes minutes and about 700 MB, so
// it is no part of the normal suites. No browser and no server of the app: the test starts the two scripts itself.
//   npx playwright test --config tests/e2e/flow-preview-speed.config.ts
export default defineConfig({ testDir: '.', testMatch: 'flow-preview-speed.measure.ts', timeout: 25 * 60_000, retries: 0, workers: 1, reporter: [['list']] });
