import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {_electron} from 'playwright';
import dotenv from 'dotenv';
import {expect} from '@playwright/test';

const exe=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
if(!exe)throw Error('An explicit packaged candidate is required.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-shared-controls-'));
const profile=path.join(root,'profile');await fs.mkdir(profile);
if(process.env.GODS_EYE_MAPS_KEY_SOURCE){const values=dotenv.parse(await fs.readFile(process.env.GODS_EYE_MAPS_KEY_SOURCE));const key=values.VITE_GOOGLE_MAPS_API_KEY||values.GOOGLE_MAPS_API_KEY;if(!key)throw Error('Existing Maps key unavailable.');await fs.mkdir(path.join(profile,'config'));await fs.writeFile(path.join(profile,'config/.env.local'),'VITE_GOOGLE_MAPS_API_KEY='+JSON.stringify(key)+'\n',{mode:0o600});}
const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
Object.assign(env,{GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_DESKTOP_PORT:'3472',GODS_EYE_DESKTOP_SKIP_SETUP:'1',GODS_EYE_CODEX_PATH:path.join(root,'native-disabled')});
const catalog={engines:[{id:'codex',name:'Codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Synthetic native catalog model',efforts:['low','medium','high','xhigh','max'],defaultEffort:'medium'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
const article={id:'native-control-story',title:'Synthetic publisher preview for native Reader qualification',link:'https://example.com/native-story',source:'Synthetic qualification publisher',pubDate:'2026-10-22T12:00:00Z',image:'',contentSnippet:'Synthetic retained public preview. No model or publisher request is made.'};
const preview={title:article.title,content:article.contentSnippet,htmlContent:'<p>'+article.contentSnippet+'</p>',sourceUrl:article.link,siteName:article.source,byline:'',length:article.contentSnippet.length,extractionMethod:'fallback'};
const results=[],errors=[];let modelRuns=0,app;
try {
  app=await _electron.launch({executablePath:exe,env,args:[],timeout:45000});const page=await app.firstWindow();page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',route=>{
    const p=new URL(route.request().url()).pathname;let json;
    if(p.endsWith('/research/engines'))json=catalog;
    else if(p==='/api/news/feed')json={articles:[article],sources:[],total:1,hasMore:false};
    else if(p==='/api/news/reader-bundle')json={parsed:preview,frame:{title:preview.title,url:article.link,html:'<article><p>'+preview.content+'</p></article>',text:preview.content,extractionMethod:'source-frame-fallback',status:403},blocked:true};
    else if(p.startsWith('/api/world-view/'))json={records:[],points:[],layers:[],total:0};
    if(route.request().method()==='POST'&&/\/(?:run|turns)$/.test(p)){modelRuns++;return route.fulfill({status:503,json:{error:'Model execution prohibited in qualification'}});}
    return json===undefined?route.continue():route.fulfill({json});
  });
  await expect(page.getByRole('button',{name:/INITIATE|NEW SESSION/})).toBeVisible({timeout:30000});
  await app.evaluate(({BrowserWindow})=>{const window=BrowserWindow.getAllWindows()[0];window.setMinimumSize(500,400);window.setContentSize(1440,1000);});
  const capture=async name=>page.screenshot({path:path.join(root,name+'.png'),animations:'disabled'});
  async function picker(host) {
    const trigger=page.getByRole('button',{name:'Model and reasoning picker',exact:true}).last();
    await expect(trigger).toBeVisible({timeout:20000});await trigger.click();
    const slider=page.getByRole('slider',{name:'Reasoning effort',exact:true});await expect(slider).toBeVisible();
    await slider.focus();await slider.press('End');await expect(slider).toHaveAttribute('aria-valuetext','max');
    await expect(slider).toHaveCSS('outline-style','none');
    await capture(host+'-reasoning');
    await page.getByRole('button',{name:'Choose model',exact:true}).click();await expect(page.getByRole('textbox',{name:'Find research model',exact:true})).toBeVisible();
    await capture(host+'-models');await page.getByRole('button',{name:'Back to reasoning',exact:true}).click();
    await page.getByRole('button',{name:'Close picker',exact:true}).click();
    await trigger.click();await expect(slider).toHaveAttribute('aria-valuetext','max');
    await page.getByRole('button',{name:'Close picker',exact:true}).click();results.push(host);
  }
  await page.goto('http://127.0.0.1:3472/dashboard/intel-search');await picker('intel-search');
  await page.goto('http://127.0.0.1:3472/dashboard/global-feed');await page.getByRole('button',{name:'Ask Feed about Global News',exact:true}).click();await picker('ask-feed');
  await page.goto('http://127.0.0.1:3472/dashboard/world-map');await page.getByRole('button',{name:'Ask Map',exact:true}).click();await picker('ask-world-map');
  await page.goto('http://127.0.0.1:3472/dashboard/neural-map');await page.getByRole('button',{name:'Analysis',exact:true}).click();await picker('neural-research');
  await capture('compact-neural-research');
  await page.goto('http://127.0.0.1:3472/dashboard/global-feed');await expect(page.getByRole('button',{name:/^Read: /}).first()).toBeVisible();await page.getByRole('button',{name:/^Read: /}).first().click();await picker('article-reader');
  await page.getByRole('button',{name:'Article analysis settings',exact:true}).click();
  const settings=page.getByRole('region',{name:'Article summary settings'});await expect(settings.getByLabel('Article summary provider')).toBeVisible();
  await capture('reader-settings');results.push('reader-settings');
  assert.equal(modelRuns,0);assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,root,results,modelRuns},null,2));
}catch(error){console.error(error);if(app){const page=(await app.windows())[0];if(page){await page.screenshot({path:path.join(root,'failure.png')});console.error((await page.locator('body').innerText()).slice(-6500));}}console.error('Evidence: '+root);process.exitCode=1;}
finally{await app?.close();await fs.rm(profile,{recursive:true,force:true});}
