import {NodePreviewValidator,previewArrangement,type NodePreviewEvent,type NodeBuildHeader} from '../../../shared/nodeBuildPreview';
import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import {fitFrame,validateNodeScene,type NodeScene} from '../../../components/nodeEngine/nodeScene';
import type {BackgroundJob} from '../../../components/nodeEngine/buildInBackground';
import type {BuildArrival} from '../../../components/nodeEngine/timelapse/schedule';
/** Ephemeral run owner. One worker and a bounded set of sampled chunks; no store,
 * no saved partials. The same samples are reused by final checked geometry. */
export class LiveNodeBuild{
 readonly validator:NodePreviewValidator;readonly chunks:NodeScene[]=[];
 private worker?:Worker;private next=0;private pending?:{id:number;resolve(scene:NodeScene):void;reject(error:Error):void;cleanup():void};
 private listeners=new Set<()=>void>();private evidenceIds:string[]=[];private disposed=false;
 /** Where streamed geometry lands (22 Nov): a refinement streams at its construct's place, fitted as that
  * construct was; an addition at the offset it will take, fitted to its first chunk. Without a placement, chunks keep
  * the model's own units (a fresh build, framed on its own). */
 private placement?:{offset:[number,number,number];scale:number;fit?:{scale:number;centre:[number,number,number]}};
 /** When each streamed part was taken from the model's stream (before it is sampled), for the construction
  * timelapse. Times are from the run's start. */
 readonly arrivals:BuildArrival[]=[];readonly startedAt=Date.now();private readonly startedClock=performance.now();
 elapsedMs(){return performance.now()-this.startedClock;}
 constructor(readonly limit:number,readonly model:string,placement?:{offset:[number,number,number];scale:number;fit?:{scale:number;centre:[number,number,number]}}){this.validator=new NodePreviewValidator(limit);this.placement=placement;}
 private place(scene:NodeScene){
  const place=this.placement;if(!place)return scene;
  if(!place.fit){const frame=fitFrame(scene.formations[0].positions);place.fit={scale:frame.scale,centre:frame.centre};}
  const {scale:fitScale,centre}=place.fit,k=fitScale*place.scale;
  for(const formation of scene.formations){const p=formation.positions;
   for(let i=0;i<p.length;i+=3)for(let axis=0;axis<3;axis++)p[i+axis]=(p[i+axis]-centre[axis])*k+place.offset[axis];
   if(formation.shape)formation.shapeScale=(formation.shapeScale??1)/k;}
  return scene;
 }
 get header():NodeBuildHeader|undefined{return this.validator.header;}
 subscribe(listener:()=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener);};}
 private job(job:BackgroundJob,signal:AbortSignal):Promise<NodeScene>{
  signal.throwIfAborted();if(this.disposed)throw Error('Build preview closed.');if(this.pending)throw Error('A geometry chunk is already running.');
  if(!this.worker){this.worker=new Worker(new URL('../../../components/nodeEngine/sceneWorker.ts',import.meta.url),{type:'module'});this.worker.onmessage=event=>{const entry=this.pending;if(!entry||entry.id!==event.data.id)return;this.pending=undefined;entry.cleanup();if(event.data.error||!event.data.scene)entry.reject(Error(event.data.error||'Empty geometry chunk.'));else entry.resolve(event.data.scene);};this.worker.onerror=()=>this.dispose(Error('The streaming geometry worker stopped.'));}
  return new Promise((resolve,reject)=>{const id=++this.next;const aborted=()=>this.dispose(new DOMException('Stopped','AbortError'));const cleanup=()=>signal.removeEventListener('abort',aborted);this.pending={id,resolve,reject,cleanup};signal.addEventListener('abort',aborted,{once:true});try{this.worker!.postMessage({id,job});}catch(error){this.dispose(error instanceof Error?error:Error('Geometry could not be sent.'));}});
 }
 async accept(raw:NodePreviewEvent,signal:AbortSignal){
  const arrivedAt=Math.round(this.elapsedMs()),event=this.validator.accept(raw);if(!event)return;if(event.type==='preview-start'){this.evidenceIds=event.evidenceIds;return;}
  const spec:NodeSceneSpec={...this.header!,parts:event.type==='preview-part'?[event.part]:[],points:event.type==='preview-point'?[event.point]:[],links:[],arrangements:[previewArrangement]};
  const scene=await this.job({kind:'spec',spec,evidenceIds:this.evidenceIds,model:this.model,sourceCoordinates:true,cacheSamples:true},signal);
  signal.throwIfAborted();const problems=validateNodeScene(scene);if(problems.length)throw Error(problems[0]);this.chunks.push(this.place(scene));
  this.arrivals.push({id:event.type==='preview-part'?event.part.id:event.point.id,atMs:arrivedAt});for(const listener of this.listeners)listener();
 }
 /** checkContact: the model's finished scene is measured for floating pieces (partContact.ts); fit passes skip it. */
 async finish(spec:NodeSceneSpec,evidenceIds:string[],signal:AbortSignal,sourceCoordinates=false,checkContact=false){return this.job({kind:'spec',spec,evidenceIds,model:this.model,cacheSamples:true,sourceCoordinates,checkContact},signal);}
 dispose(reason=Error('Build preview closed.')){if(this.disposed)return;this.disposed=true;this.worker?.terminate();this.worker=undefined;const entry=this.pending;this.pending=undefined;if(entry){entry.cleanup();entry.reject(reason);}this.listeners.clear();this.chunks.length=0;}
}
