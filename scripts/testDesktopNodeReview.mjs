import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import express from 'express';
import {_electron} from 'playwright';
import {expect} from '@playwright/test';

// Exact packaged renderer/worker/Memory/export check. Only model replies and worker timing are fixtures.
// No operator profile or account credentials; optional pauses allow computer-use visual inspection.
const executable=process.env.GODS_EYE_DESKTOP_TEST_EXECUTABLE;
assert(executable&&path.isAbsolute(executable),'Supply the candidate packaged executable.');
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-node-review-profile-'));
const output=process.env.GE_NODE_REVIEW_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-node-review-evidence-'));
await fs.mkdir(output,{recursive:true});
const pause=process.env.GE_NODE_REVIEW_PAUSE;
const privateRing=process.env.GE_NODE_REVIEW_PRIVATE_RING_SPEC?JSON.parse(await fs.readFile(process.env.GE_NODE_REVIEW_PRIVATE_RING_SPEC,'utf8')).content.spec:null;
let desktop,releaseStream=()=>{},continueInspection=()=>{},stage='starting',calls=0;
const errors=[];
const metadata={version:1,summary:'Synthetic native qualification, no real model run.',space:'object',units:'mm',basis:{kind:'illustration',note:'Synthetic test geometry. Not an observed object.'},groups:[{id:'g',label:'Solid',color:'#7baec8',material:'matte'}]};
const part=(id,shape,size,at,count)=>({id,label:id,group:'g',shape,size,at,count,details:[]});
const cube={...metadata,title:'Native synthetic cube',parts:[part('left','box',[.5,1,1],[-.25,0,0],4000),part('right','box',[.5,1,1],[.25,0,0],4000)],points:[],links:[],arrangements:[{id:'built',label:'As built',description:'Two halves of one 1 mm cube.',axes:[{label:'mm'}],layout:'as-built'}]};
const tight={...metadata,title:'Native tight-curvature fixture',parts:[part('small-ball','sphere',[1,1,1],[-1,0,0],512),part('pointed-cone','cone',[1,2,1],[1,0,0],8000)],points:[],links:[],arrangements:[{id:'built',label:'As built',description:'Synthetic 512-node sphere and pointed cone.',axes:[{label:'mm'}],layout:'as-built'},{id:'apart',label:'Apart',description:'View-switch qualification.',axes:[{label:'mm'}],layout:'apart'}]};
const fixture=express();fixture.use(express.json());
fixture.get('/status',(_req,res)=>res.json({stage,calls,output,profile}));
fixture.post('/next',(_req,res)=>{continueInspection();res.json({ok:true});});
fixture.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
fixture.post('/api/connectors/research/node-scene',async(req,res)=>{
 calls++;const spec=privateRing&&String(req.body.request).includes('retained ring')?privateRing:String(req.body.request).includes('tight')?tight:{...cube,title:calls===1?cube.title:'Native second synthetic cube'};
 const {parts,points,links,arrangements,units,strokes,...header}=spec;
 res.setHeader('Content-Type','application/x-ndjson');res.flushHeaders();
 const send=value=>res.write(JSON.stringify(value)+'\n');
 send({type:'preview-start',header,evidenceIds:[]});send({type:'preview-part',part:parts[0]});
 if(calls===1)await new Promise(resolve=>{releaseStream=resolve;res.once('close',resolve);});
 if(res.destroyed)return;
 for(const item of parts.slice(1))send({type:'preview-part',part:item});
 send({type:'complete',result:{spec,memoryRecordIds:[],evidence:[]}});res.end();
});
const server=fixture.listen(0,'127.0.0.1');await once(server,'listening');
const control=`http://127.0.0.1:${server.address().port}`;
const env=Object.fromEntries(['PATH','LANG','TMPDIR','TEMP','TMP','SystemRoot','DISPLAY','XAUTHORITY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
Object.assign(env,{GODS_EYE_DESKTOP_PROFILE:profile,GODS_EYE_CODEX_PATH:path.join(profile,'native-research-disabled'),GODS_EYE_DESKTOP_PORT:'3468',GODS_EYE_DESKTOP_SKIP_SETUP:'1'});
const timer=setTimeout(()=>{console.error('Native review deadline at '+stage);desktop?.process().kill('SIGKILL');process.exit(1);},480000);timer.unref();
const receipt={executable,profile,output,synthetic:true,realModelCalls:0};
async function capture(name){const png=await desktop.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));await fs.writeFile(path.join(output,name+'.png'),Buffer.from(png,'base64'));}
async function inspect(name){stage=name;await fs.writeFile(path.join(output,'status.json'),JSON.stringify({stage,control,profile,executable},null,2));console.log(JSON.stringify({stage,control,profile,output}));if(pause==='1'||pause===name)await new Promise(resolve=>{continueInspection=resolve;});}
try{
 desktop=await _electron.launch({executablePath:executable,args:[],env,timeout:45000});
 const page=await desktop.firstWindow();page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error'&&/Shader Error|GLSL|WebGL.*error/.test(message.text()))errors.push(message.text());});
 await desktop.evaluate(({BrowserWindow},directory)=>{globalThis.__nodeReviewDownload={state:'waiting'};globalThis.__nodeReviewDownloads=0;BrowserWindow.getAllWindows()[0].webContents.session.on('will-download',(_event,item)=>{globalThis.__nodeReviewDownloads++;item.setSavePath(directory+'/'+item.getFilename());item.once('done',(_event,state)=>{globalThis.__nodeReviewDownload={state,path:item.getSavePath()};});});},output);
 await page.route('**/api/connectors/research/engines**',r=>r.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',installed:true,authenticated:true,health:'healthy',models:[{id:'fixture-model',name:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
 await page.route('**/api/connectors/research/node-scene',r=>r.continue({url:control+'/api/connectors/research/node-scene'}));
 // Deterministic pending bake: delay its real handler, not its result. Switching views must retire it.
 await page.route('**/occlusion.worker-*.js',async r=>{const response=await r.fetch();await r.fulfill({response,body:await response.text()+'\nconst actualBake=self.onmessage;self.onmessage=event=>setTimeout(()=>actualBake.call(self,event),1500);'});});
 await page.addInitScript(()=>{
  const names=new WeakMap(),locate=WebGL2RenderingContext.prototype.getUniformLocation,write=WebGL2RenderingContext.prototype.uniformMatrix4fv;
  WebGL2RenderingContext.prototype.getUniformLocation=function(program,name){const location=locate.call(this,program,name);if(location)names.set(location,name);return location;};
  WebGL2RenderingContext.prototype.uniformMatrix4fv=function(location,transpose,data,...rest){if(location&&names.get(location)==='modelViewMatrix')window.__nativeNodePose=Array.from(data);return write.call(this,location,transpose,data,...rest);};
  const get=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(kind,options){const context=get.call(this,kind,kind==='webgl2'?{...options,preserveDrawingBuffer:true}:options);if(kind==='webgl2'&&context)window.__nativeNodeGL=context;return context;};
 });
 await expect(page.getByRole('button',{name:/INITIATE|NEW SESSION/})).toBeVisible({timeout:40000});
 await page.goto('http://127.0.0.1:3468/dashboard/neural-map');
 const studio=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine'),prompt=studio.getByLabel('What should the nodes build?');
 await expect(prompt).toBeVisible({timeout:40000});
 const build=async text=>{await prompt.fill(text);await prompt.press('Enter');await studio.getByRole('button',{name:'Build scene',exact:true}).click();};
 await build('Native synthetic cube qualification');
 const preview=page.getByLabel('Live construct preview',{exact:true});await expect(preview).toHaveAttribute('data-placed-nodes','4000',{timeout:30000});await page.waitForTimeout(1700);const firstPose=await page.evaluate(()=>window.__nativeNodePose);assert(firstPose);await capture('01-native-stream-first-half-synthetic');await inspect('live-first-half');
 releaseStream();await expect(preview).toHaveCount(0);await expect(engine.getByTestId('node-count')).toHaveText('8,000 nodes');await page.waitForTimeout(1700);assert.notDeepEqual(await page.evaluate(()=>window.__nativeNodePose),firstPose,'an untouched new build fits the complete geometry');receipt.untouchedCompletionFramed=true;
 const outliner=studio.getByTestId('scene-composer-outliner');await outliner.getByRole('button',{name:/Scene parts/}).click();
 await outliner.getByRole('button',{name:'New construct',exact:true}).click();await build('Native second cube qualification');
 await expect(outliner.getByRole('button',{name:/Scene parts · 2 constructs/})).toBeVisible({timeout:30000});await expect(engine.getByTestId('node-count')).toHaveText('16,000 nodes');
 await capture('02-native-two-constructs-synthetic');await inspect('two-constructs');
 const menu=studio.getByLabel('Export for 3D printing or CAD');
 await menu.selectOption('stl');
 await expect.poll(()=>desktop.evaluate(()=>globalThis.__nodeReviewDownload.state),{timeout:30000}).toBe('completed');
 const downloadedPath=await desktop.evaluate(()=>globalThis.__nodeReviewDownload.path);assert(downloadedPath.startsWith(output+path.sep));await fs.copyFile(downloadedPath,path.join(output,'two-cubes-synthetic.stl'));
 const bytes=await fs.readFile(path.join(output,'two-cubes-synthetic.stl')),triangles=bytes.readUInt32LE(80);assert.equal(bytes.length,84+triangles*50);
 let volume=0,low=Infinity,high=-Infinity;
 for(let face=0;face<triangles;face++){
  const at=84+face*50+12,v=Array.from({length:9},(_,i)=>bytes.readFloatLE(at+i*4));
  for(const x of [v[0],v[3],v[6]]){low=Math.min(low,x);high=Math.max(high,x);}
  volume+=(v[0]*(v[4]*v[8]-v[5]*v[7])-v[1]*(v[3]*v[8]-v[5]*v[6])+v[2]*(v[3]*v[7]-v[4]*v[6]))/6;
 }
 assert(Math.abs(Math.abs(volume)-2)<1e-4,'two 1 mm cubes have 2 mm³ volume');assert(Math.abs(high-low-4.2)<1e-4,'source-coordinate cubes are 3.2 mm apart');
 receipt.export={triangles,volumeMm3:Math.abs(volume),widthMm:high-low};
 await expect(studio.getByText(/Exported one watertight solid/)).toBeVisible();
 // Native CSP/worker lifetime: a deliberately busy real worker must not block map controls or outlive Stop.
 await page.route('**/printExport.worker-*.js',async route=>{const response=await route.fetch();await route.fulfill({response,body:await response.text()+"\nconst actualPrint=self.onmessage;self.onmessage=event=>{self.postMessage({progress:'Synthetic busy print worker'});const end=performance.now()+3000;while(performance.now()<end){};return actualPrint.call(self,event);};"});});
 await menu.selectOption('stl');// The busy message shows once, in the live status line beside the elapsed time (the duplicate note was removed, 25 Nov 2026).
 await expect(studio.getByRole('status').filter({hasText:/Synthetic busy print worker/}).first()).toBeVisible();
 await page.getByRole('button',{name:'Zoom In',exact:true}).click({timeout:1000});
 await studio.getByRole('button',{name:'Stop',exact:true}).click();await expect(studio.getByText('Export stopped. No file was written.',{exact:true})).toBeVisible();
 await page.waitForTimeout(3200);assert.equal(await desktop.evaluate(()=>globalThis.__nodeReviewDownloads),1,'Stop prevents another download');receipt.busyWorkerStopped=true;
 await page.unroute('**/printExport.worker-*.js');
 const alpha=await page.evaluate(()=>{const gl=window.__nativeNodeGL,data=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,data);let min=255,lit=0;for(let i=0;i<data.length;i+=4){min=Math.min(min,data[i+3]);if(data[i]+data[i+1]+data[i+2]>150)lit++;}return {minAlpha:min,lit,mask:[...gl.getParameter(gl.COLOR_WRITEMASK)]};});
 assert(alpha.lit>1000);assert.equal(alpha.minAlpha,255);assert.deepEqual(alpha.mask,[true,true,true,true]);receipt.alpha=alpha;
 await studio.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(studio.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
 await page.reload();await expect(engine.getByTestId('node-count')).toHaveText('16,000 nodes',{timeout:40000});receipt.compositionReopened=true;
 await studio.getByRole('button',{name:'Clear construct',exact:true}).click();await build('Native tight curvature qualification');await expect(engine.getByTestId('node-count')).toHaveText('8,512 nodes',{timeout:30000});
 await engine.getByRole('button',{name:'Apart',exact:true}).click();await engine.getByRole('button',{name:'As built',exact:true}).click();
 await expect(page.locator('canvas[data-occlusion-bake]').first()).toHaveAttribute('data-occlusion-bake',/^worker:(\d+)\/\1$/,{timeout:30000});
 await page.getByRole('button',{name:'Fit map',exact:true}).click();await studio.getByRole('button',{name:'Collapse Build',exact:true}).click();await page.waitForTimeout(1700);
 await capture('03-native-tight-curvature-after-view-switch-synthetic');await inspect('tight-curvature');
 receipt.viewSwitchBake=await page.locator('canvas[data-occlusion-bake]').first().getAttribute('data-occlusion-bake');
 // Native capture drawing (22 Nov): a SYNTHETIC Gaussian sphere, imported into this disposable profile only.
 {const props=['x','y','z','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'],count=60000,golden=Math.PI*(3-Math.sqrt(5)),C0=0.28209479177387814;
  const head=Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${props.map(p=>`property float ${p}`).join('\n')}\nend_header\n`),body=Buffer.alloc(count*props.length*4);
  for(let i=0;i<count;i++){const y=1-2*(i+.5)/count,r=Math.sqrt(1-y*y),t=golden*i,n=[Math.cos(t)*r,y,Math.sin(t)*r];let q=[1+n[2],-n[1],n[0],0];const len=Math.hypot(...q);q=len<1e-6?[0,1,0,0]:q.map(v=>v/len);
   [n[0],n[1],n[2],...[.5+.45*n[1],.45,.55-.4*n[1]].map(c=>(c-.5)/C0),4,Math.log(.016),Math.log(.016),Math.log(.002),...q].forEach((v,k)=>body.writeFloatLE(v,(i*props.length+k)*4));}
  await studio.getByRole('button',{name:/^Build /}).click();await studio.getByRole('button',{name:'Clear construct',exact:true}).click();
  const before=calls;
  await studio.locator('input[type=file]').setInputFiles({name:'Synthetic sphere.ply',mimeType:'application/octet-stream',buffer:Buffer.concat([head,body])});
  await expect(studio.getByRole('status').filter({hasText:'60,000 splats drawn as full Gaussians, base colour'})).toBeVisible({timeout:60000});
  await expect.poll(async()=>Number(await page.locator('canvas[data-gaussian-splats]').first().getAttribute('data-gaussian-splats'))).toBe(60000);
  await studio.getByRole('button',{name:'Collapse Build',exact:true}).click();await page.waitForTimeout(1700);
  await capture('05-native-capture-sphere-synthetic');await inspect('capture');
  assert.equal(calls,before,'a capture makes no model call');receipt.captureSplats=60000;}
 if(privateRing){
  await studio.getByRole('button',{name:/^Build /}).click();await studio.getByRole('button',{name:'Clear construct',exact:true}).click();
  await build('Native retained ring comparison');await expect(engine.getByTestId('node-count')).toHaveText('176,060 nodes',{timeout:40000});
  await expect(page.locator('canvas[data-occlusion-bake]').first()).toHaveAttribute('data-occlusion-bake',/^worker:(\d+)\/\1$/,{timeout:40000});
  await studio.getByRole('button',{name:'Collapse Build',exact:true}).click();await page.getByRole('button',{name:'Fit map',exact:true}).click();await page.waitForTimeout(1700);
  await capture('04-native-retained-ring-private');await inspect('private-retained-ring');receipt.privateRecipeInspected=true;
 }
 assert.deepEqual(errors,[]);receipt.errors=errors;receipt.fixtureCalls=calls;receipt.status='passed';
 await fs.writeFile(path.join(output,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
}finally{
 releaseStream();continueInspection();clearTimeout(timer);if(desktop)await desktop.close().catch(()=>desktop.process().kill('SIGKILL'));
 server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(profile,{recursive:true,force:true});
}
