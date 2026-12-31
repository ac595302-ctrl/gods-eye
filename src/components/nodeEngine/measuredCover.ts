import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';
import {toPartFrame,type Occluder} from './interiorCulling';
import {meshFrame,reliefDepth,reliefMap} from './meshSurface';
import type {Vec3} from './nodeScene';

type Part=NodeSceneSpec['parts'][number];
export type PlacedRelief={part:Part;owner:number;first:number;end:number;move:Vec3;turn:Vec3;copy:number;flipAxis:number;assembly?:import('./assemblies').AssemblyTransform};

/** Share of the face's width within which illustrated skin behind the measured surface still counts as lying on it. */
export const MEASURED_FACE_TOLERANCE=.012;

/** Measured skin wins over illustrated skin. A model fits a head around a measured face from its landmarks, so its
 * forehead, cheeks or chin can come out a little in front of the measured surface. Inside the face's outline, nodes of
 * the face's own group (or of any skin group) that lie in front of the measured surface, or just behind it, are hidden
 * in the as-built view; the measured face itself is never hidden by an illustrated solid it sits inside. Glasses, hair
 * and other materials in front of the face are untouched. Returns a new mask (1 = hidden). */
export function measuredFaceCover(positions:ArrayLike<number>,partOf:ArrayLike<number>,groupOfPart:ReadonlyArray<string|undefined>,materialOf:(group:string)=>string|undefined,reliefs:readonly PlacedRelief[],base:Uint8Array|null,tolerance=MEASURED_FACE_TOLERANCE){
 const count=partOf.length,hidden=base?Uint8Array.from(base.subarray(0,count)):new Uint8Array(count),faces=new Set(reliefs.map(relief=>relief.owner));
 for(const relief of reliefs){
  for(let index=relief.first;index<relief.end&&index<count;index++)hidden[index]=0;
  const frame=meshFrame(relief.part),map=reliefMap(frame),width=Math.max(map.cell[0],map.cell[1])*map.size,slack=width*tolerance;
  const placed:Occluder={part:relief.part,copy:relief.copy,flipAxis:relief.flipAxis,move:relief.move,turn:relief.turn,low:[0,0,0],high:[0,0,0],owner:relief.owner,...(relief.assembly?{assembly:relief.assembly}:{})};
  const skin=new Set(groupOfPart.map((group,part)=>group!==undefined&&!faces.has(part)&&(group===relief.part.group||materialOf(group)==='skin')?part:-1).filter(part=>part>=0));
  if(!skin.size)continue;
  for(let index=0;index<count;index++){
   if(!skin.has(partOf[index]))continue;
   const local=toPartFrame([positions[index*3],positions[index*3+1],positions[index*3+2]],placed),depth=reliefDepth(map,local[0],local[1]);
   if(depth!==null&&local[2]>depth-slack)hidden[index]=1;
  }
 }
 return hidden;
}
