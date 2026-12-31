import {normalizePlaceName} from '../../../../shared/placePath';
import {resolveNewsLocationDetailed} from './newsGeoExtraction';
import {articlePlaceInputDigest,ARTICLE_PLACE_CONTENT_BOUND,type ArticlePlaceInput,ARTICLE_PLACE_RESOLVER_VERSION,ARTICLE_PLACE_SCHEMA,type ArticlePlaceResult,type ArticlePlaceSpan} from './articlePlace';

export type {ArticlePlaceInput} from './articlePlace';
const MAX_SPANS=6;

function placeSpans(names:string[],fields:Array<[ArticlePlaceSpan['field'],string]>):ArticlePlaceSpan[]{
 const spans:ArticlePlaceSpan[]=[];
 for(const name of names.filter(alias=>alias.length>=3||/\p{Script=Han}|\p{Script=Hangul}/u.test(alias)).slice(0,12)){
  const pattern=new RegExp('(?<![\\p{L}\\p{N}])'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}])','giu');
  for(const [field,text] of fields)for(const match of text.matchAll(pattern)){
   if(spans.length>=MAX_SPANS)return spans;
   if(spans.some(span=>span.field===field&&span.start===match.index&&span.text===match[0]))continue;
   spans.push({field,start:match.index,end:match.index+match[0].length,text:match[0]});
  }
 }
 if(spans.length)return spans;
 // Recover the exact source offsets for a folded spelling (Bolivar / Bolívar),
 // hyphenated words and decomposed Unicode without indexing normalized offsets.
 const aliases=names.slice(0,12).map(name=>normalizePlaceName(name).split(' '));
 for(const [field,text] of fields){
  const tokens=Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+/gu),match=>({name:normalizePlaceName(match[0]),start:match.index,end:match.index+match[0].length}));
  for(let i=0;i<tokens.length;i++){
   const alias=aliases.find(words=>words.every((part,k)=>tokens[i+k]?.name===part));
   if(!alias)continue;
   const start=tokens[i].start,end=tokens[i+alias.length-1].end;
   return [{field,start,end,text:text.slice(start,end)}];
  }
 }
 return spans;
}

/** Deterministic, no model or network. Uses the shared News geo resolver and its gazetteer;
 * the caller warms the city catalogue first. The publisher name is resolver context only:
 * the resolver requires evidence from the reporting itself. */
export function resolveArticlePlace(input:ArticlePlaceInput):ArticlePlaceResult{
 const content=(input.content||'').slice(0,ARTICLE_PLACE_CONTENT_BOUND);
 const summary=input.summary||'';
 const base={schemaVersion:ARTICLE_PLACE_SCHEMA,resolverVersion:ARTICLE_PLACE_RESOLVER_VERSION,basis:'source_supported_place_mention',eventLocation:false,
  inputDigest:articlePlaceInputDigest(input)} as const;
 const location=resolveNewsLocationDetailed({title:input.title,summary,content,source:input.source,category:input.category,tags:input.tags});
 if(!location)return {...base,status:'unresolved'};
 const spans=placeSpans(location.names,[['title',input.title],['summary',summary],['content',content]]);
 if(location.placePath&&!spans.length)return {...base,status:'unresolved'};
 return {...base,status:location.needsAIReview?'needs-review':'resolved',place:{label:location.label,placePath:location.placePath,lat:location.lat,lng:location.lng,region:location.region,
  precision:location.precision||(location.needsAIReview?'region':'city'),confidence:location.confidence,method:location.method,evidence:location.evidence.slice(0,6),
  spans}};
}
