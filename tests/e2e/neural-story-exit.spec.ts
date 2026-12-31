import {test,expect} from '@playwright/test';

for(const count of [1200,5000])test(`${count} settled nodes survive Story exit before Analysis close`,async({page},info)=>{
 test.setTimeout(120000);
 const errors:string[]=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('console',message=>{if(message.type()==='error'&&!message.text().includes('404'))errors.push(message.text());});
 await page.addInitScript(()=>{
  (window as any).neuralExitDraws=0;
  for(const prototype of [WebGLRenderingContext.prototype,WebGL2RenderingContext.prototype])for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']){
   const original=(prototype as any)[name];if(typeof original!=='function')continue;
   (prototype as any)[name]=function(...args:unknown[]){(window as any).neuralExitDraws++;return Reflect.apply(original,this,args);};
  }
 });
 await page.goto(`/tests/e2e/fixtures/neural-renderer.html?nodes=${count}&story=2&members=17`);
 await expect.poll(()=>page.evaluate(mark=>performance.getEntriesByName(mark).length,count>2000?'memory:first-rendered-frame':'memory:engine-stop'),{timeout:30000}).toBeGreaterThan(0);
 await page.mouse.move(4,4);
 await page.waitForTimeout(1000);
 const positions=()=>page.evaluate(()=>(window as any).neuralFixtureNodes.map((n:any)=>[n.x,n.y,n.z]));
 const originalPositions=await positions();
 await page.evaluate(()=>{(window as any).exitCanvas=document.querySelector('canvas');});
 const draws=()=>page.evaluate(()=>(window as any).neuralExitDraws as number);
 for(let cycle=0;cycle<6;cycle++){
  await page.evaluate(()=>(window as any).neuralFixtureTransition(true,false));
  await expect(page.locator('[data-story-node]')).toHaveCount(17);
  await expect(page.locator('[data-story-node]').first()).toBeVisible();
  await page.evaluate(()=>(window as any).neuralFixtureTransition(true,true));
  await page.evaluate(()=>(window as any).neuralFixtureTransition(false,true));
  await expect(page.locator('[data-story-node]')).toHaveCount(0);
  await page.waitForTimeout(100);
  const covered=await draws();await page.waitForTimeout(180);
  expect(await draws(),'Analysis covering the graph suspends drawing.').toBe(covered);
  await page.evaluate(()=>(window as any).neuralFixtureTransition(false,false));
  await page.setViewportSize({width:1400+cycle*10,height:900});
  await expect.poll(()=>page.evaluate(()=>(window as any).neuralFixtureEngine.current?.scene()?.children.length||0)).toBeGreaterThan(0);
  await expect(page.getByRole('button',{name:'Retry Neural Map renderer'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.querySelector('canvas')===(window as any).exitCanvas),'Story transitions retain the original renderer.').toBe(true);
  expect(await positions(),'Story must restore the settled overview, including later Analysis/resize updates.').toEqual(originalPositions);
  const before=await draws();
  const previousX=await page.evaluate(()=>{const engine=(window as any).neuralFixtureEngine.current,p=engine.cameraPosition();engine.cameraPosition({x:p.x+25,y:p.y,z:p.z},{x:0,y:0,z:0},0);return p.x;});
  // Orbit damping can continue adjusting a manually moved camera. Verify a
  // real pose change and paint, rather than demand an undamped exact value.
  await expect.poll(()=>page.evaluate(()=>(window as any).neuralFixtureEngine.current.cameraPosition().x)).not.toBe(previousX);
  await expect.poll(draws).toBeGreaterThan(before);
  const canvas=page.locator('canvas'),box=(await canvas.boundingBox())!;
  const beforeDrag=await page.evaluate(()=>(window as any).neuralFixtureEngine.current.cameraPosition());
  await page.mouse.move(box.x+box.width*.15,box.y+box.height*.15);await page.mouse.down();
  await page.mouse.move(box.x+box.width*.25,box.y+box.height*.25,{steps:6});await page.mouse.up();
  await expect.poll(()=>page.evaluate(()=>(window as any).neuralFixtureEngine.current.cameraPosition())).not.toEqual(beforeDrag);
  await page.mouse.move(4,4);
  // OrbitControls damps a real drag over several seconds. Await its actual
  // idle interval rather than confusing that finite motion with a draw leak.
  await expect.poll(async()=>{const idle=await draws();await page.waitForTimeout(350);return await draws()===idle;},
   {timeout:8000,message:'Restored maps return to idle after interaction.'}).toBe(true);
  expect(errors).toEqual([]);
 }
 await page.screenshot({path:info.outputPath(`story-analysis-exit-${count}.png`)});
});
