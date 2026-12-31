import {z} from 'zod';

/** A measured surface: a triangle surface that comes from a measurement or a file, never from the model.
 *
 * The Node Engine samples it like any other part (even dots, smooth normals, exact curvature) and, when it carries a
 * texture, colours each dot from that texture. The first measurer is the face in a Build reference photo
 * (MediaPipe Face Landmarker, on this computer); an imported mesh or a scan uses the same contract.
 *
 * The model never writes the payload. It places a measurement it was told about with a mesh part whose `measured`
 * names it, and the host fills in the surface (resolveMeasuredParts). The model's copy of a scene leaves the payload
 * out (promptSceneSpec), so a refinement never resends tens of kilobytes of numbers to it. */

export const MEASURED_MAX_VERTICES=20000,MEASURED_MAX_TRIANGLES=40000;
/** Base64 of a small JPEG/PNG/WebP texture (about 300 KB decoded at most). */
export const MEASURED_TEXTURE_BASE64_MAX=400_000;
export const MAX_BUILD_MEASUREMENTS=4;

const finite=z.number().finite().min(-100000).max(100000);
const vec3=z.tuple([finite,finite,finite]);
const base64=(max:number)=>z.string().max(max).regex(/^[A-Za-z0-9+/]*={0,2}$/,'Expected base64 data.');
const id=z.string().trim().min(1).max(80).regex(/^[-\w.:]+$/);

export const measuredSurfaceSchema=z.object({
 kind:z.enum(['face','imported']),
 label:z.string().trim().min(1).max(120),
 /** What measured it and from what: an image's SHA-256, the method and an honest note on what it can't show. */
 source:z.object({method:z.string().trim().min(1).max(200),image:z.string().regex(/^[0-9a-f]{64}$/).optional(),note:z.string().trim().min(1).max(600)}).strict(),
 /** Bounding-box size of the vertices, in the surface's own units (mm for a measured face). */
 extent:z.tuple([z.number().positive().max(100000),z.number().positive().max(100000),z.number().positive().max(100000)]),
 /** Little-endian Float32 x, y, z per vertex; Uint32 vertex indices, three per triangle. */
 vertices:base64(Math.ceil(MEASURED_MAX_VERTICES*12/3)*4+4),
 triangles:base64(Math.ceil(MEASURED_MAX_TRIANGLES*12/3)*4+4),
 /** Float32 u, v per vertex in [0, 1] of the texture (v down, as in the image). */
 uv:base64(Math.ceil(MEASURED_MAX_VERTICES*8/3)*4+4).optional(),
 texture:z.object({mime:z.enum(['image/jpeg','image/png','image/webp']),width:z.number().int().min(1).max(2048),height:z.number().int().min(1).max(2048),data:base64(MEASURED_TEXTURE_BASE64_MAX)}).strict().optional(),
 /** The surface's typical colour (a measured face's skin tone), for the parts built around it. */
 tone:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
 /** Vertices from this index on are an estimated completion (a measured face's skull), not measured: they carry no
  * texture colour and do not count as measured surface. */
 completedFrom:z.number().int().min(3).optional(),
 /** Four bytes per vertex: an sRGB colour and how much of the texture's colour that vertex takes instead (0 to 255).
  * With it, every vertex has texture coordinates, and an estimated completion (hair, neck, clothing on a measured
  * bust) is coloured from the photo where the photo shows it and from this colour elsewhere. */
 vertexTint:base64(Math.ceil(MEASURED_MAX_VERTICES*4/3)*4+4).optional(),
}).strict().superRefine((surface,context)=>{
 const decoded=tryDecode(surface);
 if(typeof decoded==='string')context.addIssue({code:'custom',message:decoded});
 else if(surface.completedFrom!==undefined&&surface.completedFrom>decoded.positions.length/3)context.addIssue({code:'custom',message:'A measured surface marks more measured vertices than it has.'});
 if(surface.vertexTint&&(!surface.uv||typeof decoded==='string'||atob(surface.vertexTint).length!==decoded.positions.length/3*4))context.addIssue({code:'custom',message:'A measured surface needs four tint bytes per vertex, with texture coordinates.'});
 if(surface.uv&&!surface.texture)context.addIssue({code:'custom',message:'A measured surface with texture coordinates needs its texture.'});
});
export type MeasuredSurface=z.infer<typeof measuredSurfaceSchema>;

/** A measurement offered to one Build request: the surface, plus named landmarks (in the surface's units and frame)
 * that tell the model where to fit the rest of the object. */
export const buildMeasurementSchema=z.object({
 id,
 surface:measuredSurfaceSchema,
 landmarks:z.record(z.string().regex(/^[a-z][a-zA-Z ]{1,39}$/),vec3).refine(value=>Object.keys(value).length<=48,'At most 48 landmarks.').default({}),
 /** The head's turn in the photo, degrees (the surface itself is stored facing +Z). */
 pose:z.object({yaw:finite,pitch:finite,roll:finite}).strict().optional(),
 /** Where this face sits relative to the other faces in the photo (mm, between-the-eyes point, x right, y up). */
 photoPosition:vec3.optional(),
}).strict();
export type BuildMeasurement=z.infer<typeof buildMeasurementSchema>;

export type DecodedSurface={positions:Float32Array;triangles:Uint32Array;uv?:Float32Array};

function fromBase64(text:string):Uint8Array{
 const binary=atob(text),bytes=new Uint8Array(binary.length);
 for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
 return bytes;
}
export function toBase64(bytes:Uint8Array):string{
 let binary='';
 for(let index=0;index<bytes.length;index+=0x8000)binary+=String.fromCharCode(...bytes.subarray(index,index+0x8000));
 return btoa(binary);
}
/** Little-endian on every platform this app runs on; the copy keeps the views aligned. */
const floats=(text:string)=>{const bytes=fromBase64(text);return bytes.byteLength%4?null:new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));};
const indices=(text:string)=>{const bytes=fromBase64(text);return bytes.byteLength%4?null:new Uint32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));};
export const encodeFloats=(values:ArrayLike<number>)=>toBase64(new Uint8Array(Float32Array.from(values).buffer));
export const encodeIndices=(values:ArrayLike<number>)=>toBase64(new Uint8Array(Uint32Array.from(values).buffer));

function tryDecode(surface:Pick<MeasuredSurface,'vertices'|'triangles'|'uv'>):DecodedSurface|string{
 let positions:Float32Array|null,triangles:Uint32Array|null,uv:Float32Array|null|undefined;
 try{positions=floats(surface.vertices);triangles=indices(surface.triangles);uv=surface.uv?floats(surface.uv):undefined;}catch{return 'A measured surface has unreadable data.';}
 if(!positions||positions.length%3||positions.length<9)return 'A measured surface needs at least three vertices of three numbers.';
 const vertices=positions.length/3;
 if(vertices>MEASURED_MAX_VERTICES)return `A measured surface is limited to ${MEASURED_MAX_VERTICES} vertices.`;
 if(!positions.every(Number.isFinite))return 'A measured surface has a vertex that is not a number.';
 if(!triangles||triangles.length%3||!triangles.length)return 'A measured surface needs at least one triangle.';
 if(triangles.length/3>MEASURED_MAX_TRIANGLES)return `A measured surface is limited to ${MEASURED_MAX_TRIANGLES} triangles.`;
 for(const index of triangles)if(index>=vertices)return 'A measured surface has a triangle that names a missing vertex.';
 if(uv===null||(uv&&uv.length!==vertices*2))return 'A measured surface needs one texture coordinate pair per vertex.';
 if(uv&&!uv.every(value=>Number.isFinite(value)&&value>=-.01&&value<=1.01))return 'A measured surface has texture coordinates outside its texture.';
 return {positions,triangles,...(uv?{uv}:{})};
}
const decodedCache=new WeakMap<object,DecodedSurface>();
/** Decoded vertices, triangles and texture coordinates. Throws on a surface that fails its own checks. */
export function decodeMeasuredSurface(surface:Pick<MeasuredSurface,'vertices'|'triangles'|'uv'>):DecodedSurface{
 const cached=decodedCache.get(surface);if(cached)return cached;
 const decoded=tryDecode(surface);if(typeof decoded==='string')throw Error(decoded);
 decodedCache.set(surface,decoded);return decoded;
}

/** Uniform scale that fits the surface's extent inside a part's size, keeping its proportions (a measured face must
 * never be stretched). */
export function measuredScale(surface:Pick<MeasuredSurface,'extent'>,size:ArrayLike<unknown>){
 const factors=[0,1,2].map(axis=>Number(size[axis])/Number(surface.extent[axis])).filter(value=>Number.isFinite(value)&&value>0);
 return factors.length?Math.min(...factors):1;
}

type LoosePart={id?:unknown;shape?:unknown;measured?:unknown;mesh?:unknown};
/** Fills each model-written mesh part from the measurement it names (this request's measurements first, then the
 * scene being refined). A model-written payload or an unknown measurement is refused, never guessed. */
export function resolveMeasuredParts(parts:unknown,measurements:readonly BuildMeasurement[],base?:{parts:ReadonlyArray<{id:string;measured?:string;mesh?:MeasuredSurface}>}):{parts:unknown}|{problem:string}{
 if(!Array.isArray(parts))return {parts};
 const offered=new Map<string,MeasuredSurface>(measurements.map(item=>[item.id,item.surface])),kept=new Set<MeasuredSurface>();
 // A refined scene's surfaces are known by their measurement name, or by their part id when they have none
 // (promptSceneSpec shows the model the same name).
 for(const part of base?.parts||[])if(part.mesh){kept.add(part.mesh);const name=part.measured||part.id;if(!offered.has(name))offered.set(name,part.mesh);}
 const out:unknown[]=[];
 for(const raw of parts){
  const part=raw as LoosePart;
  if(!part||typeof part!=='object'||part.shape!=='mesh'){out.push(raw);continue;}
  // A part restored unchanged from the refined scene (keepParts) already carries its own surface.
  if(part.mesh&&kept.has(part.mesh as MeasuredSurface)){out.push(raw);continue;}
  const name=typeof part.measured==='string'?part.measured:'';
  const surface=offered.get(name);
  if(!surface)return {problem:`Part "${String(part.id).slice(0,80)}" names a measured surface ("${name.slice(0,80)}") this build does not have. Only the app supplies measured surfaces.`};
  if(part.mesh!==undefined&&part.mesh!==surface)return {problem:`Part "${String(part.id).slice(0,80)}" wrote its own mesh data. Place a measured surface by its name instead.`};
  out.push({...part,mesh:surface});
 }
 return {parts:out};
}

/** The scene as the model sees it: each measured surface is reduced to its name and extent. The host restores the
 * payload from the full scene (resolveMeasuredParts with the refined scene as base). */
export function promptSceneSpec<T extends {parts:ReadonlyArray<Record<string,unknown>>}>(spec:T):T{
 if(!spec.parts.some(part=>part.shape==='mesh'))return spec;
 return {...spec,parts:spec.parts.map(part=>{
  if(part.shape!=='mesh')return part;
  const {mesh,...rest}=part as {mesh?:MeasuredSurface}&Record<string,unknown>;
  return {...rest,measured:(rest.measured as string|undefined)||String(rest.id),...(mesh?{measuredExtent:mesh.extent}:{})};
 })};
}

const round=(value:number)=>Math.round(value*10)/10;
/** What the model is told about one measurement: its name, what it covers, its landmarks and how to place it. */
export function measurementBrief(measurement:BuildMeasurement){
 const surface=measurement.surface;
 return {
  id:measurement.id,kind:surface.kind,label:surface.label,units:surface.kind==='face'?'mm':'surface units',
  ...(surface.kind==='face'?{assembly:personAssemblyId(Number(measurement.id.replace(/\D+/g,''))||1),skinGroup:personSkinGroupId(Number(measurement.id.replace(/\D+/g,''))||1),placedBy:'the app, at the assembly origin'}:{}),
  ...(measurement.photoPosition?{photoPosition:measurement.photoPosition.map(round)}:{}),
  extent:surface.extent.map(round),
  frame:surface.kind==='face'?'mm; origin between the eyes; +x toward the viewer\'s right (the subject\'s left), +y up, +z out of the face toward the viewer':'the surface\'s own coordinates',
  ...(surface.kind==='face'?{covers:'a finished bust, already in the scene: the face measured from the photo (brows, eyes and lids, nose, cheeks, lips, chin and jaw, with their colour detail), and around it an estimated skull, the hair, both ears, the neck, the shoulders and the chest down to a flat bottom at mid-chest, in the photo\'s own hair and clothing colours. Write nothing for any of it'}:{}),
  landmarks:Object.fromEntries(Object.entries(measurement.landmarks).map(([name,point])=>[name,point.map(round)])),
  ...(measurement.pose?{photoPose:{yaw:round(measurement.pose.yaw),pitch:round(measurement.pose.pitch),roll:round(measurement.pose.roll)}}:{}),
  ...(surface.tone?{tone:surface.tone}:{}),
  note:surface.source.note,
 };
}

export const MEASURED_SURFACE_INSTRUCTIONS=`
# MEASURED PEOPLE (this request includes measuredSurfaces)
The reference photo was measured on the operator's computer before this run. For each measured person i (1, 2, ...) the app has ALREADY placed a finished BUST in assembly "person-i": one closed surface with that person's own measured face (brows, eyes and lids, nose, cheeks, lips, chin, jaw), an estimated skull, their hair as the photo shows it (colour, hairline and volume), both ears, the neck, the shoulders and the chest down to a flat bottom at mid-chest, wearing the clothing colours of the photo. Its skin group is "skin-i" (the measured skin tone). Its frame is millimetres, origin between the eyes, +Z out of the face toward the viewer, +Y up, +X toward the viewer's right (the subject's left). The landmarks in measuredSurfaces are in that same frame, including "subject left shoulder", "subject right shoulder" and "bust bottom".
Do NOT write any part, stroke or point for what the bust already has: no head, skull, face, eyes, lids, brows, nose, lips, facial hair, hair, ears, neck, shoulders, chest, shirt, collar, jacket or mesh part. Do not create other skin groups for these people.
For each measured person i, write in the header assemblies:[{"id":"person-i","label":"<who they are in the photo>","at":<their photoPosition, or a placement the request asks for>}].
For a portrait, a bust or "the people in this photo", that is the whole scene: write the header and NO parts for the people (parts:[] is right when the request asks for nothing else).
Write parts only for what the request needs beyond the bust, every part with "assembly":"person-i" and coordinates in the bust's millimetres:
- A full figure: the body below mid-chest, starting 10 mm inside the bust at the "bust bottom" landmark with the same width as the shoulders' landmarks give (capped lofts for the abdomen, hips, arms from the shoulder landmarks, legs), hands in "skin-i", clothes continuing the photo's colours.
- Accessories the person wears: glasses rims 8 to 12 mm in front of the pupil landmarks (closed strokes of at least 24 vertices, arms reaching 80 mm back to the ears), jewellery, a hat 5 mm outside the "crown top" and "skull side" landmarks.
- Props and the scene the request asks for.
Arrange several people only through their assemblies' at and rotate (each person is built once, in their own frame). Leave about half of the node budget for the measured busts, which the app adds.`;

/** The assembly and skin group the host gives measured person `index` (1-based). */
export const personAssemblyId=(index:number)=>`person-${index}`,personSkinGroupId=(index:number)=>`skin-${index}`;

type LooseSpec={parts?:unknown;assemblies?:unknown;groups?:unknown;[key:string]:unknown};
type LooseAssembly={id?:unknown;label?:unknown;at?:unknown};
type LooseGroup={id?:unknown;label?:unknown;color?:unknown;material?:unknown};
const MEASURED_HEAD_SHARE=.22,MEASURED_BUST_SHARE=.45,MIN_HEAD_NODES=8000,MAX_PART_NODES=120000;
/** The host, not the model, places measured people (owner, 25 Nov 2026: a model left two measured heads floating 170 mm
 * from their bodies). Each measurement gets an assembly person-i (the model's own if it wrote one, otherwise at the
 * photo position) and a skin group skin-i in the measured tone; the measured bust (face measured; skull, hair, ears,
 * neck and chest estimated by the app from the photo) is inserted by the host at the assembly's origin, at its measured
 * size, and any mesh part the model wrote for it is dropped. The model adds only what the request needs beyond it. */
export function placeMeasuredPeople<T extends LooseSpec>(value:T,measurements:readonly BuildMeasurement[],maxNodes:number):T{
 if(!measurements.length||!value||typeof value!=='object')return value;
 const offered=new Set(measurements.map(item=>item.id));
 const parts=(Array.isArray(value.parts)?value.parts:[]) as Array<Record<string,unknown>>;
 const kept=parts.filter(part=>!(part&&part.shape==='mesh'&&typeof part.measured==='string'&&offered.has(part.measured)));
 const modelCounts=new Map(parts.filter(part=>part&&part.shape==='mesh'&&typeof part.measured==='string').map(part=>[part.measured as string,Number(part.count)||0]));
 const assemblies=(Array.isArray(value.assemblies)?value.assemblies:[]) as LooseAssembly[],groups=(Array.isArray(value.groups)?value.groups:[]) as LooseGroup[];
 const nextAssemblies=[...assemblies],nextGroups=[...groups];
 const others=kept.reduce((sum,part)=>sum+(Number(part.count)||0)*(Number((part.repeat as {times?:unknown})?.times)||1)*(part.mirror?2:1),0);
 const room=Math.max(MIN_HEAD_NODES*measurements.length,maxNodes-others);
 const heads=measurements.map((measurement,offset)=>{
  const index=offset+1,assembly=personAssemblyId(index),group=personSkinGroupId(index);
  if(!nextAssemblies.some(item=>item&&item.id===assembly))nextAssemblies.push({id:assembly,label:`Person ${index}`,at:measurement.photoPosition?[...measurement.photoPosition]:[offset*260,0,0]});
  const tone=measurement.surface.tone;
  const at=nextGroups.findIndex(item=>item&&item.id===group);
  const skin={id:group,label:`Skin, person ${index}`,...(tone?{color:tone}:{}),material:'skin'};
  if(at<0)nextGroups.push(skin);else nextGroups[at]={...nextGroups[at],...(tone?{color:tone}:{}),material:'skin'};
  const wanted=modelCounts.get(measurement.id)||Math.round(maxNodes*(measurement.surface.vertexTint?MEASURED_BUST_SHARE:MEASURED_HEAD_SHARE)/measurements.length);
  const count=Math.max(MIN_HEAD_NODES,Math.min(MAX_PART_NODES,wanted,Math.floor(room/measurements.length)));
  return {id:`measured-head-${index}`,label:measurement.surface.vertexTint?`Measured bust, person ${index}`:`Measured head, person ${index}`,group,shape:'mesh',measured:measurement.id,mesh:measurement.surface,
   size:[...measurement.surface.extent],at:[0,0,0],count,assembly,details:[['Source',measurement.surface.source.method]]};
 });
 return {...value,groups:nextGroups.slice(0,16),assemblies:nextAssemblies,parts:[...heads,...kept]};
}
