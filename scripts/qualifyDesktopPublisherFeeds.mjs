import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {_electron} from 'playwright';
import {expect} from '@playwright/test';

// Real packaged components and production adapters, with a disposable profile.
// The explicit publisher subset bounds live qualification; no operator state,
// native research, API keys, pictures or model requests are used.
const executable=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
const out=process.env.GODS_EYE_PUBLISHER_QUALIFICATION_DIR;
if(!executable||!out)throw Error('Supply an explicit executable and output directory.');
const port=3495;
const occupied=await new Promise(resolve=>{
  const socket=net.connect(port,'127.0.0.1');
  socket.once('connect',()=>{socket.destroy();resolve(true);});
  socket.once('error',()=>resolve(false));
});
if(occupied)throw Error('The private qualification port is already occupied.');
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-publisher-profile-'));
await fs.mkdir(out,{recursive:true});
const receipt={kind:'Actual packaged macOS UI; live public publisher subset; disposable profile; no model requests',executable,startedAt:new Date().toISOString(),screenshots:[],feeds:[],errors:[],modelRequests:0};
let desktop;
const checkpoint=()=>fs.writeFile(path.join(out,'qualification.json'),JSON.stringify(receipt,null,2));
try{
  const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  desktop=await _electron.launch({executablePath:executable,env:{...env,GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_DESKTOP_PORT:String(port),GODS_EYE_DESKTOP_SKIP_SETUP:'1',GODS_EYE_CODEX_PATH:path.join(profile,'native-disabled')}});
  const page=await desktop.firstWindow();
  page.on('pageerror',error=>receipt.errors.push(error.message));
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.pathname==='/api/ai/generate'||url.pathname.endsWith('/feed/run'))receipt.modelRequests++;
    assert.notEqual(url.hostname,'news.google.com');
  });
  // Keep every backend read real, while selecting a bounded publisher subset.
  await page.route('**/api/news/feed?**',route=>{
    const url=new URL(route.request().url());
    url.searchParams.set('includeSources',url.searchParams.get('topic')==='FINANCE'?'cnbc-markets,wsj-markets,economist-finance,coindesk,marketwatch':'guardian-world,france24,bbc-world,aljazeera');
    url.searchParams.set('pageSize','12');
    return route.continue({url:url.href});
  });
  page.on('response',async response=>{
    const url=new URL(response.url());
    if(url.pathname!=='/api/news/feed'||response.status()!==200)return;
    try{const body=await response.json();receipt.feeds.push({topic:url.searchParams.get('topic'),articles:body.articles?.length,publishers:[...new Set(body.articles?.map(article=>article.source))],diagnostics:body.diagnostics});}catch{}
  });
  const capture=async name=>{
    await page.locator('img.global-article-image').evaluateAll(images=>Promise.all(images.flatMap(image=>image.getAnimations().map(animation=>animation.finished.catch(()=>undefined)))));
    const png=await desktop.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    await fs.writeFile(path.join(out,name+'.png'),Buffer.from(png,'base64'));
    receipt.screenshots.push(name+'.png');await checkpoint();
  };
  await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).waitFor();
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1500,1000));
  await page.goto(`http://127.0.0.1:${port}/dashboard/global-feed`);
  const cards=page.locator('.global-article-card');
  await expect(cards.first()).toBeVisible({timeout:60000});
  await expect.poll(()=>cards.locator('img.global-article-image').evaluateAll(images=>images.filter(image=>image.complete&&image.naturalWidth>0).length),{timeout:20000}).toBeGreaterThan(0);
  await expect.poll(()=>cards.locator('img.global-article-image').evaluateAll(images=>images.filter(image=>!image.complete).length),{timeout:20000}).toBe(0);
  receipt.worldImages=await cards.locator('img.global-article-image').evaluateAll(images=>images.map(image=>({src:image.src,complete:image.complete,width:image.naturalWidth,height:image.naturalHeight})));
  receipt.visibleDecodedImages=await cards.locator('img.global-article-image').evaluateAll(images=>images.filter(image=>image.complete&&image.naturalWidth>0).length);
  await capture('actual-native-live-publisher-world');
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(950,950));
  await expect(cards.first()).toBeVisible();
  assert.equal(await page.locator('.global-feed-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await capture('actual-native-live-publisher-narrow');
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1500,1000));
  await page.getByRole('button',{name:'Finance',exact:true}).click();
  await expect.poll(()=>receipt.feeds.some(feed=>feed.topic==='FINANCE'&&feed.articles>0),{timeout:60000}).toBe(true);
  await expect(cards.first()).toBeVisible();
  await expect.poll(()=>cards.locator('img.global-article-image').evaluateAll(images=>images.filter(image=>!image.complete).length),{timeout:20000}).toBe(0);
  receipt.financeImages=await cards.locator('img.global-article-image').evaluateAll(images=>images.map(image=>({src:image.src,complete:image.complete,width:image.naturalWidth,height:image.naturalHeight})));
  await capture('actual-native-live-publisher-finance');
  await page.goto(`http://127.0.0.1:${port}/dashboard/lens`);
  await expect(page.getByRole('heading',{name:'Lens',exact:true})).toBeVisible();
  await capture('actual-native-lens-no-picture');
  assert.deepEqual(receipt.errors,[]);
  assert.equal(receipt.modelRequests,0);
  receipt.completedAt=new Date().toISOString();receipt.passed=true;await checkpoint();
  console.log(JSON.stringify({out,screenshots:receipt.screenshots,passed:true}));
}catch(error){receipt.failure=String(error.stack||error);await checkpoint();throw error;}
finally{await desktop?.close();await fs.rm(profile,{recursive:true,force:true});}
