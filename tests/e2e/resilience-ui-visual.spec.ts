import { expect, test, type Page, type CDPSession } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import path from 'node:path';

const entry = '/tests/e2e/resilience-ui-visual-fixture.html';
const original = '/resilience-ui-visual-original-logo.png';
const projectIds = { feed:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb', map:'d7095419-427d-4cfe-8ea7-bdc12f5aac72' };
const chatIds = { feed:'46b272bc-0341-4933-88c9-c4c89b717e6c', map:'83685bdf-61c0-4a6c-a5e9-6a6237df5306' };
const chats = Object.entries(chatIds).map(([surface, id]) => ({ id, projectId: projectIds[surface as 'feed' | 'map'], title:`Fixture ${surface} chat`, summary:'', updatedAt:'2026-10-01T12:00:00Z', turns:[{
  id:`fixture-${surface}-turn`, engine:'codex', model:'fixture-model', question:`Saved ${surface} question`, answer:`Saved ${surface} answer with intact history.`, state:'completed', citations:[], traces:[],
}] }));

async function guard(page: Page, baseURL: string | undefined) {
  if (!baseURL) throw new Error('An explicit asset-only fixture origin is required.');
  const allowedOrigin = new URL(baseURL).origin;
  const blocked: string[] = [], unexpected: string[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ chatIds }) => {
    localStorage.setItem('global-feed-last-research-chat', chatIds.feed);
    localStorage.setItem('world-map-last-research-chat', chatIds.map);
  }, { chatIds });
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== allowedOrigin) { blocked.push(url.origin); await route.abort(); return; }
    if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
    if(url.pathname.endsWith('/goal')&&request.method()==='POST'&&request.postDataJSON()?.action==='get')return route.fulfill({json:{goal:null,note:'Synthetic read-only native goal status'}});
    if (request.method() !== 'GET') { unexpected.push(`${request.method()} ${url.pathname}`); await route.fulfill({ status:403, json:{ error:'This fixture permits no provider or account mutations.' } }); return; }
    if (url.pathname.endsWith('/engines')) return route.fulfill({ json:{ engines:[{ id:'codex', installed:true, authenticated:true, accountLabel:'Synthetic fixture', models:[{ id:'fixture-model', name:'Fixture model', efforts:['low'], defaultEffort:'low' }] }, { id:'opencode', installed:false, authenticated:false, models:[] }], scope:{ gmail:{ granted:false, labelIds:[] }, x:{ granted:false } } } });
    if (url.pathname.includes('/preferences/')) return route.fulfill({ json:{ text:'', enabled:false } });
    if (url.pathname.endsWith('/conversations')) return route.fulfill({ json:{ projects:Object.entries(projectIds).map(([surface,id]) => ({ id, name:`Fixture ${surface}`, workspace:surface === 'feed' ? 'Global Feed' : 'World Map' })), conversations:chats } });
    const chat = chats.find(item => url.pathname.endsWith(`/conversations/${item.id}`));
    if (chat) return route.fulfill({ json:chat });
    if (url.pathname.endsWith('/automations')) return route.fulfill({ json:{ tasks:[] } });
    unexpected.push(`${request.method()} ${url.pathname}`); return route.fulfill({ status:404, json:{ error:'Unknown fixture read.' } });
  });
  return { blocked, unexpected, errors };
}
async function mount(page: Page) { await page.getByTestId('mount').click(); await page.getByTestId('feed-surface').waitFor(); }
async function open(page: Page, surface: 'feed' | 'map') {
  const pane = page.getByTestId(`${surface}-surface`);
  await (surface === 'feed' ? pane.getByTestId('toggle-feed') : pane.getByRole('button', { name:'Ask Map', exact:true })).click();
  await pane.getByRole('textbox', { name:'Research question' }).waitFor();
  await expect(pane.locator('.research-outcome-completed')).toHaveCount(1);
  await expect(pane.locator('.research-setup-hint')).toHaveCount(0);
  return pane;
}
async function close(page: Page, surface: 'feed' | 'map') {
  await page.getByTestId(`${surface}-surface`).getByRole('button', { name:surface === 'feed' ? 'Back to feed' : 'Back to map' }).click();
}
async function idle(page: Page) { await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 150))))); }
function save(filename: string, value: unknown) { writeFileSync(path.join(process.env.RESILIENCE_UI_VISUAL_RESULTS!, filename), JSON.stringify(value, null, 2)); }
// Keep requested artifacts outside Playwright's per-run cleanup directory.
function screenshotPath(filename: string) { return path.join(process.env.RESILIENCE_UI_VISUAL_RESULTS!, filename); }

// Browser screenshot PNG decoder (8-bit RGB/RGBA) used only for pixel comparison.
function pixels(png: Buffer) {
  let offset=8, width=0, height=0, channels=0; const blocks:Buffer[]=[];
  while(offset<png.length) { const length=png.readUInt32BE(offset), type=png.toString('ascii', offset+4, offset+8), bytes=png.subarray(offset+8, offset+8+length);
    if(type==='IHDR') { width=bytes.readUInt32BE(0); height=bytes.readUInt32BE(4); expect(bytes[8]).toBe(8); expect(bytes[12]).toBe(0); channels=bytes[9]===6?4:bytes[9]===2?3:0; }
    if(type==='IDAT')blocks.push(bytes); offset+=length+12;
  }
  expect(channels).toBeGreaterThan(0); const stride=width*channels, raw=inflateSync(Buffer.concat(blocks)), data=Buffer.alloc(width*height*channels);
  const paeth=(a:number,b:number,c:number) => { const p=a+b-c, x=Math.abs(p-a), y=Math.abs(p-b), z=Math.abs(p-c); return x<=y&&x<=z?a:y<=z?b:c; };
  for(let y=0;y<height;y++) { const filter=raw[y*(stride+1)]; for(let x=0;x<stride;x++) { const a=x>=channels?data[y*stride+x-channels]:0,b=y?data[(y-1)*stride+x]:0,c=y&&x>=channels?data[(y-1)*stride+x-channels]:0; const prediction=[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][filter]; data[y*stride+x]=(raw[y*(stride+1)+x+1]+prediction)&255; } }
  return { width, height, channels, data };
}
function screenshotDifference(a: Buffer, b: Buffer) {
  const first=pixels(a), second=pixels(b); expect([second.width,second.height,second.channels]).toEqual([first.width,first.height,first.channels]);
  let changed=0,total=0,max=0; for(let i=0;i<first.data.length;i++) { const d=Math.abs(first.data[i]-second.data[i]); if(d)changed++;total+=d;max=Math.max(max,d); }
  return { width:first.width,height:first.height,changedChannelFraction:changed/first.data.length,meanAbsoluteChannelDifference:total/first.data.length,maxChannelDifference:max };
}

for (const scale of [1,2]) test(`logo sidebar/launch original versus variants at ${scale}x`, async ({ browser, baseURL }, info) => {
  const context=await browser.newContext({ viewport:{ width:1440,height:900 },deviceScaleFactor:scale });
  const page=await context.newPage(); const safety=await guard(page,baseURL);
  try {
    await page.goto(`${baseURL}/current${entry}`); await page.evaluate(() => document.fonts.ready);
    await page.locator('img').evaluateAll(async images => { await Promise.all(images.map(image => (image as HTMLImageElement).decode())); });
    const result=await page.evaluate(async ({ original,scale }) => {
      const image=async (url:string) => { const image=new Image(); image.src=url; await image.decode(); return image; };
      const raw=async (url:string,size?:number) => { const img=await image(url); const canvas=document.createElement('canvas');canvas.width=size||img.naturalWidth;canvas.height=size||img.naturalHeight;const ctx=canvas.getContext('2d')!;ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(img,0,0,canvas.width,canvas.height);return ctx.getImageData(0,0,canvas.width,canvas.height).data; };
      const stats=(data:Uint8ClampedArray) => { let alpha=0,zero=0,partial=0,r=0,g=0,b=0;for(let i=0;i<data.length;i+=4){const a=data[i+3];alpha+=a;r+=data[i]*a;g+=data[i+1]*a;b+=data[i+2]*a;if(!a)zero++;else if(a<255)partial++;} return { alphaMean:alpha/(data.length/4),transparentPixelFraction:zero/(data.length/4),partialAlphaFraction:partial/(data.length/4),alphaWeightedRGB:[r/alpha,g/alpha,b/alpha] }; };
      const originalPixels=await raw(original),current=await raw('/logo.png');let different=0;for(let i=0;i<originalPixels.length;i++)if(originalPixels[i]!==current[i])different++;
      const variants=[];for(const size of [64,128,256,512]) { const native=await raw(`/logo-${size}.png`); const nativeStats=stats(native);const displays=[];for(const css of [96,352]) { const target=css*scale,a=await raw(original,target),b=await raw(`/logo-${size}.png`,target);let rgb=0,alpha=0;for(let i=0;i<a.length;i+=4){alpha+=Math.abs(a[i+3]-b[i+3]);for(let channel=0;channel<3;channel++)rgb+=Math.abs(a[i+channel]*a[i+3]/255-b[i+channel]*b[i+3]/255);}displays.push({ cssPixels:css,devicePixels:target,alphaMAE:alpha/(a.length/4),premultipliedRGBMAE:rgb/(a.length/4*3) });}variants.push({ size,native:nativeStats,displays }); }
      const rendered=[...document.querySelectorAll<HTMLImageElement>('[data-logo]')].map(img=>{const style=getComputedStyle(img),box=img.getBoundingClientRect();return {mode:img.closest('[data-logo-mode]')?.getAttribute('data-logo-mode'),surface:img.dataset.logo,currentSrc:new URL(img.currentSrc).pathname,width:box.width,height:box.height,opacity:style.opacity,mixBlendMode:style.mixBlendMode,filter:style.filter,transitionProperty:style.transitionProperty,transitionDuration:style.transitionDuration};});
      const fonts=[...document.querySelectorAll('.visual-sidebar-header span,.visual-launch h1,.visual-launch small')].map(node=>{const s=getComputedStyle(node);return {fontFamily:s.fontFamily,fontWeight:s.fontWeight,fontSize:s.fontSize,letterSpacing:s.letterSpacing,color:s.color};});
      return { deviceScale:scale,recompressedOriginalDifferentChannels:different,original:stats(originalPixels),variants,rendered,fonts,fontFaceStatus:document.fonts.status,method:'Canvas high-quality resampling and alpha-weighted comparisons, not a guarantee of identical GPU CSS sampling.' };
    }, { original,scale });
    await page.screenshot({path:screenshotPath(`resilience-ui-visual-logo-${scale}x.png`)});
    save(`resilience-ui-visual-logo-${scale}x.json`,{...result,safety});
    expect(result.recompressedOriginalDifferentChannels).toBe(0);
    for(const variant of result.variants) { expect(Math.abs(variant.native.alphaMean-result.original.alphaMean)).toBeLessThan(1); variant.native.alphaWeightedRGB.forEach((value,i)=>expect(Math.abs(value-result.original.alphaWeightedRGB[i])).toBeLessThan(2)); }
    expect(result.fonts.slice(0,3)).toEqual(result.fonts.slice(3,6));
    const sidebar=result.rendered.find(item=>item.mode==='responsive'&&item.surface==='sidebar')!;
    const launch=result.rendered.find(item=>item.mode==='responsive'&&item.surface==='launch')!;
    expect(sidebar.currentSrc).toBe(scale===1?'/logo-128.png':'/logo-256.png');
    expect(launch.currentSrc).toBe(scale===1?'/logo-512.png':'/logo.png');
    expect(sidebar.opacity).toBe('0.9');expect(sidebar.mixBlendMode).toBe('screen');expect([launch.width,launch.height]).toEqual([352,352]);
    await page.getByRole('button',{name:'Responsive launch logo',exact:true}).hover();
    await page.waitForTimeout(550);
    const hover=await page.locator('[data-logo-mode="responsive"] [data-logo="launch"]').evaluate(img=>({filter:getComputedStyle(img).filter,transform:getComputedStyle(img).transform}));
    expect(hover.transform).toContain('1.05');save(`resilience-ui-visual-logo-${scale}x.json`,{...result,hover,safety});
    expect(safety).toEqual({blocked:[],unexpected:[],errors:[]});
  } finally {await context.close();}
});

test('Research header/composer fonts, color, keyboard focus, and dock transition regressions', async ({ browser,baseURL },info) => {
  const reports=[];const shots=new Map<string,Buffer>();
  for(const mode of ['baseline','current']) {
    const page=await browser.newPage({viewport:{width:1440,height:1000}}); const safety=await guard(page,baseURL);
    try {
      await page.goto(`${baseURL}/${mode}${entry}?research`);await mount(page);
      for(const surface of ['feed','map'] as const) {const pane=await open(page,surface);await pane.getByRole('textbox',{name:'Research question'}).fill('Unsent fixture draft');}
      // Compare resting layout only after each real dock transition completes;
      // transition behavior is measured separately below, without disabling it.
      await page.locator('.ask-map-dock,.ask-feed-pane-slot').evaluateAll(async panes => {
        await Promise.all(panes.flatMap(pane => pane.getAnimations().map(animation => animation.finished.catch(() => undefined))));
      });
      await idle(page);await page.evaluate(()=>document.fonts.ready);
      const styles=await page.evaluate(()=>[...document.querySelectorAll('.research-panel-header,.research-panel-title h2,.research-composer,.research-composer-box textarea')].map(node=>{const s=getComputedStyle(node),b=node.getBoundingClientRect();return {className:node.className,tag:node.tagName,fontFamily:s.fontFamily,fontWeight:s.fontWeight,fontSize:s.fontSize,lineHeight:s.lineHeight,color:s.color,background:s.background,border:s.border,borderRadius:s.borderRadius,padding:s.padding,width:b.width,height:b.height};}));
      const headerDetails=await page.locator('[data-testid="map-surface"] .research-panel-header').evaluate(header=>[...header.querySelectorAll('*')].map(node=>{const r=node.getBoundingClientRect(),s=getComputedStyle(node);return{tag:node.tagName,cls:node.getAttribute('class'),rect:[r.x,r.y,r.width,r.height],font:s.font,color:s.color,background:s.background,border:s.border,padding:s.padding,gap:s.gap,align:s.alignItems,opacity:s.opacity,transform:s.transform};}));
      const focus=[];
      for(const surface of ['feed','map'] as const) {
        const pane=page.getByTestId(`${surface}-surface`),question=pane.getByRole('textbox',{name:'Research question'});
        await question.focus();expect(await question.evaluate(node=>({outline:getComputedStyle(node).outlineStyle,shadow:getComputedStyle(node).boxShadow}))).toEqual({outline:'none',shadow:'none'});
        const picker=pane.getByRole('button',{name:'Model and reasoning picker'});await picker.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');await expect(picker).toBeFocused();
        const ring=await picker.evaluate(node=>({outline:getComputedStyle(node).outlineStyle,color:getComputedStyle(node).outlineColor,width:getComputedStyle(node).outlineWidth}));expect(ring).toEqual({outline:'solid',color:'rgb(99, 213, 255)',width:'2px'});focus.push({surface,ring});
        await pane.locator('.research-panel').screenshot({path:screenshotPath(`resilience-ui-visual-${mode}-${surface}-focus.png`),animations:'disabled'});
        // Chromium rasterizes a transformed dock on a different subpixel layer after
        // a discrete display transition. Compare a fresh DOM copy of its artwork on the same
        // untransformed device grid; original full-panel screenshots and computed
        // geometry above retain the real layout, and transitions are checked below.
        const originalDock=surface==='map'?await pane.locator('.ask-map-dock').elementHandle():null;
        if(originalDock)await originalDock.evaluate(node=>{const clone=node.cloneNode(true) as HTMLElement;clone.dataset.rasterComparison='true';clone.style.cssText+=';transform:none!important;left:0!important;top:0!important;bottom:auto!important;transition:none!important';node.replaceWith(clone);});
        await page.mouse.move(0,0);await idle(page);
        for(const region of ['header','composer']) {
          const target=pane.locator(region==='header'?'.research-panel-header':'.research-composer');
          shots.set(`${mode}-${surface}-${region}`,await target.screenshot({path:screenshotPath(`resilience-ui-visual-${mode}-${surface}-${region}.png`),animations:'disabled'}));
        }
        if(originalDock)await originalDock.evaluate(node=>document.querySelector('[data-raster-comparison=true]')!.replaceWith(node));

      }
      // Record real transition events/samples independently of disabled-animation screenshots.
      const transitions=[];
      for(const surface of ['feed','map'] as const) {
        await close(page,surface);await page.waitForTimeout(380);
        const captured=await page.evaluate(async ({surface,mode})=>{
          const host=document.querySelector(`[data-testid="${surface}-surface"]`)!;
          const slot=host.querySelector(surface==='feed'?'.ask-feed-pane-slot':'.ask-map-dock')!;
          const opener=host.querySelector<HTMLButtonElement>(surface==='feed'?'[data-testid="toggle-feed"]':'.ask-map-pill')!;
          const events:Array<{type:string;property:string;elapsed:number}>=[];
          const record=(event:Event)=>{const t=event as TransitionEvent;if(t.target===slot)events.push({type:event.type,property:t.propertyName,elapsed:t.elapsedTime});};
          slot.addEventListener('transitionrun',record);slot.addEventListener('transitionend',record);
          const sample=()=>{const s=getComputedStyle(slot),r=slot.getBoundingClientRect();return {width:r.width,opacity:Number(s.opacity),transform:s.transform,transitionProperty:s.transitionProperty,transitionDuration:s.transitionDuration,transitionTimingFunction:s.transitionTimingFunction};};
          const before=sample();if(mode==='baseline'){opener.click();await new Promise(resolve=>setTimeout(resolve,440));return{surface,before,middle:null,after:sample(),events};}await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('The dock did not start its opacity transition: '+JSON.stringify({surface,before,after:sample(),open:slot.getAttribute('data-open')}))),2000);const begin=(event:Event)=>{if(event.target!==slot||(event as TransitionEvent).propertyName!=='opacity')return;clearTimeout(timer);slot.removeEventListener('transitionrun',begin);resolve();};slot.addEventListener('transitionrun',begin);opener.click();});
          const animations=slot.getAnimations(),opacity=animations.find(animation=>(animation as CSSTransition).transitionProperty==='opacity');
          if(!opacity)throw Error('The dock must expose a native opacity transition.');
          await opacity.ready;opacity.pause();opacity.currentTime=Number(opacity.effect!.getTiming().duration)/2;const middle=sample();opacity.play();await Promise.all(animations.map(animation=>animation.finished));const after=sample();
          slot.removeEventListener('transitionrun',record);slot.removeEventListener('transitionend',record);return {surface,before,middle,after,events};
        },{surface,mode});
        if(mode==='current'){expect(captured.middle!.opacity).toBeGreaterThan(0);expect(captured.middle!.opacity).toBeLessThan(1);expect(captured.events.some(event=>event.type==='transitionend')).toBe(true);}
        expect(captured.after.opacity).toBe(1);transitions.push(captured);
      }
      reports.push({mode,styles,headerDetails,focus,transitions,safety});expect(safety).toEqual({blocked:[],unexpected:[],errors:[]});
    } finally {await page.close();}
  }
  const differences=[...shots.keys()].filter(key=>key.startsWith('baseline-')).map(key=>({region:key.slice(9),...screenshotDifference(shots.get(key)!,shots.get(key.replace('baseline-','current-'))!)}));
  save('resilience-ui-visual-research-parity.json',{reports,differences});
  expect(reports[1].styles).toEqual(reports[0].styles);expect(reports[1].focus).toEqual(reports[0].focus);
  for(let i=0;i<2;i++)for(const key of ['width','opacity','transform'] as const)expect(reports[1].transitions[i].after[key]).toEqual(reports[0].transitions[i].after[key]);
  // The strict antialiasing envelope is unchanged for both complete regions.
  differences.forEach(diff=>expect(diff.meanAbsoluteChannelDifference,diff.region).toBeLessThan(0.5));
});

async function measure(page:Page,session:CDPSession) {
  const dom=await session.send('Memory.getDOMCounters');const heap=await session.send('Runtime.getHeapUsage');
  return { ...dom,jsUsedBytes:heap.usedSize,jsTotalBytes:heap.totalSize,backingStorageBytes:heap.backingStorageSize,workers:page.workers().length,serviceWorkers:page.context().serviceWorkers().length,visibleElements:await page.locator('body *:visible').count() };
}
test('ten synthetic Ask Feed/Map mount/open/close cycles retire idle ownership without losing closed-pane drafts/history', async ({browser,baseURL},info)=>{
  const reports=[];
  for(const mode of ['baseline','current']) {
    const page=await browser.newPage({viewport:{width:1440,height:1000}}),session=await page.context().newCDPSession(page),safety=await guard(page,baseURL);
    try {
      await page.goto(`${baseURL}/${mode}${entry}?research`);await idle(page);
      const coldIdle=await measure(page,session);await session.send('HeapProfiler.collectGarbage');const coldAfterGC=await measure(page,session);
      const cycles=[];
      for(let cycle=0;cycle<=10;cycle++) {
        await mount(page);const retainedDrafts=[];
        for(const surface of ['feed','map'] as const) {
          let pane=await open(page,surface);await pane.getByRole('textbox',{name:'Research question'}).fill(`Unsent ${surface} cycle ${cycle}`);
          await close(page,surface);pane=await open(page,surface);
          const value=await pane.getByRole('textbox',{name:'Research question'}).inputValue();
          const retained=value===`Unsent ${surface} cycle ${cycle}`;retainedDrafts.push({surface,retained});
          if(mode==='current'||surface==='feed')expect(retained).toBe(true);
          await expect(pane.locator('.research-conversation')).toContainText(`Saved ${surface} answer with intact history.`);
          await close(page,surface);
        }
        if(cycle===10)await page.screenshot({path:screenshotPath(`resilience-ui-visual-${mode}-after-10-cycles.png`)});
        await page.getByTestId('unmount').click();await expect(page.locator('.research-panel')).toHaveCount(0);await idle(page);
        const normalIdle=await measure(page,session);await session.send('HeapProfiler.collectGarbage');const afterGC=await measure(page,session);cycles.push({cycle,retainedDrafts,normalIdle,afterGC});
      }
      const warm=cycles[0].afterGC,last=cycles[10].afterGC;
      const report={mode,coldIdle,coldAfterGC,warmAfterGC:warm,after10GC:last,deltaAfter10:{nodes:last.nodes-warm.nodes,listeners:last.jsEventListeners-warm.jsEventListeners,jsUsedBytes:last.jsUsedBytes-warm.jsUsedBytes},cycles,safety};reports.push(report);
      save(`resilience-ui-visual-${mode}-cycles.json`,report);
      expect(last.nodes).toBe(warm.nodes);expect(last.jsEventListeners).toBe(warm.jsEventListeners);expect(last.documents).toBe(warm.documents);expect(last.workers).toBe(0);expect(last.serviceWorkers).toBe(0);
      // Small fixed-fixture qualification envelope, not an application RAM budget.
      expect(last.jsUsedBytes-warm.jsUsedBytes).toBeLessThan(2*1024*1024);
      expect(safety).toEqual({blocked:[],unexpected:[],errors:[]});
    } finally {await session.detach();await page.close();}
  }
  save('resilience-ui-visual-cycle-summary.json',{browserVersion:browser.version(),reports,limits:[
    'Small production asset-only fixture; no Maps API, accounts, database, app route, or large corpus.',
    'Cold imported-code baseline, first-use warm baseline, normal idle, and explicit forced-GC readings are separate.',
    'JS heap is renderer V8 usage, not tab/process RSS, GPU/image memory, worker heap, or a heap-snapshot leak proof.',
    'Ten cycles plus one warm-up; no p95/performance saving is inferred.',
    'Drafts are checked across close/reopen while retained. Real component unmount rehydrates saved history but does not promise persistence of unsent drafts.',
    'Committed baseline Map historically unmounts on close and loses its unsent draft; current shared core retains it.',
  ]});
});
