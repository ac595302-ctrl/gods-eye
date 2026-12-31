import {Box3,PerspectiveCamera,Vector3} from 'three';
import type {NodeScene} from '../../../components/nodeEngine/nodeScene';
import {isMapRecordScene} from '../../../components/nodeEngine/translators/recordShape';
import {arrangementFrames,constructionFrames,constructionPlan,GIF_RATES,holdFrames,MP4_RATES,nodesOfParts,playbackSecondsPerView,sliceScene,timelapseFrameCount,type BuildArrival} from '../../../components/nodeEngine/timelapse/schedule';
import {mp4Config,Mp4Writer} from '../../../components/nodeEngine/timelapse/mp4Encoder';
import {timelapseFileName,timelapseProvenance,type TimelapseMethod,type TimelapseProvenance,type TimelapseSource} from '../../../components/nodeEngine/timelapse/provenance';
import type {GifWorkerReply,GifWorkerRequest} from '../../../components/nodeEngine/timelapse/gif.worker';
import {constructFitFrame} from './neuralPresentationFrame';
import {checkTimelapseSources} from './timelapseAccess';
import type {BuildFrameStage} from './buildFrameStage';
import type {NeuralGraphEngineHandle} from './neuralGraphEngine';

/** The Neural Map Build adapters of backlog Part L: the construction itself, and a construct's arrangements played back.
 * Frames are drawn one at a time by the Build presentation's own renderer and handed straight to the encoder. */
export type TimelapseOptions={
 method:'construction'|'arrangements';format:'mp4'|'gif';width:number;height:number;fps:number;
 /** `playback`: the Play button's own pace (arrangements only). */
 seconds:number|'playback';
 camera:'fit'|'current';
};
/** What the Build panel knows about the construct on screen. */
export type TimelapseSubject={
 construct:{id:string;title:string;saved:boolean;recordId?:string;sourceId?:string;model?:string};
 sourceIds:readonly string[];
 /** A computed simulation (cloth): playback runs once, 0.15 s per step. */
 simulation:boolean;
 /** Arrival of each streamed part in this session's build of this construct, with the build's start and end. */
 arrivals?:{parts:readonly BuildArrival[];startedAt:number;finishedAtMs:number};
};
export type TimelapseFile={blob:Blob;name:string;provenance:TimelapseProvenance};

const BACKGROUND='#07111c';

/** Why this scene cannot be a timelapse of a kind, or '' when it can. */
export function timelapseBlocker(scene:NodeScene|null,captures:number,method:TimelapseOptions['method']):string{
 if(!scene)return 'Build or open a construct first.';
 if(isMapRecordScene(scene))return 'Timelapses of the map’s record layouts are not available yet.';
 if(captures||scene.cloud?.splat)return 'Scenes with retained captures cannot be exported as a timelapse yet.';
 if(method==='arrangements')return scene.formations.length>1?'':'This construct has one arrangement, so there is nothing to play back.';
 if(!scene.cloud||new Set(scene.cloud.part).size<2)return 'This construct has no separate parts to show arriving.';
 return '';
}

const pause=(milliseconds=0)=>new Promise<void>(resolve=>setTimeout(resolve,milliseconds));
async function settle(stage:BuildFrameStage,signal:AbortSignal){
 const started=Date.now();
 while(!stage.settled()){signal.throwIfAborted();if(!stage.alive())throw Error('The view changed while exporting. Nothing was written.');
  if(Date.now()-started>90_000)throw Error('Surface shading did not finish. Keep this window visible and try again.');await pause(10);}
}

function boundsOf(scene:NodeScene,formations:readonly number[],scale:number){
 const box=new Box3(),point=new Vector3();
 for(const index of formations){const positions=scene.formations[index].positions;
  for(let at=0;at<positions.length;at+=3)box.expandByPoint(point.set(positions[at]*scale,positions[at+1]*scale,positions[at+2]*scale));}
 return box;
}

/** One camera for the whole clip. `fit` keeps the operator's viewing angle and frames all of the construct in the
 * output's shape; `current` keeps their exact position and field of view. */
export function timelapseCamera(engine:NeuralGraphEngineHandle,bounds:Box3,width:number,height:number,mode:'fit'|'current'){
 const own=engine.camera?.() as PerspectiveCamera|undefined;
 if(!own?.isPerspectiveCamera)throw Error('The map camera is unavailable.');
 const pivot=(engine.controls?.() as {target?:Vector3}|null|undefined)?.target;
 const camera=own.clone();camera.aspect=width/height;
 const target=pivot?pivot.clone():bounds.getCenter(new Vector3());
 if(mode==='fit'){
  const direction=own.position.clone().sub(target);
  if(direction.lengthSq()<1e-9)direction.set(0,0,1);
  direction.normalize();
  // The framing helper keeps a level horizon, so a view from straight above or below is tipped slightly.
  if(Math.hypot(direction.x,direction.z)<.05)direction.set(0,Math.sign(direction.y)||1,.08).normalize();
  const fit=constructFitFrame(bounds,width,height,direction);
  if(!fit)throw Error('This construct could not be framed.');
  camera.position.set(fit.position.x,fit.position.y,fit.position.z);target.set(fit.target.x,fit.target.y,fit.target.z);
  camera.up.set(0,1,0);camera.lookAt(target);
 }
 // The same rule the view uses for large constructs: a near plane a tenth of the way to the nearest point keeps depth
 // precise, and the far plane covers the far side.
 const radius=bounds.getSize(new Vector3()).length()/2,distance=camera.position.distanceTo(bounds.getCenter(new Vector3())),gap=distance-radius;
 if(gap>camera.far*.2)camera.near=Math.max(camera.near,gap*.1);
 camera.far=Math.max(camera.far,(distance+radius)*1.5);
 camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
 return {camera,target};
}

class GifWriter{
 private worker=new Worker(new URL('../../../components/nodeEngine/timelapse/gif.worker.ts',import.meta.url),{type:'module'});
 private waiting?:{resolve(reply:GifWorkerReply):void;reject(error:Error):void};
 constructor(){
  this.worker.onmessage=(event:MessageEvent<GifWorkerReply>)=>{const entry=this.waiting;this.waiting=undefined;if(event.data.type==='error')entry?.reject(Error(event.data.message));else entry?.resolve(event.data);};
  this.worker.onerror=()=>{const entry=this.waiting;this.waiting=undefined;entry?.reject(Error('The GIF encoder stopped.'));};
 }
 send(message:GifWorkerRequest,signal:AbortSignal,transfer:Transferable[]=[]){
  signal.throwIfAborted();
  return new Promise<GifWorkerReply>((resolve,reject)=>{
   const abort=()=>{this.waiting=undefined;reject(signal.reason||new DOMException('Stopped','AbortError'));};
   signal.addEventListener('abort',abort,{once:true});
   this.waiting={resolve:reply=>{signal.removeEventListener('abort',abort);resolve(reply);},reject:error=>{signal.removeEventListener('abort',abort);reject(error);}};
   this.worker.postMessage(message,transfer);
  });
 }
 close(){this.worker.terminate();this.waiting=undefined;}
}

/** Draws and encodes the timelapse. Nothing is downloaded or saved here. */
export async function renderBuildTimelapse(input:{stage:BuildFrameStage;engine:NeuralGraphEngineHandle;options:TimelapseOptions;subject:TimelapseSubject;signal:AbortSignal;onProgress(message:string,fraction?:number):void;request?:typeof fetch}):Promise<TimelapseFile>{
 const {stage,engine,options,subject,signal,onProgress}=input,{scene,scale}=stage,{width,height,fps,format}=options;
 const blocked=timelapseBlocker(scene,stage.captures,options.method);
 if(blocked)throw Error(blocked);
 if(!(format==='gif'?GIF_RATES as readonly number[]:MP4_RATES as readonly number[]).includes(fps))throw Error(`${format.toUpperCase()} does not support ${fps} frames per second exactly.`);
 if(width%2||height%2||width<64||height<64||width>1920||height>1920)throw Error('Choose an even size from 64 to 1920 pixels.');

 // A construction is shown in the construct's first view, the one its parts were placed for.
 const views=scene.formations.length,built=0;
 const arrivals=subject.arrivals;
 const plan=options.method==='construction'?constructionPlan(scene.cloud!.parts.map(part=>part.id),arrivals?.parts,arrivals?.finishedAtMs):null;
 const seconds=options.seconds==='playback'?(plan?6:views*playbackSecondsPerView(subject.simulation)):options.seconds;
 const frames=timelapseFrameCount(seconds,fps);
 // What each frame shows: a number of arrived steps, or an arrangement.
 const timeline=plan?constructionFrames(plan,frames,holdFrames(frames,fps)):arrangementFrames(views,frames);

 onProgress('Checking source access');
 const sources:TimelapseSource[]=await checkTimelapseSources([...subject.sourceIds,...(subject.construct.recordId?[subject.construct.recordId]:[])],'export',signal,input.request);
 const construct=sources.find(source=>source.recordId===subject.construct.recordId);

 const config=format==='mp4'?await mp4Config(width,height,fps):null;
 if(format==='mp4'&&!config)throw Error('This runtime has no H.264 video encoder for that size. Choose a smaller size, or GIF.');

 const bounds=boundsOf(scene,plan?[built]:Array.from({length:views},(_,index)=>index),scale);
 const {camera,target}=timelapseCamera(engine,bounds,width,height,options.camera);
 const method:TimelapseMethod=plan?(plan.timed?'construction-arrival':'construction-part-order'):'arrangements';
 const provenance=timelapseProvenance({method,
  construct:{...subject.construct,...(construct?{revision:construct.revision}:{}),nodes:scene.cloud?.part.length??scene.nodes.length},
  sources:sources.filter(source=>source.recordId!==subject.construct.recordId),
  timeRange:plan?.timed&&arrivals?{start:new Date(arrivals.startedAt+plan.steps[0].atMs!).toISOString(),end:new Date(arrivals.startedAt+plan.steps.at(-1)!.atMs!).toISOString()}:null,
  output:{format,codec:config?.codec||'gif89a',width,height,fps,frames,seconds:frames/fps},
  camera:{position:camera.position.toArray(),target:target.toArray(),fov:camera.fov},
  createdAt:new Date().toISOString()});
 const comment=JSON.stringify(provenance),title=`${subject.construct.title} · ${method==='arrangements'?'arrangements':'construction'} timelapse`;

 const sheet=document.createElement('canvas');sheet.width=width;sheet.height=height;
 const paint=sheet.getContext('2d',{willReadFrequently:format==='gif',alpha:false});
 if(!paint)throw Error('The frame canvas is unavailable.');
 const draw=()=>{
  paint.fillStyle=BACKGROUND;paint.fillRect(0,0,width,height);let drawn=false;
  const rendered=stage.render(width,height,camera,picture=>{if(picture.width!==width||picture.height!==height)return;paint.drawImage(picture,0,0);drawn=true;});
  if(!rendered||!drawn)throw Error('The map renderer could not draw at that size. Choose a smaller size.');
 };

 // Each step of a construction: its parts' nodes as their own drawable scene, cut when first needed.
 const slice=(step:number)=>sliceScene(scene,built,nodesOfParts(scene,plan!.steps[step].parts));
 let shown:number|null=null;
 const show=async(state:number)=>{
  if(plan){
   if(state>=plan.steps.length){stage.clear(bounds);stage.append(scene,built);}
   else{
    let from=shown??0;
    if(shown===null||state<shown){stage.clear(bounds);from=0;}
    // One part set at a time, baked before the next, as the live build did.
    for(let step=from;step<state;step++){stage.append(slice(step),0);await settle(stage,signal);}
   }
  }else{stage.clear();stage.append(scene,state);}
  shown=state;
  await settle(stage,signal);
 };

 const gif=format==='gif'?new GifWriter():null;let video:Mp4Writer|null=null;
 stage.lock(true);
 try{
  if(gif)await gif.send({type:'start',width,height,comment},signal);else video=new Mp4Writer(config!,fps);
  for(let index=0;index<frames;index++){
   signal.throwIfAborted();
   if(!stage.alive())throw Error('The view changed while exporting. Nothing was written.');
   const state=timeline[index];
   if(state!==shown){await show(state);draw();}
   if(gif){const pixels=paint.getImageData(0,0,width,height).data.buffer as ArrayBuffer;await gif.send({type:'frame',pixels,delayHundredths:100/fps},signal,[pixels]);}
   else await video!.add(sheet,signal);
   onProgress(`Frame ${(index+1).toLocaleString()} of ${frames.toLocaleString()}${plan?` · ${Math.min(state,plan.steps.length)} of ${plan.steps.length} steps in place`:` · view ${state+1} of ${views}`}`,(index+1)/frames);
   // Let the panel paint its progress and take a Stop.
   if(index%3===0)await pause();
  }
  onProgress('Writing the file');
  let blob:Blob;
  if(gif){const reply=await gif.send({type:'finish'},signal);if(reply.type!=='file')throw Error('The GIF encoder returned no file.');blob=new Blob(reply.parts as BlobPart[],{type:'image/gif'});}
  else blob=await video!.finish({title,comment});
  signal.throwIfAborted();
  return {blob,name:timelapseFileName(subject.construct.title,method,format),provenance};
 }finally{
  gif?.close();video?.close();
  // Unlock first, so the view is redrawn exactly as it was (records the map draws stay with the map).
  stage.lock(false);stage.restore();
 }
}

export function downloadTimelapse(file:TimelapseFile){
 const url=URL.createObjectURL(file.blob),link=document.createElement('a');link.href=url;link.download=file.name;document.body.appendChild(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),30_000);
}
