import {MAX_SPEC_NODES,type NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import type {NodeScene,SceneFormation} from '../nodeScene';

/** Map records placed on a shape (owner request, 16 Nov): a loaded map of any size can take the form a request
 * describes. The model only designs the shape, from the request text; it never receives the records. The app then
 * places every loaded record on that shape. Records keep their ids, groups and recorded links; the shape is a
 * presentation, never a measurement, a relationship or a change to a record. */
export const SHAPED_RECORDS_SOURCE='Records loaded on this Neural Map · placed on a shape';
export const MAP_RECORDS_SOURCE='Records loaded on this Neural Map';
export const isMapRecordScene=(scene:Pick<NodeScene,'source'>|null|undefined)=>scene?.source===MAP_RECORDS_SOURCE||scene?.source===SHAPED_RECORDS_SOURCE;

const PART_MAX=120000;
const partNodes=(part:NodeSceneSpec['parts'][number])=>(part.repeat?.times||1)*(part.mirror?2:1);

/** The same shape with its sampled parts rescaled so the whole shape has about `target` nodes, keeping each part's
 * share (the model sets counts by surface area). Points and strokes keep their nodes. */
export function scaleSpecToCount(spec:NodeSceneSpec,target:number):NodeSceneSpec{
 const fixed=spec.points.length+(spec.strokes||[]).reduce((sum,stroke)=>sum+stroke.path.length,0);
 const sampled=spec.parts.reduce((sum,part)=>sum+part.count*partNodes(part),0);
 if(!sampled)return spec;
 const wanted=Math.max(1,Math.min(MAX_SPEC_NODES-fixed,Math.round(target))-fixed),factor=wanted/sampled;
 return {...spec,parts:spec.parts.map(part=>({...part,count:Math.max(1,Math.min(PART_MAX,Math.round(part.count*factor)))}))};
}

/** Visible node indices of a built shape, grouped by part in builder order (each part's prefix is evenly spread). */
function shapeSlots(shape:NodeScene){
 const formation=shape.formations[0],count=formation.positions.length/3,parts=new Map<number,number[]>();
 for(let index=0;index<count;index++){
  if(formation.hidden?.[index])continue;
  const part=shape.cloud?shape.cloud.part[index]:0;
  let list=parts.get(part);if(!list)parts.set(part,list=[]);list.push(index);
 }
 return [...parts.entries()].sort((a,b)=>a[0]-b[0]).map(([,list])=>list);
}
export const shapeCapacity=(shape:NodeScene)=>shapeSlots(shape).reduce((sum,list)=>sum+list.length,0);

/** Bounding-box centre and largest half-extent of the given positions. */
function extent(positions:Float32Array,indices?:readonly number[]){
 const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 const visit=(index:number)=>{for(let axis=0;axis<3;axis++){const value=positions[index*3+axis];if(value<low[axis])low[axis]=value;if(value>high[axis])high[axis]=value;}};
 if(indices)indices.forEach(visit);else for(let index=0;index<positions.length/3;index++)visit(index);
 const centre=low.map((value,axis)=>Number.isFinite(value)?(value+high[axis])/2:0),half=Math.max(0,...low.map((value,axis)=>Number.isFinite(value)?(high[axis]-value)/2:0));
 return {centre,half};
}

/** The shape turned a quarter turn so its thinnest side runs along the view axis (z), when it is clearly thinner than
 * its depth. A model builds objects upright (Y up), so a ring lying flat or a badge on its back would otherwise show
 * the map only its edge: a line of records instead of the shape. */
export function faceViewer(positions:Float32Array):Float32Array{
 const size=[0,1,2].map(axis=>{let low=Infinity,high=-Infinity;for(let index=axis;index<positions.length;index+=3){const value=positions[index];if(value<low)low=value;if(value>high)high=value;}return high>low?high-low:0;});
 const thinnest=size.indexOf(Math.min(...size));
 if(thinnest===2||size[thinnest]>=size[2]*.8)return positions;
 const out=new Float32Array(positions.length);
 for(let index=0;index<positions.length;index+=3){
  const x=positions[index],y=positions[index+1],z=positions[index+2];
  // Thin along y: tip it back (y -> z). Thin along x: turn it (x -> z). Both are rotations, so the shape is not mirrored.
  if(thinnest===1){out[index]=x;out[index+1]=-z;out[index+2]=y;}else{out[index]=-z;out[index+1]=y;out[index+2]=x;}
 }
 return out;
}

/** Every record of `records` (a map-records scene) placed on `shape`, as a new first arrangement. The records'
 * existing arrangements follow it, so "As connected" returns each record to where the map had it.
 * Throws when the shape has fewer visible positions than there are records. */
/** Where the shape is drawn: a centre, the largest half-extent it may take, and the view's axes (right, up, towards the
 * viewer), so it faces the camera and fills the visible area without the camera moving. */
export type ShapeFrame={centre:[number,number,number];half:number;right:[number,number,number];up:[number,number,number];back:[number,number,number]};
type V3=[number,number,number];
const unit=(v:V3):V3=>{const n=Math.hypot(v[0],v[1],v[2])||1;return [v[0]/n,v[1]/n,v[2]/n];};
const cross=(a:V3,b:V3):V3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
/** The frame for the current camera: centred in the visible band (NDC low..high, above the Build panel) at the orbit
 * target's depth, using `fill` of the smaller visible half-extent. Returns undefined for a degenerate camera. */
export function viewShapeFrame(camera:V3,target:V3,aspect:number,band:{low:number;high:number}={low:-1,high:1},fov=50,fill=.8):ShapeFrame|undefined{
 const offset:V3=[camera[0]-target[0],camera[1]-target[1],camera[2]-target[2]],distance=Math.hypot(...offset);
 if(!(distance>0)||!Number.isFinite(distance)||!(aspect>0))return;
 const back=unit(offset);let right=cross([0,1,0],back);if(Math.hypot(...right)<1e-6)right=[1,0,0];right=unit(right);const up=cross(back,right);
 const tangent=Math.tan(fov*Math.PI/360),mid=(band.low+band.high)/2,halfHeight=distance*tangent*(band.high-band.low)/2,halfWidth=distance*tangent*aspect;
 const shift=distance*tangent*mid,centre:V3=[target[0]+up[0]*shift,target[1]+up[1]*shift,target[2]+up[2]*shift];
 return {centre,half:fill*Math.min(halfHeight,halfWidth),right,up,back};
}

export function placeRecordsOnShape(records:NodeScene,shape:NodeScene,title:string,frame?:ShapeFrame):NodeScene{
 const count=records.nodes.length;
 if(records.cloud||!count)throw Error('Only loaded map records can be placed on a shape.');
 const slots=shapeSlots(shape),capacity=slots.reduce((sum,list)=>sum+list.length,0);
 if(capacity<count)throw Error(`The shape has ${capacity.toLocaleString()} positions for ${count.toLocaleString()} records.`);
 // Each part takes its share of the records (largest remainder), from the evenly spread front of its nodes.
 const exact=slots.map(list=>list.length*count/capacity),take=exact.map(Math.floor);
 let left=count-take.reduce((sum,value)=>sum+value,0);
 for(const index of exact.map((value,index)=>[value-Math.floor(value),index]).sort((a,b)=>b[0]-a[0]).map(([,index])=>index)){if(!left)break;if(take[index]<slots[index].length){take[index]++;left--;}}
 const shapePositions=faceViewer(shape.formations[0].positions);
 // Within a part, top to bottom, so records of one type fill one region instead of scattering across the shape.
 const chosen=slots.flatMap((list,part)=>list.slice(0,take[part]).sort((a,b)=>shapePositions[b*3+1]-shapePositions[a*3+1]||shapePositions[a*3]-shapePositions[b*3]));
 // Records ordered by type (group), then by their map order, so types occupy neighbouring positions.
 const groupOrder=new Map((records.groups||[]).map((group,index)=>[group.id,index]));
 const order=records.nodes.map((_,index)=>index).sort((a,b)=>(groupOrder.get(records.nodes[a].group||'')??1e9)-(groupOrder.get(records.nodes[b].group||'')??1e9)||a-b);
 // Fit the shape over the area the records already occupy on the map, so the camera stays where the operator is.
 // With a view frame, the shape faces the camera and fills the visible area; otherwise it covers the records' own area.
 const from=extent(shapePositions,chosen),to=frame?{centre:frame.centre,half:frame.half}:extent(records.formations[0].positions),scale=to.half>0&&from.half>0?to.half/from.half:from.half>0?100/from.half:1;
 const axes=frame?[frame.right,frame.up,frame.back]:[[1,0,0],[0,1,0],[0,0,1]];
 const positions=new Float32Array(count*3);
 order.forEach((record,slot)=>{const at=chosen[slot],local=[0,1,2].map(axis=>(shapePositions[at*3+axis]-from.centre[axis])*scale);
  for(let axis=0;axis<3;axis++)positions[record*3+axis]=to.centre[axis]+local[0]*axes[0][axis]+local[1]*axes[1][axis]+local[2]*axes[2][axis];});
 const label=title.trim().slice(0,40)||'Shape';
 const shaped:SceneFormation={id:'shape',label,description:`Each loaded record placed on “${title.trim().slice(0,120)}”. Position shows the shape only: not a measurement, a date or a relationship.`,positions,axes:[{label:'Place on the shape. Not a measurement'}],links:new Uint32Array(0)};
 return {...records,title:`${label}: ${count.toLocaleString()} records`,source:SHAPED_RECORDS_SOURCE,formations:[shaped,...records.formations],
  legend:'One dot per record loaded on this map, coloured by type. The shape comes from your request; the records and their links are unchanged.',
  basis:{kind:'source',note:'Every dot is a record loaded on this map. Its place on the shape is an illustration of your request, not a measurement or a relationship. Choose “As connected” to return the records to the map layout.'}};
}
