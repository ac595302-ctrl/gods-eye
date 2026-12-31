/** The Build eval drives an already running production server (run.mjs starts it). Installed Chrome: the bundled
 * browser falls back to software GL. Not part of any other suite. */
import {tmpdir} from 'node:os';
import path from 'node:path';
import {defineConfig,devices} from '@playwright/test';

export default defineConfig({
 testDir:'.',
 testMatch:'capture.spec.ts',
 outputDir:path.join(process.env.GE_EVAL_OUT||tmpdir(),'.playwright'),
 workers:1,retries:0,fullyParallel:false,
 reporter:[['list']],
 use:{baseURL:process.env.GE_EVAL_BASE_URL||'http://127.0.0.1:3201',actionTimeout:60_000,screenshot:'only-on-failure',trace:'off',video:'off'},
 projects:[{name:'chrome',use:{...devices['Desktop Chrome'],channel:'chrome'}}],
});
