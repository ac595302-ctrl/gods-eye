import {test,expect,type Page} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import { openBuild } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

// Observe the view actually submitted to WebGL. Standalone constructs deliberately do not
// write a canonical-record camera preference, so localStorage is not a camera receipt here.
async function observeCamera(page:Page){
 await page.addInitScript(()=>{
  const names=new WeakMap<WebGLUniformLocation,string>(),p=WebGL2RenderingContext.prototype;
  const locate=p.getUniformLocation,write=p.uniformMatrix4fv;
  p.getUniformLocation=function(program,name){const location=locate.call(this,program,name);if(location)names.set(location,name);return location;};
  p.uniformMatrix4fv=function(location,transpose,data,...rest:any[]){
   if(location&&names.get(location)==='modelViewMatrix')(window as any).__buildViewMatrix=Array.from(data as Float32Array);
   return (write as any).call(this,location,transpose,data,...rest);
  } as any;
 });
}
const pose=(page:Page)=>page.evaluate(()=>(window as any).__buildViewMatrix as number[]|undefined);
async function chooseCamera(page:Page){
 // A real navigation control, rather than a test-only camera setter.
 await expect.poll(()=>pose(page)).toBeTruthy();
 const before=await pose(page);
 await page.getByRole('button',{name:'Zoom In',exact:true}).click();
 await expect.poll(async()=>JSON.stringify(await pose(page))).not.toBe(JSON.stringify(before));
 await page.waitForTimeout(1800); // Cover the old initial-fit settling loop and camera-recorder debounce.
 return pose(page);
}
async function sameCamera(page:Page,before:any){
 await page.waitForTimeout(1800);
 expect(await pose(page),'scene work must not fit or move the chosen camera').toEqual(before);
}
// An empty Build has no scene toolbar since Codex 5fcc17b2 (it could clip narrow hosts), so the first construct
// comes from the Examples library, as in neural-scene-composition.
async function firstDuck(page:Page){
 const studio=page.getByRole('region',{name:'Build',exact:true});
 await studio.getByRole('button',{name:/Examples & saved constructs/}).click();
 await studio.getByRole('button',{name:/Rubber duck/}).click();
 await expect(studio.getByTestId('scene-composer-outliner').getByRole('button',{name:/Scene parts · 1 construct/})).toBeVisible({timeout:20000});
 return scenePanel(page);
}
async function scenePanel(page:Page){
 const studio=page.getByRole('region',{name:'Build',exact:true});
 const outliner=studio.getByTestId('scene-composer-outliner');
 const toggle=outliner.getByRole('button',{name:/Scene parts/});
 if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
 return {studio,outliner,panel:outliner.getByRole('region',{name:'Scene constructs and node editing'})};
}

test('composition add, transform, undo and redo keep the camera; a new example can still fit',async({page})=>{
 test.setTimeout(120000);await observeCamera(page);await page.setViewportSize({width:1540,height:1040});
 await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{engines:[],scope:{}}}));
 await page.goto('/dashboard/neural-map');await expect(page.getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
 const {studio,outliner,panel}=await firstDuck(page);
 await expect(page.getByTestId('node-count')).toContainText('nodes');
 const selected=await chooseCamera(page);
 await panel.getByRole('button',{name:'Add Bridge construct',exact:true}).click();
 await expect(outliner.getByRole('button',{name:/Scene parts · 2 constructs/})).toBeVisible();await sameCamera(page,selected);
 await panel.getByRole('button',{name:'X +1',exact:true}).click();await expect(panel).toContainText('offset [4.2, 0, 0]');await sameCamera(page,selected);
 await outliner.getByRole('button',{name:'Undo scene edit'}).click();await expect(panel).toContainText('offset [3.2, 0, 0]');await sameCamera(page,selected);
 await outliner.getByRole('button',{name:'Redo scene edit'}).click();await expect(panel).toContainText('offset [4.2, 0, 0]');await sameCamera(page,selected);
 await page.getByRole('button',{name:'Fit map',exact:true}).click();await expect.poll(async()=>JSON.stringify(await pose(page))).not.toBe(JSON.stringify(selected));
 const fitted=await pose(page);
 await studio.getByRole('button',{name:/Examples & saved constructs/}).click();await studio.getByRole('button',{name:/mRNA/}).click();
 await expect(page.getByTestId('node-engine')).toContainText('Human beta-globin');await expect.poll(async()=>JSON.stringify(await pose(page))).not.toBe(JSON.stringify(fitted));
});

test('multi-construct streamed refinement keeps camera through first chunk, async completion and cancellation',async({page},info)=>{
 test.setTimeout(120000);await observeCamera(page);await page.setViewportSize({width:1540,height:1040});
 let release=()=>{};
 const spec={version:1,title:'Synthetic refined bridge',summary:'Synthetic camera qualification only.',space:'object',basis:{kind:'illustration',note:'Not a real model output.'},groups:[{id:'g',label:'Bridge',color:'#7baec8'}],parts:[{id:'deck',label:'Deck',group:'g',shape:'box',size:[4,.2,1],at:[0,0,0],count:400,details:[]},{id:'tower',label:'Tower',group:'g',shape:'box',size:[.3,2,.3],at:[1,1,0],count:800,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'Built',description:'Synthetic geometry.',axes:[{label:'Illustrative units'}],layout:'as-built'}]};
 const text=JSON.stringify(spec),cut=text.indexOf(JSON.stringify(spec.parts[0]))+JSON.stringify(spec.parts[0]).length;
 const app=express();app.use(express.json({limit:'12mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>true,release:()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture',efforts:['low']}]} as any),engine:()=>({id:'codex',run:async(input:any)=>{
  input.onText(text.slice(0,cut));await new Promise<void>((resolve,reject)=>{release=resolve;input.signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true});});input.onText(text.slice(cut));return text;
 }} as any)});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',installed:true,authenticated:true,health:'healthy',models:[{id:'fixture-model',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,(server.address() as any).port);
  await page.goto('/dashboard/neural-map');await expect(page.getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
  let {studio,panel}=await firstDuck(page);await expect(page.getByTestId('node-count')).toContainText('nodes');
  await panel.getByRole('button',{name:'Add Bridge construct',exact:true}).click();await expect(studio.getByRole('button',{name:/Scene parts · 2 constructs/})).toBeVisible();
  const selected=await chooseCamera(page);
  for(const cancel of [false,true]){
   ({studio,panel}=await scenePanel(page));await panel.getByRole('button',{name:cancel?'Refine only Synthetic refined bridge':'Refine only Suspension bridge',exact:true}).click();
   const prompt=studio.getByLabel('What should the nodes build?');await prompt.fill('Refine this bridge, retain the other construct');await prompt.press('Enter');await studio.getByRole('button',{name:'Build scene',exact:true}).click();
   await expect(page.getByLabel('Live construct preview',{exact:true})).toHaveAttribute('data-placed-nodes',/^(1[0-9]{3}|[4-9][0-9]{2})$/);await sameCamera(page,selected);
   if(cancel)await studio.getByRole('button',{name:'Stop',exact:true}).click();else release();
   await expect(page.getByLabel('Live construct preview',{exact:true})).toHaveCount(0);await expect(studio.getByRole('button',{name:/Scene parts · 2 constructs/})).toBeVisible();await sameCamera(page,selected);
  }
  await page.screenshot({path:info.outputPath('composition-camera-retained-synthetic.png')});
 }finally{release();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

// Owner, 22 Nov: reframe when context needs it. With the camera untouched, a refinement streaming in far out of view
// is fitted once together with the rest; a visible one, or any camera the operator chose, is left alone (above).
test('a refinement streaming in out of view is framed once with the rest when the camera is untouched',async({page})=>{
 test.setTimeout(120000);await observeCamera(page);await page.setViewportSize({width:1540,height:1040});
 let release=()=>{};
 const spec={version:1,title:'Synthetic refined bridge',summary:'Synthetic camera qualification only.',space:'object',basis:{kind:'illustration',note:'Not a real model output.'},groups:[{id:'g',label:'Bridge',color:'#7baec8'}],parts:[{id:'deck',label:'Deck',group:'g',shape:'box',size:[4,.2,1],at:[0,0,0],count:400,details:[]},{id:'tower',label:'Tower',group:'g',shape:'box',size:[.3,2,.3],at:[1,1,0],count:800,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'Built',description:'Synthetic geometry.',axes:[{label:'Illustrative units'}],layout:'as-built'}]};
 const text=JSON.stringify(spec),cut=text.indexOf(JSON.stringify(spec.parts[0]))+JSON.stringify(spec.parts[0]).length;
 const app=express();app.use(express.json({limit:'20mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>true,release:()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture',efforts:['low']}]} as any),engine:()=>({id:'codex',run:async(input:any)=>{
  input.onText(text.slice(0,cut));await new Promise<void>((resolve,reject)=>{release=resolve;input.signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true});});input.onText(text.slice(cut));return text;
 }} as any)});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',installed:true,authenticated:true,health:'healthy',models:[{id:'fixture-model',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,(server.address() as any).port);
  await page.goto('/dashboard/neural-map');await expect(page.getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
  let {studio,panel}=await firstDuck(page);await expect(page.getByTestId('node-count')).toContainText('nodes');
  await panel.getByRole('button',{name:'Add Bridge construct',exact:true}).click();await expect(studio.getByRole('button',{name:/Scene parts · 2 constructs/})).toBeVisible();
  for(let k=0;k<12;k++)await panel.getByRole('button',{name:'X +1',exact:true}).click();
  await expect(panel).toContainText('offset [15.2, 0, 0]');await page.waitForTimeout(1500);
  const before=await pose(page);
  await panel.getByRole('button',{name:'Refine only Suspension bridge',exact:true}).click();
  const prompt=studio.getByLabel('What should the nodes build?');await prompt.fill('Refine this bridge, retain the other construct');await prompt.press('Enter');await studio.getByRole('button',{name:'Build scene',exact:true}).click();
  await expect(page.getByLabel('Live construct preview',{exact:true})).toHaveAttribute('data-placed-nodes',/^(1[0-9]{3}|[4-9][0-9]{2})$/);
  await expect(page.locator('canvas[data-context-framed="true"]')).toHaveCount(1,{timeout:5000});
  await expect.poll(async()=>JSON.stringify(await pose(page))).not.toBe(JSON.stringify(before));
  // The other construct stays on screen while the refinement streams beside it.
  await expect.poll(async()=>Number((await page.getByTestId('node-count').textContent()||'0').replace(/[^0-9]/g,''))).toBeGreaterThan(400);
  release();await expect(page.getByLabel('Live construct preview',{exact:true})).toHaveCount(0);
  await expect(studio).toContainText('This refinement kept');
 }finally{release();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

// A new build is fitted when its first part arrives, which frames that part only. When the build completes and the
// operator has not touched the camera, the whole construct is framed once. If they moved the camera while it streamed,
// their view is kept. (A small first part and a much larger second part make the difference measurable.)
for(const previousScene of [false,true])for(const touched of [false,true])test(`a new streamed build ${previousScene?'replacing an old scene ':''}${touched?'keeps the camera the operator chose while it streamed':'is framed whole when it completes untouched'}`,async({page})=>{
 test.setTimeout(120000);await observeCamera(page);await page.setViewportSize({width:1540,height:1040});
 let release=()=>{};
 const spec={version:1,title:'Synthetic mast',summary:'Synthetic camera qualification only.',space:'object',basis:{kind:'illustration',note:'Not a real model output.'},groups:[{id:'g',label:'Mast',color:'#7baec8'}],parts:[{id:'foot',label:'Foot',group:'g',shape:'box',size:[.2,.2,.2],at:[0,0,0],count:400,details:[]},{id:'mast',label:'Mast',group:'g',shape:'box',size:[2,40,2],at:[0,20,0],count:800,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'Built',description:'Synthetic geometry.',axes:[{label:'x'},{label:'y'},{label:'z'}],layout:'as-built'}]};
 const text=JSON.stringify(spec),cut=text.indexOf(JSON.stringify(spec.parts[0]))+JSON.stringify(spec.parts[0]).length;
 const app=express();app.use(express.json({limit:'12mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>true,release:()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture',efforts:['low']}]} as any),engine:()=>({id:'codex',run:async(input:any)=>{
  input.onText(text.slice(0,cut));await new Promise<void>((resolve,reject)=>{release=resolve;input.signal.addEventListener('abort',()=>reject(new DOMException('Stopped','AbortError')),{once:true});});input.onText(text.slice(cut));return text;
 }} as any)});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',installed:true,authenticated:true,health:'healthy',models:[{id:'fixture-model',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,(server.address() as any).port);
  await page.goto('/dashboard/neural-map');await expect(page.getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
  const studio=page.getByRole('region',{name:'Build',exact:true}),prompt=studio.getByLabel('What should the nodes build?');
  let oldPose:number[]|undefined;
  if(previousScene){
   await studio.getByRole('button',{name:/Examples & saved constructs/}).click();await studio.getByRole('button',{name:/Rubber duck/}).click();
   await expect(page.getByTestId('node-count')).toContainText('nodes');oldPose=await chooseCamera(page);
  }
  await prompt.fill('Write a synthetic qualification mast with a small foot');await prompt.press('Enter');await studio.getByRole('button',{name:'Build scene',exact:true}).click();
  await expect(page.getByLabel('Live construct preview',{exact:true})).toHaveAttribute('data-placed-nodes','400');
  await expect.poll(()=>pose(page)).toBeTruthy();await page.waitForTimeout(1800);
  let streaming=await pose(page);
  if(previousScene)expect(streaming,'a replacement fits its own first chunk instead of streaming under the old camera').not.toEqual(oldPose);
  if(touched)streaming=await chooseCamera(page);
  release();
  await expect(page.getByLabel('Live construct preview',{exact:true})).toHaveCount(0);await expect(page.getByTestId('node-count')).toContainText('1,200 nodes');await page.waitForTimeout(1800);
  if(touched)expect(await pose(page),'the operator\'s camera is kept when the build completes').toEqual(streaming);
  else expect(await pose(page),'an untouched build is framed whole when it completes, not left on its first part').not.toEqual(streaming);
 }finally{release();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
