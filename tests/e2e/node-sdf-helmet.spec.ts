import {test,expect} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import {SDF_HELMET_SPEC} from './fixtures/sdfHelmetSpec';
import { openBuild } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

// Build with a stand-in model (no model run): its reply is an sdf-only helmet with painted, worn, rubber and gold
// finishes. The real Build route checks the reply, the scene worker samples it and the map draws it. Shaders must
// compile (no WebGL errors). SDF_DEMO_SHOTS=<dir> also saves front, close and turned stand-in browser captures.
test('an sdf construct with smart finishes builds and draws through Build',async({page})=>{
 test.setTimeout(240000);await page.setViewportSize({width:1500,height:980});
 const errors:string[]=[];page.on('console',message=>{if(message.type()==='error'&&/WebGL|Shader|VALIDATE_STATUS|GL_INVALID/.test(message.text()))errors.push(message.text());});
 const text=JSON.stringify(SDF_HELMET_SPEC);let calls=0;
 const app=express();app.use(express.json({limit:'2mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>true,release:()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),
  engine:()=>({id:'codex',run:async(input:any)=>{calls++;input.onText(text);return text;}} as any)});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/dashboard/neural-map');
  const build=page.getByRole('region',{name:'Build',exact:true}),prompt=build.getByLabel('What should the nodes build?');
  await expect(prompt).toBeVisible({timeout:30000});await openBuild(page);
  await prompt.fill('An EVA helmet with bevelled panels, screws, a corrugated hose and a gold visor');await prompt.press('Enter');
  await build.getByRole('button',{name:'Build scene'}).click();
  const engine=page.getByTestId('node-engine');
  await expect(engine.getByTestId('node-count')).toContainText(/nodes/,{timeout:180000});
  expect(calls).toBe(1);
  const canvas=page.locator('[data-neural-stage] canvas');await expect(canvas).toHaveCount(1);
  // Let the occlusion bake (which drives grime) land before capturing.
  await page.waitForTimeout(6000);
  const shots=process.env.SDF_DEMO_SHOTS;
  if(shots){
   mkdirSync(shots,{recursive:true});
   const box=(await canvas.boundingBox())!,centre={x:box.x+box.width/2,y:box.y+box.height/2};
   await page.mouse.move(centre.x,centre.y);for(let step=0;step<2;step++){await page.mouse.wheel(0,-240);await page.waitForTimeout(150);}
   await page.waitForTimeout(2000);await page.screenshot({path:path.join(shots,'helmet-front.png')});
   // Turned: drag the camera round toward the helmet's side (a 260 px drag turned it about 180°) and a little above.
   await page.mouse.move(centre.x,centre.y);await page.mouse.down();await page.mouse.move(centre.x-70,centre.y+25,{steps:12});await page.mouse.up();
   await page.waitForTimeout(2500);await page.screenshot({path:path.join(shots,'helmet-turned.png')});
   // Close: zoom in toward the side module and hose.
   await page.mouse.move(centre.x+40,centre.y);for(let step=0;step<6;step++){await page.mouse.wheel(0,-240);await page.waitForTimeout(150);}
   await page.waitForTimeout(2500);await page.screenshot({path:path.join(shots,'helmet-close.png')});
  }
  expect(errors,errors.join('\n')).toEqual([]);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
