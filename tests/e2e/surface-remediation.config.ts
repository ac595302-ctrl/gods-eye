import {defineConfig} from '@playwright/test';
import {e2eChromeLaunch} from './helpers/e2eChrome';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fixtureDateStorage} from './helpers/fixtureDates';
export default defineConfig({testDir:'.',testMatch:'surface-remediation.spec.ts',workers:1,timeout:30000,outputDir:process.env.GODS_EYE_SURFACE_RESULTS_DIR||mkdtempSync(path.join(tmpdir(),'gods-eye-surface-results-')),use:{baseURL:'http://127.0.0.1:4324',storageState:fixtureDateStorage('http://127.0.0.1:4324'),channel:'chrome',launchOptions:e2eChromeLaunch(),headless:true,trace:'off',video:'off',screenshot:'only-on-failure'},webServer:{cwd:new URL('../..',import.meta.url).pathname,command:'node tests/e2e/surfaceRemediationFixtureServer.mjs',url:'http://127.0.0.1:4324/tests/e2e/fixtures/surface-remediation.html',reuseExistingServer:false,timeout:90000,gracefulShutdown:{signal:'SIGTERM',timeout:10000}}});
