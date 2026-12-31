import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';

export type BuildExportKind='stl'|'3mf'|'step'|'scad'|'obj'|'glb';
export const BUILD_EXPORTS:Array<{kind:BuildExportKind;label:string}>=[
 {kind:'stl',label:'STL · watertight print (mm)'},{kind:'3mf',label:'3MF · watertight print, colours (mm)'},{kind:'step',label:'STEP script · SolidWorks, Fusion (CadQuery)'},
 {kind:'scad',label:'OpenSCAD · editable CAD (mm)'},{kind:'obj',label:'OBJ · separate parts (mm)'},{kind:'glb',label:'GLB · Blender, with colours (m)'},
];
/** Placed constructs (a scene may hold several, each with its own offset and scale on screen, and the fit its view
 * was drawn with). Several constructs are exported as the screen arranges them, the first at its real size. */
export type ExportConstruct={spec:NodeSceneSpec;offset?:readonly number[];scale?:number;fit?:{scale:number;centre:readonly number[]}};
const arranged=(constructs:readonly ExportConstruct[])=>constructs.length>1?' Several constructs are placed as on screen; the first keeps its real size.':'';

const fileName=(title:string,ext:string)=>`${title.replace(/[^\w\- ]+/g,'').trim().replace(/\s+/g,'-').slice(0,80)||'construct'}.${ext}`;
function download(data:BlobPart,name:string,type:string){
 const url=URL.createObjectURL(new Blob([data],{type})),link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),30_000);
}

/** Writes the construct(s) as a file and says what the file holds. Loaded on demand: the exporters never
 * weigh on the map's startup. */
export async function exportBuild(kind:BuildExportKind,constructs:readonly ExportConstruct[],title:string,progress:{signal?:AbortSignal;onProgress?(message:string):void}={}):Promise<string>{
 if(kind==='stl'||kind==='3mf'){
  const {printExportJob}=await import('../../../components/nodeEngine/printExportJob');
  const solid=await printExportJob({kind,constructs,title},progress);
  progress.signal?.throwIfAborted();
  download(solid.bytes,fileName(title,kind),kind==='stl'?'model/stl':'model/3mf');
  if(solid.watertight){
   const left=solid.skipped.length?` Left out (no closed volume): ${[...new Set(solid.skipped)].join(', ')}.`:'';
   const volume=solid.volume!<1000?`${solid.volume!.toLocaleString(undefined,{maximumSignificantDigits:3})} mm³`:`${(solid.volume!/1000).toLocaleString(undefined,{maximumFractionDigits:1})} cm³`;
   return `Exported one watertight solid, ${volume}, with holes subtracted.${left}${arranged(constructs)}`;
  }
  return `Could not make one watertight solid (${solid.warning}), so the STL holds the parts as overlapping shells, without holes. Most slicers still print it.`;
 }
 if(kind==='step'){
  const {constructsToCadQuery}=await import('../../../components/nodeEngine/cadQueryExport');
  download(constructsToCadQuery(constructs),fileName(title,'py'),'text/x-python');
  return `Exported a CadQuery script. Run it with Python (pip install cadquery) to write STEP and STL with exact fillets and smooth lofts, for SolidWorks, Fusion, Onshape or FreeCAD.${arranged(constructs)}`;
 }
 if(kind==='scad'){
  // Named imports only: a dynamic import of the whole 'three' namespace would defeat tree-shaking of the shared chunk.
  const {constructToOpenScad,exportPlacements,TO_MM}=await import('../../../components/nodeEngine/exportConstruct');
  const placements=exportPlacements(constructs),toMm=constructs.length?TO_MM[constructs[0].spec.units||'mm']:1;
  const body=constructs.map(({spec},index)=>constructToOpenScad(spec,constructs.length>1?{matrix:placements[index],toMm}:undefined)).join('\n');
  download(body,fileName(title,'scad'),'text/plain');
  return `Exported an editable OpenSCAD model: exact primitives, holes subtracted. FreeCAD opens it and writes STEP.${arranged(constructs)}`;
 }
 await writeMeshFile(kind,constructs,title);
 return kind==='obj'?'Exported each part as its own mesh in millimetres. Holes (cut parts) are left out.':'Exported with colours in metres. Holes (cut parts) are left out.';
}
async function writeMeshFile(kind:'obj'|'glb',constructs:readonly ExportConstruct[],title:string){
 const {constructsToObject}=await import('../../../components/nodeEngine/exportConstruct');
 const root=constructsToObject(constructs,title,kind==='glb'?'m':'mm');
 if(kind==='obj'){const {OBJExporter}=await import('three/examples/jsm/exporters/OBJExporter.js');download(new OBJExporter().parse(root),fileName(title,'obj'),'text/plain');return;}
 const {writeGlb}=await import('../../../components/nodeEngine/writeGlb');download(writeGlb(root),fileName(title,'glb'),'model/gltf-binary');
}
