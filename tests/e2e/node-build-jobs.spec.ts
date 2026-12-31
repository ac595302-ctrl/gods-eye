import {test,expect,type Page} from '@playwright/test';
import {mapPicker} from './mapPicker';
import express from 'express';
import {once} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import {openBuild} from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

/** A Build belongs to the server (21 December 2026). Synthetic scene, stand-in engine, a job folder of the test's own; no
 * model calls. */
const scene=(title:string)=>({version:1,title,summary:'A synthetic bridge.',space:'object',basis:{kind:'illustration',note:'Synthetic fixture, not an observed structure.'},groups:[{id:'g',label:'Bridge',color:'#7baecb'}],parts:[
 {id:'deck',label:'Bridge deck',group:'g',shape:'box',size:[8,.25,1.5],at:[0,0,0],count:2000,details:[]},
 {id:'tower',label:'Bridge tower',group:'g',shape:'box',size:[.4,5,1.5],at:[-2.5,1.5,0],count:2000,details:[]},
 {id:'tower-b',label:'Second tower',group:'g',shape:'box',size:[.4,5,1.5],at:[2.5,1.5,0],count:2000,details:[]}],
 points:[],links:[],arrangements:[{id:'built',label:'Built',description:'Fixture layout',axes:[{label:'Illustrated'}],layout:'as-built'}]});
type Run={input:any;title:string;send(parts:number):void;finish():void;fail(message:string,code?:string):void};
async function studio(page:Page,root=buildRoot()){
 const runs:Run[]=[],slots={taken:0},access={missing:0,changed:0};
 const engine={id:'codex',run:(input:any)=>new Promise<string>((done,fail)=>{
  const title=/Tunnel/.test(input.prompt)?'Tunnel':'Streaming bridge',value=scene(title),text=JSON.stringify(value);let sent=0;
  input.session?.onThreadId?.(input.session.threadId||`thread-${runs.length+1}`);
  const until=(parts:number)=>{const part=JSON.stringify(value.parts[parts-1]);const end=text.indexOf(part)+part.length+1;if(end>sent){input.onText(text.slice(sent,end));sent=end;}};
  runs.push({input,title,send:until,finish:()=>{input.onText(text.slice(sent));sent=text.length;done(text);},fail:(message,code)=>fail(Object.assign(Error(message),code?{code}:{}))});
  input.signal.addEventListener('abort',()=>fail(new DOMException('Stopped','AbortError')),{once:true});
 })};
 const open=async()=>{
  const app=express();app.use(express.json({limit:'12mb'}));
  registerNodeBuildRoute(app,{root,guards:[],reserve:()=>{if(slots.taken>=3)return null;slots.taken++;return()=>{slots.taken--;};},access:async()=>({...access}),status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),engine:()=>engine as any});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');return server;
 };
 let server=await open();const port=()=>(server.address() as any).port;
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
 await routeBuilds(page,port);
 const close=async()=>{server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));};
 return {root,runs,slots,access,close,
  /** The app's server ends without order (a crash) and starts again on the same folder. */
  restart:async(sources:Array<{id:string;revision:number}>)=>{const jobs=fs.readdirSync(root).map(id=>[path.join(root,id,'job.json'),fs.readFileSync(path.join(root,id,'job.json'),'utf8')]);await close();
   for(const run of runs)run.input.signal.dispatchEvent?.(new Event('gone'));for(const [file,text] of jobs)fs.writeFileSync(file,JSON.stringify({...JSON.parse(text),sources}));server=await open();}};
}
const build=(page:Page)=>page.getByRole('region',{name:'Build',exact:true});
const preview=(page:Page)=>page.getByLabel('Live construct preview',{exact:true});
async function start(page:Page,prompt:string){
 await openBuild(page);const box=build(page).getByLabel('What should the nodes build?');await box.fill(prompt);await box.press('Enter');await build(page).getByRole('button',{name:'Build scene'}).click();
}
const openMap=async(page:Page)=>{await page.goto('/dashboard/neural-map');await expect(build(page).getByLabel('What should the nodes build?')).toBeVisible({timeout:30000});};
/** The kept geometry is written every two seconds. */
const written=(root:string)=>expect.poll(()=>fs.readdirSync(root).some(id=>fs.existsSync(path.join(root,id,'events.ndjson'))),{timeout:8000}).toBe(true);

test('a reload in the middle of a Build loses nothing, and Save ends the job',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:1440,height:900});const fixture=await studio(page);
 try{
  await openMap(page);await start(page,'A streaming bridge');await expect.poll(()=>fixture.runs.length).toBe(1);fixture.runs[0].send(1);
  await expect(preview(page)).toHaveAttribute('data-placed-nodes','2000');
  await page.reload();
  // The person sees the part that arrived before, and the rest as it comes. No second model run.
  await expect(preview(page)).toHaveAttribute('data-placed-nodes','2000',{timeout:30000});await expect(build(page).getByRole('button',{name:'Stop',exact:true})).toBeVisible();
  await expect(build(page).getByLabel('What should the nodes build?')).toHaveValue('A streaming bridge');
  fixture.runs[0].send(2);await expect(preview(page)).toHaveAttribute('data-placed-nodes','4000');
  // While it works, Stop is whole on the screen.
  const stop=build(page).getByRole('button',{name:'Stop',exact:true});await expect.poll(async()=>{const island=(await build(page).boundingBox())!,button=(await stop.boundingBox())!;return island.y+island.height-(button.y+button.height);},{timeout:20000}).toBeGreaterThan(4);
  await page.screenshot({path:test.info().outputPath('reload-in-the-middle.png')});
  fixture.runs[0].finish();await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('6,000 nodes');expect(fixture.runs.length).toBe(1);expect(fixture.slots.taken).toBe(0);
  // Finished but not saved: it is still there after another reload.
  await page.reload();await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('6,000 nodes',{timeout:30000});expect(fixture.runs.length).toBe(1);
  await build(page).getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(build(page).getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:20000});
  await expect.poll(()=>fs.readdirSync(fixture.root).length).toBe(0);
 }finally{await fixture.close();}
});

test('each map tab keeps its own Build while the person works elsewhere, and a notice opens the finished one',async({page})=>{
 test.setTimeout(150000);await page.setViewportSize({width:1440,height:900});const fixture=await studio(page);
 try{
  await openMap(page);await start(page,'A streaming bridge');await expect.poll(()=>fixture.runs.length).toBe(1);fixture.runs[0].send(1);await expect(preview(page)).toHaveAttribute('data-placed-nodes','2000');
  const tabs=mapPicker(page),firstMap=await tabs.id();
  await page.getByRole('button',{name:'Create a separate analytical map'}).click();await page.getByRole('button',{name:'Save workspace name'}).click();await expect(preview(page)).toHaveCount(0);
  await start(page,'A Tunnel');await expect.poll(()=>fixture.runs.length).toBe(2);expect(fixture.runs[0].input.signal.aborted).toBe(false);fixture.runs[1].send(2);await expect(preview(page)).toHaveAttribute('data-placed-nodes','4000');
  const secondMap=await tabs.id();expect(secondMap).not.toBe(firstMap);
  await tabs.choose(firstMap);await expect(preview(page)).toHaveAttribute('data-placed-nodes','2000');await expect(build(page).getByLabel('What should the nodes build?')).toHaveValue('A streaming bridge');
  // Another feature: both go on, and the sidebar says so.
  await page.getByRole('link',{name:/Notepad|Report Studio/}).first().click();await expect(build(page)).toHaveCount(0);
  await expect(page.getByTestId('sidebar-nav-neural-map')).toHaveAttribute('aria-label','Neural Map, 2 pieces of work are running');
  fixture.runs[1].finish();const notice=page.getByText('Your Build is ready',{exact:true}).first();await expect(notice).toBeVisible();await expect(page.getByText('Tunnel. It waits in its map.')).toBeVisible();await page.screenshot({path:test.info().outputPath('ready-notice.png')});
  await notice.click();await expect(page.getByTestId('node-engine').first().getByTestId('node-count')).toContainText('6,000 nodes',{timeout:30000});
  fixture.runs[0].finish();expect(fixture.runs.length).toBe(2);
 }finally{await fixture.close();}
});

test('an interrupted Build keeps its geometry and goes on with one press; Stop and Remove end it',async({page})=>{
 test.setTimeout(150000);await page.setViewportSize({width:1440,height:900});const fixture=await studio(page);
 try{
  await openMap(page);await start(page,'A streaming bridge');await expect.poll(()=>fixture.runs.length).toBe(1);fixture.runs[0].send(2);await expect(preview(page)).toHaveAttribute('data-placed-nodes','4000');
  fixture.runs[0].fail('The connection to the model ended.');
  const offer=build(page).getByRole('group',{name:"This map's Build"});await expect(offer).toContainText('The connection to the model ended.');await expect(offer).toContainText('The 2 parts received so far are on the map; this is not a finished scene.');await expect(offer).toContainText('same model conversation');
  await expect(preview(page)).toContainText('Received · 4,000 nodes placed');await expect(build(page).getByRole('button',{name:'Save to Unified Memory',exact:true})).toHaveCount(0);
  await page.reload();await expect(offer).toContainText('same model conversation',{timeout:30000});await expect(preview(page)).toHaveAttribute('data-placed-nodes','4000');expect(fixture.runs.length).toBe(1);await page.screenshot({path:test.info().outputPath('interrupted.png')});
  for(const [width,height] of [[1024,720],[420,800]]){await page.setViewportSize({width,height});await page.evaluate(()=>document.documentElement.classList.add('theme-dark'));await expect(offer.getByRole('button',{name:'Continue'})).toBeVisible();await page.waitForTimeout(400);await page.screenshot({path:test.info().outputPath(`interrupted-dark-${width}.png`)});
   // The figures under the drawing never go under the camera buttons.
   expect(await page.evaluate(()=>{const buttons=document.querySelector('.neural-camera-controls')?.getBoundingClientRect();return !!buttons&&[...document.querySelectorAll('.neural-header-stats>div>div:not([data-quiet]):not([hidden])')].some(item=>{const box=item.getBoundingClientRect();return box.right>buttons.left&&box.left<buttons.right&&box.bottom>buttons.top&&box.top<buttons.bottom;});})).toBe(false);}
  await page.setViewportSize({width:1440,height:900});await page.evaluate(()=>document.documentElement.classList.remove('theme-dark'));
  // The island rests: no part of it may move from frame to frame.
  await page.waitForTimeout(600);const still=await offer.evaluate(async node=>{const seen:string[]=[];for(let index=0;index<40;index++){await new Promise(done=>requestAnimationFrame(done));const box=node.getBoundingClientRect(),area=node.ownerDocument.querySelector<HTMLElement>('.node-studio textarea')!;seen.push(`${box.top} ${box.height} ${area.style.height} ${node.closest('.node-studio')!.getBoundingClientRect().height}`);}return [...new Set(seen)];});
  expect(still).toHaveLength(1);
  await offer.getByRole('button',{name:'Continue'}).click();await expect.poll(()=>fixture.runs.length).toBe(2);expect(fixture.runs[1].input.session.threadId).toBe('thread-1');
  fixture.runs[1].send(1);await expect(preview(page)).toHaveAttribute('data-placed-nodes','2000');fixture.runs[1].finish();
  await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('6,000 nodes');await expect(build(page)).toContainText('This Build went on in the same model conversation after the interruption.');
  // Stop is the person's own: nothing waits afterwards.
  await start(page,'Make it a Tunnel');await expect.poll(()=>fixture.runs.length).toBe(3);fixture.runs[2].send(1);await expect(preview(page)).toBeVisible();await build(page).getByRole('button',{name:'Stop',exact:true}).click();
  await expect(preview(page)).toHaveCount(0);await expect.poll(()=>fixture.runs[2].input.signal.aborted).toBe(true);await expect.poll(()=>fs.readdirSync(fixture.root).length).toBe(0);
 }finally{await fixture.close();}
});

test('after a crash the kept geometry waits for Continue; a withdrawn source hides it',async({page})=>{
 test.setTimeout(150000);await page.setViewportSize({width:1440,height:900});const fixture=await studio(page);
 try{
  await openMap(page);await start(page,'A streaming bridge');await expect.poll(()=>fixture.runs.length).toBe(1);fixture.runs[0].send(2);await expect(preview(page)).toHaveAttribute('data-placed-nodes','4000');await written(fixture.root);
  await page.goto('about:blank');await fixture.restart([{id:'record-1',revision:1}]);await openMap(page);
  const offer=build(page).getByRole('group',{name:"This map's Build"});await expect(offer).toContainText('The app closed before this Build was done.',{timeout:30000});await expect(preview(page)).toHaveAttribute('data-placed-nodes','4000');expect(fixture.runs.length).toBe(1);
  // Work that can still go on is removed only after a second press.
  await offer.getByRole('button',{name:'Remove'}).click();await expect(offer).toContainText('It is not saved and cannot come back.');expect(fs.readdirSync(fixture.root).length).toBeGreaterThan(0);
  await offer.getByRole('button',{name:'Keep it'}).click();await expect(offer).toContainText('The app closed before this Build was done.');
  fixture.access.missing=1;await offer.getByRole('button',{name:'Continue'}).click();await expect(offer).toContainText('One record that this Build used is no longer available');await expect(preview(page)).toHaveCount(0);expect(fixture.runs.length).toBe(1);
  await page.reload();await expect(offer).toContainText('no longer available',{timeout:30000});await expect(offer.getByRole('button',{name:'Continue'})).toHaveCount(0);
  // Nothing can be made of it any more, so one press removes it.
  await offer.getByRole('button',{name:'Remove'}).click();await expect(offer).toHaveCount(0);await expect.poll(()=>fs.readdirSync(fixture.root).length).toBe(0);
 }finally{await fixture.close();}
});

test('a computer that cannot store the Build says so and still finishes it',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:1440,height:900});const blocked=path.join(buildRoot(),'a-file');fs.writeFileSync(blocked,'');const fixture=await studio(page,blocked);
 try{
  await openMap(page);await start(page,'A streaming bridge');await expect.poll(()=>fixture.runs.length).toBe(1);fixture.runs[0].send(1);fixture.runs[0].finish();
  await expect(page.getByTestId('node-engine').getByTestId('node-count')).toContainText('6,000 nodes');await expect(build(page)).toContainText('This computer could not store the Build, so this scene is here only while the app is open.');
 }finally{await fixture.close();}
});
