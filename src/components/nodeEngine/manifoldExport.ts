import {storedZip} from '../../shared/storedZip';
import {meshShell} from './meshSurface';
import {polygonizeSdf,sdfExportCells} from './sdfSurface';
import * as THREE from 'three';
import ManifoldModule from 'manifold-3d';
import type {ManifoldToplevel,Manifold as ManifoldSolid} from 'manifold-3d';
import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';
import {exportPlacements,loftGeometry,partCopies,TO_MM,type ConstructUnit,type PlacedConstruct} from './exportConstruct';
import {filletRadius,outlineOf,roundedCylinderOutline,type Outline} from './profileShapes';

/** A watertight print solid: every part becomes an exact Manifold solid (the same primitives the OpenSCAD
 * export writes), placed exactly as the node builder places its nodes, unioned into one closed, outward-facing
 * mesh with cut parts subtracted. Slicers get one clean solid with real holes instead of overlapping shells. */
type Part=NodeSceneSpec['parts'][number];
export type PrintSolid={positions:Float32Array;triangles:Uint32Array;colours:string[];triangleColour:Uint16Array;volume:number;skipped:string[]};
export const MAX_PRINT_SOLIDS=4000;

let loading:Promise<ManifoldToplevel>|null=null;
/** The Manifold WASM module (≈0.5 MB), loaded once and only when a print export is asked for. Its loader finds
 * manifold.wasm beside itself (new URL(..., import.meta.url)); vite.config keeps it out of dependency pre-bundling
 * so that holds in development as well as in the built app. */
export function loadManifold(){
 if(!loading)loading=ManifoldModule().then(wasm=>{wasm.setup();return wasm;}).catch(error=>{loading=null;throw error;});
 return loading;
}

/** Turns a solid built along Z (as Manifold builds cylinders, revolves and extrusions) to run along Y: (x, y, z) to (x, z, -y). */
const Z_TO_Y=[1,0,0,0, 0,0,-1,0, 0,1,0,0, 0,0,0,1] as const;
const matrix=(m:THREE.Matrix4)=>Array.from(m.elements) as unknown as Parameters<ManifoldSolid['transform']>[0];
const zToY=(solid:ManifoldSolid)=>{const out=solid.transform(Z_TO_Y as unknown as Parameters<ManifoldSolid['transform']>[0]);solid.delete();return out;};
const scaled=(solid:ManifoldSolid,v:[number,number,number])=>{const out=solid.scale(v);solid.delete();return out;};
/** Moves a solid and frees the one it came from: every Manifold object lives in the WASM heap until deleted. */
const moved=(solid:ManifoldSolid,v:[number,number,number])=>{const out=solid.translate(v);solid.delete();return out;};

/** The part's solid in its own frame (centred, Y up), or in scene space for lofts and paths, or null if it
 * has no volume (a plane, a disc, a zero-size part). */
function partSolid(wasm:ManifoldToplevel,part:Part,tube:number):ManifoldSolid|null{
 const {Manifold,CrossSection}=wasm,[sx,sy,sz]=part.size as number[],fillet=filletRadius(part),segments=64;
 const revolve=(outline:Outline)=>{const section=new CrossSection([outline.map(([r,y])=>[Math.max(0,r),y] as [number,number])],'NonZero'),solid=section.revolve(96);section.delete();return zToY(solid);};
 if(fillet>0&&part.shape==='box'){const corners:ManifoldSolid[]=[];const [a,b,c]=[sx/2-fillet,sy/2-fillet,sz/2-fillet];
  for(const i of [-1,1])for(const j of [-1,1])for(const k of [-1,1])corners.push(moved(Manifold.sphere(fillet,24),[i*a,j*b,k*c]));
  const hull=Manifold.hull(corners);corners.forEach(corner=>corner.delete());return hull;}
 if(fillet>0&&part.shape==='cylinder'){const {outline,radius}=roundedCylinderOutline(part);return scaled(revolve(outline),[sx/(2*radius),1,sz/(2*radius)]);}
 switch(part.shape){
  case 'box':return Manifold.cube([sx,sy,sz],true);
  case 'sphere':return scaled(Manifold.sphere(.5,segments),[sx,sy,sz]);
  case 'cylinder':return scaled(zToY(Manifold.cylinder(sy,.5,.5,segments,true)),[sx,1,sz]);
  case 'cone':return scaled(zToY(Manifold.cylinder(sy,.5,0,segments,true)),[sx,1,sz]);
  case 'disc':case 'plane':return null;
  case 'torus':{const biggest=Math.max(sx,sz,1e-9),minor=sy/2,major=Math.max(biggest/2-minor,minor*.1),round=CrossSection.circle(minor,24),circle=round.translate([major,0]),solid=circle.revolve(segments);round.delete();circle.delete();return scaled(zToY(solid),[sx/biggest,1,sz/biggest]);}
  case 'capsule':{const radius=Math.max(sx,sz)/2,straight=Math.max(0,sy-2*radius),a=moved(Manifold.sphere(radius,32),[0,straight/2,0]),b=moved(Manifold.sphere(radius,32),[0,-straight/2,0]),hull=Manifold.hull([a,b]);a.delete();b.delete();return scaled(hull,[sx/(2*radius||1),1,sz/(2*radius||1)]);}
  case 'revolve':return part.outline?revolve(outlineOf(part)):null;
  case 'extrude':{if(!part.outline)return null;const section=new CrossSection([outlineOf(part).map(([x,z])=>[x,-z] as [number,number])],'NonZero'),solid=section.extrude(sy);section.delete();const centred=solid.translate([0,0,-sy/2]);solid.delete();return zToY(centred);}
  case 'loft':{if(!part.sections)return null;
   // A print needs a closed solid: an open loft is closed at its ends (the surface already faces outward).
   const geometry=loftGeometry({...part,capped:true}),p=geometry.getAttribute('position'),index=geometry.index!.array;
   const solid=new Manifold(new wasm.Mesh({numProp:3,vertProperties:Float32Array.from(p.array as ArrayLike<number>),triVerts:Uint32Array.from(index as ArrayLike<number>)}));geometry.dispose();
   return solid;}
  case 'mesh':{if(!part.mesh)return null;
   // A measured surface closed into a thin shell; a surface Manifold cannot accept as a solid is left out and listed.
   const {positions,triangles}=meshShell(part);try{return new Manifold(new wasm.Mesh({numProp:3,vertProperties:positions,triVerts:triangles}));}catch{return null;}}
  case 'sdf':{if(!part.sdf)return null;
   // A signed-distance shape polygonised as a closed mesh; one Manifold cannot accept is left out and listed.
   const {positions,triangles}=polygonizeSdf(part.sdf,sdfExportCells(part));try{return new Manifold(new wasm.Mesh({numProp:3,vertProperties:positions,triVerts:triangles}));}catch{return null;}}
  case 'path':case 'helix':{
   // A tube is a chain of capsules (the hull of two balls per step): always closed and watertight.
   let points:THREE.Vector3[];
   if(part.shape==='path'){if(!part.path||part.path.length<2)return null;const curve=new THREE.CatmullRomCurve3(part.path.map(p=>new THREE.Vector3(...(p as [number,number,number]))),false,'centripetal');points=curve.getSpacedPoints(Math.min(400,Math.max(8,part.path.length*4)));}
   else{const [radius,length,turns]=part.size as number[],count=Math.min(400,Math.max(16,Math.ceil(turns*24)));points=Array.from({length:count},(_,i)=>{const t=i/(count-1),a=t*turns*Math.PI*2;return new THREE.Vector3(Math.cos(a)*radius,(t-.5)*length,Math.sin(a)*radius);});}
   const links:ManifoldSolid[]=[];let previous=moved(Manifold.sphere(tube,12),[points[0].x,points[0].y,points[0].z]);
   for(let i=1;i<points.length;i++){const next=moved(Manifold.sphere(tube,12),[points[i].x,points[i].y,points[i].z]);links.push(Manifold.hull([previous,next]));previous.delete();previous=next;}
   previous.delete();const tubeSolid=Manifold.union(links);links.forEach(link=>link.delete());return tubeSolid;}
  default:return null;
 }
}

/** Print work is cut into short steps: between steps the page can draw and take input, the caller can stop the work,
 * and it hears how far the work is. (One call that joined thousands of solids froze the interface, with no way to stop.) */
export type PrintProgress={signal?:AbortSignal;onProgress?(message:string):void};
const UNION_BATCH=48,STEP_MS=24;
function pacer({signal,onProgress}:PrintProgress){
 let last=performance.now();
 return async(message:string)=>{
  signal?.throwIfAborted();if(performance.now()-last<STEP_MS)return;
  onProgress?.(message);await new Promise<void>(resolve=>setTimeout(resolve,0));last=performance.now();signal?.throwIfAborted();
 };
}

/** The whole construct as one watertight solid in millimetres, with a colour per triangle (for 3MF). In a scene of
 * several constructs, `placement` puts it among the others in the first construct's units and `toMm` is that unit. */
export async function constructToPrintSolid(wasm:ManifoldToplevel,spec:NodeSceneSpec,{placement,toMm:reference,signal,onProgress}:{placement?:THREE.Matrix4;toMm?:number}&PrintProgress={}):Promise<{solid:ManifoldSolid;colours:Map<number,string>;skipped:string[]}>{
 const {Manifold}=wasm,unit=(spec.units||'mm') as ConstructUnit,toMm=reference??TO_MM[unit];
 const extent=new THREE.Box3();for(const part of spec.parts)extent.expandByPoint(new THREE.Vector3(...(part.at as [number,number,number])));
 const tube=Math.max(1e-6,extent.getSize(new THREE.Vector3()).length()*.004);
 const groupColours=new Map(spec.groups.map(group=>[group.id,group.color||'#b9c2cc']));
 const place=new THREE.Matrix4().makeScale(toMm,toMm,toMm);if(placement)place.multiply(placement);
 const material:ManifoldSolid[]=[],cuts:ManifoldSolid[]=[],colours=new Map<number,string>(),skipped:string[]=[];
 const copies=spec.parts.reduce((sum,part)=>sum+(part.repeat?.times||1)*(part.mirror?2:1),0);
 if(copies>MAX_PRINT_SOLIDS)throw new Error(`This construct has ${copies} solid copies; a watertight print solid is limited to ${MAX_PRINT_SOLIDS}. Use the STL shells or OpenSCAD export instead.`);
 // Every solid made here is held until it is used or returned, so a stop or an error frees all of them.
 const live=new Set<ManifoldSolid>(),hold=(solid:ManifoldSolid)=>{live.add(solid);return solid;},free=(solid:ManifoldSolid)=>{if(live.delete(solid))solid.delete();};
 const pause=pacer({signal,onProgress});
 /** Joins many solids a batch at a time, then the batches, with a pause between: the same solid as one large union. */
 const unite=async(solids:ManifoldSolid[],label:string)=>{
  let level=solids;
  while(level.length>1){
   const next:ManifoldSolid[]=[];
   for(let at=0;at<level.length;at+=UNION_BATCH){
    const batch=level.slice(at,at+UNION_BATCH);
    if(batch.length===1)next.push(batch[0]);else{next.push(hold(Manifold.union(batch)));batch.forEach(free);}
    await pause(`${label}: ${Math.min(level.length,at+UNION_BATCH)} of ${level.length}`);
   }
   level=next;
  }
  return level[0];
 };
 try{
  let made=0;
  for(const part of spec.parts){
   let own:ManifoldSolid|null=null;
   try{own=partSolid(wasm,part,tube);}catch{own=null;}
   if(!own||own.isEmpty()){own?.delete();skipped.push(part.label);continue;}
   hold(own);
   const colour=part.color||groupColours.get(part.group)||'#b9c2cc';
   for(const {matrix:copy} of partCopies(part,spec.assemblies)){
    // Manifold flips the winding itself when a mirror copy reverses orientation.
    const placed=own.transform(matrix(place.clone().multiply(copy)));
    if(part.cut)cuts.push(hold(placed));else{const original=placed.asOriginal();placed.delete();colours.set(original.originalID(),colour);material.push(hold(original));}
    made++;await pause(`Making solids: ${made} of ${copies}`);
   }
   free(own);
  }
  if(!material.length)throw new Error('This construct has no closed solid parts to print.');
  const body=await unite(material,'Joining parts');
  if(!cuts.length){live.delete(body);return {solid:body,colours,skipped};}
  const holes=await unite(cuts,'Joining holes'),solid=body.subtract(holes);
  return {solid,colours,skipped};
 }finally{for(const solid of live)solid.delete();live.clear();}
}

/** Several placed constructs as one print: positions, triangles and a colour index per triangle. `progress` lets the
 * caller stop the work and hear how far it is. */
export async function constructsToPrintSolid(constructs:readonly PlacedConstruct[],progress:PrintProgress={}):Promise<PrintSolid>{
 const placements=exportPlacements(constructs),reference=constructs.length?TO_MM[(constructs[0].spec.units||'mm') as ConstructUnit]:1;
 progress.signal?.throwIfAborted();
 const wasm=await loadManifold(),pieces:ManifoldSolid[]=[],colours=new Map<number,string>(),skipped:string[]=[];
 try{
  for(const [index,construct] of constructs.entries()){const result=await constructToPrintSolid(wasm,construct.spec,{...(constructs.length>1?{placement:placements[index],toMm:reference}:{}),...progress});pieces.push(result.solid);result.colours.forEach((value,key)=>colours.set(key,value));skipped.push(...result.skipped);}
  progress.signal?.throwIfAborted();
  const whole=pieces.length===1?pieces[0]:wasm.Manifold.union(pieces);
  try{
   if(whole.status()!=='NoError')throw new Error(`The solid could not be made watertight (${whole.status()}).`);
   const mesh=whole.getMesh(),palette:string[]=[],triangleColour=new Uint16Array(mesh.triVerts.length/3);
   const paletteIndex=(colour:string)=>{let at=palette.indexOf(colour);if(at<0){at=palette.length;palette.push(colour);}return at;};
   for(let run=0;run<mesh.runOriginalID.length;run++){const at=paletteIndex(colours.get(mesh.runOriginalID[run])||'#b9c2cc');triangleColour.fill(at,mesh.runIndex[run]/3,mesh.runIndex[run+1]/3);}
   const positions=new Float32Array(mesh.numVert*3);for(let v=0;v<mesh.numVert;v++)for(let axis=0;axis<3;axis++)positions[v*3+axis]=mesh.vertProperties[v*mesh.numProp+axis];
   return {positions,triangles:Uint32Array.from(mesh.triVerts),colours:palette,triangleColour,volume:whole.volume(),skipped};
  }finally{if(whole!==pieces[0])whole.delete();}
 }finally{pieces.forEach(piece=>piece.delete());}
}

/** Binary STL (Y-up scene turned Z-up, as slicers expect: (x, y, z) to (x, -z, y)). */
export function printSolidToStl(solid:PrintSolid,title:string){
 const count=solid.triangles.length/3,buffer=new ArrayBuffer(84+count*50),view=new DataView(buffer),header=`God's Eye node engine: ${title}`.slice(0,79);
 for(let i=0;i<header.length;i++)view.setUint8(i,header.charCodeAt(i)&127);
 view.setUint32(80,count,true);const p=solid.positions,v=(i:number)=>[p[i*3],-p[i*3+2],p[i*3+1]];
 for(let t=0;t<count;t++){const a=v(solid.triangles[t*3]),b=v(solid.triangles[t*3+1]),c=v(solid.triangles[t*3+2]),u=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],w=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
  const n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]],l=Math.hypot(n[0],n[1],n[2])||1,at=84+t*50;
  [n[0]/l,n[1]/l,n[2]/l,...a,...b,...c].forEach((value,k)=>view.setFloat32(at+k*4,value,true));view.setUint16(at+48,0,true);}
 return buffer;
}

const xml=(text:string)=>text.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'})[c]!);
/** 3MF: the slicer-native format for watertight solids, with real millimetres and a colour per triangle. */
export function printSolidTo3mf(solid:PrintSolid,title:string){
 const p=solid.positions,vertices:string[]=[],triangles:string[]=[];
 for(let v=0;v<p.length/3;v++)vertices.push(`<vertex x="${+p[v*3].toFixed(4)}" y="${+(-p[v*3+2]).toFixed(4)}" z="${+p[v*3+1].toFixed(4)}"/>`);
 for(let t=0;t<solid.triangles.length/3;t++)triangles.push(`<triangle v1="${solid.triangles[t*3]}" v2="${solid.triangles[t*3+1]}" v3="${solid.triangles[t*3+2]}" pid="1" p1="${solid.triangleColour[t]}"/>`);
 const model=`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${xml(title)}</metadata><metadata name="Application">God's Eye node engine</metadata><resources><basematerials id="1">${solid.colours.map((colour,i)=>`<base name="colour ${i+1}" displaycolor="${colour.toUpperCase()}FF"/>`).join('')}</basematerials><object id="2" type="model" pid="1" pindex="0"><mesh><vertices>${vertices.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh></object></resources><build><item objectid="2"/></build></model>`;
 const types=`<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
 const rels=`<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
 return storedZip([['[Content_Types].xml',types],['_rels/.rels',rels],['3D/3dmodel.model',model]]);
}

