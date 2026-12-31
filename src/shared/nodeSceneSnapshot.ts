import {z} from 'zod';
import {MAX_SCENE_NODES, validateNodeScene, type NodeScene} from '../components/nodeEngine/nodeScene';

/** Complete local-example geometry, with shared typed buffers stored once.
 * Procedural model specs keep their existing format. This is not a substitute
 * for retaining external data, attachments or connector originals. */
export const MAX_SCENE_SNAPSHOT_BYTES = 4 * 1024 * 1024;
export const localSceneRecipeSchema = z.discriminatedUnion('translator', [
  z.object({version:z.literal(1),translator:z.literal('rna'),sequence:z.string().regex(/^[ACGU]+$/).max(6000),name:z.string().min(1).max(400),structure:z.string().regex(/^[.()]+$/).max(1200).optional()}).strict(),
  z.object({version:z.literal(1),translator:z.literal('tactics'),home:z.array(z.number().int().min(1).max(10)).min(1).max(6),away:z.array(z.number().int().min(1).max(10)).min(1).max(6).nullable(),name:z.string().max(400)}).strict(),
  z.object({version:z.literal(1),translator:z.literal('cloth')}).strict(),
  // A table drawn from an attached file (F-165). The file itself is kept whole and attached to the construct record.
  z.object({version:z.literal(1),translator:z.literal('table'),name:z.string().min(1).max(400)}).strict(),
]);
export type LocalSceneRecipe = z.infer<typeof localSceneRecipeSchema>;
const text = (max:number) => z.string().max(max);
const glyph=z.enum(['round','square','diamond','triangle','ring']);
const descriptor={id:z.string().min(1).max(400),label:text(1200),tone:z.number().finite(),ref:z.object({kind:z.enum(['calculation','illustration','observation']),id:z.string().min(1).max(1200)}).strict(),details:z.array(z.tuple([text(400),text(4000)])).max(32),group:text(400).optional(),size:z.number().finite().positive().optional(),color:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),nodeShape:glyph.optional()};
const index=z.number().int().min(0).max(1023);
const snapshotSchema=z.object({
 version:z.literal('node-scene-snapshot/v1'),recipe:localSceneRecipeSchema,
 scene:z.object({version:z.literal(1),title:text(1200),space:z.enum(['abstract','geo','pitch','object','molecule']),source:z.string().min(1).max(4000),legend:text(8000),
  nodes:z.array(z.object(descriptor).strict()).max(MAX_SCENE_NODES),
  groups:z.array(z.object({id:text(400),label:text(1200),color:text(100),material:z.enum(['plastic','matte','metal','glass','skin','emissive','soft','screen']).optional(),softAspect:z.number().min(.2).max(1).optional()}).strict().refine(group=>group.softAspect===undefined||group.material==='soft')).max(128).optional(),
  links:index.optional(),solid:z.boolean().optional(),labels:z.array(z.object({index:z.number().int().nonnegative(),text:text(1200)}).strict()).max(MAX_SCENE_NODES).optional(),
  basis:z.object({kind:z.enum(['calculation','template','illustration','source']),note:text(16000),model:text(400).optional()}).strict(),
  cloud:z.object({parts:z.array(z.object({...descriptor,round:z.number().finite().nonnegative().optional(),roundEdges:z.tuple([z.number().finite().nonnegative(),z.number().finite().nonnegative(),z.number().finite().nonnegative()]).optional(),torusTrim:z.object({axis:z.union([z.literal(0),z.literal(1),z.literal(2)]),outer:z.number().finite().positive(),tube:z.number().finite().positive()}).strict().refine(trim=>trim.tube<trim.outer/2).optional()}).strict()).max(4096),part:index}).strict().optional(),
  formations:z.array(z.object({id:text(400),label:text(1200),description:text(8000),axes:z.array(z.object({label:text(1200),low:text(400).optional(),high:text(400).optional()}).strict()).min(1).max(8),positions:index,links:index.optional(),linkWeights:index.optional(),normals:index.optional()}).strict()).min(1).max(64),
 }).strict(),
 buffers:z.array(z.object({type:z.enum(['f32-le','u32-le']),length:z.number().int().nonnegative().max(MAX_SCENE_NODES*8),data:z.string().max(MAX_SCENE_SNAPSHOT_BYTES)}).strict()).max(1024),
}).strict();
export type NodeSceneSnapshot=z.infer<typeof snapshotSchema>;
const floatBytes=(data:Float32Array|Uint32Array)=>{
 const bytes=new Uint8Array(data.length*4),view=new DataView(bytes.buffer);
 for(let i=0;i<data.length;i++)data instanceof Float32Array?view.setFloat32(i*4,data[i],true):view.setUint32(i*4,data[i],true);
 return bytes;
};
const base64=(bytes:Uint8Array)=>{let binary='';for(let at=0;at<bytes.length;at+=16384)binary+=String.fromCharCode(...bytes.subarray(at,at+16384));return btoa(binary);};
const withinBudget=(value:unknown)=>{try{return new TextEncoder().encode(JSON.stringify(value)).length<=MAX_SCENE_SNAPSHOT_BYTES;}catch{return false;}};
const byteLength=(value:string)=>value.length/4*3-(value.endsWith('==')?2:value.endsWith('=')?1:0);

/** Validate lengths, types, references and total bytes before typed allocation. */
export function readNodeSceneSnapshot(value:unknown):NodeSceneSnapshot|null{
 if(!withinBudget(value))return null;
 const checked=snapshotSchema.safeParse(value);if(!checked.success)return null;
 const pack=checked.data,{scene,buffers}=pack;
 if(scene.cloud&&scene.nodes.length)return null;
 // Observed rows and a source basis belong only to a table view, whose file the construct record keeps whole.
 if(pack.recipe.translator!=='table'&&(scene.basis.kind==='source'||[...scene.nodes,...(scene.cloud?.parts||[])].some(node=>node.ref.kind==='observation')))return null;
 for(const buffer of buffers){if(buffer.data.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(buffer.data)||byteLength(buffer.data)!==buffer.length*4)return null;}
 const count=scene.cloud?buffers[scene.cloud.part]?.length:scene.nodes.length;
 if(!count||count>MAX_SCENE_NODES)return null;
 const is=(at:number|undefined,type:string,length?:number)=>at!==undefined&&buffers[at]?.type===type&&(length===undefined||buffers[at].length===length);
 if(scene.cloud&&!is(scene.cloud.part,'u32-le'))return null;
 if(scene.links!==undefined&&(!is(scene.links,'u32-le')||buffers[scene.links].length%2))return null;
 if(scene.labels?.some(label=>label.index>=count))return null;
 if(new Set(scene.nodes.map(node=>node.id)).size!==scene.nodes.length)return null;
 if(new Set(scene.formations.map(view=>view.id)).size!==scene.formations.length)return null;
 const groups=new Set(scene.groups?.map(group=>group.id));
 if([...scene.nodes,...(scene.cloud?.parts||[])].some(node=>scene.groups&&node.group&&!groups.has(node.group)))return null;
 for(const view of scene.formations){
  if(!is(view.positions,'f32-le',count*3))return null;
  if(view.normals!==undefined&&!is(view.normals,'f32-le',count*3))return null;
  const links=view.links??scene.links;
  if(view.links!==undefined&&(!is(view.links,'u32-le')||buffers[view.links].length%2))return null;
  if(view.linkWeights!==undefined&&(links===undefined||!is(view.linkWeights,'f32-le',buffers[links].length/2)))return null;
 }
 return pack;
}

export function packNodeScene(scene:NodeScene,recipe:LocalSceneRecipe):NodeSceneSnapshot{
 const problems=validateNodeScene(scene);if(problems.length)throw Error(problems[0]);
 const refs=[...scene.nodes,...(scene.cloud?.parts||[])].map(node=>node.ref.kind);
 if(!scene.basis||refs.includes('record')||recipe.translator!=='table'&&(scene.basis.kind==='source'||refs.includes('observation')))throw Error('This source-backed view needs its original dataset retained before it can be saved.');
 const buffers:NodeSceneSnapshot['buffers']=[],seen=new Map<Float32Array|Uint32Array,number>();let budget=0;
 const save=(value:Float32Array|Uint32Array|undefined):number|undefined=>{
  if(!value)return;
  const existing=seen.get(value);if(existing!==undefined)return existing;
  budget+=Math.ceil(value.byteLength/3)*4;if(budget>MAX_SCENE_SNAPSHOT_BYTES)throw Error('The complete construct exceeds the 4 MiB saved-scene budget. No geometry was omitted.');
  const at=buffers.length;seen.set(value,at);buffers.push({type:value instanceof Float32Array?'f32-le':'u32-le',length:value.length,data:base64(floatBytes(value))});return at;
 };
 const {formations,links,cloud,...metadata}=scene;
 const value={version:'node-scene-snapshot/v1',recipe,scene:{...metadata,links:save(links),...(cloud?{cloud:{parts:cloud.parts,part:save(cloud.part)}}:{}),formations:formations.map(({hidden:_hidden,shape:_shape,shapeScale:_shapeScale,shapeInexact:_shapeInexact,fit:_fit,...view})=>({...view,positions:save(view.positions),links:save(view.links),normals:save(view.normals),linkWeights:save(view.linkWeights)}))},buffers};
 const checked=readNodeSceneSnapshot(value);if(!checked)throw Error('The complete construct cannot be retained in this format. No geometry was omitted.');
 // Decoding also checks the actual numeric contents before accepting a save.
 unpackNodeScene(checked);return checked;
}
export function unpackNodeScene(value:NodeSceneSnapshot):NodeScene{
 const pack=readNodeSceneSnapshot(value);if(!pack)throw Error('Saved scene data is invalid or exceeds its capacity.');
 const buffers=pack.buffers.map(buffer=>{
  const binary=atob(buffer.data),bytes=new Uint8Array(binary.length);for(let at=0;at<binary.length;at++)bytes[at]=binary.charCodeAt(at);
  const view=new DataView(bytes.buffer),array=buffer.type==='f32-le'?new Float32Array(buffer.length):new Uint32Array(buffer.length);
  for(let at=0;at<array.length;at++){array[at]=buffer.type==='f32-le'?view.getFloat32(at*4,true):view.getUint32(at*4,true);if(!Number.isFinite(array[at]))throw Error('Saved scene contains invalid numeric values.');}
  return array;
 });
 const {formations,links,cloud,...metadata}=pack.scene;
 const scene={...metadata,links:links===undefined?undefined:buffers[links] as Uint32Array,...(cloud?{cloud:{parts:cloud.parts,part:buffers[cloud.part] as Uint32Array}}:{}),formations:formations.map(view=>({...view,positions:buffers[view.positions] as Float32Array,links:view.links===undefined?undefined:buffers[view.links] as Uint32Array,normals:view.normals===undefined?undefined:buffers[view.normals] as Float32Array,linkWeights:view.linkWeights===undefined?undefined:buffers[view.linkWeights] as Float32Array}))} as NodeScene;
 const problems=validateNodeScene(scene);if(problems.length)throw Error(problems[0]);
 if(scene.formations.some(view=>view.linkWeights?.some(weight=>weight<0||weight>1)))throw Error('Saved link weights are invalid.');
 return scene;
}
export const snapshotNodeCount=(value:NodeSceneSnapshot)=>value.scene.cloud?value.buffers[value.scene.cloud.part].length:value.scene.nodes.length;
