import {defineConfig} from '@playwright/test';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import path from 'node:path';
import {e2eChromeLaunch} from './helpers/e2eChrome';
/** Satellite frame cost on a production (compiled) bundle: all four satellite groups at their caps plus 720 news
 * points, on a stand-in map. Google's own marker drawing is not part of this (no key); position writes to the
 * marker elements are counted instead. Run: playwright test --config tests/e2e/world-satellite-load.config.ts */
export default defineConfig({testDir:'.',testMatch:'world-satellite-load.spec.ts',timeout:180000,workers:1,reporter:[['list']],
 outputDir:process.env.APP_BROWSER_RESULTS_DIR||mkdtempSync(path.join(tmpdir(),'world-satellite-load-')),
 use:{baseURL:'http://127.0.0.1:3147',channel:'chrome',headless:true,viewport:{width:1440,height:900},launchOptions:e2eChromeLaunch(['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist'])},
 webServer:{cwd:new URL('../..',import.meta.url).pathname,command:'node tests/e2e/world-satellite-load-server.mjs',url:'http://127.0.0.1:3147/tests/e2e/fixtures/world-satellite-load.html',timeout:180000,reuseExistingServer:false,gracefulShutdown:{signal:'SIGTERM',timeout:10000}}});
