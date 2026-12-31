import {z} from 'zod';
import {countSceneSpecNodes,nodeSceneSpecSchema,nodeSceneBasisSchema,type NodeSceneSpec} from '../../../shared/nodeSceneSpec';

/** Multi-agent Build: one planning run splits the object into sub-assemblies in one shared frame, then
 * one run per sub-assembly writes its parts, and the host merges them into a single validated scene.
 * Every run is explicit and counted before the operator confirms; nothing is retried behind their back. */
export const MAX_BUILD_AGENTS=4;
export const BUILD_AGENT_CONCURRENCY=3;

export const NODE_PLAN_INSTRUCTIONS=`You are the God's Eye Node Engine planner. Split the requested object into sub-assemblies that separate builders can write in parallel, then stop. Reply with one JSON object only, with no prose and no code fence.
Fields: title, summary (plain sentences), space (object, molecule, pitch, geo or abstract), basis {kind:"illustration" unless supplied evidence gives the values, note}, groups (1 to 16 {id, label, color, material, optional softAspect for soft material}) shared by every builder, and assemblies: 2 to {AGENTS} items {id, label, brief, budget, region:{center:[x,y,z], size:[x,y,z]}}.
Keep basis.note to at most 2,000 characters, title to 120 and summary to 400.
Use one coordinate frame and unit for the whole object. Regions must fit together exactly as the parts meet: where two assemblies touch, say so in both briefs with the shared coordinates. A brief names the structures to build, their proportions and the groups to use. Budgets are node counts; their sum must not exceed {MAX_NODES}. Give the primary silhouette the largest budget.`;

export const nodeScenePlanSchema=z.object({
 title:z.string().trim().min(1).max(120),summary:z.string().trim().min(1).max(400),space:z.enum(['abstract','geo','pitch','object','molecule']),
 basis:nodeSceneBasisSchema,
 groups:nodeSceneSpecSchema.shape.groups,
 assemblies:z.array(z.object({id:z.string().regex(/^[a-z0-9-]{1,40}$/i),label:z.string().min(1).max(120),brief:z.string().min(1).max(2000),budget:z.number().int().min(50),
  region:z.object({center:z.tuple([z.number(),z.number(),z.number()]),size:z.tuple([z.number(),z.number(),z.number()])})})).min(2).max(MAX_BUILD_AGENTS),
});
export type NodeScenePlan=z.infer<typeof nodeScenePlanSchema>;

/** Extracts and validates the planner's JSON; the budgets must fit the operator's node limit. */
export function readNodeScenePlan(reply:string,maxNodes:number,agents:number):{plan:NodeScenePlan}|{problem:string}{
 if(reply.length>1_500_000)return {problem:'The plan exceeded the response size limit.'};
 const text=reply.trim(),start=text.indexOf('{'),end=text.lastIndexOf('}');
 if(start<0||end<=start)return {problem:'The planner returned no plan.'};
 let value:unknown;try{value=JSON.parse(text.slice(start,end+1));}catch{return {problem:'The planner reply was not valid JSON.'};}
 const parsed=nodeScenePlanSchema.safeParse(value);
 if(!parsed.success){const issue=parsed.error.issues[0];return {problem:`Plan ${issue.path.join('.')||'object'}: ${issue.message}`};}
 const plan=parsed.data;
 if(plan.assemblies.length>agents)return {problem:`The plan asked for ${plan.assemblies.length} builders; ${agents} were allowed.`};
 if(new Set(plan.assemblies.map(item=>item.id)).size!==plan.assemblies.length)return {problem:'The plan repeated a sub-assembly id.'};
 const budget=plan.assemblies.reduce((sum,item)=>sum+item.budget,0);
 if(budget>maxNodes)return {problem:`The plan's budgets add up to ${budget.toLocaleString()} nodes, above your ${maxNodes.toLocaleString()} limit.`};
 return {plan};
}

/** The prompt one builder receives: its own brief and budget, the shared groups, and where the other
 * sub-assemblies sit, so the pieces meet. */
export function assemblyPrompt(request:string,plan:NodeScenePlan,index:number){
 const assembly=plan.assemblies[index];
 return JSON.stringify({request,operation:'build-assembly',object:{title:plan.title,space:plan.space},assembly,maxNodes:assembly.budget,sharedGroups:plan.groups,
  neighbours:plan.assemblies.filter((_,at)=>at!==index).map(item=>({id:item.id,label:item.label,region:item.region}))});
}
export const ASSEMBLY_INSTRUCTIONS=`\nYou are one of several builders. Write ONLY the sub-assembly in "assembly", in the shared coordinate frame, inside its region, meeting its neighbours where its brief says. Use the shared group ids. Return a complete scene object for this sub-assembly alone (parts and points); its node count must not exceed maxNodes.`;

/** Merges the builders' scenes into one: ids are prefixed by sub-assembly so they never collide, groups
 * stay the planner's (plus any new ones a builder declared), and the result is validated whole. */
export function mergeAssemblies(plan:NodeScenePlan,pieces:ReadonlyArray<{assemblyId:string;spec:NodeSceneSpec}>,maxNodes:number):NodeSceneSpec{
 const groups=[...plan.groups];
 const known=new Set(groups.map(group=>group.id));
 const parts:NodeSceneSpec['parts']=[],points:NodeSceneSpec['points']=[],links:NodeSceneSpec['links']=[],strokes:NonNullable<NodeSceneSpec['strokes']>=[],assemblies:NonNullable<NodeSceneSpec['assemblies']>=[];
 for(const {assemblyId,spec} of pieces){
  const id=(value:string)=>`${assemblyId}-${value}`.slice(0,80);
  for(const group of spec.groups)if(!known.has(group.id)){known.add(group.id);groups.push(group);}
  // A builder's own assemblies (objects it placed as groups) keep working in the merged scene, renamed like its parts.
  const placed=(item:{assembly?:string})=>item.assembly?{assembly:id(item.assembly)}:{};
  for(const assembly of spec.assemblies||[])assemblies.push({...assembly,id:id(assembly.id)});
  for(const part of spec.parts)parts.push({...part,id:id(part.id),...placed(part)});
  for(const point of spec.points)points.push({...point,id:id(point.id),...placed(point)});
  for(const link of spec.links)links.push([id(link[0]),id(link[1])] as typeof link);
  for(const stroke of spec.strokes||[])strokes.push({...stroke,id:id(stroke.id),...placed(stroke)});
 }
 const merged=nodeSceneSpecSchema.parse({version:1,title:plan.title,summary:plan.summary,space:plan.space,basis:plan.basis,groups:groups.slice(0,16),parts,points,links,...(strokes.length?{strokes}:{}),...(assemblies.length?{assemblies:assemblies.slice(0,64)}:{}),
  arrangements:[{id:'built',label:'As built',description:`Built by ${pieces.length} parallel builders: ${plan.assemblies.map(item=>item.label).join(', ')}.`.slice(0,280),axes:[{label:'Shared frame'}],layout:'as-built'}]});
 const count=countSceneSpecNodes(merged);
 if(count>maxNodes)throw Error(`The merged scene has ${count.toLocaleString()} nodes, above your ${maxNodes.toLocaleString()} limit. No nodes were silently dropped.`);
 return merged;
}

/** A failed assembly cancels sibling work and stops the queue. */
export async function runBounded<T>(tasks:ReadonlyArray<(signal:AbortSignal)=>Promise<T>>,limit:number,signal:AbortSignal):Promise<T[]>{
 const batch=new AbortController(),active=AbortSignal.any([signal,batch.signal]);
 const results:T[]=new Array(tasks.length);
 let next=0;
 const worker=async()=>{
  while(next<tasks.length){
   active.throwIfAborted();
   const index=next++;
   try{results[index]=await tasks[index](active);}
   catch(error){batch.abort(error);throw error;}
  }
 };
 await Promise.all(Array.from({length:Math.min(limit,tasks.length)},worker));
 return results;
}
