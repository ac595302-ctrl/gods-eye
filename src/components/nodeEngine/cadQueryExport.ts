import {meshShell} from './meshSurface';
import {polygonizeSdf,sdfExportCells} from './sdfSurface';
import * as THREE from 'three';
import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';
import {loftPoint} from './buildSceneFromSpec';
import {exportPlacements,partCopies,TO_MM,type ConstructUnit,type PlacedConstruct} from './exportConstruct';
import {filletRadius,outlineOf,type Outline} from './profileShapes';

/** A CadQuery (OpenCascade) script that rebuilds the construct as true B-rep solids, with real fillets and
 * smooth lofted surfaces, and writes STEP for SolidWorks, Fusion, Onshape or FreeCAD (plus a matching STL).
 * Run it with `pip install cadquery` then `python file.py`, or open it in CQ-editor. Millimetres, Z up. */
type Part=NodeSceneSpec['parts'][number];
const n=(value:number)=>{const v=Number(value.toFixed(6));return Object.is(v,-0)?'0':String(v);};
const vec=(v:readonly number[])=>`(${v.map(n).join(', ')})`;
const points=(list:ReadonlyArray<readonly number[]>)=>`[${list.map(vec).join(', ')}]`;
const pyString=(text:string)=>JSON.stringify(text.replace(/\n/g,' '));

/** The part's shape in its own frame as a Python expression, and a fixed local matrix applied before its placement. */
function solidExpression(part:Part,tube:number):{code:string;local?:THREE.Matrix4;scale?:readonly number[];note?:string}|null{
 const [sx,sy,sz]=part.size as number[],fillet=filletRadius(part);
 const revolve=(outline:Outline)=>`cq.Workplane("XY").polyline(${points(outline.map(([r,y])=>[Math.max(0,r),y]))}).close().revolve(360, (0, 0, 0), (0, 1, 0)).val()`;
 // OpenCascade cannot fillet a whole face away. At the limit (a fillet of half the thinnest side) the script uses
 // 95% of it and says so, so the script still runs.
 const cadFillet=(limit:number)=>{const used=Math.min(fillet*.999,limit*.95);return {used,note:used<fillet*.998?`fillet ${n(fillet)} written as ${n(used)}: OpenCascade cannot round a whole face away`:undefined};};
 if(fillet>0&&part.shape==='box'){const {used,note}=cadFillet(Math.min(sx,sy,sz)/2);return {code:`cq.Workplane("XY").box(${n(sx)}, ${n(sy)}, ${n(sz)}).edges().fillet(${n(used)}).val()`,note};}
 if(fillet>0&&part.shape==='cylinder'){const radius=Math.max(sx,sz)/2,{used,note}=cadFillet(Math.min(radius,sy/2));
  // Exact: a cylinder along Y whose two rims are filleted.
  return {code:`cq.Workplane("XZ").circle(${n(radius)}).extrude(${n(sy/2)}, both=True).edges().fillet(${n(used)}).val()`,note,...(Math.abs(sx-sz)<1e-9?{}:{scale:[sx/(2*radius),1,sz/(2*radius)]})};}
 // Round parts get their true radius, so holes and shafts stay exact circles in the STEP file (no spline approximation).
 const round=Math.abs(sx-sz)<1e-9;
 switch(part.shape){
  case 'box':return {code:`cq.Workplane("XY").box(${n(sx)}, ${n(sy)}, ${n(sz)}).val()`};
  case 'sphere':if(round&&Math.abs(sx-sy)<1e-9)return {code:`cq.Workplane("XY").sphere(${n(sx/2)}).val()`};break;
  case 'cylinder':if(round)return {code:`cq.Solid.makeCylinder(${n(sx/2)}, ${n(sy)}, cq.Vector(0, ${n(-sy/2)}, 0), cq.Vector(0, 1, 0))`};break;
  case 'cone':if(round)return {code:`cq.Solid.makeCone(${n(sx/2)}, 0, ${n(sy)}, cq.Vector(0, ${n(-sy/2)}, 0), cq.Vector(0, 1, 0))`};break;
  default:break;
 }
 switch(part.shape){
  case 'sphere':return {code:'cq.Workplane("XY").sphere(0.5).val()',scale:[sx,sy,sz]};
  case 'cylinder':return {code:`cq.Solid.makeCylinder(0.5, ${n(sy)}, cq.Vector(0, ${n(-sy/2)}, 0), cq.Vector(0, 1, 0))`,scale:[sx,1,sz]};
  case 'cone':return {code:`cq.Solid.makeCone(0.5, 0, ${n(sy)}, cq.Vector(0, ${n(-sy/2)}, 0), cq.Vector(0, 1, 0))`,scale:[sx,1,sz]};
  case 'disc':{const thin=Math.max(sx,sz)*.01;return {code:`cq.Solid.makeCylinder(0.5, ${n(thin)}, cq.Vector(0, ${n(-thin/2)}, 0), cq.Vector(0, 1, 0))`,scale:[sx,1,sz]};}
  case 'plane':return {code:`cq.Workplane("XY").box(${n(sx)}, ${n(Math.max(sx,sz)*.01)}, ${n(sz)}).val()`};
  case 'torus':{const biggest=Math.max(sx,sz,1e-9),minor=sy/2,major=Math.max(biggest/2-minor,minor*.1);return {code:`cq.Solid.makeTorus(${n(major)}, ${n(minor)}, cq.Vector(0, 0, 0), cq.Vector(0, 1, 0))`,...(round?{}:{scale:[sx/biggest,1,sz/biggest]})};}
  case 'capsule':{const radius=Math.max(sx,sz)/2,straight=Math.max(0,sy-2*radius);
   return {code:`capsule(${n(radius)}, ${n(straight)})`,...(round?{}:{scale:[sx/(2*radius||1),1,sz/(2*radius||1)]})};}
  case 'revolve':return part.outline?{code:revolve(outlineOf(part))}:null;
  case 'extrude':return part.outline?{code:`cq.Workplane("XY").polyline(${points(outlineOf(part).map(([x,z])=>[x,-z]))}).close().extrude(${n(sy)}).translate((0, 0, ${n(-sy/2)})).val()`,local:new THREE.Matrix4().makeRotationX(-Math.PI/2)}:null;
  case 'loft':{if(!part.sections)return null;const count=part.sections.length,around=32;
   // Each section exactly as the node builder draws it, as a closed spline; the B-rep loft is smooth between them.
   const rings=part.sections.map((_,i)=>points(Array.from({length:around},(_,k)=>loftPoint(part.sections!,count>1?i/(count-1):0,k/around*Math.PI*2))));
   return {code:`loft([${rings.join(',\n    ')}])`};}
  case 'mesh':{if(!part.mesh)return null;const {positions,triangles}=meshShell(part);
   const corners=Array.from({length:positions.length/3},(_,i)=>[positions[i*3],positions[i*3+1],positions[i*3+2]]),faces=Array.from({length:triangles.length/3},(_,i)=>`(${triangles[i*3]}, ${triangles[i*3+1]}, ${triangles[i*3+2]})`);
   return {code:`mesh_solid(${points(corners)}, [${faces.join(', ')}])`,note:'measured surface, written as a thin closed shell of flat triangles'};}
  case 'sdf':{if(!part.sdf)return null;const {positions,triangles}=polygonizeSdf(part.sdf,Math.min(6000,sdfExportCells(part)));
   const corners=Array.from({length:positions.length/3},(_,i)=>[positions[i*3],positions[i*3+1],positions[i*3+2]]),faces=Array.from({length:triangles.length/3},(_,i)=>`(${triangles[i*3]}, ${triangles[i*3+1]}, ${triangles[i*3+2]})`);
   return {code:`mesh_solid(${points(corners)}, [${faces.join(', ')}])`,note:'signed-distance shape, written as a closed mesh of flat triangles (not an exact B-rep)'};}
  case 'path':case 'helix':{
   let route:THREE.Vector3[];
   if(part.shape==='path'){if(!part.path||part.path.length<2)return null;route=new THREE.CatmullRomCurve3(part.path.map(p=>new THREE.Vector3(...(p as [number,number,number]))),false,'centripetal').getSpacedPoints(Math.min(200,Math.max(8,part.path.length*4)));}
   else{const [radius,length,turns]=part.size as number[],count=Math.min(200,Math.max(16,Math.ceil(turns*24)));route=Array.from({length:count},(_,i)=>{const t=i/(count-1),a=t*turns*Math.PI*2;return new THREE.Vector3(Math.cos(a)*radius,(t-.5)*length,Math.sin(a)*radius);});}
   return {code:`tube(${points(route.map(p=>p.toArray()))}, ${n(tube)})`};}
  default:return null;
 }
}
const rows=(m:THREE.Matrix4)=>{const e=m.elements;return `[${[0,1,2].map(r=>`[${[0,1,2,3].map(c=>n(e[c*4+r])).join(', ')}]`).join(', ')}]`;};
/** A rotation plus translation (no scale, no mirror) keeps exact circles and planes; anything else needs a general transform. */
function rigid(m:THREE.Matrix4){
 const e=m.elements,columns=[0,1,2].map(c=>new THREE.Vector3(e[c*4],e[c*4+1],e[c*4+2]));
 return m.determinant()>0&&columns.every(column=>Math.abs(column.length()-1)<1e-9)&&Math.abs(columns[0].dot(columns[1]))<1e-9&&Math.abs(columns[1].dot(columns[2]))<1e-9&&Math.abs(columns[0].dot(columns[2]))<1e-9;
}

export function constructToCadQuery(spec:NodeSceneSpec,{placement,toMm:reference}:{placement?:THREE.Matrix4;toMm?:number}={}):string{
 const unit=(spec.units||'mm') as ConstructUnit,toMm=reference??TO_MM[unit];
 const extent=new THREE.Box3();for(const part of spec.parts)extent.expandByPoint(new THREE.Vector3(...(part.at as [number,number,number])));
 const tube=Math.max(1e-6,extent.getSize(new THREE.Vector3()).length()*.004);
 const place=placement?placement.clone():new THREE.Matrix4();
 const body:string[]=[],cuts:string[]=[],skipped:string[]=[];
 for(const part of spec.parts){
  const solid=solidExpression(part,tube);if(!solid){skipped.push(part.label);continue;}
  const name=`shape_${body.length+cuts.length}`;(part.cut?cuts:body).push(`# ${part.cut?'cut: ':''}${part.label.replace(/\n/g,' ')}`);
  if(solid.note)(part.cut?cuts:body).push(`# ${solid.note}`);
  (part.cut?cuts:body).push(`${name} = ${solid.code}`);
  for(const [index,{matrix}] of partCopies(part,spec.assemblies).entries()){
   const full=place.clone().multiply(matrix);if(solid.local)full.multiply(solid.local);if(solid.scale)full.multiply(new THREE.Matrix4().makeScale(solid.scale[0],solid.scale[1],solid.scale[2]));
   (part.cut?cuts:body).push(`${part.cut?'cuts':'parts'}.append(${rigid(full)?'moved':'warped'}(${name}, ${rows(full)}))${index?'':`  # ${part.id}`}`);
  }
 }
 return [
  `# ${spec.title.replace(/\n/g,' ')} — exported from the God's Eye node engine as a CadQuery (OpenCascade) script.`,
  `# Rebuilds every part as an exact solid (true fillets, smooth lofts), unions them, subtracts cut parts,`,
  `# and writes STEP (for SolidWorks, Fusion, Onshape, FreeCAD) and STL. Millimetres, Z up (source scene in ${unit}).`,
  `# Run:  pip install cadquery  then  python this-file.py   (or open it in CQ-editor)`,
  ...(skipped.length?[`# Not included (no solid form): ${skipped.join(', ')}`]:[]),
  'import cadquery as cq','from OCP.gp import gp_Trsf','',
  `TITLE = ${pyString(spec.title)}`,`SCALE = ${n(toMm)}  # scene ${unit} to millimetres`,'',
  'def moved(shape, rows):','    # Rotation and translation only: exact circles and planes are kept.','    t = gp_Trsf()','    t.SetValues(*rows[0], *rows[1], *rows[2])','    return shape.transformShape(cq.Matrix(t))','',
  'def warped(shape, rows):','    # Non-uniform scale or mirror: a general transform (curves become splines).','    return shape.transformGeometry(cq.Matrix(rows))','',
  'def capsule(radius, straight):',
  '    body = cq.Solid.makeCylinder(radius, straight, cq.Vector(0, -straight / 2, 0), cq.Vector(0, 1, 0)) if straight > 0 else None',
  '    ends = [cq.Workplane("XY").sphere(radius).val().translate(cq.Vector(0, y, 0)) for y in (-straight / 2, straight / 2)]',
  '    shape = ends[0].fuse(ends[1])','    return shape.fuse(body) if body else shape','',
  'def loft(rings):',
  '    wires = [cq.Wire.assembleEdges([cq.Edge.makeSpline([cq.Vector(*p) for p in ring], periodic=True)]) for ring in rings]',
  '    return cq.Solid.makeLoft(wires, False)','',
  'def mesh_solid(points, triangles):','    # A measured surface (a closed shell of flat triangles).','    corners = [cq.Vector(*p) for p in points]','    faces = [cq.Face.makeFromWires(cq.Wire.makePolygon([corners[a], corners[b], corners[c]], close=True)) for a, b, c in triangles]','    return cq.Solid.makeSolid(cq.Shell.makeShell(faces))','',
  'def tube(route, radius):',
  '    path = cq.Wire.assembleEdges([cq.Edge.makeSpline([cq.Vector(*p) for p in route])])',
  '    start, tangent = path.startPoint(), path.tangentAt(0)',
  '    side = tangent.cross(cq.Vector(0, 0, 1) if abs(tangent.z) < 0.9 else cq.Vector(1, 0, 0)).normalized()',
  '    plane = cq.Plane(origin=start, xDir=side, normal=tangent)',
  '    return cq.Workplane(plane).circle(radius).sweep(cq.Workplane("XY").add(path), transition="round").val()','',
  'parts, cuts = [], []',...body,...cuts,'',
  'result = parts[0]','for part in parts[1:]:','    result = result.fuse(part)',
  'for cut in cuts:','    result = result.cut(cut)',
  'result = result.clean().scale(SCALE).rotate(cq.Vector(0, 0, 0), cq.Vector(1, 0, 0), 90)  # Y up to Z up','',
  'if "show_object" in globals():','    show_object(result, name=TITLE)','else:',
  '    name = "".join(c if c.isalnum() or c in "-_ " else "" for c in TITLE).strip().replace(" ", "-") or "construct"',
  '    cq.exporters.export(result, name + ".step")','    cq.exporters.export(result, name + ".stl")',
  '    print("wrote", name + ".step", "and", name + ".stl", "volume mm3:", round(result.Volume(), 3))','',
 ].join('\n');
}

/** Several placed constructs as one script: each is placed as the screen shows it (see exportPlacements), in the
 * first construct's units, so one SCALE (the first construct's) is right for all of them. */
export function constructsToCadQuery(constructs:readonly PlacedConstruct[]){
 if(constructs.length===1)return constructToCadQuery(constructs[0].spec);
 const placements=exportPlacements(constructs),toMm=TO_MM[(constructs[0].spec.units||'mm') as ConstructUnit];
 const scripts=constructs.map((construct,index)=>constructToCadQuery(construct.spec,{placement:placements[index],toMm}));
 // One union across constructs: rewrite each one's part lists into the shared lists, then finish once.
 const bodies=scripts.map(script=>{const start=script.indexOf('parts, cuts = [], []'),end=script.indexOf('\nresult = parts[0]');return script.slice(start+'parts, cuts = [], []'.length,end);});
 const marker='# Not included (no solid form): ',skipped=scripts.flatMap(script=>script.split('\n').filter(line=>line.startsWith(marker)).map(line=>line.slice(marker.length)));
 const first=scripts[0],head=first.slice(0,first.indexOf('parts, cuts = [], []')).split('\n').filter(line=>!line.startsWith(marker)),tail=first.slice(first.indexOf('\nresult = parts[0]'));
 if(skipped.length)head.splice(head.indexOf('import cadquery as cq'),0,marker+skipped.join(', '));
 return `${head.join('\n')}parts, cuts = [], []${bodies.map((body,i)=>body.replace(/\bshape_(\d+)\b/g,`c${i}_shape_$1`)).join('\n')}${tail}`;
}
