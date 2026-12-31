import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import {FIT_PART_PREFIX} from '../../../shared/referencePaint';
import type {FitReport} from '../../../components/nodeEngine/fit/fitToReference';

/** The Build panel's stages (backlog Part K.2 item 5), each named from work that actually happened: the model's
 * block-in (parts as they arrive, clay blobs among them), shaping (sculpt strokes applied when the geometry is
 * assembled), the app's fit passes with their measured IoU, the model's visual reviews (detail), projection paint and
 * the final node count. A stage that does not apply says why. Nothing here is a timer or an estimate. */
export type BuildStageKey='block-in'|'shape'|'fit'|'detail'|'paint'|'final';
export type BuildStage={key:BuildStageKey;label:string;state:'waiting'|'active'|'done'|'skipped';detail:string};
const LABELS:Record<BuildStageKey,string>={'block-in':'Block-in',shape:'Shape',fit:'Fit',detail:'Detail',paint:'Paint',final:'Final'};

export function initialStages({reference,reviews}:{reference:boolean;reviews:number}):BuildStage[]{
 return (['block-in','shape','fit','detail','paint','final'] as const).map(key=>({key,label:LABELS[key],state:
  key==='fit'||key==='paint'?(reference?'waiting':'skipped'):key==='detail'?(reviews?'waiting':'skipped'):'waiting',
  detail:key==='fit'||key==='paint'?(reference?'':'no reference picture'):key==='detail'?(reviews?`0/${reviews} reviews`:'no visual review chosen'):''}));
}
export function advanceStage(stages:readonly BuildStage[],key:BuildStageKey,state:BuildStage['state'],detail:string):BuildStage[]{
 return stages.map(stage=>stage.key===key?{...stage,state,detail}:stage);
}

/** Clay and sculpt work in a scene's sdf parts (the app's own fit parts are counted by the fit stage, not here). */
export function sdfWork(spec:Pick<NodeSceneSpec,'parts'>){
 let blobs=0,clayParts=0,strokes=0,sculptParts=0;
 for(const part of spec.parts){
  if(part.shape!=='sdf'||!part.sdf||part.id.startsWith(FIT_PART_PREFIX))continue;
  let partBlobs=0,partStrokes=0;
  const visit=(node:unknown)=>{if(!node||typeof node!=='object')return;const item=node as {op?:string;blobs?:unknown[];strokes?:unknown[];of?:unknown[]};
   if(item.op==='blobs'&&Array.isArray(item.blobs))partBlobs+=item.blobs.length;if(item.op==='sculpt'&&Array.isArray(item.strokes))partStrokes+=item.strokes.length;
   if(Array.isArray(item.of))item.of.forEach(visit);};
  visit(part.sdf);
  if(partBlobs){blobs+=partBlobs;clayParts++;}if(partStrokes){strokes+=partStrokes;sculptParts++;}
 }
 return {parts:spec.parts.filter(part=>!part.id.startsWith(FIT_PART_PREFIX)).length,blobs,clayParts,strokes,sculptParts};
}

const plural=(n:number,word:string)=>`${n.toLocaleString()} ${word}${n===1?'':'s'}`;
/** The fit as one line: passes kept, IoU from the model's scene to the fitted one, clay and carving. */
export function fitStageDetail(report:FitReport){
 const kept=report.passes.filter(pass=>pass.kept),added=kept.reduce((sum,pass)=>sum+pass.addedBlobs,0),carved=kept.reduce((sum,pass)=>sum+pass.carvedBlobs,0);
 return `${kept.length}/${report.passes.length||kept.length} passes kept · IoU ${report.cameraIou.toFixed(2)} → ${report.iou.toFixed(2)}${added?` · +${plural(added,'clay blob')}`:''}${carved?` · ${plural(carved,'carving blob')}`:''}`;
}
/** What the panel says when the build finishes with a fit. */
export function fitNote(report:FitReport){
 const kept=report.passes.filter(pass=>pass.kept);
 return `Fitted to the reference picture from its estimated camera (yaw ${Math.round(report.camera.yaw)}°, pitch ${Math.round(report.camera.pitch)}°): silhouette IoU ${report.cameraIou.toFixed(2)} → ${report.iou.toFixed(2)} in ${plural(kept.length,'kept pass')}. The reference was projected onto ${report.painted.toLocaleString()} of ${report.surface.toLocaleString()} surface nodes it shows; the rest keep their group colours. Clay and colour are estimated from one view. Undo returns to the model's own scene.`;
}
/** The numbers a visual review receives (nodeSceneSpec referenceFitReportSchema): measurements only. */
export function fitReportForModel(report:FitReport){
 const unit=(value:number)=>Math.max(0,Math.min(1,value));
 return {method:report.method.slice(0,40),iou:unit(report.iou),cameraIou:unit(report.cameraIou),camera:{yaw:report.camera.yaw,pitch:report.camera.pitch,roll:report.camera.roll},
  passes:report.passes.slice(0,3).map(pass=>({pass:pass.pass,iouBefore:unit(pass.iouBefore),iouAfter:unit(pass.iouAfter),addedBlobs:pass.addedBlobs,carvedBlobs:pass.carvedBlobs,kept:pass.kept})),
  regions:report.regions.slice(0,8).map(region=>({kind:region.kind,pixels:region.pixels,u:unit(region.u),v:unit(region.v)})),painted:report.painted,surface:report.surface};
}
