import type {NodeScene,SceneFormation} from '../nodeScene';
import {sceneCount} from '../nodeScene';

/** Time in the Node Engine (backlog Part L). A timelapse is a list of keyed states, one per frame; the same states are
 * drawn by the engine's own renderer, so playback and export show the same nodes. Pure and deterministic: the same
 * construct and options give the same frames. */

/** GIF delays are whole hundredths of a second, so only rates that divide 100 keep exact timing. */
export const GIF_RATES=[10,20,25] as const;
export const MP4_RATES=[24,30,60] as const;
export const TIMELAPSE_SIZES={
 mp4:[[1280,720],[1920,1080],[1080,1080],[640,360]],
 gif:[[640,360],[480,270],[960,540],[600,600]],
} as const;
export const TIMELAPSE_SECONDS=[3,6,12,24] as const;
/** The Play button's own pace: 1.8 s per arrangement, 0.15 s per step of a computed simulation. */
export const playbackSecondsPerView=(simulation:boolean)=>simulation?.15:1.8;
export const MAX_TIMELAPSE_FRAMES=3600;

export function timelapseFrameCount(seconds:number,fps:number){
 const frames=Math.round(seconds*fps);
 if(!Number.isFinite(frames)||frames<1)throw Error('A timelapse needs at least one frame.');
 if(frames>MAX_TIMELAPSE_FRAMES)throw Error(`A timelapse is limited to ${MAX_TIMELAPSE_FRAMES.toLocaleString()} frames. Choose a shorter duration or a lower frame rate.`);
 return frames;
}

/** Which arrangement each frame shows: every arrangement held for an equal share, in order. */
export function arrangementFrames(views:number,frames:number):number[]{
 if(views<1||frames<views)throw Error(`${views} views need at least ${views} frames. Choose a longer duration or a higher frame rate.`);
 return Array.from({length:frames},(_,i)=>Math.floor(i*views/frames));
}

/** One part (or repeated copy set) as the model stream delivered it. */
export type BuildArrival={id:string;atMs:number};
export type ConstructionStep={atMs:number|null;parts:number[]};
export type ConstructionPlan={steps:ConstructionStep[];timed:boolean};

const baseId=(id:string)=>id.replace(/#\d+$/,'');

/** Groups the finished construct's parts into the steps they arrived in. With recorded arrival times, parts that never
 * streamed on their own (strokes, links) arrive with the finished reply. Without them, the construct's own part order
 * is used, one step per authored part, and the plan says it is not timed. */
export function constructionPlan(partIds:readonly string[],arrivals?:readonly BuildArrival[],finishedAtMs?:number):ConstructionPlan{
 const known=new Map<string,number>();arrivals?.forEach((arrival,index)=>{if(!known.has(arrival.id))known.set(arrival.id,index);});
 const matched=partIds.map(id=>known.get(id)??known.get(baseId(id)));
 // A log that does not describe this construct (under half its parts) is not used: it would invent a sequence.
 if(known.size&&matched.filter(value=>value!==undefined).length*2>=partIds.length){
  const steps:ConstructionStep[]=arrivals!.map(arrival=>({atMs:arrival.atMs,parts:[]})),rest:number[]=[];
  matched.forEach((step,part)=>{if(step===undefined)rest.push(part);else steps[step].parts.push(part);});
  const used=steps.filter(step=>step.parts.length);
  if(rest.length)used.push({atMs:Math.max(finishedAtMs??0,used.at(-1)?.atMs??0),parts:rest});
  const span=(used.at(-1)?.atMs??0)-(used[0]?.atMs??0);
  // Parts that all landed within half a second have no sequence to time.
  if(used.length>1&&span>=500)return {steps:used,timed:true};
 }
 const order=new Map<string,number[]>();
 partIds.forEach((id,part)=>{const key=baseId(id),list=order.get(key);if(list)list.push(part);else order.set(key,[part]);});
 return {steps:[...order.values()].map(parts=>({atMs:null,parts})),timed:false};
}

/** How many steps are in place on each frame. The last `hold` frames show the finished construct. Timed plans keep
 * the relative spacing of arrivals between the first and the last; the wait before the first part is left out. */
export function constructionFrames(plan:ConstructionPlan,frames:number,hold:number):number[]{
 const count=plan.steps.length,build=Math.max(1,frames-Math.max(0,hold));
 if(!count)throw Error('This construct has no parts to show arriving.');
 const first=plan.steps[0].atMs??0,last=plan.steps[count-1].atMs??0;
 return Array.from({length:frames},(_,i)=>{
  if(i>=build-1)return count;
  if(!plan.timed)return Math.min(count,Math.floor(i*count/build)+1);
  const at=first+(last-first)*i/(build-1);
  let visible=0;while(visible<count&&(plan.steps[visible].atMs??0)<=at)visible++;
  return Math.max(1,visible);
 });
}

/** The finished still at the end: up to 1.5 s, never more than a quarter of the clip. */
export const holdFrames=(frames:number,fps:number)=>Math.min(Math.round(fps*1.5),Math.floor(frames/4));

/** The nodes of these cloud parts, in the construct's own order. */
export function nodesOfParts(scene:NodeScene,parts:Iterable<number>):Uint32Array{
 if(!scene.cloud)throw Error('This construct has no part list.');
 const wanted=new Set(parts),part=scene.cloud.part;
 let count=0;for(let i=0;i<part.length;i++)if(wanted.has(part[i]))count++;
 const out=new Uint32Array(count);
 for(let i=0,at=0;i<part.length;i++)if(wanted.has(part[i]))out[at++]=i;
 return out;
}

/** A part of a finished construct as its own drawable scene: the same nodes, positions, normals, curvature and colours.
 * Interior culling is left out, since a part drawn before its neighbours arrived is not buried in them yet. */
export function sliceScene(scene:NodeScene,formationIndex:number,nodes:Uint32Array):NodeScene{
 const formation=scene.formations[formationIndex],total=sceneCount(scene),count=nodes.length;
 const pick=<T extends Float32Array|Uint32Array>(source:T,width:number)=>{const out=new (source.constructor as {new(length:number):T})(count*width);
  for(let i=0;i<count;i++){const from=nodes[i]*width,to=i*width;for(let k=0;k<width;k++)out[to+k]=source[from+k];}return out;};
 const place=new Int32Array(total).fill(-1);for(let i=0;i<count;i++)place[nodes[i]]=i;
 const remap=(links?:Uint32Array)=>{if(!links)return undefined;const out:number[]=[];for(let i=0;i<links.length;i+=2){const a=place[links[i]],b=place[links[i+1]];if(a>=0&&b>=0)out.push(a,b);}return Uint32Array.from(out);};
 // Node ranges without exact curvature, restated in the slice's own numbering.
 let inexact:Array<[number,number]>|undefined;
 if(formation.shapeInexact?.length){inexact=[];let start=-1;
  for(let i=0;i<=count;i++){const inside=i<count&&formation.shapeInexact.some(([low,high])=>nodes[i]>=low&&nodes[i]<high);
   if(inside&&start<0)start=i;else if(!inside&&start>=0){inexact.push([start,i]);start=-1;}}}
 const links=remap(formation.links),next:SceneFormation={id:formation.id,label:formation.label,description:formation.description,axes:formation.axes,
  positions:pick(formation.positions,3),...(formation.normals?{normals:pick(formation.normals,3)}:{}),...(formation.shape?{shape:pick(formation.shape,6),shapeScale:formation.shapeScale}:{}),
  ...(inexact?{shapeInexact:inexact}:{}),...(links?{links}:{}),...(formation.fit?{fit:formation.fit}:{})};
 const shared=remap(scene.links);
 return {version:1,title:scene.title,space:scene.space,legend:scene.legend,source:scene.source,formations:[next],nodes:scene.cloud?[]:Array.from(nodes,i=>scene.nodes[i]),
  ...(scene.groups?{groups:scene.groups}:{}),...(scene.basis?{basis:scene.basis}:{}),...(scene.solid!==undefined?{solid:scene.solid}:{}),...(shared?{links:shared}:{}),
  ...(scene.cloud?{cloud:{parts:scene.cloud.parts,part:pick(scene.cloud.part,1),...(scene.cloud.tints?{tints:pick(scene.cloud.tints,3)}:{})}}:{})};
}
