import {defineConfig} from '@playwright/test';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import path from 'node:path';
import {e2eChromeLaunch} from './helpers/e2eChrome';
/** Category models on a compiled bundle over a synthetic globe. Run: playwright test --config tests/e2e/world-category-models.config.ts */
export default defineConfig({testDir:'.',testMatch:'world-category-models.spec.ts',timeout:120000,workers:1,reporter:[['list']],
 outputDir:process.env.APP_BROWSER_RESULTS_DIR||mkdtempSync(path.join(tmpdir(),'world-category-models-')),
 use:{baseURL:'http://127.0.0.1:3143',channel:'chrome',headless:true,viewport:{width:1440,height:900},launchOptions:e2eChromeLaunch(['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist'])},
 webServer:{cwd:new URL('../..',import.meta.url).pathname,command:'node tests/e2e/world-category-models-server.mjs',url:'http://127.0.0.1:3143/tests/e2e/fixtures/world-category-models.html',timeout:180000,reuseExistingServer:false,gracefulShutdown:{signal:'SIGTERM',timeout:10000}}});
