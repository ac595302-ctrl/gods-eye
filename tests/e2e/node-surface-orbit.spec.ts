import {test as base,expect} from '@playwright/test';
import {_electron} from 'playwright';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import { openBuild } from './helpers/neuralMapBar';

// The same isolated fixture can qualify the packaged host. Never borrows the operator profile or credentials.
const nativeExecutable=process.env.GE_SURFACE_ORBIT_DESKTOP;
const test=nativeExecutable?base.extend({page:async({},use)=>{
 const profile=await mkdtemp(path.join(tmpdir(),'gods-eye-surface-orbit-'));
 const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP','SystemRoot','DISPLAY','XAUTHORITY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR'].filter(key=>process.env[key]).map(key=>[key,process.env[key]!]));
 Object.assign(env,{GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_CODEX_PATH:path.join(profile,'native-research-disabled'),GODS_EYE_DESKTOP_PORT:'3468',GODS_EYE_DESKTOP_SKIP_SETUP:'1'});
 let desktop:Awaited<ReturnType<typeof _electron.launch>>|undefined;
 try{
  desktop=await _electron.launch({executablePath:nativeExecutable,args:[],env,timeout:45000});
  const page=await desktop.firstWindow();await expect(page.getByRole('button',{name:/INITIATE/})).toBeVisible({timeout:40000});// Measure the window as the operator sees it. setViewportSize in Electron emulates device metrics (it reported a
  // 0.9 pixel ratio on a 1.8 Retina window), which drew about a third of the real pixels and overstated speed (15 Nov).
  // GE_SURFACE_ORBIT_EMULATE=1 restores the emulated 1500x950 window for comparison with older records.
  if(process.env.GE_SURFACE_ORBIT_EMULATE==='1')await page.setViewportSize({width:1500,height:950});await use(page);
 }finally{
  if(desktop)await desktop.close();
  await expect.poll(async()=>{try{await fetch('http://127.0.0.1:3468/api/health',{signal:AbortSignal.timeout(500)});return false;}catch{return true;}}).toBe(true);
  await rm(profile,{recursive:true,force:true});
 }
}}):base;

// GE_SURFACE_ORBIT_PER_PART sets nodes per part (default 119,000: 9,996,000 in all) to measure smaller builds.
const perPart=Number(process.env.GE_SURFACE_ORBIT_PER_PART||119000);
test('84-part 9,996,000-node production orbit measurement',async({page},info)=>{
 test.skip(process.env.GE_SURFACE_ORBIT_PERF!=='1','Opt in with node-surface-orbit.config.ts against an isolated production server.');
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 page.on('console',message=>{if(message.type()==='error'&&/Shader Error|GLSL|WebGL.*error/.test(message.text()))errors.push(message.text());});
 await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',installed:true,authenticated:true,health:'healthy',models:[{id:'fixture-model',name:'Fixture',efforts:['low'],defaultEffort:'low'}]}]}}));
 const circularTori=process.env.GE_SURFACE_ORBIT_CIRCULAR_TORI==='1';
 const parts=Array.from({length:84},(_,i)=>({id:'p'+i,label:'P'+i,group:'g',shape:['sphere','capsule','torus','cylinder','box'][i%5],size:[1.6,circularTori&&i%5===2 ? .4 : 1.6,1.6],...(i%5===4?{fillet:.2}:{}),at:[(i%12)*2.4,Math.floor(i/12)*2.4,0],count:perPart,details:[]}));
 const spec={version:1,title:'Synthetic performance grid',summary:'84-part production orbit qualification.',space:'object',basis:{kind:'illustration',note:'Synthetic geometry; not observed evidence.'},groups:[{id:'g',label:'Grid',color:'#9fb4c8',material:'metal'}],parts,points:[],links:[],arrangements:[{id:'a',label:'As built',description:'Synthetic grid.',axes:[{label:'u'}],layout:'as-built'}]};
 await page.route('**/api/connectors/research/node-scene',r=>r.fulfill({json:{spec,memoryRecordIds:[],evidence:[]}}));
 // GE_MOTION_SCALE=off measures with full resolution while moving (F-242 comparison).
 if(process.env.GE_MOTION_SCALE==='off')await page.addInitScript(()=>localStorage.setItem('gods-eye:build-motion-scale','off'));
 await page.goto(nativeExecutable?'http://127.0.0.1:3468/dashboard/neural-map':'/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine');
 const prompt=build.getByLabel('What should the nodes build?');await expect(prompt).toBeVisible({timeout:60000});await openBuild(page);
 await build.getByLabel('Node limit').fill('10000000');await prompt.fill('Synthetic performance grid');await prompt.press('Enter');
 await build.getByRole('button',{name:'Build scene',exact:true}).click();
 await expect(engine.getByTestId('node-count')).toContainText((84*perPart).toLocaleString('en-US'),{timeout:240000});
 await build.getByRole('button',{name:'Collapse Build',exact:true}).click();await page.waitForTimeout(1500);
 await page.getByRole('button',{name:'Fit map',exact:true}).click();await page.waitForTimeout(4000);
 const lodParts=await page.locator('canvas[data-lod-parts]').first().getAttribute('data-lod-parts');expect(lodParts).toBe('84');
 await page.screenshot({path:info.outputPath('synthetic-10m-grid.png')});
 // Match Claude's measured motion: same viewport, Fit, 180 mouse moves and the first five intervals omitted.
 // These are rAF intervals during actual camera input, not a universal native FPS or GPU-time guarantee.
 await page.evaluate(()=>{
  const state={frames:[] as number[],id:0,last:performance.now()};(window as any).__surfaceOrbit=state;
  const tick=(time:number)=>{state.frames.push(time-state.last);state.last=time;if(state.frames.length<2000)state.id=requestAnimationFrame(tick);};state.id=requestAnimationFrame(tick);
 });
 await page.mouse.move(750,500);await page.mouse.down();
 let motionScale:string|null=null;
 for(let k=0;k<180;k++){await page.mouse.move(750+300*Math.sin(k/30),500+60*Math.cos(k/25));if(k===90)motionScale=await page.locator('canvas[data-lod-parts]').first().getAttribute('data-motion-scale');}
 await page.mouse.up();
 const frames:number[]=await page.evaluate(()=>{const state=(window as any).__surfaceOrbit;cancelAnimationFrame(state.id);return state.frames.slice(5);});
 expect(frames.length).toBeGreaterThan(60);expect(errors).toEqual([]);
 const sorted=[...frames].sort((a,b)=>a-b),quantile=(q:number)=>sorted[Math.floor(sorted.length*q)];
 const display=await page.evaluate(()=>{const canvas=document.querySelector<HTMLCanvasElement>('canvas[data-lod-parts]');return {width:innerWidth,height:innerHeight,pixelRatio:devicePixelRatio,buffer:canvas?{width:canvas.width,height:canvas.height}:null};});
 await expect.poll(()=>page.locator('canvas[data-lod-parts]').first().getAttribute('data-motion-scale'),{timeout:3000}).toBe(null);
 const resting=await page.locator('canvas[data-lod-parts]').first().evaluate((canvas:HTMLCanvasElement)=>({width:canvas.width,height:canvas.height,ratio:devicePixelRatio}));
 if(motionScale){expect(resting.width).toBeGreaterThan(display.buffer!.width);expect(resting.height).toBeGreaterThan(display.buffer!.height);}
 const result={resting,tag:process.env.GE_SURFACE_ORBIT_TAG||'unspecified',motionScale,host:nativeExecutable?'packaged-desktop':'Chrome production',synthetic:true,realModelCalls:0,nodes:84*perPart,emulatedViewport:process.env.GE_SURFACE_ORBIT_EMULATE==='1',parts:84,circularTori,lod:'on',viewport:{width:1500,height:950},display,frames:frames.length,p50Ms:quantile(.5),p90Ms:quantile(.9),p99Ms:quantile(.99),over50Ms:frames.filter(f=>f>50).length,intervals:frames,errors};
 await writeFile(info.outputPath('orbit-measurement.json'),JSON.stringify(result,null,2)+'\n');console.log('NODE_SURFACE_ORBIT',JSON.stringify({...result,intervals:undefined}));
 if(nativeExecutable&&process.env.GE_SURFACE_ORBIT_NATIVE_REVIEW==='1'){
  const {createServer}=await import('node:http');let resume=()=>{};
  const server=createServer((req,res)=>{if(req.url==='/next')resume();res.end('ok');}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  console.log('ORBIT_REVIEW_CONTROL http://127.0.0.1:'+(server.address() as {port:number}).port);
  try{await new Promise<void>(resolve=>{resume=resolve;setTimeout(resolve,90_000).unref();});}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
 }

});
