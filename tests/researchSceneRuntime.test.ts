import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import express from 'express';
import { chromium } from 'playwright';
import fs from 'node:fs';
import { registerResearchSceneRuntime, RESEARCH_SCENE_FRAME_PATH } from '../src/features/ask-ai/server/research/sceneRuntime';

test('scene renderer is opaque, networkless, cannot run model handlers/eval, and forwards real events only over its port', { timeout: 15000 }, async () => {
  const app = express(); let allowed = false; const requests: string[] = [];
  app.get('/', (_req,res) => res.send('<!doctype html><body>host</body>'));
  app.get('/probe', (req,res) => { requests.push(req.url); res.end(); });
  registerResearchSceneRuntime(app, (_req,res,next) => { if (!allowed) res.status(401).end(); else next(); });
  const server = createServer(app); await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:'+address.port;
  let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
  try {
    browser=await chromium.launch({ channel: 'chrome', headless: true });
    assert.equal((await fetch(origin+RESEARCH_SCENE_FRAME_PATH)).status,401);
    allowed = true;
    const response = await fetch(origin+RESEARCH_SCENE_FRAME_PATH);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const csp = response.headers.get('content-security-policy') || '';
    assert.match(csp,/connect-src 'none'/); assert.match(csp,/worker-src 'none'/);
    assert.doesNotMatch(csp,/unsafe-eval|unsafe-inline[^;]*script/);
    const page = await browser.newPage();
    const frameErrors:string[]=[];page.on('pageerror',error=>frameErrors.push(error.message));
    await page.addInitScript('globalThis.__name=(target)=>target;');
    await page.goto(origin);
    await page.evaluate(async path => {
      localStorage.setItem('scene-private-marker','intact');
      const frame=document.createElement('iframe'); frame.title='scene'; frame.sandbox.add('allow-scripts'); frame.src=path;
      (window as any).sceneEvents=[];
      const channel=new MessageChannel();
      channel.port1.onmessage=event=>{ (window as any).sceneEvents.push(event.data); if(event.data.type==='ready') channel.port1.postMessage({type:'render',token:18,html:'<style>.test{background:url(/probe?css)}</style><button data-scene-event="select" data-scene-value="C1" onclick="fetch(\'/probe?handler\')">Select source</button><button data-scene-source="C1">Read source</button><img src="/probe?image"><script>parent.localStorage.clear()</script>',media:{}}); };
      frame.onload=()=>frame.contentWindow!.postMessage({type:'connect',token:18},'*',[channel.port2]);
      document.body.append(frame);
    },RESEARCH_SCENE_FRAME_PATH);
    const frame = page.frameLocator('iframe[title="scene"]');
    await frame.getByRole('button',{name:'Select source'}).click();
    await frame.getByRole('button',{name:'Read source'}).click();
    await page.waitForFunction(() => (window as any).sceneEvents.some((item:any)=>item.type==='source' && item.id==='C1'));
    const events = await page.evaluate(()=>(window as any).sceneEvents);
    assert.ok(events.some((item:any)=>item.type==='event' && item.token===18 && item.event.id==='select' && item.event.value==='C1'));
    assert.ok(events.some((item:any)=>item.type==='source' && item.id==='C1'));
    assert.equal(events.filter((item:any)=>item.type==='event').length,1,'a pointer release plus its compatibility click emits exactly once');
    assert.equal(events.filter((item:any)=>item.type==='source').length,1,'source inspections are not duplicated');
    await frame.getByRole('button',{name:'Select source'}).focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>(window as any).sceneEvents.filter((item:any)=>item.type==='event').length===2);
    await frame.getByRole('button',{name:'Select source'}).evaluate(button=>{
      button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:99}));
      button.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,button:0,pointerId:99}));
      button.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,pointerId:99}));
    });
    assert.equal(await page.evaluate(()=>(window as any).sceneEvents.filter((item:any)=>item.type==='event').length),2,'cancelled drags cannot activate an action');
    assert.equal(await page.evaluate(()=>localStorage.getItem('scene-private-marker')),'intact');
    assert.deepEqual(requests,[],'rendered CSS/images/handlers cannot send network requests');
    assert.equal(await frame.locator('body').evaluate(()=>self.origin),'null');
    await page.evaluate(()=>{
      const frame=document.querySelector('iframe')!;
      const channel=new MessageChannel();
      channel.port1.onmessage=event=>{
        (window as any).sceneEvents.push(event.data);
        if(event.data.type==='ready')channel.port1.postMessage({type:'render',token:19,generation:7,embedded:true,html:'<article class="ge-answer"><h1>Qualified checklist</h1><div class="ge-checklist"><label><input type="checkbox" data-scene-event="done">A real local task</label></div></article>',media:{}});
      };
      frame.contentWindow!.postMessage({type:'connect',token:19},'*',[channel.port2]);
    });
    const checkbox=frame.getByRole('checkbox',{name:'A real local task'});
    await checkbox.check();await page.waitForFunction(()=>(window as any).sceneEvents.some((e:any)=>e.token===19&&e.type==='event'&&e.event.value==='1'));
    await checkbox.uncheck();await page.waitForFunction(()=>(window as any).sceneEvents.some((e:any)=>e.token===19&&e.type==='event'&&e.event.value==='0'));
    await page.waitForFunction(()=>(window as any).sceneEvents.some((e:any)=>e.token===19&&e.type==='layout'));
    const layouts=await page.evaluate(()=>(window as any).sceneEvents.filter((e:any)=>e.type==='layout'));
    assert.ok(layouts.every((e:any)=>e.generation===7&&e.height>=40&&e.height<=2400));
    await page.waitForTimeout(150);
    const stable=await page.evaluate(()=>(window as any).sceneEvents.filter((e:any)=>e.type==='layout').length);
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(()=>(window as any).sceneEvents.filter((e:any)=>e.type==='layout').length),stable,'intrinsic-height layout reporting becomes idle; no timer/resize/model loop');
    assert.deepEqual(requests,[]);
    const relief='data:image/jpeg;base64,'+fs.readFileSync('public/assets/world-map/natural-earth-relief.jpg').toString('base64');
    await page.evaluate(asset=>{
      const frame=document.querySelector('iframe')!,channel=new MessageChannel();
      channel.port1.onmessage=event=>{if(event.data.type==='ready')channel.port1.postMessage({type:'render',token:20,generation:8,embedded:true,html:'<svg viewBox="0 0 720 360"><g data-scene-world-relief="true"></g><g data-scene-world-land="true"></g></svg>',assets:{worldReliefDataUrl:asset,worldLandPaths:['M0 0L720 0L720 360L0 360Z']},media:{}});};
      frame.contentWindow!.postMessage({type:'connect',token:20},'*',[channel.port2]);
    },relief);
    const raster=frame.locator('image[data-host-world-relief]');
    try{await expectRaster(raster);}catch(error){console.log({frameErrors,markup:await frame.locator('body').innerHTML()});throw error;}
    assert.deepEqual(await raster.evaluate(async element=>{const decoded=new Image();decoded.src=element.getAttribute('href')!;await decoded.decode();return [decoded.naturalWidth,decoded.naturalHeight];}),[2048,1024]);
    assert.deepEqual(requests,[],'A packaged data JPEG does not give the opaque display network access');
    for(const [index,bad] of ['https://example.test/relief.jpg','file:///private/secret.jpg','data:image/jpeg;base64,'+'x'.repeat(360001)].entries()){
      await page.evaluate(({asset,index})=>{const frame=document.querySelector('iframe')!,channel=new MessageChannel();channel.port1.onmessage=event=>{if(event.data.type==='ready')channel.port1.postMessage({type:'render',token:21,generation:9,html:'<svg><g id="invalid-relief-'+index+'" data-scene-world-relief="true"></g></svg>',assets:{worldReliefDataUrl:asset}});};frame.contentWindow!.postMessage({type:'connect',token:21},'*',[channel.port2]);},{asset:bad,index});
      await frame.locator('#invalid-relief-'+index).waitFor({state:'attached',timeout:5000});assert.equal(await frame.locator('image').count(),0);
    }
    await page.evaluate(()=>{
      const iframe=document.querySelector('iframe')!,channel=new MessageChannel();
      (window as any).mediaTestPort=channel.port1;
      channel.port1.onmessage=event=>{if(event.data.type==='ready')channel.port1.postMessage({type:'render',token:22,generation:10,html:'<figure id="photo" style="display:grid"><img data-scene-media="C1"><figcaption>Photo accompanies source</figcaption></figure><figure id="author-hidden" hidden><img data-scene-media="C1"><figcaption>Author-hidden photo</figcaption></figure><div id="protected"><img data-scene-media="C2"><small>Source availability <button data-scene-source="C2">Inspect retained source</button></small></div><div id="prose"><img data-scene-media="C3">Important explanation</div>',media:{}});};
      iframe.contentWindow!.postMessage({type:'connect',token:22},'*',[channel.port2]);
    });
    await frame.locator('#photo').waitFor({state:'attached'});
    assert.equal(await frame.locator('#photo').evaluate(node=>(node as HTMLElement).hidden),true,'A missing photo and its caption collapse together');
    assert.equal(await frame.locator('#protected').evaluate(node=>(node as HTMLElement).hidden),false,'Missing imagery cannot hide a source action');
    assert.equal(await frame.locator('#prose').evaluate(node=>(node as HTMLElement).hidden),false,'Unwrapped explanatory text is preserved');
    await page.evaluate(()=>{(window as any).mediaTestPort.postMessage({type:'media',token:22,media:{C1:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2QAAAAASUVORK5CYII='}});});
    await frame.locator('#photo').waitFor({state:'visible'});
    assert.equal(await frame.locator('#photo').evaluate(node=>(node as HTMLElement).style.display),'grid','Source-media arrival restores authored display');
    assert.equal(await frame.locator('#author-hidden').evaluate(node=>(node as HTMLElement).hidden),true,'Host media cannot override authored hidden state');
    assert.deepEqual(requests,[],'Media wrapper handling adds no network authority');
  } finally { await browser?.close(); await new Promise<void>(resolve=>server.close(()=>resolve())); }
});

async function expectRaster(raster:import('playwright').Locator){await raster.waitFor({state:'attached',timeout:5000});assert.equal(await raster.count(),1);}
