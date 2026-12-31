import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import {memoryRecordType,type MemoryRecordType} from '../../../shared/memoryRecordPresentation';
import {canonicalLightOutlookInput,findLightOutlook,outlookArticles} from './lightOutlook';

/** A Coverage Lens story as the starting point of a full prediction (owner, 24 Nov: "the light outlooks
 * don't feed into the proper predictions"). Read only and free: no model call. It resolves the story's
 * articles from canonical News, reads the saved light outlook for exactly that article set, and lists
 * the people, organisations, places, events and instruments Memory links to those articles. Those links
 * are the same object-source and news-promotion bindings an evidence pack is frozen from, so a subject
 * chosen here brings the story's linked articles into its pack. The outlook itself is a model claim:
 * it is shown to the operator and is never evidence. */
const SUBJECT_TYPES=new Set<MemoryRecordType>(['person','organization','place','event','instrument']);
const MAX_SUBJECTS=10,SOURCES_PER_ARTICLE=10,OBJECTS_PER_ARTICLE=60;
export interface StorySubject{id:string;label:string;kind:string;subtype:string;type:MemoryRecordType;description:string;articles:string[]}
export interface StoryArticle{id:string;link:string;title:string;publisher?:string;publishedAt?:string;image?:string;objectId?:string;articleId?:string;revisionId?:string}
export interface StoryContext{key:string;storyTitle:string;articles:StoryArticle[];subjects:StorySubject[];outlook:ReturnType<typeof findLightOutlook>;unlinkedArticles:number;/** Links of the story that Memory does not hold: never guessed, never evidence. */unsaved:string[]}

export function storyContext(store:IntelRuntimeStore,raw:unknown):StoryContext{
 const unsaved:string[]=[],input=canonicalLightOutlookInput(store,raw,unsaved);
 const {key,articles}=outlookArticles(input);
 const images=new Map(store.resolveCanonicalFeedReferences(articles.map(item=>({id:'',url:item.link}))).flatMap(record=>record.status==='available'&&record.image?[[record.url,record.image] as const]:[]));
 const found=new Map<string,{object:any;articles:Set<string>}>();
 let unlinkedArticles=0;
 for(const article of articles){
  if(!article.objectId){unlinkedArticles++;continue;}
  const record=store.readMemoryRecord({id:article.objectId}) as any;
  const sourceIds=((record?.sources||[]) as Array<{source:{id:string}}>).slice(0,SOURCES_PER_ARTICLE).map(row=>row.source.id);
  if(!sourceIds.length){unlinkedArticles++;continue;}
  const objects=store.listWorldMemoryObjects({sourceIds,kinds:['entity','event','location','place'] as any,limit:OBJECTS_PER_ARTICLE,includeRelations:false,includeTotal:false,policyProfile:'operator-catalog'} as any).objects as any[];
  let linked=false;
  for(const object of objects){
   if(object.deletedAt||object.quarantineStatus!=='clear'||object.reviewStatus==='rejected'||!SUBJECT_TYPES.has(memoryRecordType(object)))continue;
   if(!store.predictionAudienceAllows([],[object.id]))continue;
   linked=true;
   const entry=found.get(object.id)||{object,articles:new Set<string>()};
   entry.articles.add(article.id);found.set(object.id,entry);
  }
  if(!linked)unlinkedArticles++;
 }
 // Most-reported first; people and organisations before places and events at the same count.
 const rank:Record<string,number>={person:0,organization:1,instrument:2,event:3,place:4};
 const subjects=[...found.values()].sort((a,b)=>b.articles.size-a.articles.size||(rank[memoryRecordType(a.object)]??9)-(rank[memoryRecordType(b.object)]??9)||String(a.object.displayLabel).localeCompare(String(b.object.displayLabel)))
  .slice(0,MAX_SUBJECTS).map(({object,articles:ids})=>({id:object.id,label:object.displayLabel,kind:object.kind,subtype:String(object.subtype||''),type:memoryRecordType(object),description:String(object.description||'').slice(0,160),articles:[...ids].sort()}));
 return {key,storyTitle:input.storyTitle,unlinkedArticles,unsaved,outlook:findLightOutlook(store,key),subjects,
  articles:articles.map(item=>({id:item.id,link:item.link,title:item.title,...(item.publisher?{publisher:item.publisher}:{}),...(item.publishedAt?{publishedAt:item.publishedAt}:{}),...(images.get(item.link)?{image:images.get(item.link)}:{}),...(item.objectId?{objectId:item.objectId}:{}),...(item.canonicalArticleId&&item.canonicalRevisionId?{articleId:item.canonicalArticleId,revisionId:item.canonicalRevisionId}:{})}))};
}
