import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
// Each owner starts and tears down its own private state/server. A failed suite
// never prevents the remaining owners from reporting their actual results.
const configs=['playwright.config.ts','tests/e2e/intake-fixture.config.ts','tests/e2e/review-fixes.config.ts','tests/e2e/neural-fixture.config.ts','tests/e2e/neural-controls.config.ts','tests/e2e/resilience-ui-visual.config.ts','tests/e2e/surface-remediation.config.ts','tests/e2e/journeys.config.ts','tests/e2e/world-globe-performance.config.ts','tests/e2e/world-satellite-load.config.ts','tests/e2e/editing-together.config.ts','tests/e2e/account-files.config.ts','tests/e2e/map-opening.config.ts'];
const resultKeys=['APP_BROWSER_RESULTS_DIR','GODS_EYE_ANALYTICS_RESULTS_DIR','GODS_EYE_REVIEW_RESULTS_DIR','NEURAL_FIXTURE_RESULTS_DIR','NEURAL_CONTROLS_RESULTS_DIR','RESILIENCE_UI_VISUAL_RESULTS','GODS_EYE_SURFACE_RESULTS_DIR','GODS_EYE_JOURNEY_RESULTS_DIR'];
const artifactRoot=process.env.GODS_EYE_BROWSER_ARTIFACT_ROOT||(process.env.CI?path.resolve('artifacts/browser-suites'):null);
let passDirectory;
if(artifactRoot){fs.mkdirSync(artifactRoot,{recursive:true});passDirectory=fs.mkdtempSync(path.join(artifactRoot,'pass-'));console.log('Browser evidence: '+passDirectory);}
let failed=false;
for(const [index,config] of configs.entries()){
 const env={...process.env};if(passDirectory){const output=path.join(passDirectory,String(index+1));fs.mkdirSync(output,{recursive:true});env[resultKeys[index]||'APP_BROWSER_RESULTS_DIR']=output;}
 console.log('\nBrowser suite owner: '+config);
 const result=spawnSync(process.execPath,['node_modules/@playwright/test/cli.js','test','--config',config,'--reporter=list,./scripts/browserSkipGuard.mjs',...process.argv.slice(2)],{stdio:'inherit',env});
 if(result.error||result.signal||result.status!==0){failed=true;console.error('Browser suite failed: '+config,result.error||result.signal||result.status);}
}
process.exitCode=failed?1:0;
