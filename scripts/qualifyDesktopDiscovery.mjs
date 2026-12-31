import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {_electron} from 'playwright';
import {expect} from '@playwright/test';
// Actual packaged components and live public publisher adapters. The narrow
// source subset and disposable profile never modify the operator's workspace.
const executable=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE,out=process.env.GODS_EYE_DISCOVERY_QUALIFICATION_DIR;
if(!executable||!out)throw Error('Supply an explicit executable and output directory.');
const port=3496;
if(await new Promise(resolve=>{const socket=net.connect(port,'127.0.0.1');socket.once('connect',()=>{socket.destroy();resolve(true);});socket.once('error',()=>resolve(false));}))throw Error('Private qualification port is occupied.');
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-discovery-profile-'));await fs.mkdir(out,{recursive:true});
const receipt={kind:'Actual packaged macOS UI and live public reporting; disposable profile; no model, key or private-data requests',startedAt:new Date().toISOString(),executable,screenshots:[],renderStates:[],feeds:[],errors:[],modelRequests:0};
let desktop;const checkpoint=()=>fs.writeFile(path.join(out,'qualification.json'),JSON.stringify(receipt,null,2));
try{
 const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
 desktop=await _electron.launch({executablePath:executable,env:{...env,GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_DESKTOP_PORT:String(port),GODS_EYE_DESKTOP_SKIP_SETUP:'1',GODS_EYE_CODEX_PATH:path.join(profile,'native-disabled')}});
 const page=await desktop.firstWindow();page.on('pageerror',error=>receipt.errors.push(error.message));
 page.on('request',request=>{const url=new URL(request.url());if(url.pathname==='/api/ai/generate'||url.pathname.endsWith('/feed/run'))receipt.modelRequests++;assert.notEqual(url.hostname,'news.google.com');});
 await page.route('**/api/news/feed?**',route=>{const url=new URL(route.request().url());if(!url.searchParams.has('includeSources'))url.searchParams.set('includeSources','guardian-world,bbc-world,france24,npr-world,latimes-world,coindesk');url.searchParams.set('pageSize','24');return route.continue({url:url.href});});
 page.on('response',async response=>{const url=new URL(response.url());if(url.pathname!=='/api/news/feed'||response.status()!==200)return;try{const value=await response.json();receipt.feeds.push({topic:url.searchParams.get('topic'),count:value.articles?.length,publishers:[...new Set(value.articles?.map(article=>article.source))]});}catch{}});
 const capture=async name=>{await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await page.waitForTimeout(300);receipt.renderStates.push({name,...await page.evaluate(()=>({width:innerWidth,height:innerHeight,images:[...document.querySelectorAll('.discovery-photo img,.coverage-story-photo img')].filter(image=>image.getBoundingClientRect().top<innerHeight).map(image=>({complete:image.complete,width:image.naturalWidth})),context:!!document.querySelector('.discovery-market-list')}))});const png=await desktop.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));await fs.writeFile(path.join(out,name+'.png'),Buffer.from(png,'base64'));receipt.screenshots.push(name+'.png');await checkpoint();};
 await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).waitFor();await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1600,1050));await page.goto(`http://127.0.0.1:${port}/dashboard/global-feed`);
 await expect(page.locator('.global-article-card').first()).toBeVisible({timeout:60000});await page.getByRole('button',{name:'For You',exact:true}).click();await expect(page.locator('.discovery-lead h2')).not.toBeEmpty();
 await expect.poll(()=>page.locator('.discovery-lead img').evaluateAll(images=>images.some(image=>image.complete&&image.naturalWidth>0)),{timeout:25000}).toBe(true);
 await expect(page.getByRole('complementary',{name:'Markets and local context'})).toBeVisible();await expect(page.getByRole('button',{name:'Open NVDA in Stock Desk',exact:true})).toBeVisible();await capture('actual-native-live-for-you-wide');
 await page.locator('.discovery-body').scrollIntoViewIfNeeded();await expect(page.getByRole('complementary',{name:'Markets and local context'})).toBeVisible();await capture('actual-native-live-for-you-topics-context');
 await page.getByRole('button',{name:'Your interests',exact:true}).click();await expect(page.getByRole('dialog',{name:'Personalize For You'})).toBeVisible();await capture('actual-native-interests-controls');await page.getByRole('button',{name:'Close interests'}).click();
 await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(960,950));await page.locator('.discovery-lead').scrollIntoViewIfNeeded();assert.equal(await page.locator('.global-feed-scroll').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);await capture('actual-native-live-for-you-narrow');
 await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1600,1050));await page.getByRole('button',{name:'Coverage Lens',exact:true}).click();await expect(page.getByRole('heading',{name:'Coverage Lens',exact:true})).toBeVisible();await expect(page.locator('.coverage-source-comparison>article').first()).toBeVisible();await capture('actual-native-live-coverage');
 await page.getByRole('button',{name:'For You',exact:true}).click();await page.getByRole('button',{name:'Open NVDA in Stock Desk',exact:true}).click();await expect(page.locator('.stock-asset-symbol')).toHaveText('NVDA',{timeout:25000});await expect.poll(()=>page.locator('.stock-asset-mark img').evaluate(image=>image.naturalWidth)).toBeGreaterThan(0);receipt.assetIcon=await page.locator('.stock-asset-mark img').evaluate(image=>({src:image.getAttribute('src'),width:image.naturalWidth,height:image.naturalHeight}));await capture('actual-native-stock-symbol');
 await page.locator('.stock-desk-header').getByRole('button',{name:'Overview',exact:true}).click();await expect(page.getByRole('region',{name:'Market movers'})).toBeVisible();await capture('actual-native-stock-overview');
 const publisher=await page.evaluate(async()=>{const response=await fetch('/api/news/feed?topic=WORLD&includeSources=npr-world,latimes-world&pageSize=12');if(!response.ok)throw Error('Publisher subset failed: '+response.status);return response.json();});
 const npr=publisher.articles.find(article=>new URL(article.link||article.url).hostname.endsWith('npr.org'));assert.ok(npr,'Live NPR source supplies a story');
 const start=Date.now();const parsed=await page.evaluate(async article=>{const response=await fetch('/api/news/reader-bundle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:article.link||article.url,source:'NPR',fallbackTitle:article.title,fallbackContent:article.contentSnippet})});if(!response.ok)throw Error('NPR reader failed: '+response.status);return response.json();},npr);
 receipt.nprReader={sourceUrl:npr.link||npr.url,title:parsed.parsed?.title,method:parsed.parsed?.extractionMethod,characters:parsed.parsed?.content?.length,blocked:parsed.blocked,ms:Date.now()-start};
 assert.equal(parsed.parsed?.extractionMethod,'npr-official-text');assert.equal(parsed.blocked,false);assert.ok(parsed.parsed.content.length>320);
 assert.deepEqual(receipt.errors,[]);assert.equal(receipt.modelRequests,0);receipt.passed=true;receipt.completedAt=new Date().toISOString();await checkpoint();console.log(JSON.stringify({out,passed:true,screenshots:receipt.screenshots,npr:receipt.nprReader}));
}catch(error){receipt.failure=String(error.stack||error);await checkpoint();throw error;}
finally{await desktop?.close();await fs.rm(profile,{recursive:true,force:true});}
