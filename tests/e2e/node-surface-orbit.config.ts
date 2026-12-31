import {defineConfig} from '@playwright/test';
import {e2eChromeLaunch} from './helpers/e2eChrome';

// Opt-in production/GPU measurement. Start the release server with a disposable data/env root first;
// the ordinary app suite skips this 10M fixture. Keep one worker and one browser at a time.
process.env.GE_SURFACE_ORBIT_PERF='1';
export default defineConfig({
 testDir:'.',testMatch:'node-surface-orbit.spec.ts',workers:1,timeout:300000,
 outputDir:process.env.GE_SURFACE_ORBIT_OUTPUT,
 use:{baseURL:'http://127.0.0.1:3199',channel:'chrome',launchOptions:e2eChromeLaunch(),viewport:{width:1500,height:950},deviceScaleFactor:Number(process.env.GE_SURFACE_ORBIT_DSF||1)},
});
