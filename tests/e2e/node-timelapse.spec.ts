import {test,expect,type Page} from '@playwright/test';
import express from 'express';
import {once} from 'node:events';
import {spawnSync} from 'node:child_process';
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {registerNodeBuildRoute} from '../../src/features/neural-map/server/nodeBuildRoute';
import { openBuild } from './helpers/neuralMapBar';
import {buildRoot,routeBuilds} from './helpers/buildRoute';

// Backlog Part L, adapters 1 and 2: a stand-in model streams a lamp part by part; its construction and its arrangements
// are exported as MP4 and GIF from the Build panel. Files are checked by ffprobe (when installed) and by the browser's
// own decoders: exact frame count, size and duration, and the provenance each file carries. TIMELAPSE_SAMPLES=<dir>
// keeps copies of the exported files.
const part=(id:string,label:string,group:string,shape:string,size:number[],at:number[],count:number)=>({id,label,group,shape,size,at,count,details:[]});
const spec={version:1,title:'Timelapse lamp',summary:'A synthetic desk lamp for timelapse qualification.',space:'object',basis:{kind:'illustration',note:'Synthetic fixture, not an observed object.'},
 groups:[{id:'base',label:'Base',color:'#7fb6e8'},{id:'arm',label:'Arm',color:'#e89a7c'},{id:'shade',label:'Shade',color:'#d8c48f'}],
 parts:[part('foot','Foot','base','cylinder',[1.6,.22,1.6],[0,0,0],6000),part('stem','Stem','arm','cylinder',[.16,1.8,.16],[0,1,0],3000),part('joint','Joint','arm','sphere',[.36,.36,.36],[0,1.95,0],1500),part('shade','Shade','shade','cone',[1.3,.9,1.3],[0,2.4,0],6000)],
 points:[],links:[],
 arrangements:[{id:'built',label:'Built',description:'As built.',axes:[{label:'Illustrated distance'}],layout:'as-built'},{id:'apart',label:'Apart',description:'Parts pushed apart.',axes:[{label:'Illustrated distance'}],layout:'apart'}]};
const text=JSON.stringify(spec);
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

type Probe={codec_name:string;width:number;height:number;nb_read_frames:string;duration:string;r_frame_rate:string;tags?:Record<string,string>};
function ffprobe(file:string):{stream:Probe;format:{duration:string;tags?:Record<string,string>}}|null{
 const run=spawnSync('ffprobe',['-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=codec_name,width,height,nb_read_frames,duration,r_frame_rate:format=duration:format_tags','-of','json',file],{encoding:'utf8'});
 if(run.error)return null;
 expect(run.stderr).toBe('');
 const value=JSON.parse(run.stdout);return {stream:value.streams[0],format:value.format};
}

/** What the browser's own decoders see: independent of both encoders. */
async function decode(page:Page,bytes:Buffer,type:'video/mp4'|'image/gif'){
 return page.evaluate(async({data,type})=>{
  const blob=new Blob([Uint8Array.from(atob(data),char=>char.charCodeAt(0))],{type});
  if(type==='image/gif'){
   const decoder=new (window as any).ImageDecoder({data:await blob.arrayBuffer(),type});await decoder.tracks.ready;await decoder.completed;
   const track=decoder.tracks.selectedTrack;let duration=0,width=0,height=0;
   for(let i=0;i<track.frameCount;i++){const {image}=await decoder.decode({frameIndex:i});duration+=image.duration;width=image.displayWidth;height=image.displayHeight;image.close();}
   decoder.close();return {frames:track.frameCount,seconds:duration/1e6,width,height};
  }
  const video=document.createElement('video'),url=URL.createObjectURL(blob);video.muted=true;video.src=url;
  await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=()=>reject(Error('the video did not load'));});
  const result={frames:-1,seconds:video.duration,width:video.videoWidth,height:video.videoHeight};URL.revokeObjectURL(url);return result;
 },{data:bytes.toString('base64'),type});
}

async function keep(file:string,name:string){
 const directory=process.env.TIMELAPSE_SAMPLES;if(!directory)return;
 await mkdir(directory,{recursive:true});await copyFile(file,path.join(directory,name));
}

test('the Build panel exports the construction and the arrangements as exact MP4 and GIF files, and keeps one in Memory',async({page},info)=>{
 test.setTimeout(300000);await page.setViewportSize({width:1500,height:980});
 let calls=0,busy=false;const errors:string[]=[];
 page.on('console',message=>{if(message.type()==='error'&&/WebGL|Shader Error|VALIDATE_STATUS|CONTEXT_LOST/.test(message.text()))errors.push(message.text());});
 // The dev server's hot-reload client throws this when another test worker's page shares the server; it is not the app.
 page.on('pageerror',error=>{if(error.message!=='WebSocket closed without opened.')errors.push(error.message);});
 const app=express();app.use(express.json({limit:'8mb'}));app.use((_req,res,next)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type,Accept');next();});
 registerNodeBuildRoute(app,{root:buildRoot(),guards:[],reserve:()=>{if(busy)return false;busy=true;return true;},release:()=>{busy=false;},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Fixture model',efforts:['low']}]} as any),
  // The stand-in model writes one part at a time, so each part arrives at its own moment. The first gap is long enough
  // for the geometry worker to start on the development server, which holds the stream while it samples a part.
  engine:()=>({id:'codex',run:async(input:any)=>{calls++;let sent=0;for(const [index,item] of spec.parts.entries()){const end=text.indexOf(JSON.stringify(item))+JSON.stringify(item).length;input.onText(text.slice(sent,end));sent=end;await sleep([4000,1200,700,200][index]);}input.onText(text.slice(sent));return text;}} as any)});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const port=(server.address() as any).port;
 try{
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{scope:{},engines:[{id:'codex',name:'Codex',label:'Codex',installed:true,authenticated:true,health:'healthy',displayOnly:false,disabled:false,models:[{id:'fixture-model',name:'Fixture model',label:'Fixture model',efforts:['low'],defaultEffort:'low'}]}]}}));
  await routeBuilds(page,port);
  await page.goto('/dashboard/neural-map');
  const build=page.getByRole('region',{name:'Build',exact:true}),prompt=build.getByLabel('What should the nodes build?');
  await expect(prompt).toBeVisible({timeout:40000});await openBuild(page);
  await prompt.fill('Build a desk lamp');await prompt.press('Enter');await build.getByRole('button',{name:'Build scene'}).click();
  const engine=page.getByTestId('node-engine');
  await expect(engine.getByTestId('node-count')).toContainText('16,500 nodes',{timeout:30000});
  await expect(page.getByLabel('Live construct preview',{exact:true})).toHaveCount(0);
  const canvas=page.locator('[data-neural-stage] canvas');await expect(canvas).toHaveCount(1);
  await page.waitForTimeout(800);
  // Frames are drawn by resizing the renderer's own buffer inside one task: afterwards it must match its on-screen
  // size again (the panel itself changes the map's height, so sizes before and after are not comparable).
  const bufferMatchesView=()=>expect.poll(()=>canvas.evaluate((element:HTMLCanvasElement)=>[element.width-Math.floor(element.clientWidth*devicePixelRatio),element.height-Math.floor(element.clientHeight*devicePixelRatio)].every(difference=>Math.abs(difference)<=1))).toBe(true);
  await bufferMatchesView();

  const capture=async(name:string)=>{await page.screenshot({path:info.outputPath(name+'.png')});await keep(info.outputPath(name+'.png'),`browser-standin-${name}.png`);};
  await capture('before-panel');
  // The map header's drawn node count, to compare after the exports have borrowed the renderer.
  const headerNodes=()=>page.getByText(/^Nodes\s*[\d,]+$/).first().innerText();
  const nodesBefore=await headerNodes();
  await build.getByLabel('Export for 3D printing or CAD').selectOption('timelapse');
  const panel=build.getByRole('region',{name:'Timelapse export'});
  await expect(panel).toBeVisible();
  // The controls are in view as soon as they open, not below the composer.
  for(const control of [panel.getByLabel('Timelapse content'),panel.getByRole('button',{name:'Export timelapse'})])await expect(control).toBeInViewport({ratio:1});
  await capture('after-panel-open');
  await expect(panel.getByLabel('Timelapse content')).toHaveValue('construction');
  await expect(panel).toContainText('order and rhythm they arrived');
  const choose=async(format:'mp4'|'gif',size:string,fps:string,length:string)=>{
   await panel.getByLabel('Timelapse format').selectOption(format);
   await panel.getByLabel('Timelapse size').selectOption({label:size});
   await panel.getByLabel('Timelapse frame rate').selectOption(fps);
   await panel.getByLabel('Timelapse length').selectOption(length);
  };
  const exportOnce=async(name:string)=>{
   const [download]=await Promise.all([page.waitForEvent('download',{timeout:180000}),panel.getByRole('button',{name:'Export timelapse'}).click()]);
   const file=info.outputPath(name);await download.saveAs(file);await keep(file,name);
   await expect(panel.getByRole('group',{name:'Exported timelapse'})).toBeVisible();
   return {file,suggested:download.suggestedFilename(),bytes:await readFile(file)};
  };
  const probes:Record<string,unknown>={};

  // 1. The construction, MP4: 3 s at 24 frames per second.
  await choose('mp4','640 × 360','24','3');
  const mp4=await exportOnce('construction.mp4');
  expect(mp4.suggested).toBe('Timelapse-lamp-construction-timelapse.mp4');
  expect(mp4.bytes.subarray(4,8).toString()).toBe('ftyp');
  const mp4Browser=await decode(page,mp4.bytes,'video/mp4');
  expect(mp4Browser).toMatchObject({width:640,height:360});expect(mp4Browser.seconds).toBeCloseTo(3,2);
  const probe=ffprobe(mp4.file);probes.constructionMp4=probe;
  if(probe){
   expect(probe.stream).toMatchObject({codec_name:'h264',width:640,height:360,nb_read_frames:'72',r_frame_rate:'24/1'});
   expect(Number(probe.stream.duration)).toBeCloseTo(3,3);
   const provenance=JSON.parse(probe.format.tags!.comment);
   expect(provenance).toMatchObject({schema:'gods-eye.timelapse/v1',derived:true,method:'construction-arrival',construct:{title:'Timelapse lamp',saved:false,model:'fixture-model',nodes:16500},sources:[],output:{format:'mp4',width:640,height:360,fps:24,frames:72,seconds:3}});
   // First part to last: the gaps above add up to 5.9 s of arrivals.
   const covered=Date.parse(provenance.timeRange.end)-Date.parse(provenance.timeRange.start);
   probes.arrivalSpanMs=covered;expect(covered).toBeGreaterThan(1500);expect(covered).toBeLessThan(30000);
  }

  // The view is given back: its own size, the same node count, the controls usable.
  await bufferMatchesView();
  expect(await headerNodes()).toBe(nodesBefore);
  await expect(panel.getByRole('button',{name:'Download again'})).toBeInViewport();
  await expect(engine.getByTestId('node-count')).toContainText('16,500 nodes');
  await expect(engine.getByRole('button',{name:'Apart',exact:true})).toBeEnabled();

  // 2. The construction, GIF: 3 s at 10 frames per second.
  await choose('gif','480 × 270','10','3');
  const gif=await exportOnce('construction.gif');
  expect(gif.bytes.subarray(0,6).toString()).toBe('GIF89a');
  expect(await decode(page,gif.bytes,'image/gif')).toEqual({frames:30,seconds:3,width:480,height:270});
  const gifProbe=ffprobe(gif.file);probes.constructionGif=gifProbe;
  if(gifProbe){expect(gifProbe.stream).toMatchObject({codec_name:'gif',width:480,height:270,nb_read_frames:'30'});expect(Number(gifProbe.format.duration)).toBeCloseTo(3,2);}

  // 3. The arrangements, at the Play button's pace: two views, 1.8 s each.
  await panel.getByLabel('Timelapse content').selectOption('arrangements');
  await choose('mp4','640 × 360','30','playback');
  await expect(panel).toContainText('108 frames · 3.6 s');
  const views=await exportOnce('arrangements.mp4');
  const viewsProbe=ffprobe(views.file);probes.arrangementsMp4=viewsProbe;
  expect((await decode(page,views.bytes,'video/mp4')).seconds).toBeCloseTo(3.6,2);
  if(viewsProbe){
   expect(viewsProbe.stream).toMatchObject({codec_name:'h264',width:640,height:360,nb_read_frames:'108',r_frame_rate:'30/1'});
   expect(JSON.parse(viewsProbe.format.tags!.comment)).toMatchObject({method:'arrangements',timeRange:null});
  }

  // 4. Stop ends an export without a file.
  let extra=0;const count=()=>{extra++;};page.on('download',count);
  await choose('gif','960 × 540','25','24');await panel.getByRole('button',{name:'Export timelapse'}).click();
  await expect(build.getByRole('status').filter({hasText:/Frame \d+ of 600/})).toBeVisible({timeout:30000});
  await build.getByRole('button',{name:'Stop',exact:true}).click();
  await expect(panel.getByText('Export stopped. No file was written.')).toBeVisible({timeout:10000});
  await page.waitForTimeout(500);expect(extra).toBe(0);page.off('download',count);
  await bufferMatchesView();await expect(engine.getByTestId('node-count')).toContainText('16,500 nodes');

  // 5. Save the construct, export again, and keep the video in Memory, linked to it.
  await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
  await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30000});
  await panel.getByLabel('Timelapse content').selectOption('construction');
  await choose('mp4','640 × 360','24','3');
  const linked=await exportOnce('construction-linked.mp4');
  const linkedProbe=ffprobe(linked.file);probes.linkedMp4=linkedProbe;
  if(linkedProbe)expect(JSON.parse(linkedProbe.format.tags!.comment).construct).toMatchObject({saved:true,recordId:expect.any(String),revision:expect.any(Number)});
  await panel.getByRole('button',{name:'Save video to Unified Memory'}).click();
  await expect(panel.getByText('Saved to Unified Memory, linked to the construct and its records.')).toBeVisible({timeout:60000});
  // A narrow window: every control stays inside the panel's width and can be reached by scrolling.
  await page.setViewportSize({width:760,height:900});
  await expect.poll(()=>panel.evaluate((element:HTMLElement)=>{const box=element.getBoundingClientRect();return element.scrollWidth<=element.clientWidth+1&&[...element.querySelectorAll('select,button')].every(control=>{const inner=control.getBoundingClientRect();return inner.left>=box.left-1&&inner.right<=box.right+1;});})).toBe(true);
  await panel.getByRole('button',{name:'Export timelapse'}).scrollIntoViewIfNeeded();
  await capture('narrow-panel');
  await page.setViewportSize({width:1500,height:980});
  await panel.getByRole('button',{name:'Open in Unified Files ↗'}).scrollIntoViewIfNeeded();
  await expect(panel.getByRole('button',{name:'Open in Unified Files ↗'})).toBeInViewport();
  await page.screenshot({path:info.outputPath('panel-saved.png')});await keep(info.outputPath('panel-saved.png'),'browser-standin-panel-saved.png');
  await panel.getByRole('button',{name:'Open in Unified Files ↗'}).click();
  const video=page.locator('video[aria-label="Timelapse-lamp-construction-timelapse.mp4"]');
  await expect(video).toBeVisible({timeout:30000});
  await expect.poll(()=>video.evaluate((element:HTMLVideoElement)=>{element.preload='auto';if(element.readyState<1)element.load();return [element.videoWidth,element.videoHeight];}),{timeout:30000}).toEqual([640,360]);
  // The retained file plays through to its end in Unified Files; the capture shows its last frame.
  await video.scrollIntoViewIfNeeded();
  const playback=await video.evaluate((element:HTMLVideoElement)=>new Promise<{ended:boolean;at:number;seekableEnd:number}>((resolve,reject)=>{
   element.muted=true;element.onended=()=>resolve({ended:element.ended,at:element.currentTime,seekableEnd:element.seekable.length?element.seekable.end(element.seekable.length-1):0});
   element.onerror=()=>reject(Error('playback failed'));element.play().catch(reject);}));
  expect(playback.ended).toBe(true);expect(playback.at).toBeCloseTo(3,1);probes.libraryPlayback=playback;
  await page.screenshot({path:info.outputPath('library-record.png')});await keep(info.outputPath('library-record.png'),'browser-standin-library-record.png');
  expect(calls).toBe(1);expect(errors).toEqual([]);
  if(process.env.TIMELAPSE_SAMPLES)await writeFile(path.join(process.env.TIMELAPSE_SAMPLES,'probes.json'),JSON.stringify({ffprobe:probes,browserDecoder:{mp4:mp4Browser}},null,1));
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
