/** Select-and-group for a construct's scene spec, like merging cells: chosen parts, strokes and points become one
 * assembly that moves, turns and scales as one, and an assembly can be ungrouped back into scene coordinates.
 *
 * Owner, 25 Nov 2026: "select and group nodes, and then move them around the 3D plane. And let the model do it as
 * well." The model writes assemblies (nodeSceneSpec.ts); these pure functions let the operator make, move and undo
 * them. Every function returns a new spec and never changes its input. Ids, measured meshes (part.mesh), evidence ids,
 * details and every other field are kept; only coordinates, part rotations, sizes and the assembly list change.
 *
 * The builder's pipeline for a part copy is: local geometry, part rotate, + at (not for loft and path), repeat turn and
 * move about the frame's origin, mirror across the frame's origin plane, then the assembly's scale, rotate and at.
 * A plain move of the frame keeps that exactly except for mirrors and repeat turns, whose plane or axis passes through
 * the frame's origin. Those cases keep the origin where it must stay, or are refused with a clear message: nothing is
 * baked inexactly. */
import * as THREE from 'three';
import type {NodeSceneSpec} from './nodeSceneSpec';
import {assemblyTransform,toScene,turn,unturn,type AssemblyTransform,type Vec3} from '../components/nodeEngine/assemblies';

type Part=NodeSceneSpec['parts'][number];
type Point=NodeSceneSpec['points'][number];
type Stroke=NonNullable<NodeSceneSpec['strokes']>[number];
type Assembly=NonNullable<NodeSceneSpec['assemblies']>[number];
export type AssemblyMove={dx?:number;dy?:number;dz?:number;turnY?:number;scaleBy?:number};

export const MIN_ASSEMBLY_SCALE=.05,MAX_ASSEMBLY_SCALE=20,MAX_GROUP_ASSEMBLIES=64;
const EPS=1e-9;

export class ConstructGroupingError extends Error{}
const refuse=(message:string):never=>{throw new ConstructGroupingError(message);};

type V=ArrayLike<unknown>;
const n=(a:V,i:number)=>Number(a[i])||0;
const add=(a:V,b:V):Vec3=>[n(a,0)+n(b,0),n(a,1)+n(b,1),n(a,2)+n(b,2)];
const sub=(a:V,b:V):Vec3=>[n(a,0)-n(b,0),n(a,1)-n(b,1),n(a,2)-n(b,2)];
const times=(a:V,s:number):Vec3=>[n(a,0)*s,n(a,1)*s,n(a,2)*s];
const vec=(a:V):Vec3=>[n(a,0),n(a,1),n(a,2)];
const zero=(r?:V)=>!r||[0,1,2].every(i=>Math.abs(n(r,i))<EPS);
/** Rounds away float noise (1e-12) so a group and ungroup round trip writes clean numbers. */
const clean=(value:number)=>{const r=Math.round(value*1e9)/1e9;return Object.is(r,-0)?0:r;};
const tidy=(a:V):Vec3=>[clean(n(a,0)),clean(n(a,1)),clean(n(a,2))];

/** turn() as a matrix: X, then Y, then Z, which is three.js Euler order 'ZYX' (R = Rz·Ry·Rx). */
const matrixOf=(rotation?:V)=>new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...vec(rotation||[0,0,0]).map(d=>d*Math.PI/180) as Vec3,'ZYX'));
const anglesOf=(matrix:THREE.Matrix4):Vec3=>{const e=new THREE.Euler().setFromRotationMatrix(matrix,'ZYX');return tidy([e.x,e.y,e.z].map(r=>r*180/Math.PI));};
/** The rotation `outer` after `inner` (scene = outer(inner(v))), in the builder's angles. */
export const composeTurns=(outer?:V,inner?:V):Vec3=>zero(outer)?vec(inner||[0,0,0]):zero(inner)?vec(outer!):anglesOf(matrixOf(outer).multiply(matrixOf(inner)));
const rot=(r?:V)=>r?vec(r):undefined;
const withRotate=(item:Part,rotate:Vec3):Part=>{const next={...item};if(zero(rotate))delete next.rotate;else next.rotate=rotate;return next;};
const withoutAssembly=<T extends {assembly?:string}>(item:T):T=>{const next={...item};delete next.assembly;return next;};

const isFramed=(part:Part)=>part.shape==='loft'||part.shape==='path';
const mirrorAxis=(part:Part)=>part.mirror?{x:0,y:1,z:2}[part.mirror]:-1;
const repeatTurns=(part:Part)=>!!part.repeat&&!zero(part.repeat.turn);

/** Where a member sits in its own frame: a primitive's at, a loft's or path's mean centre, a stroke's mean vertex. */
function anchorInFrame(item:Part|Point|Stroke,kind:'part'|'point'|'stroke'):Vec3{
 if(kind==='point')return vec((item as Point).at);
 if(kind==='stroke'){const path=(item as Stroke).path;return times(path.reduce<Vec3>((s,p)=>add(s,p),[0,0,0]),1/path.length);}
 const part=item as Part;
 if(part.shape==='loft'&&part.sections){const c=times(part.sections.reduce<Vec3>((s,x)=>add(s,x.center),[0,0,0]),1/part.sections.length);return turn(c,rot(part.rotate));}
 if(part.shape==='path'&&part.path){const c=times(part.path.reduce<Vec3>((s,p)=>add(s,p),[0,0,0]),1/part.path.length);return turn(c,rot(part.rotate));}
 return vec(part.at);
}

/** Moves a part's frame by -shift (no turn, no scale): what grouping does. Lofts and paths shift their own coordinates. */
function shiftPart(part:Part,shift:Vec3):Part{
 if(part.shape==='loft'&&part.sections){const local=unturn(shift,rot(part.rotate));return {...part,sections:part.sections.map(section=>({...section,center:tidy(sub(section.center,local))}))};}
 if(part.shape==='path'&&part.path){const local=unturn(shift,rot(part.rotate));return {...part,path:part.path.map(point=>tidy(sub(point,local)))};}
 return {...part,at:tidy(sub(part.at,shift))};
}

/** Bakes a part out of its assembly into scene coordinates exactly, or refuses. */
function bakePart(part:Part,transform:AssemblyTransform):Part{
 const {at:t,rotate:q,scale:s}=transform,moves=!zero(t),turns=!zero(q),scales=Math.abs(s-1)>EPS;
 if(part.shape==='mesh'&&(turns||scales))refuse(`${part.label} is a measured surface: its geometry is fixed, so it can only be ungrouped from a group that is not turned or scaled. Reset the group's turn and scale first.`);
 if(repeatTurns(part)&&(moves||turns))refuse(`${part.label} repeats with a turn about its group's origin; ungrouping a moved or turned group would put its copies elsewhere. Move the group back to the origin first.`);
 const axis=mirrorAxis(part);
 if(axis>=0){const image=turn([0,1,2].map(k=>k===axis?1:0),q);
  if(Math.abs(Math.abs(image[axis])-1)>1e-9||Math.abs(t[axis])>EPS)refuse(`${part.label} is mirrored across its group's ${part.mirror} plane; ungrouping this group would move the mirror plane. Turn the group back or keep it grouped.`);}
 const rotate=composeTurns(q,part.rotate);
 let next:Part=withRotate(withoutAssembly(part),rotate);
 if(part.repeat?.move)next={...next,repeat:{...part.repeat,move:tidy(times(turn(vec(part.repeat.move),q),s))}};
 if(isFramed(part)){
  // scene = s·Q·R·x + t = R'·(s·x + R'⁻¹·t) with R' = Q·R.
  const offset=unturn(t,rotate);
  if(part.shape==='loft'&&part.sections)next={...next,sections:part.sections.map(section=>({...section,center:tidy(add(times(section.center,s),offset)),across:tidy(times(section.across,s)),up:tidy(times(section.up,s))}))};
  if(part.shape==='path'&&part.path)next={...next,path:part.path.map(point=>tidy(add(times(point,s),offset)))};
  return next;
 }
 next={...next,at:tidy(toScene(transform,vec(part.at)))};
 if(scales&&part.shape!=='mesh'){
  next={...next,size:tidy(part.shape==='helix'?[n(part.size,0)*s,n(part.size,1)*s,n(part.size,2)]:times(part.size,s))};
  if(part.fillet!==undefined)next={...next,fillet:clean(part.fillet*s)};
  if(part.outline)next={...next,outline:part.outline.map(([a,b])=>[clean(a*s),clean(b*s)] as [number,number])};
  // A signed-distance tree scales about the part's origin: its root frame takes the scale (and scales its offset).
  if(part.sdf)next={...next,sdf:{...part.sdf,scale:clean(s*(part.sdf.scale??1)),...(part.sdf.at?{at:tidy(times(vec(part.sdf.at),s))}:{})}};
 }
 return next;
}
const bakePoint=(point:Point,transform:AssemblyTransform):Point=>({...withoutAssembly(point),at:tidy(toScene(transform,vec(point.at)))});
const bakeStroke=(stroke:Stroke,transform:AssemblyTransform):Stroke=>({...withoutAssembly(stroke),path:stroke.path.map(vertex=>tidy(toScene(transform,vec(vertex))))});

const memberCount=(spec:NodeSceneSpec,assemblyId:string)=>[...spec.parts,...spec.points,...(spec.strokes||[])].filter(item=>item.assembly===assemblyId).length;
/** Number of parts, points and strokes in each assembly. */
export function assemblyMembers(spec:NodeSceneSpec,assemblyId:string){
 return {parts:spec.parts.filter(p=>p.assembly===assemblyId).map(p=>p.id),points:spec.points.filter(p=>p.assembly===assemblyId).map(p=>p.id),strokes:(spec.strokes||[]).filter(s=>s.assembly===assemblyId).map(s=>s.id)};
}
function uniqueAssemblyId(spec:NodeSceneSpec,label:string){
 const taken=new Set((spec.assemblies||[]).map(item=>item.id)),base=(label.trim().toLowerCase().replace(/[^\w.:-]+/g,'-').replace(/^-+|-+$/g,'')||'group').slice(0,60);
 let id=base;for(let n=2;taken.has(id);n++)id=`${base}-${n}`;
 return id;
}

/** Groups parts, points and strokes (by id) into one new assembly at their centroid. Members already in an assembly
 * are first baked to scene coordinates (refused when that cannot be exact). The new assembly keeps the frame's origin
 * plane on any axis a member mirrors across, and the whole origin when a member repeats with a turn, so the built
 * scene is unchanged. Assemblies left empty are removed. */
export function groupParts(spec:NodeSceneSpec,memberIds:readonly string[],label:string):NodeSceneSpec{
 const wanted=new Set(memberIds);
 if(!wanted.size)refuse('Select at least one part, stroke or point to group.');
 const known=new Set([...spec.parts,...spec.points,...(spec.strokes||[])].map(item=>item.id));
 const missing=[...wanted].filter(id=>!known.has(id));
 if(missing.length)refuse(`Not in this construct: ${missing.slice(0,5).join(', ')}.`);
 const name=label.trim().slice(0,80)||`Group ${(spec.assemblies?.length||0)+1}`;
 if((spec.assemblies?.length||0)>=MAX_GROUP_ASSEMBLIES)refuse(`A construct holds at most ${MAX_GROUP_ASSEMBLIES} groups; ungroup one first.`);
 const transforms=new Map((spec.assemblies||[]).map(item=>[item.id,assemblyTransform(item)]));
 const scene=<T extends {assembly?:string}>(item:T,bake:(item:T,t:AssemblyTransform)=>T):T=>{const t=item.assembly?transforms.get(item.assembly):undefined;return t?bake(item,t):withoutAssembly(item);};
 const parts=spec.parts.map(part=>wanted.has(part.id)?scene(part,bakePart):part);
 const points=spec.points.map(point=>wanted.has(point.id)?scene(point,bakePoint):point);
 const strokes=(spec.strokes||[]).map(stroke=>wanted.has(stroke.id)?scene(stroke,bakeStroke):stroke);
 const anchors=[...parts.filter(p=>wanted.has(p.id)).map(p=>anchorInFrame(p,'part')),...points.filter(p=>wanted.has(p.id)).map(p=>anchorInFrame(p,'point')),...strokes.filter(s=>wanted.has(s.id)).map(s=>anchorInFrame(s,'stroke'))];
 let at=tidy(times(anchors.reduce<Vec3>((s,a)=>add(s,a),[0,0,0]),1/anchors.length));
 for(const part of parts)if(wanted.has(part.id)){
  if(repeatTurns(part))at=[0,0,0];
  const axis=mirrorAxis(part);if(axis>=0)at[axis]=0;
 }
 const id=uniqueAssemblyId(spec,name);
 const next:NodeSceneSpec={...spec,
  parts:parts.map(part=>wanted.has(part.id)?{...shiftPart(part,at),assembly:id}:part),
  points:points.map(point=>wanted.has(point.id)?{...point,at:tidy(sub(point.at,at)),assembly:id}:point),
  ...(spec.strokes?{strokes:strokes.map(stroke=>wanted.has(stroke.id)?{...stroke,path:stroke.path.map(v=>tidy(sub(v,at))),assembly:id}:stroke)}:{}),
 };
 next.assemblies=[...(spec.assemblies||[]).filter(item=>memberCount(next,item.id)>0),{id,label:name,at}];
 return next;
}

/** Bakes an assembly's members back to scene coordinates and removes it. Exact for any at, rotate and scale; refused
 * (ConstructGroupingError) for a measured mesh in a turned or scaled group, a repeat-with-turn member of a moved or
 * turned group, and a mirrored member whose mirror plane the group moves. */
export function ungroupAssembly(spec:NodeSceneSpec,assemblyId:string):NodeSceneSpec{
 const assembly=(spec.assemblies||[]).find(item=>item.id===assemblyId)||refuse(`No group ${assemblyId} in this construct.`);
 const transform=assemblyTransform(assembly);
 const remaining=(spec.assemblies||[]).filter(item=>item.id!==assemblyId);
 const next:NodeSceneSpec={...spec,
  parts:spec.parts.map(part=>part.assembly===assemblyId?bakePart(part,transform):part),
  points:spec.points.map(point=>point.assembly===assemblyId?bakePoint(point,transform):point),
  ...(spec.strokes?{strokes:spec.strokes.map(stroke=>stroke.assembly===assemblyId?bakeStroke(stroke,transform):stroke)}:{}),
 };
 if(remaining.length)next.assemblies=remaining;else delete next.assemblies;
 return next;
}

/** Moves, turns (about the scene's Y axis, through the group's own origin) and scales one assembly. Scale is kept
 * within 0.05 to 20. */
export function moveAssembly(spec:NodeSceneSpec,assemblyId:string,move:AssemblyMove):NodeSceneSpec{
 const assemblies=spec.assemblies||[];
 if(!assemblies.some(item=>item.id===assemblyId))refuse(`No group ${assemblyId} in this construct.`);
 const finite=(value:number|undefined,fallback:number)=>Number.isFinite(value)?value as number:fallback;
 const update=(item:Assembly):Assembly=>{
  if(item.id!==assemblyId)return item;
  const at=tidy(add(vec(item.at),[finite(move.dx,0),finite(move.dy,0),finite(move.dz,0)]));
  const turnY=finite(move.turnY,0),rotate=turnY?composeTurns([0,turnY,0],item.rotate):vec(item.rotate||[0,0,0]);
  const scale=Math.min(MAX_ASSEMBLY_SCALE,Math.max(MIN_ASSEMBLY_SCALE,(item.scale&&item.scale>0?item.scale:1)*(finite(move.scaleBy,1)>0?finite(move.scaleBy,1):1)));
  const next:Assembly={...item,at};
  if(zero(rotate))delete next.rotate;else next.rotate=rotate;
  if(Math.abs(scale-1)<EPS)delete next.scale;else next.scale=clean(scale);
  return next;
 };
 return {...spec,assemblies:assemblies.map(update)};
}
