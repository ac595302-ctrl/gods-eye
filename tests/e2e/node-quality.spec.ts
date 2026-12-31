import {test,expect} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';
// Smooth (curved surface discs with soft depth) and Points both draw a solid build; switching
// recompiles the point shader without errors, and the choice is remembered per viewer.
test('Smooth and Points both draw a solid build and the choice is remembered',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:950});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error'&&/shader|WebGL|GLSL/i.test(message.text()))errors.push(message.text());});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine');
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();await build.getByRole('button',{name:/Rubber duck/}).click();
 await expect(engine.getByTestId('node-count')).toContainText('nodes',{timeout:30000});
 await build.getByRole('button',{name:'Collapse Build'}).click();
 // Count lit (yellow) pixels of the duck in a screenshot of the map area.
 const lit=async()=>{const shot=await page.screenshot({clip:{x:300,y:180,width:1160,height:600}});return page.evaluate(async bytes=>{const image=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));const canvas=new OffscreenCanvas(image.width,image.height);const context=canvas.getContext('2d')!;context.drawImage(image,0,0);const data=context.getImageData(0,0,image.width,image.height).data;let count=0;for(let i=0;i<data.length;i+=4)if(data[i]>150&&data[i+1]>110&&data[i+2]<120)count++;return count;},[...shot]);};
 const quality=engine.getByRole('button',{name:/^(Smooth|Points)$/});
 // A cold dev server can take longer than a fixed pause to compile and draw: wait for the duck itself (same threshold).
 await expect(quality).toHaveText('Smooth');await expect.poll(lit,{timeout:20000,message:'Smooth draws the duck'}).toBeGreaterThan(20000);await page.waitForTimeout(500);
 const smooth=await lit();expect(smooth,'Smooth draws the duck').toBeGreaterThan(20000);
 await quality.click();await expect(quality).toHaveText('Points');await page.waitForTimeout(800);
 const points=await lit();expect(points,'Points draws the duck').toBeGreaterThan(3000);
 // Lighting and output color affect this hue mask; its area is not a geometric gap measure.
 expect(Math.abs(points-smooth),'the actual render changes between surface and point shading').toBeGreaterThan(1000);
 await page.reload();await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 // The unsaved example is not restored after a reload; open it again and the remembered choice applies.
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();await build.getByRole('button',{name:/Rubber duck/}).click();
 await expect(engine.getByRole('button',{name:/^(Smooth|Points)$/})).toHaveText('Points',{timeout:30000});
 await engine.getByRole('button',{name:'Points',exact:true}).click();await expect(engine.getByRole('button',{name:/^(Smooth|Points)$/})).toHaveText('Smooth');
 // Crease shading is baked off the main thread in a worker, for every node of this small build.
 await expect(page.locator('canvas[data-occlusion-bake]').first()).toHaveAttribute('data-occlusion-bake',/^worker:(\d+)\/\1$/,{timeout:20000});
 expect(errors).toEqual([]);
});
