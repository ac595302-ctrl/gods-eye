import {defineConfig} from '@playwright/test';
import {e2eChromeLaunch} from './helpers/e2eChrome';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
export default defineConfig({testDir:'.',testMatch:['background-reader.spec.ts','reader-model-provenance.spec.ts','memory-record-detail.spec.ts','event-chain-inspector.spec.ts','unified-library.spec.ts'],workers:1,timeout:45000,outputDir:process.env.GODS_EYE_BACKGROUND_RESULTS_DIR||mkdtempSync(path.join(tmpdir(),'gods-eye-background-results-')),use:{baseURL:'http://127.0.0.1:4324',channel:'chrome',launchOptions:e2eChromeLaunch(),headless:true,trace:'off',video:'off',screenshot:'only-on-failure'},webServer:{cwd:new URL('../..',import.meta.url).pathname,command:'node tests/e2e/backgroundReaderFixtureServer.mjs',url:'http://127.0.0.1:4324/tests/e2e/fixtures/background-reader.html',reuseExistingServer:false,timeout:120000,gracefulShutdown:{signal:'SIGTERM',timeout:10000}}});
