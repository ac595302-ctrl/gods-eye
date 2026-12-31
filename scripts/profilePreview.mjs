// Developer only. Never import into renderer code or attach to a running user session.
import { _electron } from 'playwright';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
const run = promisify(execFile);
const collect = process.env.PROFILE_LEAK_CHECK === '1';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

const executablePath = await fs.realpath(process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE || '');
const cycles = Number(process.env.PROFILE_CYCLES || 3);
const idle = Number(process.env.PROFILE_IDLE_SECONDS || 15);
assert(Number.isInteger(cycles) && cycles >= 2 && cycles <= 10);
assert(Number.isInteger(idle) && idle >= 5 && idle <= 1800);
const routes = ['dashboard','global-feed','flash-wire','alerts','files','intel-search','world-map','neural-map',
  'analytics','report-studio','tools','lens','predictions','echo','recycle-bin','notepad'];
const port = 3497, origin = 'http://127.0.0.1:' + port;
await new Promise((resolve,reject) => {
  const probe = net.createServer();
  probe.once('error', reject).listen(port,'127.0.0.1',()=>probe.close(resolve));
});
const output = await fs.mkdtemp(path.join(os.tmpdir(),'eye-trace-'));
const profile = await fs.mkdtemp(path.join(os.tmpdir(),'eye-sandbox-'));
console.log(output);
const hash = createHash('sha256');
const archive = path.resolve(path.dirname(executablePath),process.platform === 'darwin' ? '../Resources' : 'resources','app.asar');
for await (const chunk of createReadStream(archive)) hash.update(chunk);
const result = {collect,archiveSHA256:hash.digest('hex'),os:process.platform,arch:process.arch,cycles,idle,
  fixture:'Packaged app, fresh profile, offline renderer API responses',visits:[],checkpoints:[],errors:[]};
let desktop;
async function save() {
  await fs.writeFile(path.join(output,'run.json'),JSON.stringify(result,null,2),{mode:0o600});
}
try {
  const env = Object.fromEntries(['PATH','LANG','TEMP','TMP','TMPDIR','SystemRoot'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  const start = performance.now();
  desktop = await _electron.launch({executablePath,env:{...env,HOME:profile,USERPROFILE:profile,
    GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_DESKTOP_PORT:String(port),GODS_EYE_DESKTOP_SKIP_SETUP:'1',
    GODS_EYE_CODEX_PATH:path.join(profile,'disabled')}});
  const page = await desktop.firstWindow();
  page.setDefaultTimeout(8500);
  assert.equal(await fs.realpath(await desktop.evaluate(({app})=>app.getPath('userData'))),await fs.realpath(profile));
  page.on('pageerror',error=>{ if(result.errors.length<20) result.errors.push(error.name); });
  await page.route('**/*',route=>{
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if(url.pathname.startsWith('/api/news/')) return route.fulfill({json:{articles:[],sources:[],pagination:{hasMore:false,imagesEnriched:true}}});
    return route.fulfill({status:503,json:{error:'Offline test'}});
  });
  await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).waitFor({timeout:30000});
  result.launcherMs = Math.round(performance.now()-start);
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,900));
  await page.goto(origin+'/dashboard/notepad');
  await page.getByTestId('sidebar-nav-notepad').waitFor();
  assert.equal(new URL(page.url()).origin,origin);
  result.viewport = await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]);
  const cdp = await page.context().newCDPSession(page);
  for(const domain of ['Performance','Profiler','HeapProfiler']) await cdp.send(domain+'.enable');
  const snapshot = async () => {
    const {metrics} = await cdp.send('Performance.getMetrics');
    return Object.fromEntries(metrics.filter(m=>['TaskDuration','ScriptDuration','LayoutDuration','LayoutCount','JSHeapUsedSize','Nodes','JSEventListeners'].includes(m.name)).map(m=>[m.name,m.value]));
  };
  const checkpoint = async label => {
    if (collect) await cdp.send("HeapProfiler.collectGarbage");
    const processes = await desktop.evaluate(({app})=>app.getAppMetrics().map(m=>({
      pid:m.pid,type:m.type,cpu:m.cpu.percentCPUUsage,workingSetKiB:m.memory.workingSetSize
    })));
    if (process.platform === 'darwin') {
      const io = await run('python3',[fileURLToPath(new URL('./previewProcessIO.py',import.meta.url)),
        ...processes.map(m=>String(m.pid))],{timeout:3000}).then(({stdout})=>JSON.parse(stdout)).catch(()=>({}));
      for(const row of processes) row.usage = io[row.pid] ?? null;
    }
    const files = await fs.readdir(profile,{recursive:true});
    let bytes = 0;
    for(const name of files){
      const stat = await fs.lstat(path.join(profile,name)).catch(()=>null);
      if(stat?.isFile()) bytes += stat.size;
    }
    result.checkpoints.push({label,elapsedMs:Math.round(performance.now()-start),processes,profileBytes:bytes,...await snapshot()});
    await save();
  };
  const measure = async (label,action,ms,trace) => {
    if(trace){
      await cdp.send('HeapProfiler.startSampling',{samplingInterval:65536});
      await cdp.send('Profiler.start');
    }
    const before = await snapshot(), at = performance.now();
    await action();
    const navigationMs = Math.round(performance.now()-at);
    await delay(ms);
    const after = await snapshot();
    const visit = {label,navigationMs,elapsedMs:Math.round(performance.now()-at),
      taskMs:Math.round(1000*(after.TaskDuration-before.TaskDuration)),
      layoutCount:after.LayoutCount-before.LayoutCount,heapDelta:after.JSHeapUsedSize-before.JSHeapUsedSize};
    if(trace){
      const {profile:cpu} = await cdp.send('Profiler.stop');
      const {profile:allocation} = await cdp.send('HeapProfiler.stopSampling');
      visit.file = label+'.json';
      await fs.writeFile(path.join(output,visit.file),JSON.stringify({label,profile:cpu,allocation}),{mode:0o600});
    }
    result.visits.push(visit);
    console.log(label,visit.taskMs);
  };
  await checkpoint('initial');
  for(let cycle=1;cycle<=cycles;cycle++){
    for(const route of routes){
      await measure(route+'-'+cycle,async()=>{
        await page.getByTestId('sidebar-nav-'+route).click();
        await page.waitForURL(url=>url.origin===origin && url.pathname===(route==='dashboard'?'/dashboard':'/dashboard/'+route));
      },800,cycle===1);
      if(route==='global-feed'){
        const nav = page.getByRole('navigation',{name:'Global Feed sections'});
        for(const [id,name] of [['stock-desk','Stock Desk'],['sports-desk','Sports Desk']]){
          await measure(id+'-'+cycle,async()=>{
            await nav.getByRole('button',{name,exact:true}).click();
            await nav.locator('[aria-current=page]').filter({hasText:name}).waitFor();
          },800,cycle===1);
        }
        await nav.getByRole('button',{name:'Live Feed',exact:true}).click();
      }
    }
    await delay(1500);
    await checkpoint('round-'+cycle);
  }
  await measure('idle',async()=>{},5000,true);
  await checkpoint('idle-start');
  for(let left=idle;left>0;left-=30){
    await delay(1000*Math.min(left,30));
    await checkpoint('idle-'+Math.min(idle,idle-left+30));
  }
  await page.screenshot({path:path.join(output,'fixture.png')});
  result.complete=true;
  if(result.errors.length) process.exitCode=1;
} finally {
  await save();
  if(desktop) await desktop.close();
  await fs.rm(profile,{recursive:true,force:true,maxRetries:3});
}
if(!result.errors.length){
  const {report} = await import('./previewReport.mjs');
  const warnings = await report(output,process.env.PROFILE_BASELINE);
  for(const warning of warnings) console.warn(warning);
  if(warnings.length && process.env.PROFILE_GATE==='1') process.exitCode=1;
}
