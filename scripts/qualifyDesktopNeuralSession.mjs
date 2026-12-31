// Real packaged macOS app; every write belongs to an owned disposable profile.
// This is a bounded workload receipt, not a leak-free or 100 MiB claim.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {_electron} from 'playwright';
import {expect} from '@playwright/test';
const execute=promisify(execFile);
const executable=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
if(process.platform!=='darwin'||!executable)throw Error('Set GODS_EYE_DESKTOP_TEST_EXECUTABLE to a qualified packaged macOS executable.');
const duration=Number(process.env.GODS_EYE_SESSION_SECONDS||600);
if(!Number.isInteger(duration)||duration<60||duration>1800)throw Error('GODS_EYE_SESSION_SECONDS must be 60–1800.');
const out=path.resolve(process.env.GODS_EYE_SESSION_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-session-receipt-')));
await fs.mkdir(out,{recursive:true});
const port=3491;
const occupied=await new Promise(resolve=>{const socket=net.connect(port,'127.0.0.1');socket.once('connect',()=>{socket.destroy();resolve(true)});socket.once('error',()=>resolve(false));});
if(occupied)throw Error('Fixture port 3491 is occupied; refusing to attach to an existing app.');
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-native-session-'));
const receipt={kind:'actual packaged macOS app; disposable profile; 183 synthetic Memory records; no model request',executable,durationSeconds:duration,startedAt:new Date().toISOString(),samples:[],errors:[],modelRequests:0,cycles:0,footprints:[],limits:['Uncontrolled local machine; no before/after optimization comparison.','Electron CPU metrics, process RSS and renderer heap are different measures.','Apple footprint raw reports include the targeted process family; GPU allocations outside that family are not fully attributed.','Native window visibility is authoritative; document.hidden is recorded separately because automation may affect occlusion handling.','Ten-minute sessions do not establish a plateau, leak freedom or full whole-app performance.']};
let desktop;const shutdown=new AbortController();for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>shutdown.abort());
const checkpoint=()=>fs.writeFile(path.join(out,'session-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
const pause=ms=>new Promise(resolve=>{if(shutdown.signal.aborted)return resolve();const done=()=>{clearTimeout(timer);shutdown.signal.removeEventListener('abort',done);resolve();};const timer=setTimeout(done,ms);shutdown.signal.addEventListener('abort',done,{once:true});});
try{
 const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
 desktop=await _electron.launch({executablePath:executable,env:{...env,GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_CODEX_PATH:path.join(profile,'native-disabled'),GODS_EYE_DESKTOP_PORT:String(port),GODS_EYE_DESKTOP_SKIP_SETUP:'1'}});
 const page=await desktop.firstWindow();page.on('pageerror',error=>receipt.errors.push(error.message));page.on('request',request=>{if(new URL(request.url()).pathname.includes('/feed/run'))receipt.modelRequests++;});
 await page.route('**/api/news/**',route=>route.fulfill({json:{articles:[],sources:[],pagination:{page:0,pageSize:36,hasMore:false,imagesEnriched:true}}}));
 await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).waitFor();
 const api=(route,body)=>page.evaluate(async({route,body})=>{const response=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(!response.ok)throw Error(await response.text());return response.json();},{route,body});
 for(let index=0;index<3;index++)await api('/api/world-memory/objects',{id:'session-topic-'+index,kind:'entity',subtype:'concept',displayLabel:'Session fixture context '+index,reviewStatus:'verified'});
 for(let index=0;index<180;index++){
  await api('/api/world-memory/objects',{id:'session-source-'+index,kind:'evidence',subtype:'document',displayLabel:`Session source ${index}: retained terminal inspection observation`,description:'Synthetic qualification record. Not a real event assertion.',reviewStatus:'verified',metadata:{canonicalEventKey:'session-fixture-event-'+Math.floor(index/6),publishedAt:'2026-10-18T12:00:00Z',publisher:'Synthetic session fixture'}});
  await api('/api/world-memory/relations',{id:'session-relation-'+index,sourceObjectId:'session-source-'+index,targetObjectId:'session-topic-'+index%3,relationType:'mentions',status:'verified',confidence:.9,epistemicStatus:'observed',validationStatus:'valid',evidence:[{text:'Synthetic retained fixture mention; not independent corroboration.'}]});
 }
 await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1500,1000));
 const neural='http://127.0.0.1:'+port+'/dashboard/neural-map';await page.goto(neural);
 await page.getByRole('combobox',{name:'Neural Map node load limit',exact:true}).selectOption('250');
 await page.getByTitle('Manually load the canonical Unified Memory graph using the current node limit').click();
 const stats=page.locator('.neural-header-stats');await expect(stats).toContainText('Nodes183');await expect(stats).toContainText(/ready/i,{timeout:30000});
 const rootPid=desktop.process().pid;
 const family=async()=>{const {stdout}=await execute('/bin/ps',['-axo','pid=,ppid=,rss=,pcpu=']);const rows=stdout.trim().split('\n').map(line=>{const [pid,parent,rssKiB,cpuPercent]=line.trim().split(/\s+/).map(Number);return {pid,parent,rssKiB,cpuPercent};});const ids=new Set([rootPid]);let previous=-1;while(previous!==ids.size){previous=ids.size;for(const row of rows)if(ids.has(row.parent))ids.add(row.pid);}return rows.filter(row=>ids.has(row.pid));};
 const sample=async phase=>{const processes=await family(),metrics=await desktop.evaluate(({app})=>app.getAppMetrics());const renderer=await page.evaluate(()=>({hidden:document.hidden,canvasCount:document.querySelectorAll('canvas').length,captionCount:document.querySelectorAll('[data-story-node]').length,domElements:document.getElementsByTagName('*').length,heap:performance.memory?{usedJSHeapSize:performance.memory.usedJSHeapSize,totalJSHeapSize:performance.memory.totalJSHeapSize}:null}));receipt.samples.push({at:new Date().toISOString(),elapsedSeconds:(Date.now()-started)/1000,phase,processes,totalRssKiB:processes.reduce((sum,row)=>sum+row.rssKiB,0),electron:metrics,nativeWindowVisible:await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),renderer});await checkpoint();};
 const footprint=async phase=>{const processes=await family(),file=path.join(out,'footprint-'+phase+'.json');try{const result=await execute('/usr/bin/footprint',['--noCategories','-f','bytes','-j',file,...processes.map(row=>String(row.pid))],{timeout:30000,maxBuffer:4*1024*1024});await fs.writeFile(path.join(out,'footprint-'+phase+'.txt'),result.stdout+result.stderr);receipt.footprints.push({phase,pids:processes.map(row=>row.pid),json:path.basename(file),status:'captured'});}catch(error){receipt.footprints.push({phase,status:'unavailable',reason:String(error.message).slice(0,500)});}await checkpoint();};
 const started=Date.now(),deadline=started+duration*1000;
 await sample('initial-visible');await footprint('initial');
 while(Date.now()<deadline&&!shutdown.signal.aborted){
  await page.getByRole('button',{name:'Story',exact:true}).click();const chooser=page.getByRole('region',{name:'Choose a story'});await chooser.locator('.neural-story-options>button').first().click();await expect(page.locator('[data-story-node]:visible')).toHaveCount(6);
  await page.getByRole('button',{name:'Analysis',exact:true}).click();await page.getByRole('button',{name:'Show all clusters'}).click();await page.getByRole('button',{name:'Analysis',exact:true}).click();await expect(page.locator('canvas')).toBeVisible();
  await page.getByRole('button',{name:'Map Only',exact:true}).click();await page.getByRole('button',{name:'Close NEURAL MAP / MAP ONLY',exact:true}).click();
  await page.goto('http://127.0.0.1:'+port+'/dashboard/'+(receipt.cycles%2?'files':'analytics'));await page.getByRole('link',{name:'Neural Map',exact:true}).click();await expect(stats).toContainText('Nodes183');await expect(stats).toContainText(/ready/i,{timeout:30000});
  await sample('after-cycle');
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].hide());await expect.poll(()=>desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible())).toBe(false);
  await pause(Math.min(10000,Math.max(0,deadline-Date.now())));await sample('background');
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].showInactive());await expect.poll(()=>desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible())).toBe(true);
  await pause(Math.min(10000,Math.max(0,deadline-Date.now())));await sample('resumed');receipt.cycles++;await checkpoint();
 }
 if(!shutdown.signal.aborted)await footprint('final');receipt.interrupted=shutdown.signal.aborted;assert.deepEqual(receipt.errors,[]);assert.equal(receipt.modelRequests,0);receipt.completedAt=new Date().toISOString();receipt.passed=!shutdown.signal.aborted;await checkpoint();console.log(JSON.stringify({out,cycles:receipt.cycles,samples:receipt.samples.length,footprints:receipt.footprints,errors:receipt.errors,modelRequests:receipt.modelRequests}));
}catch(error){receipt.failure=String(error.stack||error);await checkpoint();throw error;}
finally{await desktop?.close();await fs.rm(profile,{recursive:true,force:true});}
