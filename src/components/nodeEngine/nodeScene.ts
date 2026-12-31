import {MAX_SPEC_NODES} from '../../shared/nodeSceneSpec';
/** The Node Engine's contract. A translator turns data into a scene and the engine only builds it,
 * so it can't invent anything. Every node names what it stands for, and every formation states what
 * position means. Scenes are rebuilt from their source and are never a second store of research. */
export type NodeRef={kind:'calculation'|'record'|'observation'|'illustration';id:string};
export type NodeGlyph='round'|'square'|'diamond'|'triangle'|'ring';
export type SceneNode={color?:string;nodeShape?:NodeGlyph;id:string;label:string;tone:number;ref:NodeRef;details:Array<[string,string]>;group?:string;size?:number};
export type SceneAxis={label:string;low?:string;high?:string};
export type Vec3=[number,number,number];
/** normals, when given, say which way each node's surface faces. linkWeights run 0 to 1, one per link. */
/** hidden: nodes not drawn in this formation (1 = hidden), such as surface points buried where one part
 * pierces another in the as-built view. Other formations (exploded, apart) still show them. */
export type SceneFormation={id:string;label:string;description:string;positions:Float32Array;axes:SceneAxis[];links?:Uint32Array;linkWeights?:Float32Array;normals?:Float32Array;hidden?:Uint8Array;
 /** Per node, the surface's exact shape operator (xx,yy,zz,xy,xz,yz), where the builder knows it; multiply by
  * shapeScale (default 1) for this view's units. Views of one build share the array. */
 shape?:Float32Array;shapeScale?:number;
 /** Node ranges [from, to) of `shape` that hold no exact curvature (a composed scene can mix constructs that have it
  * with constructs that do not); the renderer estimates curvature for those. Absent: all of `shape` is exact. */
 shapeInexact?:Array<[number,number]>;
 /** How this view was fitted to the room: shown = (built − centre) × scale. Exports use it to place several
  * constructs as the screen shows them. Absent when positions are in source coordinates. */
 fit?:{scale:number;centre:Vec3}};
/** material "capture": a retained Gaussian-splat capture, drawn unlit with each splat's own colour, opacity and size. */
export type SceneGroup={id:string;label:string;color:string;material?:'plastic'|'matte'|'metal'|'glass'|'skin'|'emissive'|'soft'|'screen'|'capture';softAspect?:number;
 /** Smart finish (surfaceFinish.ts), 0 to 1 each; absent: the material's own look. */
 roughness?:number;metalness?:number;wear?:number;grime?:number};
/** What a scene's shape rests on, shown beside it. Only 'source' and 'calculation' are measured from data. */
export type SceneBasis={kind:'source'|'calculation'|'template'|'illustration';note:string;model?:string};
/** Large scenes share one description per part, so 100,000 dots don't cost 100,000 objects. */
/** round: a sampled box's edge radius (fillet), in the scene's built units before fitting, when the copy stays axis-aligned:
 * the renderer trims surface discs to that rounded box so rounded edges keep a clean outline. roundEdges: for a loft,
 * the radius of its edges along x, y and z (built units, 0 = sharp), each enclosing every node (see enclosingEdgeRadii). */
/** Axis-aligned circular torus bounds, in built units before the formation fit. */
export type TorusTrim={axis:0|1|2;outer:number;tube:number};
/** stroke: the part is a line: a drawn stroke whose nodes are its vertices in order, or (sampled) a path part whose dots
 * are spread evenly along its route in level-of-detail order (closed: the line returns to its start); a solid construct
 * draws it as a tube (neural-map/ui/strokeTubes.ts). */
export type CloudPart={color?:string;nodeShape?:NodeGlyph;id:string;label:string;tone:number;ref:NodeRef;details:Array<[string,string]>;group?:string;size?:number;round?:number;roundEdges?:[number,number,number];torusTrim?:TorusTrim;stroke?:{closed:boolean;sampled?:boolean}};
/** splat: per-node values for a drawn capture (see splat/sampleCapture.ts), in the scene's own units. */
export type SceneSplats={tints:Float32Array;alpha:Float32Array;radius:Float32Array;aspect:Float32Array;
 /** Full Gaussians for the capture renderer (splat/captureSplatMesh.ts), in the capture's own frame, with the matrix that
  * places that frame in scene units (column-major 4×4). When present the shared point pass does not draw these nodes. */
 gaussians?:import('./splat/gaussianData').CaptureGaussians;transform?:number[]};
/** tints: per-node colour (r, g, b in linear light, NaN where the node takes its part's colour), from a measured
 * surface's texture (measuredSurface.ts). */
export type SceneCloud={parts:CloudPart[];part:Uint32Array;splat?:SceneSplats;tints?:Float32Array};
export type SceneLabel={index:number;text:string};
/** contact: which pieces of an object construct touch nothing, measured when the build was asked to check
 * (partContact.ts). A measurement of this build, not part of the saved construct. */
export type NodeScene={version:1;
 /** Local map display revisions, indexed with nodes. Only bounded map exports need them. */
 mapRecordRevisions?:readonly (number|undefined)[];title:string;space:'abstract'|'geo'|'pitch'|'object'|'molecule';nodes:SceneNode[];formations:SceneFormation[];legend:string;source:string;groups?:SceneGroup[];links?:Uint32Array;basis?:SceneBasis;cloud?:SceneCloud;solid?:boolean;labels?:SceneLabel[];contact?:import('./partContact').PartContactReport};
export const sceneCount=(scene:NodeScene)=>scene.cloud?scene.cloud.part.length:scene.nodes.length;
/** One node's description, whichever way the scene stores it. */
export function sceneNodeAt(scene:NodeScene,index:number):SceneNode{
 if(!scene.cloud)return scene.nodes[index];
 const part=scene.cloud.parts[scene.cloud.part[index]];
 return {id:`${part.id}#${index}`,label:part.label,tone:part.tone,ref:part.ref,details:part.details,...(part.group?{group:part.group}:{}),...(part.size?{size:part.size}:{}),...(part.color?{color:part.color}:{}),...(part.nodeShape?{nodeShape:part.nodeShape}:{})};
}

export const MAX_SCENE_NODES=MAX_SPEC_NODES;
/** A scene that breaks these isn't drawn: a picture without traceable nodes would imply evidence. */
export function validateNodeScene(scene:NodeScene):string[]{
 const problems:string[]=[],count=sceneCount(scene);
 if(!count)problems.push('A scene needs at least one node.');
 if(count>MAX_SCENE_NODES)problems.push(`A scene is limited to ${MAX_SCENE_NODES} nodes.`);
 if(!scene.formations.length)problems.push('A scene needs at least one formation.');
 if(!scene.source.trim())problems.push('A scene must name its source.');
 const groups=new Set(scene.groups?.map(group=>group.id));
 if(scene.cloud){
  const parts=scene.cloud.parts;
  if(scene.cloud.part.some(index=>index>=parts.length))problems.push('A node points at a part that does not exist.');
  if(scene.cloud.tints&&scene.cloud.tints.length!==scene.cloud.part.length*3)problems.push('The scene has the wrong number of node colours.');
  for(const part of parts){
   if(!part.ref?.id){problems.push(`${part.id} doesn't say what it stands for.`);break;}
   if(scene.groups&&part.group&&!groups.has(part.group)){problems.push('A node names a group that does not exist.');break;}
  }
 }else{
  if(new Set(scene.nodes.map(node=>node.id)).size!==scene.nodes.length)problems.push('Node ids must be unique.');
  for(const node of scene.nodes)if(!node.ref?.id){problems.push(`${node.id} doesn't say what it stands for.`);break;}
  if(scene.groups&&scene.nodes.some(node=>node.group&&!groups.has(node.group)))problems.push('A node names a group that does not exist.');
 }
 const linksFit=(links?:Uint32Array)=>!links||(links.length%2===0&&links.every(index=>index<count));
 if(!linksFit(scene.links)||scene.formations.some(formation=>!linksFit(formation.links)))problems.push('A link points at a node that does not exist.');
 for(const formation of scene.formations){
  if(formation.positions.length!==count*3)problems.push(`${formation.label} doesn't place every node.`);
  else if(formation.positions.some(value=>!Number.isFinite(value)))problems.push(`${formation.label} has a position that isn't a number.`);
  if(formation.normals&&formation.normals.length!==count*3)problems.push(`${formation.label} has the wrong number of normals.`);
  if(formation.shape&&formation.shape.length!==count*6)problems.push(`${formation.label} has the wrong number of surface curvatures.`);
  if(!formation.axes.length)problems.push(`${formation.label} doesn't say what position means.`);
 }
 return problems;
}

/** Stacks one dot per item over its value, so counting dots is reading the chart. */
export function stackedFormation(values:number[],{bins=40,width=2.4,height=1.5,across=1}:{bins?:number;width?:number;height?:number;across?:number}={}):Float32Array{
 const positions=new Float32Array(values.length*3);
 if(!values.length)return positions;
 const sorted=[...values].sort((a,b)=>a-b),low=sorted[Math.floor(sorted.length*.01)],high=sorted[Math.ceil(sorted.length*.99)-1],span=Math.max(high-low,1e-9);
 const bin=(value:number)=>Math.max(0,Math.min(bins-1,Math.floor((value-low)/span*bins)));
 const counts=new Array(bins).fill(0);
 for(const value of values)counts[bin(value)]+=1;
 const tallest=Math.ceil(Math.max(...counts)/across),step=height/Math.max(1,tallest),seen=new Array(bins).fill(0),binWidth=width/bins,dot=binWidth*.82/across;
 values.forEach((value,index)=>{
  const column=bin(value),row=Math.floor(seen[column]/across),place=seen[column]%across;
  positions[index*3]=(column+.5)*binWidth-width/2+(place-(across-1)/2)*dot;
  positions[index*3+1]=row*step-height/2;
  positions[index*3+2]=0;
  seen[column]+=1;
 });
 return positions;
}

/** Places each item by three measured values, scaled to the room. */
export function measuredFormation(rows:Array<[number,number,number]>,size:number|[number,number,number]=1.7):Float32Array{
 const positions=new Float32Array(rows.length*3);
 for(let axis=0;axis<3;axis+=1){
  const values=rows.map(row=>row[axis]),low=Math.min(...values),span=Math.max(Math.max(...values)-low,1e-9);
  const reach=typeof size==='number'?size:size[axis];
  rows.forEach((row,index)=>{positions[index*3+axis]=((row[axis]-low)/span-.5)*reach;});
 }
 return positions;
}

/** One repeatable stream of random numbers, so a scene built twice is the same scene. */
export function seededRandom(seed:number){
 let state=seed>>>0;
 return ()=>{state=(state+0x6D2B79F5)>>>0;let t=state;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
}

/** Fits positions into the room around the origin, keeping their proportions. */
/** The factor fitPositions scales a view by. */
export function fitScale(positions:ArrayLike<number>,reach=2.4){
 const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let index=0;index<positions.length;index+=1){const axis=index%3;low[axis]=Math.min(low[axis],positions[index]);high[axis]=Math.max(high[axis],positions[index]);}
 return reach/Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2],1e-9);
}
/** The scale and centre fitPositions uses: fitted = (position − centre) × scale. */
export function fitFrame(positions:ArrayLike<number>,reach=2.4):{scale:number;centre:Vec3}{
 const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let index=0;index<positions.length;index+=1){const axis=index%3;low[axis]=Math.min(low[axis],positions[index]);high[axis]=Math.max(high[axis],positions[index]);}
 if(!positions.length)return {scale:1,centre:[0,0,0]};
 return {scale:reach/Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2],1e-9),centre:[(low[0]+high[0])/2,(low[1]+high[1])/2,(low[2]+high[2])/2]};
}
export function fitPositions(positions:Float32Array,reach=2.4):Float32Array{
 const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let index=0;index<positions.length;index+=1){const axis=index%3;low[axis]=Math.min(low[axis],positions[index]);high[axis]=Math.max(high[axis],positions[index]);}
 const span=Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2],1e-9),scale=reach/span,fitted=new Float32Array(positions.length);
 for(let index=0;index<positions.length;index+=1){const axis=index%3;fitted[index]=(positions[index]-(low[axis]+high[axis])/2)*scale;}
 return fitted;
}
