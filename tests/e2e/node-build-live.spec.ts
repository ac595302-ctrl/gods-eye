import {test,expect} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import { clearMap, openBuild } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

const spec={version:1,title:'Live bridge',summary:'A synthetic bridge for streaming qualification.',space:'object',basis:{kind:'illustration',note:'Synthetic fixture, not an observed structure.'},groups:[{id:'g',label:'Bridge',color:'#7baec8'}],parts:[{id:'deck',label:'Bridge deck',group:'g',shape:'box',size:[4,.2,1],at:[0,0,0],count:200,details:[]},{id:'tower',label:'Bridge tower',group:'g',shape:'box',size:[.3,2,.3],at:[1,1,0],count:400,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'Built',description:'Synthetic source-coordinate geometry.',axes:[{label:'Illustrated distance'}],layout:'as-built'}]};
const text=JSON.stringify(spec),firstEnd=text.indexOf(JSON.stringify(spec.parts[0]))+JSON.stringify(spec.parts[0]).length,secondEnd=text.indexOf(JSON.stringify(spec.parts[1]))+JSON.stringify(spec.parts[1]).length;
const hold=(signal:AbortSignal,assign:(release:()=>void)=>void)=>new Promise<void>((resolve,reject)=>{const abort=()=>reject(new DOMException('Stopped','AbortError'));const release=()=>{signal.removeEventListener('abort',abort);resolve();};signal.addEventListener('abort',abort,{once:true});assign(release);if(signal.aborted)abort();});
test('validated geometry is drawn before model completion, appends in one canvas, saves only complete output, and Stop restores prior work',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:1500,height:980});
 let next=()=>{},finish=()=>{},calls=0,invalid=false,busy=false;
 const errors:string[]=[];page.on('console',message=>{if(message.type()==='error'&&/WebGL|Shader Error|VALIDATE_STATUS/.test(message.text()))errors.push(message.text());});
 const app=express();app.use(express.json({limit:'12mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>{if(busy)return false;busy=true;return true;},release:()=>{busy=false;},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),engine:()=>({id:'codex',run:async(input:any)=>{calls++;input.onText(text.slice(0,firstEnd));await hold(input.signal,release=>next=release);input.onText(text.slice(firstEnd,secondEnd));await hold(input.signal,release=>finish=release);input.onText(text.slice(secondEnd));return invalid?'not scene JSON':text;}} as any)});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/');await page.getByRole('button',{name:'INITIATE'}).click();await page.keyboard.press('Enter');await page.getByText('Neural Map',{exact:true}).first().click();
  await expect(page.getByLabel('What should the nodes build?')).toBeVisible();await openBuild(page);const build=page.getByRole('region',{name:'Build',exact:true});const prompt=build.getByLabel('What should the nodes build?');
  await prompt.fill('Build the streaming bridge');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();
  const preview=page.getByLabel('Live construct preview',{exact:true});await expect(preview).toHaveAttribute('data-placed-nodes','200');await expect(preview).toContainText('Bridge deck');expect(busy).toBe(true);expect(calls).toBe(1);await expect(build.getByText(/^Examples & saved constructs/)).toHaveCount(0);await expect(page.getByRole('button',{name:'Fit map',exact:true})).toBeEnabled();await page.getByRole('button',{name:'Lock Neural Map navigation',exact:true}).click();await expect(page.getByRole('button',{name:'Unlock Neural Map navigation',exact:true})).toHaveAttribute('aria-pressed','true');await page.getByRole('button',{name:'Unlock Neural Map navigation',exact:true}).click();
  const canvas=page.locator('[data-neural-stage] canvas'),firstCanvas=await canvas.elementHandle();await expect(canvas).toHaveCount(1);await expect(canvas).toBeVisible();await page.screenshot({path:'/private/tmp/ge-build-live-first-part.png'});
  next();await expect(preview).toHaveAttribute('data-placed-nodes','600');await expect(preview).toContainText('Bridge tower');expect(await canvas.evaluate((element,prior)=>element===prior,firstCanvas)).toBe(true);expect(busy).toBe(true);await page.screenshot({path:'/private/tmp/ge-build-live-second-part.png'});
  finish();await expect(preview).toHaveCount(0);const engine=page.getByTestId('node-engine');await expect(engine.getByTestId('node-count')).toContainText('600 nodes');await expect(build.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeEnabled();
  await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:20000});
  // One more explicit fixture run is stopped while only its first checked part exists.
  await prompt.fill('A revised streaming bridge');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();await expect(preview).toHaveAttribute('data-placed-nodes','200');await expect(build.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeDisabled();await build.getByRole('button',{name:'Stop',exact:true}).click();await expect(preview).toHaveCount(0);await expect(engine.getByTestId('node-count')).toContainText('600 nodes');await expect(build.getByText(/previous completed scene is preserved/)).toBeVisible();
  await expect.poll(()=>busy).toBe(false);
  // A malformed final reply cannot make the provisional scene the saved result.
  invalid=true;await prompt.fill('A malformed streaming bridge');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();await expect(preview).toHaveAttribute('data-placed-nodes','200');next();await expect(preview).toHaveAttribute('data-placed-nodes','600');finish();await expect(preview).toHaveCount(0);await expect(build.getByRole('alert')).toContainText("couldn't be used");await expect(engine.getByTestId('node-count')).toContainText('600 nodes');expect(errors).toEqual([]);
  invalid=false;await prompt.fill('A cleared streaming bridge');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();await expect(preview).toHaveAttribute('data-placed-nodes','200');await clearMap(page);await expect(preview).toHaveCount(0);await expect(engine).toHaveCount(0);await expect.poll(()=>busy).toBe(false);await expect(build.getByText('Cleared from this map. Saved constructs remain in Unified Memory.')).toBeVisible();
 }finally{next();finish();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('repeated live builds release their geometry workers and canvases after cancellation',async({page})=>{
 test.setTimeout(150000);await page.setViewportSize({width:1500,height:980});
 await page.addInitScript(()=>{
  const stats={active:0,created:0,peak:0,canvases:[] as WeakRef<HTMLCanvasElement>[]};(window as any).__buildResources=stats;
  const NativeWorker=window.Worker;window.Worker=class extends NativeWorker{
   private tracked=false;
   constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.tracked=String(url).includes('sceneWorker');if(this.tracked){stats.active++;stats.created++;stats.peak=Math.max(stats.peak,stats.active);}}
   terminate(){if(this.tracked){this.tracked=false;stats.active--;}super.terminate();}
  };
  const getContext=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(...args:any[]){const result=(getContext as any).apply(this,args);if(result&&String(args[0]).startsWith('webgl')&&!stats.canvases.some(ref=>ref.deref()===this))stats.canvases.push(new WeakRef(this));return result;} as any;
 });
 const chunky={...spec,parts:spec.parts.map((part,index)=>({...part,count:index?24000:16000}))};
 const reply=JSON.stringify(chunky),cut=reply.indexOf(JSON.stringify(chunky.parts[0]))+JSON.stringify(chunky.parts[0]).length;
 let busy=false,calls=0;const errors:string[]=[];
 page.on('console',message=>{if(/Too many active WebGL|CONTEXT_LOST|Shader Error/.test(message.text()))errors.push(message.text());});
 const app=express();app.use(express.json({limit:'12mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>{if(busy)return false;busy=true;return true;},release:()=>{busy=false;},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),engine:()=>({id:'codex',run:async(input:any)=>{calls++;input.onText(reply.slice(0,cut));await hold(input.signal,()=>{});return reply;}} as any)});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',installed:true,authenticated:true,health:'healthy',models:[{id:'fixture-model',name:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});await openBuild(page);
  const cdp=await page.context().newCDPSession(page);await cdp.send('HeapProfiler.collectGarbage');
  const baseline=await page.evaluate(()=>({live:(window as any).__buildResources.canvases.filter((ref:WeakRef<HTMLCanvasElement>)=>ref.deref()).length}));
  const heaps:number[]=[];
  for(let cycle=0;cycle<10;cycle++){
   const prompt=build.getByLabel('What should the nodes build?');await prompt.fill(`Resource qualification bridge ${cycle}`);await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();
   const preview=page.getByLabel('Live construct preview',{exact:true});await expect(preview).toHaveAttribute('data-placed-nodes','16000');
   expect(await page.evaluate(()=>(window as any).__buildResources.active)).toBe(1);
   await build.getByRole('button',{name:'Stop',exact:true}).click();await expect(preview).toHaveCount(0);await expect.poll(()=>busy).toBe(false);
   await expect.poll(()=>page.evaluate(()=>(window as any).__buildResources.active)).toBe(0);
   await cdp.send('HeapProfiler.collectGarbage');const usage=await cdp.send('Runtime.getHeapUsage');heaps.push(usage.usedSize);
  }
  const resources=await page.evaluate(()=>{const stats=(window as any).__buildResources;return {active:stats.active,created:stats.created,peak:stats.peak,live:stats.canvases.filter((ref:WeakRef<HTMLCanvasElement>)=>ref.deref()).length};});
  expect(calls).toBe(10);expect(resources).toMatchObject({active:0,created:10,peak:1});expect(resources.live).toBeLessThanOrEqual(baseline.live+1);expect(errors).toEqual([]);
  // Warm module/catalog state can remain; repeated cancellation must not retain a run's growing buffers.
  expect(heaps.at(-1)!-heaps[1]).toBeLessThan(12*1024*1024);
  console.log('Build cancellation resource receipt',JSON.stringify({cycles:10,nodesPerCycle:16000,resources,baseline,heaps,scope:'Chromium JS heap and live references after explicit test GC; not native/GPU peak RSS'}));
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('an imported reference pairing saves and reopens without model use',async({page},info)=>{
 let modelRequests=0;
 await page.route('**/api/connectors/research/node-scene',route=>{modelRequests++;return route.abort();});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true});
 const upload=build.getByLabel('Attach a file',{exact:true});
 await upload.setInputFiles({name:'Pairing reference.dbn',mimeType:'text/plain',buffer:Buffer.from('>Reference\nGGGGAAAACCCC\n((........))')});
 const engine=page.getByTestId('node-engine');
 await expect(engine.getByTestId('node-count')).toContainText('12 nodes');
 await expect(engine.getByText('Reference pairing',{exact:true})).toBeVisible();
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
 await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible();
 await page.reload();
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();
 await build.getByRole('tab',{name:/^Saved/}).click();
 await build.getByRole('button',{name:/Pairing reference\.dbn/}).click();
 await expect(engine.getByTestId('node-count')).toContainText('12 nodes');
 await expect(engine.getByText('Reference pairing',{exact:true})).toBeVisible();
 await page.screenshot({path:info.outputPath('saved-reference-pairing.png')});
 expect(modelRequests).toBe(0);
});
