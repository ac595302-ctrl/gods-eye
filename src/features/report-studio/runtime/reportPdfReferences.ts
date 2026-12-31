import type {ResearchCitation} from '../../../shared/externalResearch';
import {researchOutputUrl} from '../../../shared/researchOutputUrl';
export interface ReportPdfReference {number:number;titles:string[];url?:string;originalUrl?:string;metadata:string[];receipts:number;observed:boolean}
/** Human-readable publication references. Original IDs and duplicates stay in Source data. */
export function reportPdfReferences(citations:ResearchCitation[]){
 const entries:ReportPdfReference[]=[],byUrl=new Map<string,ReportPdfReference>(),byId=new Map<string,ReportPdfReference>();
 for(const source of citations){const url=source.url&&researchOutputUrl(source.url)||undefined,key=url||source.url;let entry=key?byUrl.get(key):undefined;
  if(!entry){entry={number:entries.length+1,titles:[],url,originalUrl:source.url,metadata:[],receipts:0,observed:true};entries.push(entry);if(key)byUrl.set(key,entry);}
  if(!entry.titles.includes(source.title))entry.titles.push(source.title);const metadata=[source.author,source.date].filter(Boolean).join(' · ');if(metadata&&!entry.metadata.includes(metadata))entry.metadata.push(metadata);entry.receipts++;byId.set(source.id,entry);
 }
 const reference=(raw:string)=>{const url=researchOutputUrl(raw);if(!url)return null;let entry=byUrl.get(url);if(!entry){entry={number:entries.length+1,titles:['Document link'],url,originalUrl:raw,metadata:[],receipts:0,observed:false};entries.push(entry);byUrl.set(url,entry);}return entry;};
 const text=(value:string)=>value.replace(/\[([^\]\n]+)\]\(([^\s)]+)\)/g,(_all,label,url)=>{const entry=reference(url);return entry?label+' ['+entry.number+']':label+' ('+url+')';}).replace(/\[C\d+\]/g,all=>{const entry=byId.get(all.slice(1,-1));return entry?'['+entry.number+']':all;});
 return {entries,text,reference,byId};
}
