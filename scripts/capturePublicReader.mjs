import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import{createRequire}from 'node:module';import{_electron}from 'playwright';
// One public publisher story, private empty desktop profile; no account/model call.
const require=createRequire(path.join(process.cwd(),'desktop/package.json'));
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'godseye-reader-public-profile-'));
const output=await fs.mkdtemp(path.join(os.tmpdir(),'godseye-reader-public-shots-'));
let app;
try{
  const executable=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
  app=await _electron.launch({executablePath:executable||require('electron'),args:executable?[]:[path.join(process.cwd(),'desktop')],env:{...Object.fromEntries(['PATH','LANG','TMPDIR'].filter(key=>process.env[key]).map(key=>[key,process.env[key]])),HOME:profile,USERPROFILE:profile,GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_DESKTOP_PORT:'3477',GODS_EYE_DESKTOP_SKIP_SETUP:'1'}});
  const page=await app.firstWindow();
  await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).waitFor();
  let article={id:'public-reader-espn',title:'2026 MLB playoffs: Schedule, postseason bracket, standings',source:'ESPN',link:'https://www.espn.com/mlb/story/_/id/50022544/2026-mlb-playoffs-schedule-how-watch-postseason-world-series-bracket-standings',pubDate:'2026-10-05',category:'WORLD',contentSnippet:'Public publisher reader qualification.'};
  const sourceId=process.argv.find(arg=>arg.startsWith('--source='))?.slice(9);
  const input=process.argv.find(arg=>arg.startsWith('--input='))?.slice(8);
  if(sourceId){
    if(!input||!path.isAbsolute(input))throw Error('Specify a public qualification --input=/absolute/report.ndjson.');
    const text=await fs.readFile(input,'utf8');if(Buffer.byteLength(text)>25*1024*1024)throw Error('Public qualification report is too large.');
    const row=text.split('\n').filter(Boolean).map(JSON.parse).find(row=>row.sourceId===sourceId&&row.coreExtraction==='readable-core');
    if(!row||!/^https:\/\//.test(row.finalUrl||''))throw Error('Select a qualified public HTTPS article.');
    article={...article,id:'public-reader-'+sourceId,title:row.title,source:row.name,link:row.finalUrl,pubDate:row.observedAt};
  }
  await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles:[article],pagination:{page:0,pageSize:36,hasMore:false,imagesEnriched:true}}}));
  await page.route('**/api/news/canonical/**',route=>route.fulfill({json:{attempted:0,remaining:0,projected:0,promoted:0,reused:0,failed:0}}));
  await page.goto('http://127.0.0.1:3477/dashboard/global-feed',{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:article.title,exact:true}).waitFor();
  await page.getByRole('button',{name:/^Read: /}).first().click();
  await page.locator('.reader-article .prose').waitFor({timeout:45000});
  await page.waitForFunction(()=> (document.querySelector('.reader-article .prose')?.textContent.length||0)>1000,{},{timeout:45000});
  await page.waitForTimeout(1500);
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.reader-article .prose img')).some(image=>image.naturalWidth>0),{},{timeout:20000});
  const imageState=await page.locator('.reader-article .prose').evaluate(element=>({length:element.textContent.length,images:Array.from(element.querySelectorAll('img')).map(image=>({width:image.width,natural:image.naturalWidth,complete:image.complete,src:image.getAttribute('src')})),unavailable:element.querySelectorAll('.reader-media-unavailable').length}));
  const screenshot=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  await fs.writeFile(path.join(output,'article-reader.png'),Buffer.from(screenshot,'base64'));
  const completed=page.locator('.reader-article .prose').getByText('Completed rounds',{exact:true});
  if(await completed.count()) {
    // The publisher repeats this label in the table of contents. Capture the
    // actual section, not its earlier navigation link above the photographs.
    await completed.last().scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.reader-article .prose img')).some(image=>image.src.includes('teamlogos')&&image.naturalWidth>0),{},{timeout:20000});
    await page.waitForFunction(()=>document.querySelector('.reader-article').scrollTop>0);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const mediaShot=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    await fs.writeFile(path.join(output,'article-reader-media.png'),Buffer.from(mediaShot,'base64'));
  }
  imageState.byline=await page.locator('.reader-article-byline').textContent().catch(()=>null);
  await fs.writeFile(path.join(output,'media-state.json'),JSON.stringify(imageState,null,2));
  console.log(JSON.stringify(imageState));console.log('Public reader screenshot: '+output);
}finally{await app?.close();await fs.rm(profile,{recursive:true,force:true});}
