import {MAX_SPEC_PARTS,countSceneSpecNodes,type NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import {FIT_PART_PREFIX,encodePaintMask} from '../../../shared/referencePaint';
export {FIT_PART_PREFIX,withoutFit} from '../../../shared/referencePaint';
import type {NodeScene} from '../nodeScene';
import type {FitCamera} from './fitCamera';
import {planPass,renderConstruct,searchCamera,type CameraFit,type ConstructNodes,type PassPlan,type ReferenceMask} from './fitPasses';
import {iou,maskArea,nodeSpacing} from './silhouette';

/** Fit to the reference (backlog Part K.2), run by the host after a Build with a reference picture: the reference's
 * camera is estimated from the construct's silhouette, then a bounded number of passes add clay where the construct
 * misses the picture's subject and carve where it covers background, each measured (silhouette IoU before and after)
 * and kept only when it helps. Last, the picture is projected onto the surface it sees (projection paint).
 *
 * Every addition is ordinary scene data: sdf parts of blobs (cut parts for carving), ids starting `app-fit-`, in the
 * group the clay extends, labelled as estimated from one view; the paint is the scene's `paint`. So the result is
 * drawn, saved, exported and refined like any construct, and Undo returns to the model's own scene. */
export const MAX_FIT_PASSES=3;
export type ReferenceAnalysis=ReferenceMask&{
 /** What separated the subject from its background, and how clearly (0 to 1). */
 method:string;colourSeparation:number;depthSeparation:number|null;
 /** The picture at the analysis size, for projection paint: JPEG base64, its label and the original's SHA-256. */
 texture:{mime:'image/jpeg';width:number;height:number;data:string};source:string;image?:string;
};
export type FitPass={pass:number;iouBefore:number;iouAfter:number;addedBlobs:number;carvedBlobs:number;missingPixels:number;extraPixels:number;kept:boolean};
export type FitReport={camera:FitCamera;cameraIou:number;depthAgreement:number|null;passes:FitPass[];iou:number;
 method:string;colourSeparation:number;depthSeparation:number|null;painted:number;surface:number;regions:PassPlan['regions']};
export type FitStage={stage:'camera'|'fit'|'paint';message:string;pass?:number;passes?:number;iou?:number};

/** What the fit needs from a built scene, as plain typed arrays (cheap to take; sent to the fit worker as they are). */
export type SceneArrays={positions:Float32Array;normals:Float32Array;hidden?:Uint8Array;part:Uint32Array;partGroup:Int32Array;fit:{scale:number;centre:[number,number,number]}};
export function sceneArrays(spec:NodeSceneSpec,scene:NodeScene):SceneArrays|null{
 const view=spec.arrangements.findIndex(arrangement=>arrangement.layout==='as-built'),formation=scene.formations[view],cloud=scene.cloud;
 if(view<0||!formation||!cloud||!formation.normals)return null;
 const groupIndex=new Map(spec.groups.map((item,index)=>[item.id,index]));
 return {positions:formation.positions,normals:formation.normals,...(formation.hidden?{hidden:formation.hidden}:{}),part:cloud.part,partGroup:Int32Array.from(cloud.parts.map(part=>groupIndex.get(part.group||'')??0)),fit:formation.fit?{scale:formation.fit.scale,centre:[...formation.fit.centre] as [number,number,number]}:{scale:1,centre:[0,0,0]}};
}
/** The construct's surface nodes in scene coordinates (as built, the spec's own units), with each node's group. */
export function nodesFromArrays(arrays:SceneArrays):ConstructNodes{
 const count=arrays.part.length,{scale,centre}=arrays.fit,points=new Float32Array(count*3),skip=new Uint8Array(count),group=new Int32Array(count),normal=arrays.normals;
 for(let i=0;i<count;i++){
  for(let k=0;k<3;k++)points[i*3+k]=arrays.positions[i*3+k]/scale+centre[k];
  skip[i]=arrays.hidden?.[i]||(normal[i*3]===0&&normal[i*3+1]===0&&normal[i*3+2]===0)?1:0;
  group[i]=arrays.partGroup[arrays.part[i]];
 }
 return {points,count,skip,group,spacing:nodeSpacing(points,count,skip)};
}
export function constructNodes(spec:NodeSceneSpec,scene:NodeScene):ConstructNodes|null{const arrays=sceneArrays(spec,scene);return arrays?nodesFromArrays(arrays):null;}

/** The fit's heavy steps: in the page's worker in the app (fit/analyseReference.ts), here by default (tests). */
export type FitCompute={
 camera(arrays:SceneArrays,reference:ReferenceMask):Promise<{fit:CameraFit;visible:number}>;
 plan(arrays:SceneArrays,reference:ReferenceMask,camera:FitCamera):Promise<{plan:PassPlan;visible:number;constructPixels:number}>;
 measure(arrays:SceneArrays,reference:ReferenceMask,camera:FitCamera):Promise<number>;
};
const visibleOf=(nodes:ConstructNodes)=>nodes.count-maskArea(nodes.skip||[]);
export const localFitCompute:FitCompute={
 camera:async(arrays,reference)=>{const nodes=nodesFromArrays(arrays);return {fit:searchCamera(nodes,reference),visible:visibleOf(nodes)};},
 plan:async(arrays,reference,camera)=>{const nodes=nodesFromArrays(arrays);return {plan:planPass(nodes,reference,camera),visible:visibleOf(nodes),constructPixels:maskArea(renderConstruct(nodes,camera,reference.width,reference.height,nodes.spacing).mask)};},
 measure:async(arrays,reference,camera)=>{const nodes=nodesFromArrays(arrays);return iou(renderConstruct(nodes,camera,reference.width,reference.height,nodes.spacing).mask,reference.mask);},
};

const round=(value:number,digits=4)=>Number(value.toFixed(digits));
/** The planned clay as scene parts, sized by how much of the picture it covers, within the node budget. */
export function applyFitPlan(spec:NodeSceneSpec,plan:PassPlan,pass:number,{visibleNodes,constructPixels,maxNodes,scale}:{visibleNodes:number;constructPixels:number;maxNodes:number;scale:number}):{spec:NodeSceneSpec;added:number;carved:number}{
 const room=Math.max(0,maxNodes-countSceneSpecNodes(spec)),pieces:NodeSceneSpec['parts']=[];
 const share=(pixels:number)=>Math.max(400,Math.min(120000,Math.round(visibleNodes*pixels/Math.max(1,constructPixels)*1.25)));
 // Clay blends over a typical blob's radius, so added clay reads as one smooth mass, not a string of beads.
 const blend=(blobs:number[][],share=1)=>{const radii=blobs.map(blob=>blob[3]).sort((a,b)=>a-b);return round(share*radii[radii.length>>1],6);};
 const extent=(blobs:number[][])=>{const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  for(const b of blobs)for(let k=0;k<3;k++){low[k]=Math.min(low[k],b[k]-b[3+k]);high[k]=Math.max(high[k],b[k]+b[3+k]);}
  return [0,1,2].map(k=>round(Math.max(1e-4,high[k]-low[k]),5)) as [number,number,number];};
 const note=['Made by','The app, fitting the construct to the reference picture (estimated from one view)'] as [string,string];
 for(const clay of plan.add){
  if(!clay.blobs.length)continue;const group=spec.groups[clay.group]||spec.groups[0];
  const pixels=clay.blobs.reduce((sum,b)=>sum+Math.PI*b[3]*b[4]*scale*scale,0);
  pieces.push({id:`${FIT_PART_PREFIX}add-${pass}-${group.id}`.slice(0,80),label:`Fitted clay, pass ${pass}`,group:group.id,shape:'sdf',size:extent(clay.blobs),at:[0,0,0],count:share(pixels),details:[note],
   sdf:{op:'blobs',rotate:plan.rotate,blend:blend(clay.blobs),blobs:clay.blobs as never}});
 }
 if(plan.carve.length)pieces.push({id:`${FIT_PART_PREFIX}carve-${pass}`,label:`Fitted carving, pass ${pass}`,group:spec.groups[0].id,shape:'sdf',cut:true,size:extent(plan.carve),at:[0,0,0],count:Math.min(60000,Math.max(400,Math.round(.35*share(plan.carve.reduce((sum,b)=>sum+Math.PI*b[3]*b[4]*scale*scale,0))))),details:[note],
  sdf:{op:'blobs',rotate:plan.rotate,blend:blend(plan.carve,.6),blobs:plan.carve as never}});
 // A carving part shows only its walls inside material, so it takes about a third of the nodes its area would.
 // Scale every new part down together if the budget is short (none are added when there is no room at all).
 const wanted=pieces.reduce((sum,piece)=>sum+piece.count,0);
 if(!wanted||room<pieces.length*100||spec.parts.length+pieces.length>MAX_SPEC_PARTS)return {spec,added:0,carved:0};
 if(wanted>room)for(const piece of pieces)piece.count=Math.max(100,Math.floor(piece.count*room/wanted));
 const added=plan.add.reduce((sum,clay)=>sum+clay.blobs.length,0);
 return {spec:{...spec,parts:[...spec.parts,...pieces]},added,carved:plan.carve.length};
}

/** Fits a built construct to an analysed reference. `build` rebuilds a spec the way the host shows it. */
export async function fitToReference({spec,scene,reference,build,maxNodes,passes=MAX_FIT_PASSES,signal,onStage,compute=localFitCompute}:{spec:NodeSceneSpec;scene:NodeScene;reference:ReferenceAnalysis;build:(spec:NodeSceneSpec)=>Promise<NodeScene>;maxNodes:number;passes?:number;signal?:AbortSignal;onStage?:(stage:FitStage)=>void;compute?:FitCompute}):Promise<{spec:NodeSceneSpec;scene:NodeScene;report:FitReport}>{
 let arrays=sceneArrays(spec,scene);
 if(!arrays)throw Error('this construct has no as-built surface to compare');
 onStage?.({stage:'camera',message:'Estimating the reference camera'});signal?.throwIfAborted();
 const {fit:found}=await compute.camera(arrays,reference),camera=found.camera;signal?.throwIfAborted();
 onStage?.({stage:'camera',message:`Reference camera found: yaw ${Math.round(camera.yaw)}°, pitch ${Math.round(camera.pitch)}°, silhouette IoU ${found.iou.toFixed(2)}`,iou:found.iou});
 const history:FitPass[]=[];let current=spec,regions:PassPlan['regions']=[];
 for(let pass=1;pass<=passes;pass++){
  signal?.throwIfAborted();
  const {plan,visible,constructPixels}=await compute.plan(arrays,reference,camera);regions=plan.regions;signal?.throwIfAborted();
  onStage?.({stage:'fit',pass,passes,iou:plan.iou,message:`Fit pass ${pass}/${passes}: silhouette IoU ${plan.iou.toFixed(3)}, ${plan.missingPixels.toLocaleString()} px missing, ${plan.extraPixels.toLocaleString()} px extra`});
  if(plan.iou>=.97||(!plan.add.length&&!plan.carve.length))break;
  const next=applyFitPlan(current,plan,pass,{visibleNodes:visible,constructPixels,maxNodes,scale:camera.scale});
  if(next.spec===current)break;
  const built=await build(next.spec);signal?.throwIfAborted();
  const nextArrays=sceneArrays(next.spec,built);if(!nextArrays)break;
  const after=await compute.measure(nextArrays,reference,camera),kept=after>plan.iou+.002;signal?.throwIfAborted();
  history.push({pass,iouBefore:round(plan.iou),iouAfter:round(after),addedBlobs:next.added,carvedBlobs:next.carved,missingPixels:plan.missingPixels,extraPixels:plan.extraPixels,kept});
  onStage?.({stage:'fit',pass,passes,iou:after,message:`Fit pass ${pass}/${passes}: IoU ${plan.iou.toFixed(3)} → ${after.toFixed(3)}, +${next.added} clay blobs, ${next.carved} carving blobs${kept?'':' (not kept: no gain)'}`});
  if(!kept)break;
  current=next.spec;arrays=nextArrays;
  if(after-plan.iou<.003)break;
 }
 // Projection paint from the same camera, then the final build (the shown scene).
 signal?.throwIfAborted();
 onStage?.({stage:'paint',message:'Projecting the reference onto the surface it shows'});
 const painted:NodeSceneSpec={...current,paint:{source:reference.source.slice(0,200),...(reference.image?{image:reference.image}:{}),texture:reference.texture,mask:encodePaintMask(reference.mask),camera:{...camera}}};
 const finalScene=await build(painted);signal?.throwIfAborted();
 const finalArrays=sceneArrays(painted,finalScene),finalIou=finalArrays?await compute.measure(finalArrays,reference,camera):history.filter(item=>item.kept).at(-1)?.iouAfter??found.iou;
 let paintedNodes=0,surface=0;const tints=finalScene.cloud?.tints,normals=finalArrays?.normals,hidden=finalArrays?.hidden;
 if(tints)for(let i=0;i<tints.length;i+=3)if(!Number.isNaN(tints[i]))paintedNodes++;
 if(normals)for(let i=0;i<normals.length/3;i++)if(!hidden?.[i]&&(normals[i*3]!==0||normals[i*3+1]!==0||normals[i*3+2]!==0))surface++;
 onStage?.({stage:'paint',message:`Painted ${paintedNodes.toLocaleString()} of ${surface.toLocaleString()} surface nodes (those the reference shows); the rest keep their group colours`});
 return {spec:painted,scene:finalScene,report:{camera,cameraIou:round(found.iou),depthAgreement:found.depthAgreement===null?null:round(found.depthAgreement,3),passes:history,iou:round(finalIou),
  method:reference.method,colourSeparation:reference.colourSeparation,depthSeparation:reference.depthSeparation,painted:paintedNodes,surface,regions}};
}
