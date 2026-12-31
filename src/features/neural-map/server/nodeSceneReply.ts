import {nodeSceneSpecSchema,type NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import {placeMeasuredPeople,resolveMeasuredParts,type BuildMeasurement} from '../../../shared/measuredSurface';
import {DEFAULT_BUILD_NODES} from '../../../shared/nodeSceneSpec';
import {repairSceneSdfParts} from '../../../shared/sdfTree';
import {fitSceneToNodeBudget} from '../../../shared/nodeBudget';
import {runSceneScript,sceneScriptOf,type SceneProgram} from '../../../shared/sceneScript/runSceneScript';

/** Extract data, never execute the reply as code. A reply is one JSON object (commentary/fences may surround
 * exactly one; multiple objects and incomplete output remain errors) or a scene script, which the app's own
 * bounded evaluator turns into the same scene data (sceneScript/runSceneScript.ts). Both go through the same checks. */
export function readNodeSceneReply(reply:string,base?:NodeSceneSpec,measurements:readonly BuildMeasurement[]=[],maxNodes=DEFAULT_BUILD_NODES):{spec:NodeSceneSpec;adjustments:string[]}|{problem:string;diagnostic:{characters:number;preview:string}}{
 const refuse=(problem:string)=>({problem,diagnostic:{characters:reply.length,preview:reply.slice(0,1200)}});
 if(reply.length>1_500_000)return refuse('The scene exceeded the response size limit.');
 const text=reply.trim();if(!text)return refuse('The model returned no scene text.');
 let program:SceneProgram|undefined;
 const validate=(value:unknown)=>{
  // Only the app writes a scene's program (from a script it ran); a JSON reply never carries one.
  if(!program&&value&&typeof value==='object'&&!Array.isArray(value)&&'program' in (value as object)){const {program:_program,...rest}=value as Record<string,unknown>;value=rest;}
  if(base&&value&&typeof value==='object'&&!Array.isArray(value)){
   const proposed=value as Record<string,unknown>;
   const points=proposed.points===undefined?[]:proposed.points;
   if(Array.isArray(points)){
    const original=new Map(base.points.filter(point=>point.evidenceId).map(point=>[point.id,point]));
    const canonicalIds=new Map([...original.values()].map(point=>[point.evidenceId,point.id]));
    for(const point of points){if(point&&typeof point==='object'){const item=point as {id:string;evidenceId?:string};const prior=original.get(item.id);if(item.evidenceId&&canonicalIds.has(item.evidenceId)&&canonicalIds.get(item.evidenceId)!==item.id)return refuse('A refinement must preserve the existing canonical node ID.');if(prior&&item.evidenceId!==undefined&&prior.evidenceId!==item.evidenceId)return refuse('A refinement cannot replace an existing canonical record identity.');if(prior&&!item.evidenceId)item.evidenceId=prior.evidenceId;}}
    const seen=new Set(points.map(point=>point&&typeof point==='object'?(point as {id?:string}).id:undefined));
    const linkKeys=new Set<string>();
    // A script writes the whole scene, so its groups are the current ones; groups only restored records use are kept.
    const restored=[...original.values()].filter(point=>!seen.has(point.id)),declared=Array.isArray(proposed.groups)?proposed.groups as Array<{id?:string}>:[];
    const groups=program?[...declared,...base.groups.filter(group=>restored.some(point=>point.group===group.id)&&!declared.some(item=>item&&item.id===group.id))]:[...base.groups,...declared];
    value={...proposed,groups:groups.filter((g,index,all)=>g&&typeof g==='object'&&all.findIndex(value=>value&&typeof value==='object'&&(value as {id?:string}).id===(g as {id?:string}).id)===index),points:[...points,...[...original.values()].filter(point=>!seen.has(point.id))],links:[...base.links,...(Array.isArray(proposed.links)?proposed.links:[])].filter(pair=>{if(!Array.isArray(pair))return false;const key=JSON.stringify(pair);if(linkKeys.has(key))return false;linkKeys.add(key);return true;})};
   }
  }
  // keepParts: a refinement restores the parts it leaves unchanged exactly as they were (optionally moved),
  // instead of rewriting them from memory and losing their detail.
  if(value&&typeof value==='object'&&!Array.isArray(value)&&'keepParts' in (value as object)){
   const kept=restoreKeptParts(value as Record<string,unknown>,base);if('problem' in kept)return refuse(kept.problem);value=kept.value;
  }
  // Measured people are placed by the host (their assemblies, skin groups and heads), then every mesh part's
  // measured surface is filled in (the model never writes the payload).
  if(measurements.length&&value&&typeof value==='object'&&!Array.isArray(value))value=placeMeasuredPeople(value as Record<string,unknown>,measurements,maxNodes);
  if(value&&typeof value==='object'&&!Array.isArray(value)&&Array.isArray((value as {parts?:unknown}).parts)){
   const resolved=resolveMeasuredParts((value as {parts:unknown}).parts,measurements,base);if('problem' in resolved)return refuse(resolved.problem);value={...(value as object),parts:resolved.parts};
  }
  // Shape values just outside their limits are corrected and named, not a reason to discard the reply (sdfTree.ts).
  let adjustments:string[]=[];
  // Projection paint is the host's (from a fitted reference picture); a model never writes it.
  if(value&&typeof value==='object'&&!Array.isArray(value)&&'paint' in (value as object)){const {paint:_paint,...rest}=value as Record<string,unknown>;value=rest;adjustments.push('scene paint removed (only the app projects a reference picture)');}
  if(value&&typeof value==='object'&&!Array.isArray(value)&&Array.isArray((value as {parts?:unknown}).parts)){
   const repaired=repairSceneSdfParts((value as {parts:unknown}).parts);if(repaired.notes.length){adjustments.push(...repaired.notes);value={...(value as object),parts:repaired.parts};}
  }
  // A scene over the node budget has its part counts scaled down to fit, and says so (nodeBudget.ts); only a scene
  // that cannot fit even at the per-part minimum is refused.
  if(value&&typeof value==='object'&&!Array.isArray(value)){
   const fitted=fitSceneToNodeBudget(value as Record<string,unknown>,maxNodes);if('problem' in fitted)return refuse(fitted.problem);
   if(fitted.notes.length){adjustments.push(...fitted.notes);value=fitted.value;}
  }
  if(program&&value&&typeof value==='object'&&!Array.isArray(value))value={...(value as object),program};
  const parsed=nodeSceneSpecSchema.safeParse(value);if(parsed.success)return {spec:parsed.data,adjustments};const issue=parsed.error.issues[0];
  // An empty scene usually carries the model's reason (for example, that it was not given the scene to refine).
  const summary=value&&typeof value==='object'?(value as {summary?:unknown}).summary:undefined;
  if(issue.message==='A scene needs at least one node.'&&typeof summary==='string'&&summary.trim())return refuse(`The model wrote no geometry. It said: “${summary.trim().slice(0,300)}”`);
  return refuse(`${issue.path.join('.')||'scene'}: ${issue.message}`.slice(0,400));};
 const script=sceneScriptOf(text);
 if(script!==null&&!looksLikeJsonWithCommentary(text)){
  // In a measured-people build the host's person assemblies and skin groups exist before the script runs.
  const provided=measurements.length?placeMeasuredPeople({groups:[],assemblies:[],parts:[]},measurements,maxNodes):undefined;
  const ran=runSceneScript(script,{maxNodes,...(provided?{provided:{groups:provided.groups as never,assemblies:provided.assemblies as never}}:{})});
  if('problem' in ran)return refuse(/\b(scene|group|assembly|part|point|stroke|box|sphere|cylinder|cone|torus|capsule|disc|plane|helix|path|loft|revolve|extrude|sdf)\s*\(/.test(script)?`The scene script could not run. ${ran.problem}`:'The model returned text instead of a scene.');
  program=ran.program;
  return validate(ran.value);
 }
 try{return validate(JSON.parse(text.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'')));}catch{/* A single object may be surrounded by commentary. */}
 let start=-1,depth=0,quoted=false,escaped=false,end=-1;
 for(let at=0;at<text.length;at++){
  const c=text[at];
  if(start<0){if(c==='{'){start=at;depth=1;}continue;}
  if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
  if(c==='"')quoted=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=at+1;break;}
 }
 if(start<0)return refuse('The model returned text instead of scene JSON.');
 if(end<0)return refuse('The scene JSON was incomplete.');
 if(text.slice(end).includes('{'))return refuse('The model returned several objects; one scene is required.');
 let value:unknown;try{value=JSON.parse(text.slice(start,end));}catch{return refuse('The scene JSON could not be read.');}
 return validate(value);
}

/** Commentary before one JSON object ("Here is the scene: {…}", with or without a json fence) is still a JSON reply,
 * not a script: the text before the first { holds no script call, the object starts with a quoted key and the reply
 * ends at its closing brace. */
function looksLikeJsonWithCommentary(text:string){
 const start=text.indexOf('{');if(start<=0)return false;
 const before=text.slice(0,start);
 return !/[()=;]/.test(before.replace(/```[A-Za-z]*/g,''))&&/}\s*(```)?\s*$/.test(text)&&/^\s*\{\s*"/.test(text.slice(start));
}
type Part=NodeSceneSpec['parts'][number];
/** Moves a part by an offset in scene units, whatever its kind (lofts and paths carry absolute coordinates). */
export function offsetPart(part:Part,offset:readonly number[]):Part{
 const add=(v:ReadonlyArray<unknown>)=>[0,1,2].map(axis=>Number(v[axis])+(offset[axis]||0)) as [number,number,number];
 if(part.shape==='loft'&&part.sections)return {...part,sections:part.sections.map(section=>({...section,center:add(section.center as ReadonlyArray<unknown>)}))};
 if(part.shape==='path'&&part.path)return {...part,path:part.path.map(point=>add(point as ReadonlyArray<unknown>))};
 return {...part,at:add(part.at as ReadonlyArray<unknown>)};
}
/** Replaces keepParts entries (an id, or {id, offset}) with the previous scene's parts. A part both kept and
 * rewritten takes the rewrite; an unknown id is refused rather than guessed. Parts neither kept nor
 * rewritten are removed, as before. */
export function restoreKeptParts(proposed:Record<string,unknown>,base?:NodeSceneSpec):{value:Record<string,unknown>}|{problem:string}{
 const {keepParts,...rest}=proposed;
 if(!Array.isArray(keepParts)||keepParts.length>400)return {problem:'keepParts must be a list of at most 400 part ids.'};
 if(!keepParts.length)return {value:rest};
 if(!base)return {problem:'keepParts is only for refining an existing scene.'};
 const written=Array.isArray(rest.parts)?rest.parts as Array<{id?:unknown}>:[],rewritten=new Set(written.map(part=>part&&typeof part==='object'?part.id:undefined));
 const previous=new Map(base.parts.map(part=>[part.id,part])),restored:Part[]=[],seen=new Set<string>();
 for(const entry of keepParts){
  const id=typeof entry==='string'?entry:entry&&typeof entry==='object'?(entry as {id?:unknown}).id:undefined;
  const offset=entry&&typeof entry==='object'?(entry as {offset?:unknown}).offset:undefined;
  if(typeof id!=='string'||!previous.has(id))return {problem:`keepParts names "${String(id).slice(0,80)}", which the current scene does not have.`};
  if(offset!==undefined&&!(Array.isArray(offset)&&offset.length===3&&offset.every(value=>typeof value==='number'&&Number.isFinite(value))))return {problem:`keepParts offset for "${id}" must be three numbers.`};
  if(rewritten.has(id)||seen.has(id))continue;seen.add(id);
  restored.push(offset?offsetPart(previous.get(id)!,offset as number[]):previous.get(id)!);
 }
 return {value:{...rest,parts:[...restored,...written]}};
}
