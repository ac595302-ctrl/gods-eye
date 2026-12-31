import {countSceneSpecNodes,DEFAULT_BUILD_NODES,nodeSceneSpecSchema,type NodeSceneSpec} from '../nodeSceneSpec';
import {resolveMeasuredParts} from '../measuredSurface';
import {repairSceneSdfParts} from '../sdfTree';
import {fitSceneToNodeBudget} from '../nodeBudget';
import {FIT_PART_PREFIX} from '../referencePaint';
import {runSceneScript,type ScriptProvided} from './runSceneScript';
import type {ParamValues} from './sceneApi';

type Loose=Record<string,unknown>;
type Added={parts:NodeSceneSpec['parts'];points:NodeSceneSpec['points'];strokes:NonNullable<NodeSceneSpec['strokes']>;groups:NodeSceneSpec['groups'];assemblies:NonNullable<NodeSceneSpec['assemblies']>;links:NodeSceneSpec['links']};

/** What the host added to a scripted construct beyond the script's own output: a measured person's bust, record
 * points restored from the scene it refined, and the groups, assemblies and links they use. Found by running the
 * script again with its stored values and comparing ids. A fit to a reference picture is not carried (it belongs to
 * the shape it was measured on). */
function hostAdditions(spec:NodeSceneSpec,scripted:Loose):Added{
 const ids=(items:unknown)=>new Set((Array.isArray(items)?items:[]).map(item=>String((item as {id?:unknown})?.id)));
 const own={parts:ids(scripted.parts),points:ids(scripted.points),strokes:ids(scripted.strokes),groups:ids(scripted.groups),assemblies:ids(scripted.assemblies)};
 const parts=spec.parts.filter(part=>!own.parts.has(part.id)&&!part.id.startsWith(FIT_PART_PREFIX));
 const points=spec.points.filter(point=>!own.points.has(point.id));
 const strokes=(spec.strokes||[]).filter(stroke=>!own.strokes.has(stroke.id));
 const carried=[...parts,...points,...strokes];
 const groups=spec.groups.filter(group=>!own.groups.has(group.id)&&carried.some(item=>item.group===group.id));
 const assemblies=(spec.assemblies||[]).filter(item=>!own.assemblies.has(item.id)&&carried.some(member=>member.assembly===item.id));
 const carriedIds=new Set(carried.map(item=>item.id));
 return {parts,points,strokes,groups,assemblies,links:spec.links.filter(([a,b])=>carriedIds.has(a)||carriedIds.has(b))};
}

/** Runs a scripted construct's script again with the operator's param values: the adjustment the model made
 * possible, without a model call. The result is checked like a model reply (measured surfaces placed from the
 * construct, shape values repaired and named, the node budget kept), keeps what the host added to the construct, and
 * keeps the script and its params. A fit to a reference picture belongs to the shape it was measured on, so it is
 * not carried onto the new shape. */
export function rerunSceneProgram(spec:NodeSceneSpec,values:ParamValues):{spec:NodeSceneSpec;notes:string[]}|{problem:string}{
 const program=spec.program;
 // The budget the script first ran with (an older save without one: the construct's own size), so the size stays.
 const maxNodes=program?.budget??Math.min(DEFAULT_BUILD_NODES,Math.max(1000,countSceneSpecNodes(spec)));
 if(!program)return {problem:'This construct was not written as a script, so it has no adjustable values.'};
 // The script with its stored values gives what it wrote itself; everything else in the construct came from the host.
 // The construct's groups and assemblies stay available, as they were when the script first ran (a measured
 // person's skin group, for example); the script's own declarations replace them.
 const provided={groups:spec.groups,assemblies:spec.assemblies||[]} as unknown as ScriptProvided;
 const stored=Object.fromEntries(program.params.map(param=>[param.id,param.value]));
 const before=runSceneScript(program.source,{maxNodes,params:stored,provided});
 const added=hostAdditions(spec,'problem' in before?{parts:spec.parts,points:spec.points,strokes:spec.strokes,groups:spec.groups,assemblies:spec.assemblies}:before.value);
 const addedNodes=added.parts.length||added.points.length||added.strokes.length?countSceneSpecNodes({...spec,parts:added.parts,points:added.points,strokes:added.strokes}):0;
 const ran=runSceneScript(program.source,{maxNodes:Math.max(1000,maxNodes-addedNodes),params:values,provided});
 if('problem' in ran)return {problem:`The script could not run with these values. ${ran.problem}`};
 if(Array.isArray((ran.value as {keepParts?:unknown}).keepParts))return {problem:'This script keeps parts of an earlier scene, so it cannot be run again on its own.'};
 const notes:string[]=[];
 const list=(value:unknown):unknown[]=>Array.isArray(value)?value:[];
 const strokes=[...list(ran.value.strokes),...added.strokes],assemblies=[...list(ran.value.assemblies),...added.assemblies];
 let value:Loose={...ran.value,
  groups:[...list(ran.value.groups),...added.groups],
  parts:[...list(ran.value.parts),...added.parts],points:[...list(ran.value.points),...added.points],
  ...(strokes.length?{strokes}:{}),...(assemblies.length?{assemblies}:{})};
 // Links to a carried item stay only while both ends still exist (a removed leg takes its links with it).
 const present=new Set([...list(value.parts),...list(value.points),...strokes].map(item=>String((item as {id?:unknown}).id)));
 value.links=[...list(ran.value.links),...added.links.filter(([a,b])=>present.has(a)&&present.has(b))];
 const resolved=resolveMeasuredParts(value.parts,[],spec);if('problem' in resolved)return {problem:resolved.problem};
 value={...value,parts:resolved.parts};
 const repaired=repairSceneSdfParts(value.parts);if(repaired.notes.length){notes.push(...repaired.notes);value={...value,parts:repaired.parts};}
 const fitted=fitSceneToNodeBudget(value,maxNodes);if('problem' in fitted)return {problem:fitted.problem};
 if(fitted.notes.length){notes.push(...fitted.notes);value=fitted.value;}
 if(spec.paint!==undefined||spec.parts.some(part=>part.id.startsWith(FIT_PART_PREFIX)))notes.push('The fit to the reference picture was measured on the previous shape, so it was removed; build again with the picture to fit this shape.');
 const parsed=nodeSceneSpecSchema.safeParse({...value,program:{...ran.program,budget:maxNodes}});
 if(!parsed.success){const issue=parsed.error.issues[0];return {problem:`${issue.path.join('.')||'scene'}: ${issue.message}`.slice(0,400)};}
 return {spec:parsed.data,notes:[...notes,...ran.notes.map(note=>`Script note: ${note}`)]};
}
