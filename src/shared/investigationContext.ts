import {z} from 'zod';
import {normalizeCanonicalNewsUrl} from '../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
const safeUrl=z.string().url().max(4000).refine(value=>{try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;}catch{return false;}},'Use a public HTTP(S) source link.');
const title=z.string().trim().min(1).max(500);
const date=z.string().datetime({offset:true});
const timeRange=z.object({basis:z.enum(['publication','event','observation']),start:date,end:date}).strict().refine(value=>Date.parse(value.start)<=Date.parse(value.end),'Time range must be ordered.');
/** Operator bookmarks, never a source access grant, model instruction or copied document body. */
export const sourceContextSchema=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('article'),title,url:safeUrl,timeRange:timeRange.optional()}).strict(),
 z.object({kind:z.literal('memory'),title,objectId:z.string().min(1).max(180),textRevision:z.string().regex(/^[a-f0-9]{64}$/).optional(),timeRange:timeRange.optional()}).strict(),
 z.object({kind:z.literal('analytics'),title,sourceId:z.string().uuid(),sourceRevision:z.string().regex(/^[a-f0-9]{64}$/),evidenceRevision:z.string().regex(/^[a-f0-9]{64}$/).optional(),unitId:z.string().uuid().optional(),quote:z.string().max(1200).optional(),withdrawn:z.boolean().optional(),timeRange:timeRange.optional()}).strict(),
 z.object({kind:z.literal('market'),title,symbol:z.string().regex(/^[A-Z0-9.\-^=]{1,24}$/),timeRange:timeRange.refine(value=>value.basis==='observation'&&Date.parse(value.end)-Date.parse(value.start)<=370*86400000,'Market context needs an observation range of at most 370 days.').optional()}).strict(),
]);
/** A bounded historical dependency receipt, never executable code or a source grant.
 * Full results live with the immutable artifact, rather than in every annotation. */
export const artifactContextSchema=z.object({
 kind:z.literal('artifact'),title,artifactId:z.string().uuid(),artifactRevision:z.string().regex(/^[a-f0-9]{64}$/),
 artifactType:z.enum(['calculation','chart','workflow']),capturedAt:date,operation:z.string().trim().min(1).max(300),summary:z.string().max(1000),
 inputs:z.array(sourceContextSchema).min(1).max(8),timeRange:timeRange.optional(),
 parents:z.array(z.object({artifactId:z.string().uuid(),artifactRevision:z.string().regex(/^[a-f0-9]{64}$/),title}).strict()).max(8).optional(),
}).strict().refine(value=>new Set(value.inputs.map(investigationSourceKey)).size===value.inputs.length,'Artifact inputs must have distinct source locations.');
export const investigationContextSchema=z.union([sourceContextSchema,artifactContextSchema]);
export type SourceContext=z.infer<typeof sourceContextSchema>;
export type ArtifactContext=z.infer<typeof artifactContextSchema>;
export type InvestigationContext=z.infer<typeof investigationContextSchema>;
function investigationSourceKey(value:SourceContext){return value.kind==='article'?`article:${normalizeCanonicalNewsUrl(value.url)||value.url}`:value.kind==='analytics'?`analytics:${value.sourceId}:${value.unitId||''}`:value.kind==='memory'?`memory:${value.objectId}`:`market:${value.symbol}:${JSON.stringify(value.timeRange||null)}`;}
export function investigationContextKey(value:InvestigationContext){return value.kind==='artifact'?`artifact:${value.artifactId}`:investigationSourceKey(value);}
export function investigationInputs(value:InvestigationContext):SourceContext[]{return value.kind==='artifact'?value.inputs:[value];}
export function investigationLaunch(value:InvestigationContext){
 switch(value.kind){
  case 'article':return {type:'reader',title:'Article Reader',data:{title:value.title,link:value.url,...(value.timeRange?{pubDate:value.timeRange.start}:{})}};
  case 'memory':return {type:'neural-map',title:'Neural Map',data:{initialEntityId:value.objectId,initialEntityLabel:value.title,initialIncludeNeighbours:true}};
  case 'analytics':return {type:'analytics',title:'Analytics',data:{sourceId:value.sourceId,unitId:value.unitId,quote:value.quote,expectedSourceRevision:value.sourceRevision}};
  case 'artifact':return {type:'analytics',title:'Analytics',data:{artifactContext:value}};
  case 'market':return {type:'alco',title:'Stock Desk',data:{investigationContext:value}};
 }
}
export function investigationContextText(value:InvestigationContext):string{if(value.kind==='artifact')return [value.title,`Historical ${value.artifactType}: ${value.artifactId}\nArtifact version: ${value.artifactRevision}\nCaptured: ${value.capturedAt}\nOperation: ${value.operation}`,value.summary,'Inputs:',...value.inputs.map(investigationContextText)].join('\n');return [value.title,value.kind==='article'?value.url:value.kind==='memory'?`Canonical record: ${value.objectId}${value.textRevision?"\nPinned text/review version: "+value.textRevision:""}`:value.kind==='analytics'?`Retained source: ${value.sourceId}\nVersion: ${value.sourceRevision}${value.unitId?'\nPassage: '+value.unitId:''}${value.quote?'\nQuote: '+value.quote:''}${value.evidenceRevision?'\nExtraction/review version: '+value.evidenceRevision:''}`:`Symbol: ${value.symbol}`,value.timeRange?`${value.timeRange.basis} time: ${value.timeRange.start} — ${value.timeRange.end}`:''].filter(Boolean).join('\n');}

export type InvestigationMarketContext=Extract<InvestigationContext,{kind:'market'}>;
export function readInvestigationMarketContext(raw:unknown):InvestigationMarketContext|undefined{const value=investigationContextSchema.safeParse(raw);return value.success&&value.data.kind==='market'?value.data:undefined;}

export {publicationContextRange} from './publicationContextRange';
