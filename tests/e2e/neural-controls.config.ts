import {defineConfig} from '@playwright/test';
import {e2eChromeLaunch} from './helpers/e2eChrome';
import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import path from 'node:path';
process.env.NEURAL_FIXTURE_WORKSPACE='1';
export default defineConfig({testDir:'.',testMatch:['neural-controls.spec.ts'],workers:1,timeout:60000,outputDir:mkdtempSync(path.join(tmpdir(),'neural-controls-results-')),use:{baseURL:'http://127.0.0.1:4319',channel:'chrome',launchOptions:e2eChromeLaunch(),headless:true,trace:'off',video:'off',screenshot:'only-on-failure'},webServer:{cwd:new URL('../..',import.meta.url).pathname,command:'node tests/e2e/neuralFixtureServer.mjs 4319',url:'http://127.0.0.1:4319/tests/e2e/fixtures/neural-audit.html',reuseExistingServer:false,timeout:120000,gracefulShutdown:{signal:'SIGTERM',timeout:10000},stdout:'pipe'}});
