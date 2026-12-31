import {z} from 'zod';
import {normalizeHierarchyBoundary} from './memoryHierarchy';

/** Display choices are not identity namespaces. A custom type refines a broad
 * record class without introducing a new provider- or model-owned object kind. */
export const editorTypes = ['person','organization','location','event','concept','document','other'] as const;
export const editorIcons = ['person','building','pin','calendar','lightbulb','document','box','plane','ship','landmark','trophy','chart','globe','network'] as const;
export const editorTones = ['sky','jade','lilac','amber','rose','slate'] as const;
export const editorLinks = ['child','parent','related_to','works_for','owns','participates_in','supports','contradicts'] as const;
export const editorConnectionLimit=20;
export type EditorType = typeof editorTypes[number];
export type EditorIcon = typeof editorIcons[number];
export type EditorTone = typeof editorTones[number];
export type EditorLink = typeof editorLinks[number];
export const editorLabel:Record<EditorType,string> = {person:'Person',organization:'Organization',location:'Place',event:'Event',concept:'Topic',document:'Document',other:'Other'};
export const editorDefaultIcon:Record<EditorType,EditorIcon> = {person:'person',organization:'building',location:'pin',event:'calendar',concept:'lightbulb',document:'document',other:'box'};
export const editorRelationLabel:Record<EditorLink,string> = {child:'Child of',parent:'Parent of',related_to:'Related to',works_for:'Works for',owns:'Owns',participates_in:'Takes part in',supports:'Supports',contradicts:'Contradicts'};
export const directedEditorLink=(kind:EditorLink)=>!['child','parent','related_to'].includes(kind);

const text=(max:number)=>z.string().trim().max(max).refine(v=>!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(v),'Remove unsupported control characters.');
const key=z.string().trim().min(1).max(300).regex(/^[^\s\u0000-\u001f]+$/u);
export const editorName=text(220).refine(v=>v.length>0,'Enter a name.');
export const editorRefSchema=z.object({id:key,stamp:z.string().regex(/^[0-9a-f]{64}$/)}).strict();
export type EditorRef=z.infer<typeof editorRefSchema>;
export const editorRef=(item:EditorRef):EditorRef=>({id:item.id,stamp:item.stamp});
export function validEntityDate(v:string){
  if(!v)return true;
  if(!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(v)||v.startsWith('0000'))return false;
  const day=v.length===4?v+'-01-01':v.length===7?v+'-01':v;
  const ms=Date.parse(day+'T00:00:00Z');
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===day;
}
const date=text(10).refine(validEntityDate,'Enter a valid year, month or day.');
export const editorConnectionSchema=z.object({to:editorRefSchema,kind:z.enum(editorLinks),from:date,until:date,
  direction:z.enum(['outgoing','incoming']).optional()}).strict().refine(link=>link.direction!=='incoming'||directedEditorLink(link.kind),
    'Use Child of or Parent of for a branch, and Related to for a two-way connection.').refine(link=>{
    if(!link.from||!link.until||!validEntityDate(link.from)||!validEntityDate(link.until))return true;
    return normalizeHierarchyBoundary(link.from)!.value<normalizeHierarchyBoundary(link.until)!.value;
  },'A connection’s end must be later than its start.');
export type EditorConnection=z.infer<typeof editorConnectionSchema>;
export function editorConnectionKey(link:Pick<EditorConnection,'to'|'kind'|'from'|'until'|'direction'>){
  const boundary=(value:string)=>validEntityDate(value)?normalizeHierarchyBoundary(value)?.value||'':value;
  return JSON.stringify([link.to.id,link.kind,link.direction||'outgoing',boundary(link.from),
    ['parent','child'].includes(link.kind)?'':boundary(link.until)]);
}
export const editorConnectionsSchema=z.array(editorConnectionSchema).max(editorConnectionLimit).refine(rows=>
  new Set(rows.map(editorConnectionKey)).size===rows.length,'Remove duplicate connections before saving.');
export const editorAttributeSchema=z.object({
  name:text(72).refine(Boolean,'Name the property.'), kind:z.enum(['text','number','date','boolean']),
  value:text(500).refine(v=>v.length>0,'Enter a property value.'),unit:text(32),
}).strict().superRefine((f,ctx)=>{
  if (f.kind==='number'&&(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(f.value)||!Number.isFinite(Number(f.value)))) ctx.addIssue({code:'custom',message:'Enter a finite number.'});
  if (f.kind==='date'&&!validEntityDate(f.value))ctx.addIssue({code:'custom',message:'Enter a valid date.'});
  if (f.kind==='boolean'&&!['true','false'].includes(f.value))ctx.addIssue({code:'custom',message:'Choose true or false.'});
  if (f.kind!=='number'&&f.unit)ctx.addIssue({code:'custom',message:'Only numbers can have units.'});
});
const distinct=(rows:{id:string}[])=>new Set(rows.map(r=>r.id)).size===rows.length;
export const editorPersonalSchema=z.object({
  customType:text(64),icon:z.enum(editorIcons),tone:z.enum(editorTones),notes:text(12000),
  attributes:z.array(editorAttributeSchema).max(32).refine(rows=>new Set(rows.map(r=>r.name.normalize('NFKC').toLowerCase())).size===rows.length,'Use distinct property names.'),
  evidence:z.array(editorRefSchema).max(20).refine(distinct,'That evidence is already linked.'),
}).strict();
export type EditorPersonal=z.infer<typeof editorPersonalSchema>;
export const editorBasicsSchema=z.object({name:editorName,type:z.enum(editorTypes),description:text(20000),eventTime:date}).strict()
  .refine(b=>!b.eventTime||b.type==='event','Only events have event dates.');
export type EditorBasics=z.infer<typeof editorBasicsSchema>;
const operationId=z.string().uuid();
const tempKey=z.string().trim().min(1).max(80);
const parsedEntry=z.object({id:tempKey,name:editorName,type:z.enum(editorTypes),description:text(20000)}).strict();
export const editorExtractionSchema=z.object({
  entities:z.array(parsedEntry).min(1,'No records found. Try a longer passage.').max(40),
  connections:z.array(z.object({sourceId:tempKey,targetId:tempKey,label:text(120).refine(Boolean)}).strict()).max(80),
}).strict().superRefine((v,ctx)=>{
  const ids=new Set(v.entities.map(e=>e.id));
  if(ids.size!==v.entities.length||v.connections.some(c=>c.sourceId===c.targetId||!ids.has(c.sourceId)||!ids.has(c.targetId))){
    ctx.addIssue({code:'custom',message:'The proposed links are ambiguous. Try a shorter passage.'});
  }
});
export type EditorExtraction=z.infer<typeof editorExtractionSchema>;
export const editorLookupSchema=z.object({name:editorName,type:z.enum(editorTypes).optional(),except:key.optional(),search:z.boolean().optional()}).strict();
// An editor launch carries only the exact authority and record edition, never a label, text or private notes.
export const editorDeliverySchema=z.object({
  ref:editorRefSchema,expiresAt:z.string().max(64).optional(),revision:z.number().int().nonnegative(),nonce:z.string().uuid(),
  target:z.enum(['files','neural-map'])
}).strict();
export type EditorDelivery=z.infer<typeof editorDeliverySchema>;
export const editorCheckSchema=z.object({refs:z.array(editorRefSchema).min(1).max(64),destination:z.enum(['files','neural-map']).optional()}).strict();
export const editorOpenSchema=z.object({id:key}).strict();
export const editorActionSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('save'),operationId,expected:editorRefSchema.optional(),basics:editorBasicsSchema.optional(),
    personal:editorPersonalSchema,separate:z.boolean().optional(),separateFrom:z.array(editorRefSchema).max(8).optional(),
    replaceStale:z.boolean().optional(),photo:z.string().min(1).max(720000).nullable().optional(),
    link:editorConnectionSchema.optional(),
    links:editorConnectionsSchema.optional()}).strict().refine(action=>!(action.link&&action.links),'Use one connection list.'),
  z.object({action:z.literal('import'),operationId,draft:editorExtractionSchema,
    decisions:z.array(z.object({id:tempKey,reuse:editorRefSchema.optional(),separate:z.boolean().optional(),separateFrom:z.array(editorRefSchema).max(8).optional()}).strict()).max(40)}).strict(),
  z.object({action:z.literal('link'),operationId,subject:editorRefSchema,to:editorRefSchema,kind:z.enum(editorLinks),from:date,until:date}).strict(),
  z.object({action:z.literal('undo'),operationId,changeId:operationId}).strict(),
]);
export type EditorAction=z.infer<typeof editorActionSchema>;
export type EditorSave=Extract<EditorAction,{action:'save'}>;
export interface EditorMatch extends EditorRef {
  name:string;type:string;kind:string;revision:number;updatedAt:string;owned:boolean;review:string;expiresAt?:string;
}
export interface EditorRecord extends EditorMatch {
  personal:EditorPersonal; basics?:EditorBasics; photo?:string; evidence:EditorMatch[]; changeId?:string; blockedEvidence?:number; stalePersonal?:boolean;
}
export type EditorCommit={changeId:string;records:EditorMatch[];links:number;added:number;undone?:boolean;affectedRecordIds?:string[]};
export type EditorProfile=EditorMatch & {
  customized?:{icon:EditorIcon;tone:EditorTone;photo?:string;customType:string};
};
export type EditorLaunch={section?:'Links';recordId?:string;parentId?:string;from?:'neural-map'|'unified-files'|'dossier'|'library'|'sidebar'};
export const emptyEditorPersonal=(type:EditorType='person'):EditorPersonal=>({
  customType:'',icon:editorDefaultIcon[type],tone:'sky',notes:'',attributes:[],evidence:[],
});
