import {test,expect} from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';

test('a settled dense construct sleeps through idle hover but still draws during camera movement',async({page},info)=>{
 test.setTimeout(90000);await page.setViewportSize({width:1500,height:1000});
 // Count real GPU submissions, not UI status text or a synthetic FPS indicator.
 await page.addInitScript(()=>{
  (window as any).__nodeDraws=0;
  for(const type of [WebGLRenderingContext,WebGL2RenderingContext])for(const name of ['drawArrays','drawElements'] as const){
   const original=type.prototype[name];(type.prototype as any)[name]=function(...args:any[]){(window as any).__nodeDraws++;return Reflect.apply(original,this,args);};
  }
 });
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();await build.getByRole('button',{name:/F-22 outline/}).click();
 await expect(page.getByTestId('node-count')).toHaveText('97,400 nodes',{timeout:30000});await build.getByRole('button',{name:'Collapse Build'}).click();
 const canvas=page.locator('[data-neural-stage] canvas').first(),box=(await canvas.boundingBox())!;
 await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5);
 await expect.poll(async()=>{const start=await page.evaluate(()=>(window as any).__nodeDraws);await page.waitForTimeout(1100);return (await page.evaluate(()=>(window as any).__nodeDraws))-start;},{timeout:20000,message:'wait for geometry/shading and the renderer to settle before testing idle hover'}).toBe(0);
 const before=await page.evaluate(()=>(window as any).__nodeDraws);
 for(let i=0;i<15;i++)await page.mouse.move(box.x+box.width*(.4+.01*i),box.y+box.height*.45);
 await page.waitForTimeout(700);const hovered=await page.evaluate(()=>(window as any).__nodeDraws);
 expect(hovered-before,'idle hover must not restart the settled GPU loop').toBeLessThanOrEqual(2);
 await page.mouse.down();await page.mouse.move(box.x+box.width*.7,box.y+box.height*.52,{steps:10});await page.mouse.up();
 await expect.poll(()=>page.evaluate(()=>(window as any).__nodeDraws),{timeout:5000}).toBeGreaterThan(hovered+2);
 await page.screenshot({path:info.outputPath('dense-construct-after-drag-synthetic.png')});
});
