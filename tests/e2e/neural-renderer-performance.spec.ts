import { expect, test } from '@playwright/test';

for(const nodes of [16,1200])test(`sidebar reuses ${nodes}-node WebGL buffers without losing camera or pointer alignment`,async({page})=>{
 await page.addInitScript(()=>{(window as any).sidebarDraws=0;for(const prototype of [WebGLRenderingContext.prototype,WebGL2RenderingContext.prototype])for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']){const original=(prototype as any)[name];if(typeof original!=='function')continue;(prototype as any)[name]=function(...args:unknown[]){(window as any).sidebarDraws++;return Reflect.apply(original,this,args);};}});
 await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes='+nodes+'&captions=1');
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:engine-stop').length),{timeout:25000}).toBeGreaterThan(0);
 await page.waitForTimeout(1400);
 const before=await page.evaluate(()=>{
  const canvas=document.querySelector('canvas')!;
  (window as any).sidebarCanvas=canvas;
  return {width:canvas.width,height:canvas.height,pose:(window as any).neuralFixtureEngine.current.cameraPosition(),nodes:(window as any).neuralFixtureNodes.map((n:any)=>[n.x,n.y,n.z])};
 });
 for(let cycle=0;cycle<4;cycle++){
  await page.getByRole('button',{name:'Toggle fixture sidebar',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>{const sizes=(window as any).neuralFixtureSizeCommits;return sizes.at(-1).width===Math.round(document.querySelector('[data-neural-stage]')!.getBoundingClientRect().width);})).toBe(true);
  const after=await page.evaluate(()=>{const canvas=document.querySelector('canvas')!;return {same:canvas===(window as any).sidebarCanvas,width:canvas.width,height:canvas.height,pose:(window as any).neuralFixtureEngine.current.cameraPosition(),nodes:(window as any).neuralFixtureNodes.map((n:any)=>[n.x,n.y,n.z])};});
  expect(after).toEqual({same:true,...before});
 }
 await page.mouse.move(4,4);await page.waitForTimeout(1400);
 const restedDraws=await page.evaluate(()=>(window as any).sidebarDraws);await page.waitForTimeout(650);
 expect(await page.evaluate(()=>(window as any).sidebarDraws),'Width changes settle back to idle after rendering.').toBe(restedDraws);
 // Center a real retained node using the actual engine, then click its actual
 // canvas projection. A wide cropped buffer must not offset ray-casting.
 await page.evaluate(()=>{const n=(window as any).neuralFixtureNodes[0];(window as any).neuralFixtureEngine.current.cameraPosition({x:n.x,y:n.y,z:n.z+300},{x:n.x,y:n.y,z:n.z},0);});
 await expect.poll(()=>page.evaluate(()=>{const point=(window as any).neuralFixtureProject(0),rect=document.querySelector('canvas')!.getBoundingClientRect();return Math.hypot(point.x-rect.width/2,point.y-rect.height/2);})).toBeLessThan(1);
 await page.waitForTimeout(1000); // First pointer input must work after idle pause.
 const target=await page.evaluate(()=>(window as any).neuralFixtureProject(0));
 await page.locator('canvas').click({position:target});
 await expect(page.getByTestId('selection')).toHaveText('n0');
 await expect(page.getByRole('button',{name:'Inspect '+(await page.evaluate(()=>(window as any).neuralFixtureNodes[0].name)),exact:true})).toBeVisible();
});

for(const nodes of [100,1200,5000])test(`native visibility pauses ${nodes}-node drawing without a document visibility change`,async({page})=>{
 await page.addInitScript(()=>{let listener:((visible:boolean)=>void)|undefined;(window as any).nativeDraws=0;(window as any).desktopVisibility={current:async()=>true,subscribe:(next:(visible:boolean)=>void)=>{listener=next;return()=>{listener=undefined;};}};(window as any).setNativeVisible=(value:boolean)=>listener?.(value);for(const prototype of [WebGLRenderingContext.prototype,WebGL2RenderingContext.prototype])for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']){const original=(prototype as any)[name];if(typeof original!=='function')continue;(prototype as any)[name]=function(...args:unknown[]){(window as any).nativeDraws++;return Reflect.apply(original,this,args);};}});
 await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes='+nodes);await expect.poll(()=>page.evaluate(()=>(window as any).nativeDraws)).toBeGreaterThan(0);
 const before=await page.evaluate(()=>{(window as any).nativeScene=(window as any).neuralFixtureEngine.current.scene();return document.hidden;});expect(before).toBe(false);
 await page.evaluate(()=>(window as any).setNativeVisible(false));await page.waitForTimeout(100);const paused=await page.evaluate(()=>(window as any).nativeDraws);await page.waitForTimeout(400);expect(await page.evaluate(()=>(window as any).nativeDraws)).toBe(paused);
 await page.evaluate(()=>(window as any).setNativeVisible(true));await expect.poll(()=>page.evaluate(()=>(window as any).nativeDraws)).toBeGreaterThan(paused);expect(await page.evaluate(()=>(window as any).nativeScene===(window as any).neuralFixtureEngine.current.scene())).toBe(true);expect(await page.evaluate(()=>(window as any).neuralFixtureNodes.length)).toBe(nodes);
});

for (const nodes of [100, 1200, 5000]) test(`covering AI workspace pauses ${nodes}-node drawing and preserves the same scene`, async ({page}) => {
  await page.addInitScript(() => {
    (window as any).coveredDraws=0;
    for(const prototype of [WebGLRenderingContext.prototype,WebGL2RenderingContext.prototype])for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']){
      const original=(prototype as any)[name];if(typeof original!=='function')continue;(prototype as any)[name]=function(...args:unknown[]){(window as any).coveredDraws++;return Reflect.apply(original,this,args);};
    }
  });
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes='+nodes);
  await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length)).toBeGreaterThan(0);
  await page.evaluate(()=>{(window as any).coverScene=(window as any).neuralFixtureEngine.current.scene();});
  await page.getByRole('button',{name:'Toggle covering AI workspace',exact:true}).click();
  await page.waitForTimeout(100);
  const paused=await page.evaluate(()=>(window as any).coveredDraws);
  await page.waitForTimeout(500);
  expect(await page.evaluate(()=>(window as any).coveredDraws)).toBe(paused);
  await page.getByRole('button',{name:'Toggle covering AI workspace',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).coveredDraws)).toBeGreaterThan(paused);
  expect(await page.evaluate(()=>(window as any).coverScene===(window as any).neuralFixtureEngine.current.scene())).toBe(true);
  expect(await page.evaluate(()=>(window as any).neuralFixtureNodes.length)).toBe(nodes);
});

test('matched compiled before/after viewport motion reduces React/WebGL resize pressure',async({page})=>{
 const commits:Record<string,number>={};
 for(const version of ['baseline','current']){
  await page.goto(`${version==='baseline'?'/baseline':''}/tests/e2e/fixtures/neural-renderer.html?nodes=1200`);
  await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length)).toBeGreaterThan(0);
  const before=await page.evaluate(()=>(window as any).neuralFixtureSizeCommits.length);
  await page.getByRole('button',{name:'Toggle fixture sidebar'}).click();await page.waitForTimeout(550);
  commits[version]=(await page.evaluate(()=>(window as any).neuralFixtureSizeCommits.length))-before;
 }
 console.log('Matched 1200-node compiled fixture geometry commits:',JSON.stringify(commits));
 expect(commits.current).toBeLessThanOrEqual(3);
 // Before publication HEAD is the unoptimized baseline. After publication it
 // contains the fix too: retain a regression test without inventing savings.
 if(commits.baseline>5)expect(commits.current).toBeLessThan(commits.baseline);
 else expect(commits.baseline).toBeLessThanOrEqual(3);
});

test('Neural sidebar motion keeps the same scene and bounds buffer resize commits', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=1200');
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('memory:first-rendered-frame').length)).toBeGreaterThan(0);
  const before = await page.evaluate(() => {
    (window as any).preservedNeuralScene = (window as any).neuralFixtureEngine.current.scene();
    return (window as any).neuralFixtureSizeCommits.length;
  });
  await page.getByRole('button', { name: 'Toggle fixture sidebar' }).click();
  await expect.poll(() => page.evaluate(() => {
    const values = (window as any).neuralFixtureSizeCommits;
    const host = document.querySelector('[data-testid="fixture-neural-viewport"]')!;
    return values.at(-1).width === Math.round(host.getBoundingClientRect().width);
  })).toBe(true);
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => ({ count: (window as any).neuralFixtureSizeCommits.length,
    sameScene: (window as any).preservedNeuralScene === (window as any).neuralFixtureEngine.current.scene(),
    records: (window as any).neuralFixtureNodes.length,
    canvas: (rect => ({ width: rect.width, center: rect.left + rect.width / 2 }))(document.querySelector('canvas')!.getBoundingClientRect()),
    host: (rect => ({ width: rect.width, center: rect.left + rect.width / 2 }))(document.querySelector('[data-testid="fixture-neural-viewport"]')!.getBoundingClientRect()) }));
  expect(after.count - before).toBeLessThanOrEqual(3);
  expect(after.sameScene).toBe(true);
  expect(after.records).toBe(1200);
  // A narrower view reuses the larger drawing buffer, so motion doesn't reallocate it (b7618553).
  // It must still cover the view and stay centered, or the graph and picking would drift.
  expect(after.canvas.width).toBeGreaterThanOrEqual(after.host.width - 1);
  expect(Math.abs(after.canvas.center - after.host.center)).toBeLessThanOrEqual(1);
});

// The token field draws instanced (F-363), so every counter here counts each draw entry point the context has.
test('detailed renderer pauses GPU work while hidden and resumes its unchanged scene', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).forceDraws = 0;
    for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
        const original = (prototype as any)[name];
        if (typeof original !== 'function') continue;
        (prototype as any)[name] = function(...args: unknown[]) { (window as any).forceDraws++; return Reflect.apply(original, this, args); };
      }
    }
  });
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=100&custom=1');
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('memory:first-rendered-frame').length)).toBeGreaterThan(0);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(100);
  const hidden = await page.evaluate(() => (window as any).forceDraws);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as any).forceDraws)).toBe(hidden);
  await page.evaluate(() => { delete (document as any).hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => page.evaluate(() => (window as any).forceDraws)).toBeGreaterThan(hidden);
  expect(await page.evaluate(() => (window as any).neuralFixtureNodes.length)).toBe(100);
  const position = await page.evaluate(() => (window as any).neuralFixtureEngine.current.cameraPosition().z);
  await page.getByRole('button', { name: 'Zoom In', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).neuralFixtureEngine.current.cameraPosition().z)).toBeCloseTo(position * .5, 1);
});
for(const nodes of [100,1200]) test(`bounded Neural renderer paints and controls work with ${nodes} nodes`,async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`/tests/e2e/fixtures/neural-renderer.html?nodes=${nodes}`);
  await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:20000}).toBeGreaterThan(0);
  const elapsed=await page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame')[0].startTime-performance.getEntriesByName('memory:renderer-init')[0].startTime);
  console.log(`${nodes}-node fixture renderer init → first frame: ${Math.round(elapsed)} ms (not DB load or 100k qualification)`);
  await page.getByRole('button',{name:'Lock Neural Map navigation'}).click();
  await expect(page.getByRole('button',{name:'Unlock Neural Map navigation'})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Unlock Neural Map navigation'}).click();
  await page.screenshot({path:info.outputPath(`neural-${nodes}-visible-frame.png`)});
  expect(errors).toEqual([]);
});


test('comparison captions preserve intermediate neurons and every recorded link',async({page})=>{
 await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=100&captions=1');
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:25000}).toBe(1);
 await expect(page.locator('[data-story-node]')).toHaveCount(2);
 await expect.poll(()=>page.evaluate(()=>{const counts={nodes:0,links:0};(window as any).neuralFixtureEngine.current.scene().traverse((item:any)=>{if(item.visible&&item.__graphObjType==='node')counts.nodes++;if(item.visible&&item.__graphObjType==='link')counts.links++;});return counts;})).toEqual({nodes:100,links:99});
});

test('settled sidebar motion preserves camera, layout and undistorted canvas scale in every sampled frame',async({page})=>{
 await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=1200');
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:engine-stop').length),{timeout:20000}).toBeGreaterThan(0);
 const capture=()=>page.evaluate(()=>{
   const engine=(window as any).neuralFixtureEngine.current,target=engine.controls().target,p=engine.cameraPosition();
   return {camera:{x:p.x,y:p.y,z:p.z},target:{x:target.x,y:target.y,z:target.z},nodes:(window as any).neuralFixtureNodes.map((node:any)=>({id:node.id,x:node.x,y:node.y,z:node.z}))};
 });
 const before=await capture();
 for(let cycle=0;cycle<2;cycle++){
  await page.evaluate(()=>{
   (window as any).sidebarScaleSamples=[];
   const start=performance.now();
   const sample=()=>{const canvas=document.querySelector('canvas')!,rect=canvas.getBoundingClientRect(),host=document.querySelector('[data-neural-stage]')!.getBoundingClientRect();(window as any).sidebarScaleSamples.push({sx:rect.width/canvas.width,sy:rect.height/canvas.height,centerY:rect.y+rect.height/2-host.y-host.height/2});if(performance.now()-start<650)requestAnimationFrame(sample);};
   requestAnimationFrame(sample);
  });
  await page.getByRole('button',{name:'Toggle fixture sidebar'}).click();await page.waitForTimeout(750);
  const samples=await page.evaluate(()=>(window as any).sidebarScaleSamples as {sx:number;sy:number;centerY:number}[]);
  expect(samples.length).toBeGreaterThan(8);
  expect(Math.max(...samples.map(sample=>Math.abs(sample.sx/sample.sy-1))),'The drawing must never stretch during CSS width motion').toBeLessThan(.003);
  expect(Math.max(...samples.map(sample=>Math.abs(sample.centerY))),'Canvas and pointer coordinates stay centered in the actual stage').toBeLessThan(1);
  expect(await capture()).toEqual(before);
 }
});
