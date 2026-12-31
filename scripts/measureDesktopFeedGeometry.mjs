import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright';

// Explicit clean-profile qualification only: no operator records, accounts,
// publisher fetches, speech, model calls, forced GC or native UI automation.
const executable = process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
if (!executable || !path.isAbsolute(executable)) throw Error('Specify an absolute packaged executable.');
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-feed-geometry-profile-'));
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'gods-eye-feed-geometry-results-'));
const env = Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
Object.assign(env, { HOME: profile, USERPROFILE: profile, GODS_EYE_DESKTOP_PROFILE: profile, GODS_EYE_DESKTOP_PORT: '3485', GODS_EYE_DESKTOP_SKIP_SETUP: '1' });
const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#14354b"/></svg>');
const articles = Array.from({length:36}, (_, i) => ({id:'geometry-'+i, title:`Geometry report ${i}: original synthetic headline`, source:'Fixture',link:`https://example.test/${i}`,category:'WORLD',pubDate:new Date().toISOString(),image,contentSnippet:'Synthetic caption with complete words, original reporting context and verified observations. '.repeat(5)}));
let app;
const errors = [], samples = [];
try {
  console.log('Launching isolated geometry fixture.');
  app = await _electron.launch({executablePath:executable,args:[],env,timeout:45000});
  console.log('Fixture launched; waiting for its window.');
  const page = await app.firstWindow({timeout:35000});
  console.log('Window ready; setting synthetic routes.');
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  // Window creation precedes main-process loadURL. Do not race that initial
  // navigation with a second goto before the native launcher has appeared.
  await page.getByRole('button',{name:/INITIATE|NEW SESSION/}).waitFor();
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if(url.pathname === '/api/news/feed') return route.fulfill({json:{articles,pagination:{page:0,pageSize:36,hasMore:false,imagesEnriched:true}}});
    if(url.pathname.startsWith('/api/')) return route.fulfill({status:503,json:{error:'Disposable geometry fixture'}});
    return route.continue();
  });
  await page.route('https://**/*', route => route.abort());
  await page.goto('http://127.0.0.1:3485/dashboard/global-feed', {waitUntil:'domcontentloaded'});
  console.log('Feed navigation completed.');
  await page.locator('.global-article-card').first().waitFor();
  await page.getByRole('button',{name:'Ask Feed',exact:true}).click();
  const pane = page.locator('.ask-feed-pane-slot[data-open="true"]');
  await pane.locator('.ask-feed-research').waitFor();
  console.log('Ask Feed is visible.');
  await page.waitForTimeout(600); // settle opening animation; not a startup prescription.
  const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable');
  const trace = process.argv.includes('--trace');
  let traceComplete;
  if(trace) {
    traceComplete = new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
    await cdp.send('Tracing.start',{categories:'devtools.timeline,v8',transferMode:'ReturnAsStream'});
  }
  const metrics = async () => (await cdp.send('Performance.getMetrics')).metrics;
  const value = (all,key) => all.find(item=>item.name===key)?.value || 0;
  for(let pass=0;pass<3;pass++) {
    const before=await metrics();
    await page.evaluate(() => {
      window.geometryFrames=[];let last=performance.now();
      const tick=now=>{window.geometryFrames.push(now-last);last=now;window.geometryFrame=requestAnimationFrame(tick);};
      window.geometryFrame=requestAnimationFrame(tick);
    });
    const divider=page.getByRole('separator',{name:'Resize Ask Feed'});
    const start=await divider.boundingBox();assert(start);
    const initial=await pane.evaluate(el=>parseFloat(el.style.getPropertyValue('--ask-feed-width')));
    const begin=Date.now(),delta=pass%2===0 ? -160 : 160;
    await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
    await page.mouse.down();await page.mouse.move(start.x+start.width/2+delta,start.y+start.height/2,{steps:24});await page.mouse.up();
    await page.waitForTimeout(150);
    const state=await pane.evaluate(el=>({width:parseFloat(el.style.getPropertyValue('--ask-feed-width')),resizing:el.getAttribute('data-resizing')}));
    // At 90% native zoom Chromium reports fractional CSS pointer coordinates.
    assert(Math.abs(state.width-Math.max(300,Math.min(900,initial-delta)))<0.5);assert.equal(state.resizing,'false');
    const frames=await page.evaluate(()=>{cancelAnimationFrame(window.geometryFrame);return window.geometryFrames.sort((a,b)=>a-b);});
    const after=await metrics();
    samples.push({pass,elapsedMs:Date.now()-begin,p95FrameMs:frames[Math.floor(frames.length*.95)],maxFrameMs:frames.at(-1),frames:frames.length,
      layoutMs:(value(after,'LayoutDuration')-value(before,'LayoutDuration'))*1000,taskMs:(value(after,'TaskDuration')-value(before,'TaskDuration'))*1000,heapBytes:value(after,'JSHeapUsedSize'),
      processes:await app.evaluate(({app})=>app.getAppMetrics().map(m=>({type:m.type,name:m.name,cpu:m.cpu.percentCPUUsage,memory:m.memory}))) });
  }
  assert.equal(errors.length,0,errors.join('; '));
  if(trace) {
    await cdp.send('Tracing.end');
    let completionTimer, completed;
    try { completed = await Promise.race([traceComplete,new Promise((_,reject)=>{completionTimer=setTimeout(()=>reject(Error('Trace completion timed out.')),10000);})]); }
    finally {clearTimeout(completionTimer);}
    const chunks=[];let size=0,eof=false;
    try {
      while(!eof) {
        const chunk=await cdp.send('IO.read',{handle:completed.stream,size:1024*1024});
        const text=chunk.base64Encoded?Buffer.from(chunk.data,'base64').toString('utf8'):chunk.data;
        size+=Buffer.byteLength(text);if(size>40*1024*1024)throw Error('Fixture trace exceeded its diagnostic bound.');
        chunks.push(text);eof=chunk.eof;
      }
    } finally {await cdp.send('IO.close',{handle:completed.stream});}
    const events=JSON.parse(chunks.join('')).traceEvents;
    const longEvents=events.filter(event=>event.ph==='X'&&event.dur>=50000).sort((a,b)=>b.dur-a.dur).slice(0,40)
      .map(event=>({name:event.name,durationMs:event.dur/1000,pid:event.pid,tid:event.tid,
        line:event.args?.data?.lineNumber,column:event.args?.data?.columnNumber,
        functionName:typeof event.args?.data?.functionName==='string'?event.args.data.functionName.slice(0,80):undefined,
        asset:typeof event.args?.data?.url==='string'?event.args.data.url.split('?')[0].split('/').at(-1):undefined}));
    // Save summaries only; never retain a raw trace, screenshots in a trace,
    // function arguments, source code, model history or authorization headers.
    await fs.writeFile(path.join(output,'long-events.json'),JSON.stringify({note:'Inclusive nested trace event durations are not additive. Synthetic fixture only.',longEvents},null,2));
    console.log('Long trace events: '+JSON.stringify(longEvents));
  }
  const result={fixture:'Three isolated packaged Ask Feed drags with 36 synthetic cards, offline APIs and local SVGs. OS process metrics are not unique summed RAM or kernel footprint. Sequential samples are diagnostic, not a controlled causal whole-app benchmark.',samples,errors};
  await fs.writeFile(path.join(output,'metrics.json'),JSON.stringify(result,null,2));
  const screenshot=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  await fs.writeFile(path.join(output,'ask-feed-geometry.png'),Buffer.from(screenshot,'base64'));
  console.log(JSON.stringify(result,null,2));console.log('Geometry results: '+output);
} catch(error) { console.error('Geometry qualification failed:',error); throw error; }
finally {
  if(app) {
    let timer;
    try { await Promise.race([app.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Fixture close timed out.')),5000);})]); }
    catch { app.process().kill('SIGKILL'); }
    finally {clearTimeout(timer);}
  }
  await fs.rm(profile,{recursive:true,force:true});
}
