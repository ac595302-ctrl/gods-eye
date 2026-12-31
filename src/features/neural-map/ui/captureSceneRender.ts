import {Box3,PerspectiveCamera,Points,Vector3,type BufferGeometry,type Camera} from 'three';
import type {NeuralGraphEngineHandle} from './neuralGraphEngine';

/** Wait for this completed scene's geometry AND surface bake, never inspect an old/provisional frame.
 * A missing/hidden renderer stops the optional reviews without spending another model call. */
export async function captureCompletedScene(engine:()=>NeuralGraphEngineHandle|null,ready:()=>boolean,signal:AbortSignal){
 const pause=()=>new Promise<void>((resolve,reject)=>{
  const abort=()=>{clearTimeout(timer);reject(signal.reason||new DOMException('Stopped','AbortError'));};
  const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},50);
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
 });
 const deadline=Date.now()+30000;
 while(!ready()){signal.throwIfAborted();if(Date.now()>deadline)throw Error('Visual reviews stopped: the completed scene was not ready to inspect. Your last completed scene is preserved.');await pause();}
 for(let attempt=0;attempt<3;attempt++){
  signal.throwIfAborted();const render=captureSceneViews(engine(),signal)||await captureSceneRender(engine(),1024,signal);signal.throwIfAborted();if(render)return render;await pause();
 }
 throw Error('Visual reviews stopped: no readable render was available. Your last completed scene is preserved.');
}

/** A downscaled JPEG of what the map canvas shows now, for the Build model to look at when refining.
 * Reads the frame right after the engine draws it (the canvas does not keep its buffer), and returns
 * null rather than a blank picture. Nothing is stored. */
export async function captureSceneRender(engine:NeuralGraphEngineHandle|null,maxSide=1024,signal?:AbortSignal):Promise<{label:string;mime:'image/jpeg';data:string}|null>{
 const canvas=engine?.canvas?.();if(!canvas||!canvas.width||!canvas.height)return null;
 const scale=Math.min(1,maxSide/Math.max(canvas.width,canvas.height));
 const out=document.createElement('canvas');out.width=Math.max(1,Math.round(canvas.width*scale));out.height=Math.max(1,Math.round(canvas.height*scale));
 const context=out.getContext('2d');if(!context)return null;
 context.fillStyle='#07111c';context.fillRect(0,0,out.width,out.height);
 signal?.throwIfAborted();
 try{
  if(!engine?.readFrame?.(frame=>context.drawImage(frame,0,0,out.width,out.height)))return null;
 }catch{return null;}
 signal?.throwIfAborted();
 // A frame read after the buffer was cleared is only the background: send nothing rather than a blank image.
 const pixels=context.getImageData(0,0,out.width,out.height).data;let varied=0;
 for(let i=0;i<pixels.length;i+=4*97)if(Math.abs(pixels[i]-7)+Math.abs(pixels[i+1]-17)+Math.abs(pixels[i+2]-28)>24)varied++;
 if(varied<8)return null;
 const url=out.toDataURL('image/jpeg',.86);
 return {label:'Render of the current scene: what has been built so far, from the current camera',mime:'image/jpeg',data:url.slice(url.indexOf(',')+1)};
}

/** A picked, dropped or pasted picture as a bounded JPEG for the Build model: decoded by the browser
 * (never read as text), scaled to at most 1600 px and kept under about 2.5 MB. */
export async function referenceImage(file:File,maxSide=1600):Promise<{label:string;mime:'image/jpeg';data:string;preview:string}>{
 if(file.size>40_000_000)throw Error('That picture is over 40 MB.');
 let bitmap:ImageBitmap;try{bitmap=await createImageBitmap(file);}catch{throw Error(`${file.name} is not a picture this app can read (try PNG or JPEG).`);}
 const scale=Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
 canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
 const context=canvas.getContext('2d');if(!context)throw Error('The picture could not be prepared.');
 context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
 let quality=.88,url=canvas.toDataURL('image/jpeg',quality);
 while(url.length>3_400_000&&quality>.4){quality-=.12;url=canvas.toDataURL('image/jpeg',quality);}
 const preview=(()=>{const small=document.createElement('canvas'),s=48/Math.max(canvas.width,canvas.height);small.width=Math.max(1,Math.round(canvas.width*s));small.height=Math.max(1,Math.round(canvas.height*s));small.getContext('2d')?.drawImage(canvas,0,0,small.width,small.height);return small.toDataURL('image/jpeg',.7);})();
 return {label:`Reference picture from the operator: ${file.name.slice(0,100)}`,mime:'image/jpeg',data:url.slice(url.indexOf(',')+1),preview};
}

/** The built construct's bounds, from the node layer's drawn positions (in world space). */
export function constructBounds(engine:NeuralGraphEngineHandle|null):{center:Vector3;radius:number}|null{
 const box=new Box3(),point=new Vector3();let found=false;
 const visit=(object:unknown)=>{const item=object as Points&{children?:unknown[]};
  if(item instanceof Points&&(item.geometry as BufferGeometry).getAttribute('aMaterial')){
   const geometry=item.geometry as BufferGeometry,position=geometry.getAttribute('position'),count=Math.min(position.count,Number.isFinite(geometry.drawRange.count)?geometry.drawRange.start+geometry.drawRange.count:position.count);
   item.updateWorldMatrix(true,false);const step=Math.max(1,Math.floor(count/20000));
   for(let i=geometry.drawRange.start;i<count;i+=step){point.fromBufferAttribute(position,i).applyMatrix4(item.matrixWorld);box.expandByPoint(point);found=true;}
  }
  for(const child of item.children||[])visit(child);};
 for(const child of engine?.scene?.()?.children||[])visit(child);
 if(!found||box.isEmpty())return null;
 const center=box.getCenter(new Vector3()),radius=box.getSize(new Vector3()).length()/2;
 return radius>0?{center,radius}:null;
}

const VIEWS:ReadonlyArray<{label:string;direction:[number,number,number];up:[number,number,number]}>=[
 {label:'Front (from +Z)',direction:[0,0,1],up:[0,1,0]},{label:'Side (from +X)',direction:[1,0,0],up:[0,1,0]},{label:'Top (from +Y)',direction:[0,1,0],up:[0,0,-1]},
];
/** One labelled sheet for the Build model's review: the operator's current view plus front, side and top views of
 * the built construct, so a defect hidden from one camera (a missing back, a flat side, a wrong depth) is visible.
 * Each view is drawn and read in the same task and the operator's camera is redrawn before returning: the map on
 * screen never moves. Returns null (the caller falls back to the single current view) when there is nothing to frame. */
export function captureSceneViews(engine:NeuralGraphEngineHandle|null,signal?:AbortSignal,tile=[768,480] as const):{label:string;mime:'image/jpeg';data:string}|null{
 const canvas=engine?.canvas?.(),own=engine?.camera?.(),bounds=constructBounds(engine);
 if(!canvas||!canvas.width||!canvas.height||!engine?.readFrame||!(own instanceof PerspectiveCamera)||!bounds)return null;
 const sheet=document.createElement('canvas');sheet.width=tile[0]*2;sheet.height=tile[1]*2;
 const context=sheet.getContext('2d');if(!context)return null;
 context.fillStyle='#07111c';context.fillRect(0,0,sheet.width,sheet.height);
 const fit=(source:HTMLCanvasElement,x:number,y:number)=>{const scale=Math.min(tile[0]/source.width,tile[1]/source.height),w=source.width*scale,h=source.height*scale;context.drawImage(source,x+(tile[0]-w)/2,y+(tile[1]-h)/2,w,h);};
 const cameras:Array<{label:string;camera?:Camera}>=[{label:'Current view'}];
 for(const view of VIEWS){
  const camera=own.clone();camera.near=Math.max(1e-4,bounds.radius*.01);camera.far=bounds.radius*40;
  const distance=bounds.radius/Math.sin(camera.fov*Math.PI/360)*1.1;
  camera.position.copy(bounds.center).add(new Vector3(...view.direction).multiplyScalar(distance));camera.up.set(...view.up);camera.lookAt(bounds.center);
  camera.updateProjectionMatrix();camera.updateMatrixWorld(true);cameras.push({label:view.label,camera});
 }
 // The front, side and top views show the built construct alone: map records and their name labels, which the
 // operator may not have in view, stay out of an image that goes to a model. They are hidden for those three draws
 // only and shown again before the operator's own view is redrawn.
 const others=((engine.scene?.()?.children||[]) as Array<{name?:string;visible?:boolean}>).filter(child=>child.name!=='neural-build-presentation'&&child.visible!==false);
 const alone=(on:boolean)=>{for(const child of others)child.visible=!on;};
 let drawn=0;
 for(const [index,{label,camera}] of cameras.entries()){
  if(signal?.aborted){alone(false);signal.throwIfAborted();}
  const x=(index%2)*tile[0],y=Math.floor(index/2)*tile[1];
  try{if(camera)alone(true);if(engine.readFrame(frame=>{fit(frame,x,y);alone(false);},camera))drawn++;}catch{alone(false);return null;}
  alone(false);
  context.font='15px system-ui, sans-serif';context.fillStyle='rgba(7,17,28,.72)';context.fillRect(x+8,y+8,context.measureText(label).width+20,26);
  context.fillStyle='#d7e4ef';context.fillText(label,x+18,y+26);
 }
 if(drawn<cameras.length)return null;
 const pixels=context.getImageData(0,0,sheet.width,sheet.height).data;let varied=0;
 for(let i=0;i<pixels.length;i+=4*97)if(Math.abs(pixels[i]-7)+Math.abs(pixels[i+1]-17)+Math.abs(pixels[i+2]-28)>24)varied++;
 if(varied<32)return null;
 const url=sheet.toDataURL('image/jpeg',.86);
 return {label:'Render sheet of the current scene: the current camera (top left) and front (+Z), side (+X) and top (+Y) views of the built construct, Y up',mime:'image/jpeg',data:url.slice(url.indexOf(',')+1)};
}

