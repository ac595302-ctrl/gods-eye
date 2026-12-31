import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {_electron} from 'playwright';
import {expect} from '@playwright/test';

// Native measurement of real Gaussian captures in the packaged app (23 Nov 2026).
// Disposable profile only: no operator data, no credentials, no model call. Each capture file is supplied by the
// caller (public sample captures); the script reports import time, painted frames while orbiting, and process memory.
// Painted frames come from webContents.beginFrameSubscription (what reached the screen), not animation callbacks.
const executable=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
assert(executable&&path.isAbsolute(executable),'Supply the packaged executable.');
const files=process.argv.slice(2);
assert(files.length,'Supply one or more capture files (.splat, .ply, .spz).');
const output=process.env.GE_CAPTURE_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-capture-measure-'));
await fs.mkdir(output,{recursive:true});
const profiling=process.env.GE_CAPTURE_PROFILE==='1';
const quantile=(values,q)=>{const sorted=[...values].sort((a,b)=>a-b);return sorted.length?+sorted[Math.min(sorted.length-1,Math.floor(sorted.length*q))].toFixed(1):null;};
const timer=setTimeout(()=>{console.error('capture measurement deadline');desktop?.process().kill('SIGKILL');process.exit(1);},900000);timer.unref();
let desktop;const results=[],errors=[];
// One fresh disposable profile and app launch per capture: cold, and no state carried from the previous capture.
for(const file of files){
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-capture-profile-'));
 const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
 Object.assign(env,{GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_CODEX_PATH:path.join(profile,'native-research-disabled'),GODS_EYE_DESKTOP_PORT:'3469',GODS_EYE_DESKTOP_SKIP_SETUP:'1'});
 try{
  desktop=await _electron.launch({executablePath:executable,args:[],env,timeout:60000});
  const page=await desktop.firstWindow();page.on('pageerror',error=>errors.push(error.message));
  await expect(page.getByRole('button',{name:/INITIATE|NEW SESSION/})).toBeVisible({timeout:60000});
  await page.goto('http://127.0.0.1:3469/dashboard/neural-map');
  const studio=page.getByRole('region',{name:'Build',exact:true});
  await expect(studio.getByLabel('What should the nodes build?')).toBeVisible({timeout:60000});
  const memory=async()=>desktop.evaluate(({app})=>app.getAppMetrics().map(item=>({type:item.type,mb:Math.round(item.memory.workingSetSize/1024)})));
  const capture=async name=>{const png=await desktop.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));await fs.writeFile(path.join(output,name+'.png'),Buffer.from(png,'base64'));};
  const name=path.basename(file),bytes=(await fs.stat(file)).size;
  const started=Date.now();
  await studio.locator('input[type=file]').setInputFiles(file);
  // Drawn, not drawn, or refused (an alert, for a file over a limit): whichever the app says first.
  const status=studio.getByRole('status').filter({hasText:/splats drawn|Not drawn/}).or(studio.getByRole('alert')).first();
  await expect(status).toBeVisible({timeout:300000});
  if(await studio.getByRole('alert').first().isVisible().catch(()=>false)){
   await capture(`native-capture-${path.basename(file).replace(/\.[^.]+$/,'')}-refused`);
   results.push({file:name,bytes,refused:(await studio.getByRole('alert').first().textContent())?.trim(),afterMs:Date.now()-started});console.log(JSON.stringify(results.at(-1)));continue;
  }
  const importMs=Date.now()-started,statusText=(await status.textContent())||'';
  const drawn=Number(await page.locator('canvas[data-gaussian-splats]').first().getAttribute('data-gaussian-splats'));
  await studio.getByRole('button',{name:'Collapse Build',exact:true}).click().catch(()=>{});
  await page.waitForTimeout(2500);
  const header=(await page.getByTestId('neural-renderer-status').textContent().catch(()=>''))||'';
  const box=await page.locator('canvas[data-gaussian-splats]').first().boundingBox();
  assert(box,'capture canvas has no box');
  const window=await desktop.evaluate(({BrowserWindow,screen})=>{const w=BrowserWindow.getAllWindows()[0];return {size:w.getContentSize(),scale:screen.getPrimaryDisplay().scaleFactor};});
  // Painted frames while orbiting: drag across the capture for about four seconds.
  const cdp=profiling?await page.context().newCDPSession(page):null;
  if(cdp){await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:500});await cdp.send('Profiler.start');}
  await desktop.evaluate(({BrowserWindow})=>{globalThis.__painted=[];BrowserWindow.getAllWindows()[0].webContents.beginFrameSubscription(false,()=>globalThis.__painted.push(performance.now()));});
  const cx=box.x+box.width/2,cy=box.y+box.height/2;
  await page.mouse.move(cx-150,cy);await page.mouse.down();
  const steps=profiling?60:240;
  for(let step=0;step<steps;step++){await page.mouse.move(cx-150+300*Math.sin(step/240*Math.PI*2)*(step<120?1:1),cy+40*Math.sin(step/30));await page.waitForTimeout(16);}
  await page.mouse.up();
  const painted=await desktop.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0].webContents.endFrameSubscription();return globalThis.__painted;});
  let hot=null;
  if(cdp){const {profile:cpu}=await cdp.send('Profiler.stop');await fs.writeFile(path.join(output,name+'.cpuprofile'),JSON.stringify(cpu));
   const self=new Map(),dt=cpu.timeDeltas||[],byId=new Map(cpu.nodes.map(node=>[node.id,node]));
   (cpu.samples||[]).forEach((id,index)=>{const node=byId.get(id),f=node.callFrame,key=`${f.functionName||'(anon)'} ${String(f.url).split('/').pop()}:${f.lineNumber}:${f.columnNumber}`;self.set(key,(self.get(key)||0)+(dt[index]||0)/1000);});
   hot=[...self].sort((a,b)=>b[1]-a[1]).slice(0,25).map(([key,ms])=>`${Math.round(ms)} ms ${key}`);}
  const intervals=painted.slice(1).map((at,index)=>at-painted[index]).slice(3);
  const spanMs=painted.length>1?painted.at(-1)-painted[0]:0;
  await page.waitForTimeout(800);
  const base=name.replace(/\.[^.]+$/,'');
  await capture(`native-capture-${base}`);
  results.push({file:name,bytes,importMs,drawn,status:statusText.trim(),header:header.trim(),window,
   orbit:{paintedFrames:painted.length,spanMs:Math.round(spanMs),fps:spanMs?+(1000*(painted.length-1)/spanMs).toFixed(1):null,p50:quantile(intervals,.5),p90:quantile(intervals,.9),p99:quantile(intervals,.99),over50ms:intervals.filter(ms=>ms>50).length,over100ms:intervals.filter(ms=>ms>100).length},
   memory:await memory(),...(hot?{hot}:{})});
  console.log(JSON.stringify(results.at(-1)));
 }finally{
  if(desktop)await desktop.close().catch(()=>desktop.process().kill('SIGKILL'));desktop=null;
  await fs.rm(profile,{recursive:true,force:true});
 }
}
clearTimeout(timer);
const receipt={executable,profile:'disposable per capture (deleted)',output,captures:'public sample captures supplied by the caller',realModelCalls:0,errors,results};
await fs.writeFile(path.join(output,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
