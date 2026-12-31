import {defineConfig} from '@playwright/test';
import {e2eChromeLaunch} from './helpers/e2eChrome';
import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import path from 'node:path';
const cwd=new URL('../..',import.meta.url).pathname;
const fixtureServer=(port:number)=>({cwd,command:`node --import tsx tests/e2e/intakeFixtureServer.mjs ${port}`,url:`http://127.0.0.1:${port}/tests/e2e/fixtures/analytics-intake.html`,reuseExistingServer:false,gracefulShutdown:{signal:'SIGTERM' as const,timeout:10000},timeout:120000});
// `--project=` starts only that part's own server: three at once took over 3 GB of memory (22 Dec 2026).
const asked=process.argv.flatMap((entry,index,all)=>entry.startsWith('--project=')?[entry.slice(10)]:entry==='--project'?[all[index+1]]:[]);
// The design spec asserts the first-run empty library, so it owns a fresh fixture server instead of inheriting sources from other specs.
export default defineConfig({testDir:'.',workers:1,timeout:60000,outputDir:process.env.GODS_EYE_ANALYTICS_RESULTS_DIR||mkdtempSync(path.join(tmpdir(),'analytics-intake-results-')),use:{channel:'chrome',launchOptions:e2eChromeLaunch(),headless:true,screenshot:'only-on-failure'},
 projects:[
  {name:'analytics',testMatch:['analytics-depth.spec.ts','analytics-identity.spec.ts','analytics-modalities.spec.ts','analytics-pdf.spec.ts','analytics-intake.spec.ts','analytics-report-integrity.spec.ts','analytics-ingestion.spec.ts'],use:{baseURL:'http://127.0.0.1:4321'}},
  {name:'analytics-output-lineage',testMatch:['derived-output.spec.ts'],use:{baseURL:'http://127.0.0.1:4324'}},
  {name:'analytics-empty-library',testMatch:['analytics-design.spec.ts'],use:{baseURL:'http://127.0.0.1:4322'}},
 ],
 webServer:([['analytics',4321],['analytics-empty-library',4322],['analytics-output-lineage',4324]] as const).filter(([name])=>!asked.length||asked.includes(name)).map(([,port])=>fixtureServer(port))});
