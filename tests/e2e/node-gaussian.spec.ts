import {test,expect} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';
// Gaussian splats: the example tree's canopy is drawn by the sorted translucent pass (material "soft"),
// its bark by the ordinary Smooth pass, with no shader errors; turning the view re-sorts and keeps drawing.
test('Gaussian splat canopy draws in its own sorted pass',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:950});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error'&&/shader|WebGL|GLSL/i.test(message.text()))errors.push(message.text());});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine');
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();await build.getByRole('button',{name:/Gaussian splats/}).click();
 await expect(engine.getByTestId('node-count')).toContainText('13,380 nodes',{timeout:30000});
 const splats=await page.waitForFunction(()=>Number(document.querySelector<HTMLCanvasElement>('canvas[data-gaussian-splats]')?.dataset.gaussianSplats||0),undefined,{timeout:30000});
 // 9,900 canopy splats, less the few buried where clumps pierce the branches (hidden in the as-built view).
 const drawnSplats=Number(await splats.jsonValue());expect(drawnSplats).toBeGreaterThan(9800);expect(drawnSplats).toBeLessThanOrEqual(9900);
 await build.getByRole('button',{name:'Collapse Build'}).click();
 await expect(build.locator('.node-build-island')).toBeVisible();
 await page.getByRole('button',{name:'Fit map',exact:true}).click();
 const canopy = async () => {
   const shot = await page.screenshot({clip:{x:550,y:245,width:620,height:555}});
   return page.evaluate(async bytes => {
     const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
     const context = new OffscreenCanvas(bitmap.width,bitmap.height).getContext('2d')!;
     context.drawImage(bitmap,0,0);
     const {data,width,height} = context.getImageData(0,0,bitmap.width,bitmap.height);
     let pixels = 0, left = width, right = 0, top = height, bottom = 0;
     for (let i = 0; i < data.length; i += 4) {
       if (data[i+1] <= 70 || data[i+1] <= data[i]*1.15 || data[i+1] <= data[i+2]*1.3) continue;
       const x = (i/4)%width, y = Math.floor(i/4/width);
       pixels++; left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
     }
     return {pixels, fill: pixels ? pixels / ((right-left+1)*(bottom-top+1)) : 0};
   }, [...shot]);
 };
 // Fit can settle at slightly different scales as the panel collapses. Check that the
 // canopy covers a substantial area and fills its bounds, rather than requiring one zoom.
 await expect.poll(async () => (await canopy()).pixels).toBeGreaterThan(18000);
 const before = await canopy();
 expect(before.pixels,'the canopy draws').toBeGreaterThan(18000);
 expect(before.fill,'the canopy is filled in').toBeGreaterThan(.55);
 await page.screenshot({path:test.info().outputPath('gaussian-tree.png')});
 const box=(await page.locator('canvas[data-gaussian-splats]').boundingBox())!;
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+260,box.y+box.height/2,{steps:12});await page.mouse.up();
 await page.waitForTimeout(800);
 const turned = await canopy();
 expect(turned.pixels,'the canopy still draws after turning').toBeGreaterThan(before.pixels*.5);
 expect(turned.fill,'the turned canopy is filled in').toBeGreaterThan(.5);
 await page.screenshot({path:test.info().outputPath('gaussian-tree-turned.png')});
 expect(errors).toEqual([]);
});


test('scaling and reopening a saved construct preserves the soft pass',async({page})=>{
  test.setTimeout(120000);
  await page.setViewportSize({width:1540,height:960});
  let modelRequests=0;
  await page.route('**/api/connectors/research/node-scene',route=>{modelRequests++;return route.abort();});
  await page.goto('/dashboard/neural-map');
  const build=page.getByRole('region',{name:'Build',exact:true});await openBuild(page);
  await build.getByRole('button',{name:/Examples & saved constructs/}).click();
  await build.getByRole('button',{name:/Gaussian splats/}).click();
  const canvas=page.locator('canvas[data-gaussian-splats]');
  const readCount=async()=>Number(await canvas.getAttribute('data-gaussian-splats'));
  await expect.poll(readCount).toBeGreaterThan(9800);
  const count=await readCount();
  const outliner=build.getByTestId('scene-composer-outliner');
  await outliner.getByRole('button',{name:/Scene parts · 1 construct/}).click();
  const panel=outliner.getByRole('region',{name:'Scene constructs and node editing'});
  await panel.getByRole('button',{name:'Scale +',exact:true}).click();
  await expect(panel).toContainText('scale 1.15');
  // A scale edit rebuilds the same canvas from the composed-scene buffer.
  await expect(page.getByTestId('node-engine')).toContainText('Composed scene (1 constructs)');
  await expect.poll(readCount).toBe(count);
  await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
  await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible();
  await page.reload();
  await expect(outliner.getByRole('button',{name:/Scene parts · 1 construct/})).toBeVisible();
  await expect.poll(readCount).toBe(count);
  expect(modelRequests).toBe(0);
});
