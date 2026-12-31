import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {_electron} from 'playwright';
import {expect} from '@playwright/test';

// Production UI/bridge, real disposable backend and Chromium profile. Only the
// initial interrupted transport is mocked; recovery must really commit/read.
const executablePath=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
if(!executablePath)throw Error('Set GODS_EYE_DESKTOP_TEST_EXECUTABLE to the candidate executable.');
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-delivery-profile-'));
const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP','SystemRoot','DISPLAY','XAUTHORITY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
Object.assign(env,{GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_CODEX_PATH:path.join(profile,'research-disabled'),GODS_EYE_DESKTOP_PORT:'3471',GODS_EYE_DESKTOP_SKIP_SETUP:'1'});
const origin='http://127.0.0.1:3471';
let desktop,allowDelivery=false,modelCalls=0;
const sent=[];
const deadline=setTimeout(()=>{console.error('Disposable delivery test exceeded its deadline.');desktop?.process().kill('SIGKILL');process.exitCode=1;},180000);
deadline.unref();
async function close(){
  if(desktop){const owned=desktop;desktop=undefined;const force=setTimeout(()=>owned.process().kill('SIGKILL'),12000);try{await owned.close();}finally{clearTimeout(force);}}
  await expect.poll(async()=>{try{await fetch(origin+'/api/health',{signal:AbortSignal.timeout(500)});return false;}catch{return true;}}).toBe(true);
}
async function open(){
  desktop=await _electron.launch({executablePath,args:[],env,timeout:45000});
  const window=await desktop.firstWindow({timeout:35000});
  await window.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(/\/api\/(ai|research|connectors\/research)\//.test(url.pathname)){
      // Status/catalog reads are allowed, but no inference can escape.
      if(route.request().method()!=='GET'){modelCalls++;return route.abort();}
    }
    if(url.pathname==='/api/world-memory/ingest-v2'){
      const body=route.request().postDataJSON();sent.push(body.packet);
      if(!allowDelivery)return route.fulfill({status:503,json:{error:'Synthetic interruption before canonical commit'}});
    }
    if(url.pathname.startsWith('/api/news/'))return route.fulfill({json:{articles:[],analysis:{},diagnostics:{},pagination:{hasMore:false,imagesEnriched:true}}});
    return route.continue();
  });
  await window.getByRole('button',{name:/INITIATE|NEW SESSION/}).waitFor({timeout:35000});
  return window;
}
const readBundle=window=>window.evaluate(async()=>{
  const response=await fetch('/api/world-memory/export?includeText=1&sourceApp=notepad-notes');
  if(!response.ok)throw Error('Canonical export failed: '+response.status);
  return response.json();
});
try{
  let window=await open();
  await window.goto(origin+'/dashboard/notepad');
  await window.getByPlaceholder('Note title').fill('Disposable delivery continuity');
  await window.getByPlaceholder(/Write here, or paste|Paste notes, app context/).fill('Synthetic note: exact   spacing\nSecond line; no operator data.');
  await window.getByRole('button',{name:'App Context',exact:true}).click();
  await expect.poll(()=>sent.filter(packet=>packet.sourceApp==='notepad-notes').length).toBeGreaterThan(0);
  const captured=sent.find(packet=>packet.sourceApp==='notepad-notes');assert.ok(captured?.id);
  await close();
  window=await open();await window.goto(origin+'/dashboard/global-feed');
  await expect(window.getByRole('alert',{name:'Memory sync needs attention'})).toBeVisible();
  const before=sent.length;await window.waitForTimeout(1500);assert.equal(sent.length,before,'reopening cannot replay pending work');
  await window.getByRole('button',{name:/Open Memory recovery/}).click();
  await expect(window.getByText('Memory sync & recovery',{exact:true})).toBeVisible();
  await expect(window.getByRole('alert',{name:'Memory sync needs attention'})).toHaveCount(0);
  const resume=window.getByRole('button',{name:'Resume Memory sync',exact:true});
  const bounds=await resume.boundingBox(),viewport=await window.evaluate(()=>({width:innerWidth,height:innerHeight}));
  assert.ok(bounds&&bounds.y>=0&&bounds.y+bounds.height<=viewport.height,'recovery action is visible without auto-scroll');
  if(process.env.GODS_EYE_DELIVERY_CAPTURE)await window.screenshot({path:process.env.GODS_EYE_DELIVERY_CAPTURE,animations:'disabled'});
  allowDelivery=true;
  const committed=window.waitForResponse(response=>response.url()===origin+'/api/world-memory/ingest-v2'&&response.request().postDataJSON()?.packet?.id===captured.id,{timeout:25000});
  await window.getByRole('button',{name:'Resume Memory sync',exact:true}).click();
  const acknowledgement=await committed,receipt=await acknowledgement.json();
  assert.ok(acknowledgement.ok(),JSON.stringify({status:acknowledgement.status(),receipt}));
  assert.equal(receipt.result?.source?.id,captured.id,'real server acknowledgement must materialize the same source');
  await expect(window.getByRole('button',{name:'Resume Memory sync',exact:true})).toHaveCount(0,{timeout:25000});
  const bundle=await readBundle(window);
  const sources=bundle.sources.filter(source=>source.id===captured.id);assert.equal(sources.length,1);
  const chunks=bundle.chunks.filter(chunk=>chunk.sourceId===captured.id);assert.ok(chunks.length>0);
  assert.ok(chunks.map(chunk=>chunk.text).join('\n').includes('Synthetic note: exact'));
  const hash=createHash('sha256').update(JSON.stringify(chunks)).digest('hex');
  await close();window=await open();
  const restored=await readBundle(window);
  assert.equal(restored.sources.filter(source=>source.id===captured.id).length,1);
  assert.equal(createHash('sha256').update(JSON.stringify(restored.chunks.filter(chunk=>chunk.sourceId===captured.id))).digest('hex'),hash);
  await window.goto(origin+'/dashboard/global-feed');
  await expect(window.getByRole('alert',{name:'Memory sync needs attention'})).toHaveCount(0);
  assert.equal(modelCalls,0);
  console.log(JSON.stringify({executablePath,sourceId:captured.id,sourceCount:1,canonicalChunks:chunks.length,chunksSha256:hash,restarts:2,noAutomaticReplay:true,modelCalls,operatorProfileUntouched:true},null,2));
  await close();
}finally{await close().catch(()=>{});clearTimeout(deadline);await fs.rm(profile,{recursive:true,force:true});}
