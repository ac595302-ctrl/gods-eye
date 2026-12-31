import {normalizeCanonicalNewsUrl} from '../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import type {InvestigationEntityEvidence,InvestigationLens} from './investigationLens';
import {investigationEntityUsable} from './investigationEntityState';

export type InvestigationMatchBasis='pinned'|'linked'|'name'|'phrase';
export type InvestigationLensMatch={basis:InvestigationMatchBasis;entityId?:string;label?:string};
export type InvestigationLensItem={text:string;date?:string;url?:string;memoryObjectIds?:readonly string[]};
type NamePattern={entityId:string;label:string;test:(text:string,lower:string)=>boolean};
export type CompiledInvestigationLens={lens:InvestigationLens;pinned:Set<string>;terms:NamePattern[];names:NamePattern[];linked:Map<string,{entityId:string;label:string}>;ids:Map<string,{entityId:string;label:string}>;subjects:boolean;range?:{start:number;end:number}};

const normalizeText=(value:string)=>value.normalize('NFKC').replace(/[\u2018\u2019]/g,"'").replace(/[\u2010-\u2015-]/g,' ').replace(/\s+/g,' ').trim();
const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function wordPattern(entityId:string,label:string,phrase:string):NamePattern|undefined{
 const value=normalizeText(phrase);
 if(value.length<2)return;
 // Short all-caps names (EU, IMF, AAPL) are only distinctive with their case.
 const caseSensitive=value.length<=4&&value===value.toLocaleUpperCase()&&/\p{Lu}/u.test(value);
 if(!caseSensitive&&value.length<3)return;
 const pattern=new RegExp('(?:^|[^\\p{L}\\p{N}])'+escape(caseSensitive?value:value.toLocaleLowerCase())+'(?=$|[^\\p{L}\\p{N}])','u');
 return {entityId,label,test:(text,lower)=>pattern.test(caseSensitive?normalizeText(text):lower)};
}
export function investigationUrlKey(value:unknown){return normalizeCanonicalNewsUrl(value)||undefined;}

/** Records carry their own precision: a month-only date is not evidence that it falls within a single day. */
export function recordedDateInterval(raw:string|undefined):{start:number;end:number}|undefined{
 const value=String(raw||'').trim();if(!value)return;
 const year=/^(\d{4})$/.exec(value),month=/^(\d{4})-(\d{2})$/.exec(value),day=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
 if(year){const y=Number(year[1]);return {start:Date.UTC(y,0,1),end:Date.UTC(y+1,0,1)};}
 if(month){const y=Number(month[1]),m=Number(month[2]);if(m<1||m>12)return;return {start:Date.UTC(y,m-1,1),end:Date.UTC(y,m,1)};}
 if(day){const start=Date.parse(value);if(!Number.isFinite(start)||new Date(start).toISOString().slice(0,10)!==value)return;return {start,end:start+86400000};}
 const instant=Date.parse(value);return Number.isFinite(instant)?{start:instant,end:instant+1}:undefined;
}

export function compileInvestigationLens(lens:InvestigationLens|undefined,pinnedUrls:readonly string[]=[],evidence?:InvestigationEntityEvidence|null,pinnedIds:readonly string[]=[]):CompiledInvestigationLens|undefined{
 if(!lens)return;
 const pinned=new Set(pinnedUrls.flatMap(url=>{const key=investigationUrlKey(url);return key?[key,url]:[url];}));
 const terms=lens.terms.map(term=>{const pattern=new RegExp('(?:^|[^\\p{L}\\p{N}])'+escape(normalizeText(term).toLocaleLowerCase())+'(?=$|[^\\p{L}\\p{N}])','u');return {entityId:'',label:term,test:(_text:string,lower:string)=>pattern.test(lower)};});
 const names:NamePattern[]=[],linked=new Map<string,{entityId:string;label:string}>(),ids=new Map<string,{entityId:string;label:string}>();
 const resolved=new Map((evidence?.entities||[]).map(item=>[item.requestedId,item]));
 for(const entity of lens.entities||[]){
  const current=resolved.get(entity.objectId);
  if(!investigationEntityUsable(current))continue;
  const entityId=current?current.objectId:entity.objectId,label=current?.label||entity.label;
  ids.set(entity.objectId,{entityId,label});ids.set(entityId,{entityId,label});
  for(const url of current?.urls||[])if(!linked.has(url))linked.set(url,{entityId,label});
  if(lens.entityMatch!=='linked')for(const name of [...new Set([label,...(current?.aliases||[])])].slice(0,16)){const p=wordPattern(entityId,label,name);if(p)names.push(p);}
 }
 for(const id of pinnedIds){const current=resolved.get(id);if(!investigationEntityUsable(current))continue;ids.set(id,{entityId:current?.objectId||id,label:current?.label||''});if(current)ids.set(current.objectId,{entityId:current.objectId,label:current.label});}
 const range=lens.publicationRange?{start:Date.parse(lens.publicationRange.start),end:Date.parse(lens.publicationRange.end)+86400000}:undefined;
 return {lens,pinned,terms,names,linked,ids,subjects:Boolean(lens.terms.length||lens.entities?.length||pinnedUrls.length||pinnedIds.length),range};
}

/** Explains why an item is in scope. Linked evidence and canonical IDs are identity; names and phrases are text matches. */
export function investigationLensMatch(compiled:CompiledInvestigationLens|undefined,value:InvestigationLensItem):InvestigationLensMatch|null{
 if(!compiled)return {basis:'phrase'};
 if(compiled.range){const interval=recordedDateInterval(value.date);if(!interval||interval.start<compiled.range.start||interval.end>compiled.range.end)return null;}
 if(!compiled.subjects)return {basis:'phrase'};
 const key=value.url?investigationUrlKey(value.url):undefined;
 if(value.url&&(compiled.pinned.has(value.url)||(key&&compiled.pinned.has(key))))return {basis:'pinned'};
 for(const id of value.memoryObjectIds||[]){const hit=compiled.ids.get(id);if(hit)return {basis:'linked',...hit};}
 const link=key?compiled.linked.get(key):undefined;if(link)return {basis:'linked',...link};
 const lower=normalizeText(value.text).toLocaleLowerCase();
 for(const p of compiled.names)if(p.test(value.text,lower))return {basis:'name',entityId:p.entityId,label:p.label};
 for(const p of compiled.terms)if(p.test(value.text,lower))return {basis:'phrase',label:p.label};
 return null;
}

/** Unknown or coarser-than-range dates are excluded when a publication range is applied. */
export function matchesInvestigationLens(lens:InvestigationLens|undefined,value:InvestigationLensItem,pinnedUrls:readonly string[]=[],evidence?:InvestigationEntityEvidence|null){
 return !lens||investigationLensMatch(compileInvestigationLens(lens,pinnedUrls,evidence),value)!==null;
}

/** Portable description of a shared scope for notes and reports; identity, literal phrases and time bases stay distinct. */
export function investigationScopeText(lens:InvestigationLens|undefined,evidence?:InvestigationEntityEvidence|null){
 if(!lens)return '';
 const resolved=new Map((evidence?.entities||[]).map(item=>[item.requestedId,item]));
 return ['Shared investigation scope',
  ...(lens.entities||[]).map(entity=>{const current=resolved.get(entity.objectId);return 'Memory record: '+(current?.label||entity.label)+' ['+entity.kind+' · '+(current&&current.objectId!==entity.objectId?entity.objectId+' → '+current.objectId:entity.objectId)+']'+(current?' · '+current.state+' · '+current.sourceCount+' linked source'+(current.sourceCount===1?'':'s')+(current.truncated?' (bounded)':''):'');}),
  lens.entities?.length?'Record matching: '+(lens.entityMatch==='linked'?'linked evidence only':'linked evidence, then canonical names and aliases'):'',
  lens.terms.length?'Exact phrases (text match, not identity): '+lens.terms.join(', '):'',
  lens.publicationRange?'Publication time: '+lens.publicationRange.start+' — '+lens.publicationRange.end+' (sources without a date of that precision are excluded; not an event date)':'',
  lens.symbol?'Market: '+lens.symbol+(lens.observationRange?' · observation time '+lens.observationRange.start+' — '+lens.observationRange.end:''):'',
  evidence?'Linked evidence read at Memory revision '+evidence.graphRevision:'',
 ].filter(Boolean).join('\n');
}
