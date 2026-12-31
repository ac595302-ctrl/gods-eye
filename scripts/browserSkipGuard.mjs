// Playwright reporter: a suite run fails when any test was skipped or when a config
// ran no tests at all, so a spec ignored by its config can never count as a pass.
// Opt out for an intentional exploratory run with GODS_EYE_ALLOW_SKIPS=1.
export default class BrowserSkipGuard {
  constructor(){this.ran=0;this.skipped=[];}
  onTestEnd(test,result){this.ran++;if(result.status==='skipped')this.skipped.push(test.titlePath().join(' › '));}
  onEnd(){
    if(process.env.GODS_EYE_ALLOW_SKIPS==='1')return;
    if(!this.ran){console.error('[skip-guard] No tests ran under this config.');return {status:'failed'};}
    if(this.skipped.length){console.error(`[skip-guard] ${this.skipped.length} skipped test(s) count as failures:\n`+this.skipped.slice(0,50).map(t=>'  - '+t).join('\n'));return {status:'failed'};}
  }
}
