import {mkdtempSync} from 'node:fs';
import {e2eChromeLaunch} from './helpers/e2eChrome';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {defineConfig,devices} from '@playwright/test';
import {fixtureDateStorage} from './helpers/fixtureDates';

// Gate D: one named whole-journey test per professional scenario, each carrying the
// same synthetic records across real features on the real app server with private
// temporary data. Provider and model calls are refused or mocked; none are paid.
const port=Number(process.env.JOURNEY_PORT||3108);
export default defineConfig({
 testDir:'./journeys',
 outputDir:process.env.GODS_EYE_JOURNEY_RESULTS_DIR||mkdtempSync(path.join(tmpdir(),'gods-eye-journeys-')),
 timeout:180_000,fullyParallel:false,retries:0,workers:1,reporter:[['list']],
 use:{baseURL:`http://127.0.0.1:${port}`,storageState:fixtureDateStorage(`http://127.0.0.1:${port}`),trace:'retain-on-failure',screenshot:'only-on-failure',video:'off'},
 webServer:{cwd:new URL('../..',import.meta.url).pathname,command:`PORT=${port} DISABLE_HMR=true exec node --import tsx scripts/startPlaywrightServer.mjs`,url:`http://127.0.0.1:${port}`,reuseExistingServer:false,timeout:60_000,gracefulShutdown:{signal:'SIGTERM',timeout:10_000}},
 projects:[{name:'chromium',use:{...devices['Desktop Chrome'],channel:'chrome',launchOptions:e2eChromeLaunch()}}],
});
