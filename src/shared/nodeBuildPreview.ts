import {z} from 'zod';
import {nodeSceneHeaderSchema,nodeScenePartSchema,nodeScenePointSchema,nodeSceneSpecSchema,type NodeSceneSpec} from './nodeSceneSpec';
export type NodeBuildHeader=z.infer<typeof nodeSceneHeaderSchema>;
export const nodePreviewEventSchema=z.discriminatedUnion('type',[
 z.object({type:z.literal('preview-start'),header:nodeSceneHeaderSchema,evidenceIds:z.array(z.string().min(1).max(300)).max(200)}).strict(),
 z.object({type:z.literal('preview-part'),part:nodeScenePartSchema}).strict(),
 z.object({type:z.literal('preview-point'),point:nodeScenePointSchema}).strict(),
]);
export type NodePreviewEvent=z.infer<typeof nodePreviewEventSchema>;
export const previewArrangement={id:'live',label:'Building',description:'Provisional source-coordinate placement; final layouts and connections are checked when the reply finishes.',axes:[{label:'Source coordinates'}],layout:'as-built' as const};
/** Same check on both sides of the transport; no partial JSON or guessed evidence reaches geometry. */
export class NodePreviewValidator{
 header?:NodeBuildHeader;count=0;parts=0;points=0;
 /** Items beyond the node budget are checked but not drawn: the final reply is scaled to fit (nodeBudget.ts). */
 overBudget=0;
 private ids=new Set<string>();private evidence=new Set<string>();
 constructor(private limit:number){}
 accept(raw:unknown):NodePreviewEvent|null{
  const checked=nodePreviewEventSchema.safeParse(raw);
  // A readable reason, never the validator's raw JSON (owner, 25 Nov 2026: a raw error list showed in the Build panel).
  if(!checked.success)throw Error(readablePreviewProblem(raw,checked.error.issues));
  const event=checked.data;
  if(event.type==='preview-start'){
   if(this.header)throw Error('Build preview restarted unexpectedly.');
   if(new Set(event.header.groups.map(x=>x.id)).size!==event.header.groups.length)throw Error('Duplicate preview groups.');
   this.header=event.header;this.evidence=new Set(event.evidenceIds);return event;
  }
  if(!this.header)throw Error('Build preview has no checked metadata.');
  const item=event.type==='preview-part'?event.part:event.point;
  if(this.ids.has(item.id))throw Error(`Duplicate Build node/part ID: ${item.id}.`);
  const one:NodeSceneSpec=nodeSceneSpecSchema.parse({...this.header,parts:event.type==='preview-part'?[event.part]:[],points:event.type==='preview-point'?[event.point]:[],links:[],arrangements:[previewArrangement]});
  if(event.type==='preview-point'&&event.point.evidenceId&&!this.evidence.has(event.point.evidenceId))throw Error('A preview node names evidence not supplied to this build.');
  const add=one.points.length+one.parts.reduce((sum,p)=>sum+p.count*(p.repeat?.times||1)*(p.mirror?2:1),0);
  if(this.count+add>this.limit){this.ids.add(item.id);this.overBudget++;return null;}
  if(event.type==='preview-part'){if(this.parts>=400)throw Error('Too many Build parts.');this.parts++;}else{if(this.points>=2000)throw Error('Too many Build points.');this.points++;}
  this.count+=add;this.ids.add(item.id);return event;
 }
}

/** One plain sentence for a streamed item the model wrote wrongly: which item, which field, what was wrong. */
export function readablePreviewProblem(raw:unknown,issues:ReadonlyArray<{path:ReadonlyArray<PropertyKey>;message:string}>){
 const item=raw&&typeof raw==='object'?((raw as {part?:{id?:unknown};point?:{id?:unknown}}).part||(raw as {point?:{id?:unknown}}).point):undefined;
 const name=item&&typeof item.id==='string'?`"${item.id.slice(0,60)}"`:'an item';
 const first=issues[0],field=first?first.path.filter(key=>key!=='part'&&key!=='point').map(String).join('.'):'';
 const more=issues.length>1?` (and ${issues.length-1} more problem${issues.length>2?'s':''})`:'';
 return `The model wrote ${name} with an invalid ${field||'shape'}: ${first?.message.replace(/^Invalid input: /,'')||'it does not match the scene format'}${more}. No partial geometry was kept from it.`;
}
