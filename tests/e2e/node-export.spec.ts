import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import { openBuild } from './helpers/neuralMapBar';
// Build's Export menu writes the construct as solids: a watertight binary STL (Manifold, in the browser) whose
// triangle count matches its size, a 3MF package, a CadQuery STEP script and an editable OpenSCAD file, without any model run.
test('a built construct exports to STL, 3MF, a STEP script and OpenSCAD',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:950});let modelCalls=0;
 await page.route('**/api/connectors/research/node-scene',route=>{modelCalls++;return route.abort();});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine');
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();await build.getByRole('button',{name:/Rubber duck/}).click();
 await expect(engine.getByTestId('node-count')).toContainText('nodes',{timeout:30000});
 const menu=build.getByLabel('Export for 3D printing or CAD');await expect(menu).toBeVisible();
 const [stl]=await Promise.all([page.waitForEvent('download'),menu.selectOption('stl')]);
 expect(stl.suggestedFilename()).toMatch(/\.stl$/);const bytes=await readFile(await stl.path());
 const triangles=bytes.readUInt32LE(80);expect(triangles).toBeGreaterThan(1000);expect(bytes.length).toBe(84+triangles*50);
 await expect(build.getByText(/Exported one watertight solid, [\d.,]+ (mm|cm)³/)).toBeVisible();
 const [threeMf]=await Promise.all([page.waitForEvent('download'),menu.selectOption('3mf')]);
 expect(threeMf.suggestedFilename()).toMatch(/\.3mf$/);expect((await readFile(await threeMf.path())).subarray(0,2).toString()).toBe('PK');
 const [step]=await Promise.all([page.waitForEvent('download'),menu.selectOption('step')]);
 expect(step.suggestedFilename()).toMatch(/\.py$/);const script=await readFile(await step.path(),'utf8');expect(script).toContain('import cadquery as cq');expect(script).toContain('.step');
 const [scad]=await Promise.all([page.waitForEvent('download'),menu.selectOption('scad')]);
 const text=await readFile(await scad.path(),'utf8');expect(text).toContain('Units: millimetres');expect(text).toMatch(/union\(\)/);expect(text).toMatch(/sphere\(1\)/);
 expect(modelCalls).toBe(0);
});

test('a busy print worker leaves map controls responsive and Stop prevents a stale download',async({page})=>{
 test.setTimeout(90000);let downloads=0;
 page.on('download',()=>downloads++);
 // Delay the real worker in its own thread. This deliberately unyielding operation would freeze the page
 // if the exporter accidentally returned to the render thread; Stop must terminate it before file delivery.
 await page.route('**/printExport.worker.ts**',async route=>{
  const response=await route.fetch();await route.fulfill({response,body:await response.text()+`\nconst actualPrint=self.onmessage;self.onmessage=event=>{self.postMessage({progress:'Synthetic busy print worker'});const end=performance.now()+3000;while(performance.now()<end){};return actualPrint.call(self,event);};`});
 });
 await page.goto('/dashboard/neural-map');const studio=page.getByRole('region',{name:'Build',exact:true});
 await expect(studio.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
 await studio.getByRole('button',{name:/Examples & saved constructs/}).click();await studio.getByRole('button',{name:/Rubber duck/}).click();
 await expect(page.getByTestId('node-count')).toContainText('nodes',{timeout:30000});
 await studio.getByLabel('Export for 3D printing or CAD').selectOption('stl');
 await expect(studio.getByRole('status').filter({hasText:'Synthetic busy print worker'}).first()).toBeVisible();
 await page.getByRole('button',{name:'Zoom In',exact:true}).click({timeout:1000});
 const frames=await page.evaluate(()=>new Promise<number>(resolve=>{let frames=0;const start=performance.now();const step=()=>{frames++;if(performance.now()-start>250)resolve(frames);else requestAnimationFrame(step);};requestAnimationFrame(step);}));
 expect(frames,'the page keeps drawing while the worker is busy').toBeGreaterThan(2);
 await studio.getByRole('button',{name:'Stop',exact:true}).click();
 await expect(studio.getByText('Export stopped. No file was written.',{exact:true})).toBeVisible();
 await page.waitForTimeout(3200);expect(downloads).toBe(0);
});
