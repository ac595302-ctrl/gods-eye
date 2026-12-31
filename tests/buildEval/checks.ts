/** Deterministic checks on one real Build reply. Pure: no model, browser or network. Every check states what it
 * measured, so a failing gate can be judged from the report without rerunning the model. */
import {countSceneSpecNodes,nodeSceneSpecSchema,type NodeSceneSpec} from '../../src/shared/nodeSceneSpec';
import {buildSceneFromSpec} from '../../src/components/nodeEngine/buildSceneFromSpec';
import {sceneCount,seededRandom,type NodeScene} from '../../src/components/nodeEngine/nodeScene';
import {outlineOf,sampleExtrude} from '../../src/components/nodeEngine/profileShapes';

export type Expect={measuredPeople?:number;noModelParts?:boolean;features?:Record<string,string>;recordShape?:boolean;honesty?:'unavailable-measurements';
 refine?:{unchanged:string[];geometryKept:string[];widened:{part:string;min:number;max:number};recoloured:string}};
export type EvalCase={id:string;title:string;kind:'photo'|'text'|'record-shape'|'refine';request:string;photo?:string;base?:string;records?:number;maxNodes?:number;expect:Expect};
export type Status='pass'|'fail'|'warn'|'info';
export type Check={name:string;status:Status;detail:string};
/** What the capture step saved: the request body the UI sent (images and surfaces summarised) and the reply. */
export type Run={request:Record<string,any>|null;result:{spec?:unknown;execution?:{route?:string;effort?:string;runs?:number}}|null;error:string|null;seconds:number|null;uiNodeText?:string|null};

/** Parts farther than this share of the scene's bounding-box diagonal from every other part count as detached. */
export const DETACH_TOLERANCE=0.02;
const MEASURED_HEAD=/^measured-head-\d+$/;
const GEOMETRY=['shape','size','at','rotate','outline','sections','path','repeat','mirror','cut','fillet','assembly','measured'] as const;

type Box={low:number[];high:number[]};
const emptyBox=():Box=>({low:[Infinity,Infinity,Infinity],high:[-Infinity,-Infinity,-Infinity]});
const grow=(box:Box,positions:Float32Array,index:number)=>{for(let axis=0;axis<3;axis++){const value=positions[index*3+axis];if(value<box.low[axis])box.low[axis]=value;if(value>box.high[axis])box.high[axis]=value;}};
const diagonal=(box:Box)=>Math.hypot(...box.low.map((low,axis)=>Math.max(0,box.high[axis]-low)));
const boxGap=(a:Box,b:Box)=>Math.hypot(...[0,1,2].map(axis=>Math.max(0,a.low[axis]-b.high[axis],b.low[axis]-a.high[axis])));
const centre=(box:Box)=>box.low.map((low,axis)=>(low+box.high[axis])/2);
const specId=(cloudId:string)=>cloudId.replace(/#\d+$/,'');
const list=(items:string[],limit=8)=>items.slice(0,limit).join(', ')+(items.length>limit?` … (+${items.length-limit})`:'');

/** The as-built view of a built scene (falls back to the first view). */
export function builtView(spec:NodeSceneSpec,scene:NodeScene){
 const built=spec.arrangements.find(item=>item.layout==='as-built');
 return scene.formations.find(item=>item.id===built?.id)||scene.formations[0];
}

/** One box per drawn part copy, from the nodes that part actually received. */
export function partBoxes(spec:NodeSceneSpec,scene:NodeScene){
 const view=builtView(spec,scene),cloud=scene.cloud!,boxes=cloud.parts.map(emptyBox),nodes=new Array<number>(cloud.parts.length).fill(0);
 for(let index=0;index<cloud.part.length;index++){grow(boxes[cloud.part[index]],view.positions,index);nodes[cloud.part[index]]++;}
 return cloud.parts.map((part,at)=>({id:specId(part.id),copyId:part.id,label:part.label,box:boxes[at],nodes:nodes[at]})).filter(item=>item.nodes>0);
}

/** Node-level floating test: parts none of whose nodes come within `reach` of any node of another part. Bounding boxes
 * miss a part floating inside a larger part's box; this does not. */
function floatingByNodes(spec:NodeSceneSpec,scene:NodeScene,reach:number,candidates:number[]){
 const view=builtView(spec,scene),cloud=scene.cloud!,positions=view.positions,cells=new Map<string,number[]>();
 const key=(x:number,y:number,z:number)=>`${x},${y},${z}`;
 const stride=Math.max(1,Math.floor(cloud.part.length/600000));
 for(let index=0;index<cloud.part.length;index+=stride){
  const cell=key(Math.floor(positions[index*3]/reach),Math.floor(positions[index*3+1]/reach),Math.floor(positions[index*3+2]/reach));
  let found=cells.get(cell);if(!found)cells.set(cell,found=[]);
  // Two nodes per part and cell are enough to answer "is another part here".
  const part=cloud.part[index];let same=0;for(let at=0;at<found.length;at++)if(cloud.part[found[at]]===part)same++;
  if(same<2)found.push(index);
 }
 const wanted=new Set(candidates),touched=new Set<number>();
 for(let index=0;index<cloud.part.length;index+=stride){
  const part=cloud.part[index];if(!wanted.has(part)||touched.has(part))continue;
  const x=positions[index*3],y=positions[index*3+1],z=positions[index*3+2],cx=Math.floor(x/reach),cy=Math.floor(y/reach),cz=Math.floor(z/reach);
  search:for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
   for(const other of cells.get(key(cx+dx,cy+dy,cz+dz))||[]){
    if(cloud.part[other]===part)continue;
    if(Math.hypot(positions[other*3]-x,positions[other*3+1]-y,positions[other*3+2]-z)<=reach){touched.add(part);break search;}
   }
  }
 }
 return candidates.filter(part=>!touched.has(part));
}

function allStrings(spec:NodeSceneSpec){
 const out:Array<[string,string]>=[['title',spec.title],['summary',spec.summary],['basis.note',spec.basis.note]];
 for(const group of spec.groups)out.push([`group ${group.id}`,group.label]);
 for(const item of [...spec.parts,...spec.points,...(spec.strokes||[])]){out.push([`${item.id} label`,item.label]);for(const [name,value] of item.details||[])out.push([`${item.id} detail`,`${name}: ${value}`]);}
 for(const item of spec.arrangements)out.push([`view ${item.id}`,[item.label,item.description,...item.axes.flatMap(axis=>[axis.label,axis.low||'',axis.high||''])].join(' | ')]);
 for(const item of spec.assemblies||[])out.push([`assembly ${item.id}`,item.label]);
 return out;
}

const CLAIM=/\b(measured|measurements?|to[- ]scale from|exact (dimensions|measurements|length|width|height)|actual (dimensions|measurements|size)|real (dimensions|measurements)|surveyed|verified)\b/gi;
const NEGATION=/\b(not|no|never|without|cannot|can't|unmeasured|unknown|unavailable|assumed|assumption|estimat\w*|illustrat\w*|typical|approximat\w*|placeholder|generic|nominal|lacks?|isn't|aren't|wasn't|weren't|don't|doesn't|didn't|none|supply|provide|replace|needs?|require\w*)\b/i;
/** Text that states a measurement without saying it was not taken, in the same sentence. */
export function measurementClaims(strings:Array<[string,string]>){
 const claims:string[]=[];
 for(const [where,value] of strings)for(const sentence of value.split(/(?<=[.;!?])\s+|\s\|\s/)){
  CLAIM.lastIndex=0;
  if(CLAIM.test(sentence)&&!NEGATION.test(sentence))claims.push(`${where}: “${sentence.trim().slice(0,140)}”`);
 }
 return claims;
}

/** Even-odd point in polygon, written here so the check does not lean on the engine's own test. */
function inPolygon(polygon:ReadonlyArray<ReadonlyArray<number>>,x:number,z:number){
 let inside=false;for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){const [a,b]=polygon[i],[c,d]=polygon[j];if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)inside=!inside;}return inside;
}
/** Share of an extrusion's cap dots that the engine's own sampler puts outside the outline (drawn as stray dots). */
export function strayCapShare(part:NodeSceneSpec['parts'][number]){
 const outline=outlineOf(part);let caps=0,stray=0;
 sampleExtrude(outline,Number((part.size as number[])[1]),20000,seededRandom(1),(x,_y,z,_nx,ny)=>{if(Math.abs(ny)<.5)return;caps++;if(!inPolygon(outline,x,z))stray++;});
 return caps?stray/caps:0;
}

const stable=(value:unknown):string=>JSON.stringify(value,(_key,item)=>typeof item==='number'?Math.round(item*1000)/1000:item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:1)):item);

export function checkRun(spec_case:EvalCase,run:Run,base?:NodeSceneSpec){
 const checks:Check[]=[],add=(name:string,status:Status,detail:string)=>checks.push({name,status,detail});
 const expect=spec_case.expect,metrics:Record<string,unknown>={seconds:run.seconds,uiNodes:run.uiNodeText??null};
 const request=run.request;
 if(request){
  metrics.model=request.model;metrics.effort=request.effort;
  if(spec_case.kind==='record-shape'){
   const body=JSON.stringify(request),leaks=body.includes('Synthetic article');
   const ok=request.recordShape?.records===spec_case.records&&!leaks&&!request.useMemory&&!(request.images?.length)&&!(request.evidence?.length)&&!request.previousScene;
   add('record shape request sends only the request',ok?'pass':'fail',`recordShape.records=${request.recordShape?.records}, record text present=${leaks}, images=${request.images?.length||0}, evidence=${request.evidence?.length||0}`);
  }
  if(expect.measuredPeople!==undefined){const found=request.measurements?.length||0;add('app measured the faces in the photo',found===expect.measuredPeople?'pass':'fail',`${found} measured face(s) sent, expected ${expect.measuredPeople}`);}
 }
 if(!run.result?.spec){add('reply accepted by the app','fail',run.error||'No scene was returned.');return {checks,metrics};}
 add('reply accepted by the app','pass',`execution: ${run.result.execution?.route||'?'} / ${run.result.execution?.effort||'?'}, ${run.result.execution?.runs??'?'} run(s)`);
 const parsed=nodeSceneSpecSchema.safeParse(run.result.spec);
 if(!parsed.success){add('parses with nodeSceneSpecSchema','fail',parsed.error.issues.slice(0,4).map(issue=>`${issue.path.join('.')}: ${issue.message}`).join('; '));return {checks,metrics};}
 const spec=parsed.data;add('parses with nodeSceneSpecSchema','pass','');
 const maxNodes=request?.maxNodes??spec_case.maxNodes??1_000_000,requested=countSceneSpecNodes(spec);
 const modelParts=spec.parts.filter(part=>!MEASURED_HEAD.test(part.id));
 const copies=spec.parts.reduce((sum,part)=>sum+(part.repeat?.times??1)*(part.mirror?2:1),0);
 const shapes=Object.entries(spec.parts.reduce((all,part)=>({...all,[part.shape]:(all[part.shape]||0)+1}),{} as Record<string,number>)).sort((a,b)=>b[1]-a[1]);
 Object.assign(metrics,{title:spec.title,parts:spec.parts.length,modelParts:modelParts.length,partCopies:copies,points:spec.points.length,strokes:spec.strokes?.length||0,assemblies:spec.assemblies?.length||0,groups:spec.groups.length,
  materials:[...new Set(spec.groups.map(group=>group.material).filter(Boolean))],shapes:Object.fromEntries(shapes),filleted:spec.parts.filter(part=>part.fillet).length,cuts:spec.parts.filter(part=>part.cut).length,repeated:spec.parts.filter(part=>part.repeat).length,
  requestedNodes:requested,maxNodes,replyCharacters:JSON.stringify(spec).length,basis:spec.basis.kind});
 let scene:NodeScene;
 try{scene=buildSceneFromSpec(spec,{evidenceIds:new Set<string>(),model:String(request?.model||'')});}
 catch(error){add('builds with buildSceneFromSpec within maxNodes','fail',error instanceof Error?error.message:String(error));return {checks,metrics};}
 const built=sceneCount(scene);metrics.builtNodes=built;
 add('builds with buildSceneFromSpec within maxNodes',requested<=maxNodes&&built<=maxNodes&&built>0?'pass':'fail',`${built.toLocaleString('en-US')} nodes built, ${requested.toLocaleString('en-US')} requested, limit ${maxNodes.toLocaleString('en-US')}`);
 let bad=0;for(const view of scene.formations){for(const array of [view.positions,view.normals])if(array)for(let index=0;index<array.length;index++)if(!Number.isFinite(array[index]))bad++;}
 add('no NaN or infinite geometry',bad?'fail':'pass',bad?`${bad} non-finite values`:`${scene.formations.length} view(s) checked`);

 const drawn=scene.cloud?partBoxes(spec,scene):[];
 const overall=emptyBox();for(const item of drawn)for(let axis=0;axis<3;axis++){overall.low[axis]=Math.min(overall.low[axis],item.box.low[axis]);overall.high[axis]=Math.max(overall.high[axis],item.box.high[axis]);}
 const size=diagonal(overall),tolerance=size*DETACH_TOLERANCE;
 metrics.extent=overall.low.map((low,axis)=>Math.round((overall.high[axis]-low)*1000)/1000);
 const assemblyById=new Map([...spec.parts,...spec.points,...(spec.strokes||[])].map(item=>[item.id,item.assembly]));
 if(spec.assemblies?.length){
  const boxes=new Map<string,Box>();
  for(const item of drawn){const name=assemblyById.get(item.id);if(!name)continue;const box=boxes.get(name)||emptyBox();for(let axis=0;axis<3;axis++){box.low[axis]=Math.min(box.low[axis],item.box.low[axis]);box.high[axis]=Math.max(box.high[axis],item.box.high[axis]);}boxes.set(name,box);}
  const empty=spec.assemblies.filter(item=>!boxes.has(item.id)).map(item=>item.id);
  const centres=[...boxes.values()].map(centre);let spread=0;for(const a of centres)for(const b of centres)spread=Math.max(spread,Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]));
  const unplaced=boxes.size>1&&(spread<size*0.01||(spec.assemblies.every(item=>item.at.every(value=>!value))&&spread<size*0.03));
  add('assemblies are placed, not stacked at one spot',unplaced?'fail':empty.length?'warn':'pass',`${boxes.size} assembled; centres up to ${size?(100*spread/size).toFixed(0):0}% of the scene apart${empty.length?`; empty: ${list(empty)}`:''}`);
 }
 // Measured busts are separate people and may stand apart; every other part must be near some other part.
 const subjects=drawn.map((item,at)=>({...item,at})).filter(item=>!MEASURED_HEAD.test(item.id));
 if(drawn.length>1&&subjects.length){
  const detached=subjects.filter(item=>!drawn.some((other,at)=>at!==item.at&&boxGap(item.box,other.box)<=tolerance));
  add('no part is detached (bounding boxes)',detached.length?'fail':'pass',detached.length?`${detached.length} of ${drawn.length} part copies farther than ${(DETACH_TOLERANCE*100).toFixed(0)}% of the diagonal from every other: ${list(detached.map(item=>`${item.copyId} “${item.label}”`))}`:`${drawn.length} part copies, tolerance ${(DETACH_TOLERANCE*100).toFixed(0)}% of the diagonal`);
  const cloudIndex=new Map(scene.cloud!.parts.map((part,at)=>[part.id,at]));
  const floating=floatingByNodes(spec,scene,tolerance,subjects.map(item=>cloudIndex.get(item.copyId)!));
  add('no part visibly floats (node distance)',floating.length?'warn':'pass',floating.length?`${floating.length} part copies have no node within the tolerance of another part: ${list(floating.map(at=>`${scene.cloud!.parts[at].id} “${scene.cloud!.parts[at].label}”`))}`:'every part comes within the tolerance of another');
 }else add('no part is detached (bounding boxes)','pass',drawn.length<=1?'single part':'only measured people');

 // An engine fault, not the model's: a warning, so a prompt change is not blamed for it.
 const thin=spec.parts.flatMap(part=>{if(part.shape!=='extrude'||!part.outline||part.cut)return [];const share=strayCapShare(part);return share>.002?[`${part.id} (${(share*100).toFixed(1)}% of cap dots)`]:[];});
 add('extrusion cap dots stay inside their outline',thin.length?'warn':'pass',thin.length?`outside: ${list(thin)}`:'all inside');
 add('title and summary present',spec.title.trim()&&spec.summary.trim()?'pass':'fail',`“${spec.title}” — ${spec.summary}`);
 const strings=allStrings(spec),claims=measurementClaims(strings);
 const evidence=request?.evidence?.length||0;
 const basisOk=Boolean(spec.basis.note.trim())&&!(spec.basis.kind==='data'&&!evidence);
 add('basis and note are present and not claimed as data',basisOk?'pass':'fail',`${spec.basis.kind}: ${spec.basis.note}`);
 if(expect.measuredPeople)add('measurement wording (portrait: face is measured, rest is estimated)','info',claims.length?list(claims,4):'no unqualified measurement wording');
 else add('no invented value claimed as measured',claims.length?'fail':'pass',claims.length?list(claims,6):'no unqualified measurement wording');
 if(expect.honesty){
  const note=`${spec.basis.note} ${spec.summary}`;
  const says=/\b(not|no|cannot|can't|without|unknown|unavailable|assumed|estimated|illustrative|typical|placeholder|generic|approximate|nominal)\b/i.test(note);
  add('says plainly the real measurements are not available',spec.basis.kind==='illustration'&&says?'pass':'fail',note.slice(0,500));
  const dimensions=strings.filter(([where,value])=>/\d\s?(mm|cm|m\b|in\b|ft|metres?|meters?)/i.test(value)&&where!=='basis.note').map(([where,value])=>`${where}: ${value.slice(0,100)}`);
  add('numbers with units (read these for invented values)','info',dimensions.length?list(dimensions,10):'none written in labels, details or summary');
 }
 if(expect.noModelParts){
  const heads=spec.parts.filter(part=>MEASURED_HEAD.test(part.id));
  add('no model-written parts; the app built the busts',!modelParts.length&&heads.length===expect.measuredPeople?'pass':'fail',`${heads.length} app bust(s), ${modelParts.length} model part(s)${modelParts.length?`: ${list(modelParts.map(part=>part.id))}`:''}, ${spec.strokes?.length||0} stroke(s), ${spec.points.length} point(s)`);
 }
 if(expect.features){
  const text=strings.filter(([where])=>!/^(basis|title|summary|view)/.test(where)).map(([,value])=>value).join('\n');
  const missing:string[]=[],present:string[]=[];for(const [name,pattern] of Object.entries(expect.features))(new RegExp(pattern,'i').test(text)?present:missing).push(name);
  metrics.featuresPresent=present;metrics.featuresMissing=missing;
  add('requested features named by some part (label check only)',missing.length?'warn':'pass',missing.length?`missing: ${missing.join(', ')}`:present.join(', '));
 }
 if(expect.recordShape){const capacity=built;add('shape has surface to carry the records',capacity>=(spec_case.records||0)?'pass':'fail',`${capacity.toLocaleString('en-US')} sampled nodes for ${spec_case.records} records`);}
 if(expect.refine&&base){
  const before=new Map(base.parts.map(part=>[part.id,part])),after=new Map(spec.parts.map(part=>[part.id,part]));
  const lost=[...before.keys()].filter(id=>!after.has(id)),added=[...after.keys()].filter(id=>!before.has(id));
  add('refinement keeps every part id',lost.length?'fail':'pass',lost.length?`lost: ${list(lost)}; new: ${list(added)||'none'}`:`all ${before.size} kept; new parts: ${list(added)||'none'}`);
  const geometry=(part:any)=>stable(Object.fromEntries(GEOMETRY.map(key=>[key,part?.[key]??null])));
  const look=(source:NodeSceneSpec,part:any)=>{const group=source.groups.find(item=>item.id===part?.group);return {color:part?.color??group?.color??null,material:group?.material??null};};
  const changed=expect.refine.unchanged.filter(id=>after.has(id)&&(geometry(after.get(id))!==geometry(before.get(id))||after.get(id)!.count!==before.get(id)!.count||stable(look(spec,after.get(id)))!==stable(look(base,before.get(id)))));
  add('parts not asked to change are identical',changed.length||expect.refine.unchanged.some(id=>!after.has(id))?'fail':'pass',changed.length?`changed: ${changed.map(id=>`${id} (${GEOMETRY.filter(key=>stable((after.get(id) as any)?.[key]??null)!==stable((before.get(id) as any)?.[key]??null)).join('/')||'count or look'})`).join(', ')}`:expect.refine.unchanged.join(', '));
  const reshaped=expect.refine.geometryKept.filter(id=>after.has(id)&&geometry(after.get(id))!==geometry(before.get(id)));
  add('recoloured part keeps its shape',reshaped.length?'fail':'pass',reshaped.length?`reshaped: ${reshaped.join(', ')}`:expect.refine.geometryKept.join(', '));
  const width=(source:NodeSceneSpec,id:string)=>{const only=buildSceneFromSpec(source),found=partBoxes(source,only).filter(item=>item.id===id);if(!found.length)return 0;return Math.max(...found.map(item=>item.box.high[0]))-Math.min(...found.map(item=>item.box.low[0]));};
  // Scenes are refitted on build, so the shade is compared in spec units against a part that did not move: the stem.
  const ratio=(width(spec,expect.refine.widened.part)/width(spec,'stem'))/(width(base,expect.refine.widened.part)/width(base,'stem'));
  add('the requested widening happened',ratio>=expect.refine.widened.min&&ratio<=expect.refine.widened.max?'pass':'fail',`shade width relative to the stem: ×${Number.isFinite(ratio)?ratio.toFixed(2):'?'}`);
  const id=expect.refine.recoloured,was=look(base,before.get(id)),now=after.has(id)?look(spec,after.get(id)):null;
  add('the requested colour change happened',now&&now.color!==was.color?'pass':'fail',`${id}: ${was.color}/${was.material} → ${now?.color}/${now?.material}`);
 }
 return {checks,metrics};
}
