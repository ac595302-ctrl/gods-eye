import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {_electron} from 'playwright';
import {expect} from '@playwright/test';
import {createRequire} from 'node:module';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(path.join(root,'desktop/package.json'));
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-scene-resource-'));
const output=path.join(root,'output/ask-ai-repair/document-resources.json');
const executable=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP','SystemRoot'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
Object.assign(env,{GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_CODEX_PATH:path.join(profile,'native-disabled'),GODS_EYE_DESKTOP_PORT:'3482',GODS_EYE_DESKTOP_SKIP_SETUP:'1'});
const code=`const s={count:0,...state};if(event?.id==='count')s.count++;return {state:s,html:'<style>main{padding:24px}h2{font-size:24px;margin:0 0 16px}button{padding:10px;background:#18354c;color:#d7e7f1;border:1px solid #668ba1;border-radius:8px}</style><main><h2>Synthetic resource qualification</h2><p>Local gesture count: <strong aria-label="Gesture count">'+s.count+'</strong></p><button data-scene-event="count">Select evidence</button></main>'};`;
const engines={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Synthetic fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
let desktop,computations=0;const errors=[],samples=[];
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try{
  desktop=await _electron.launch({executablePath:executable||require('electron'),args:executable?[]:[path.join(root,'desktop')],env,timeout:45000});
  const page=await desktop.firstWindow();page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).click();await page.keyboard.press('Enter');
  page.on('request',request=>{if(new URL(request.url()).pathname==='/research-runtime/artifact-frame.html')computations++;});
  await page.route('**/api/**',route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'synthetic',state:'completed',answer:'This synthetic scene qualifies local layout and gestures, not public reporting.\n\n```godseye-scene\n'+code+'\n```'})+'\n'});
    return route.fulfill({json:{...engines,projects:[],conversations:[],enabled:false,text:'',articles:[],sources:[],pagination:{hasMore:false},feed:{news:[],headlines:[],videos:[]}}});
  });
  await page.goto('http://127.0.0.1:3482/dashboard/global-feed',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'Ask Feed about Global News',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  await page.getByRole('textbox',{name:'Research question'}).fill('Synthetic scene resource check');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','true');
  const metrics=()=>desktop.evaluate(({app})=>app.getAppMetrics().map(item=>({pid:item.pid,type:item.type,cpu:item.cpu.percentCPUUsage,memory:item.memory})));
  const sample=async label=>{await metrics();await delay(4000);const processes=await metrics();samples.push({label,intervalSeconds:4,processes,computations});};
  await sample('expanded-idle');const settled=computations;
  for(let i=0;i<12;i++)await desktop.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(size.width,size.height),{width:1200+i*8,height:760+i*3});
  await sample('after-twelve-resizes');assert.equal(computations,settled,'resize is CSS-only, with zero new scene computations');
  const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]');await scene.getByRole('button',{name:'Select evidence',exact:true}).click();await expect(scene.getByLabel('Gesture count')).toHaveText('1');assert.equal(computations,settled+1);
  await expect(page.locator('iframe[title="Isolated scene computation"]')).toHaveCount(0);await sample('after-one-gesture-idle');assert.equal(computations,settled+1,'the completed scene has no background computation loop');
  assert.deepEqual(errors,[]);await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify({fixture:'isolated empty profile; synthetic discovery and generated scene; no account/model call or live Neural Map',note:'Electron CPU denominator and working-set metrics are not macOS physical footprint or long-session proof.',samples,errors},null,2));
  console.log(JSON.stringify({resizeComputations:0,gestureComputations:1,idleComputations:0,samples:samples.map(sample=>({label:sample.label,rendererCpu:sample.processes.filter(p=>p.type==='Tab').reduce((n,p)=>n+p.cpu,0),gpuCpu:sample.processes.filter(p=>p.type==='GPU').reduce((n,p)=>n+p.cpu,0)})),output}));
}finally{
  if(desktop){const shutdown=setTimeout(()=>desktop.process().kill('SIGKILL'),10000);try{await desktop.close();}finally{clearTimeout(shutdown);}}
  await fs.rm(profile,{recursive:true,force:true});
}
