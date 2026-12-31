import {stableHash} from '../../../../utils/stableHash';
import { isPlacePath, type PlacePath } from '../../../../shared/placePath';
import type {NewsGeoResolution,NewsRegion} from './newsGeoExtraction';

/** F-008: the place a retained News revision's reporting names, kept once on that revision
 * instead of being recomputed in the renderer on each load. Same vocabulary as Reader
 * geography: a source-supported place mention, explicitly not an event location, and never
 * the publisher's location. An uncertain match stays 'needs-review'; no match is 'unresolved'. */
export const ARTICLE_PLACE_SCHEMA='gods-eye.article-place/v1';
export const ARTICLE_PLACE_RESOLVER_VERSION='news-geo-2026-12-28';
export type ArticlePlaceSpan={field:'title'|'summary'|'content';start:number;end:number;text:string};
export type ArticlePlaceResult={
 schemaVersion:typeof ARTICLE_PLACE_SCHEMA;
 resolverVersion:string;
 inputDigest:string;
 basis:'source_supported_place_mention';
 eventLocation:false;
 status:'resolved'|'needs-review'|'unresolved';
 place?:{label:string;placePath?:PlacePath;lat:number;lng:number;region:NewsRegion;precision:'coordinates'|'city'|'region';confidence:number;method:'deterministic'|'ai-ready';evidence:string[];spans:ArticlePlaceSpan[]};
};

export type ArticlePlaceInput={title:string;summary?:string;content?:string;source?:string;category?:string;tags?:string[]};
/** Bounded lead shared by the writer and resolver, in UTF-16 code units. */
export const ARTICLE_PLACE_CONTENT_BOUND=8_000;
export function articlePlaceInputDigest(input:ArticlePlaceInput) {
 return stableHash({title:input.title,summary:input.summary||'',content:(input.content||'').slice(0,ARTICLE_PLACE_CONTENT_BOUND),
  source:input.source||'',category:input.category||'',tags:input.tags||[]});
}

const finite=(value:unknown,min:number,max:number)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
/** Current contract only: an older resolver's result is recomputed, never silently trusted. */
export function isCurrentArticlePlace(value:unknown):value is ArticlePlaceResult{
 if(!value||typeof value!=='object')return false;
 const item=value as ArticlePlaceResult;
 if(item.schemaVersion!==ARTICLE_PLACE_SCHEMA||item.resolverVersion!==ARTICLE_PLACE_RESOLVER_VERSION||item.basis!=='source_supported_place_mention'||item.eventLocation!==false||typeof item.inputDigest!=='string')return false;
 if(item.status==='unresolved')return item.place===undefined;
 if(item.status!=='resolved'&&item.status!=='needs-review')return false;
 const place=item.place;
 if(!place||typeof place.label!=='string'||!place.label||!finite(place.lat,-90,90)||!finite(place.lng,-180,180)||!finite(place.confidence,0,1))return false;
 if(!Array.isArray(place.evidence)||!place.evidence.every(note=>typeof note==='string')||
    !Array.isArray(place.spans)||!place.spans.every(span=>span&&['title','summary','content'].includes(span.field)
     &&Number.isSafeInteger(span.start)&&span.start>=0&&Number.isSafeInteger(span.end)
     &&typeof span.text==='string'&&span.text.length>0&&span.end===span.start+span.text.length))return false;
 if(place.placePath===undefined)return true;
 if(!isPlacePath(place.placePath)||place.placePath[0].label!==place.label||!place.spans.length)return false;
 return place.placePath[0].level==='locality'
  ? item.status==='resolved'&&place.precision==='city'
  : item.status==='needs-review'&&place.precision==='region';
}

/** The map's view of a retained place. Null for 'unresolved'. */
export function articlePlaceResolution(result:ArticlePlaceResult):NewsGeoResolution|null{
 const place=result.place;
 if(result.status==='unresolved'||!place)return null;
 return {names:[place.label],placePath:place.placePath,label:place.label,lat:place.lat,lng:place.lng,region:place.region,confidence:place.confidence,score:0,
  evidence:[...place.evidence,'Retained place for this article revision'],method:place.method,needsAIReview:result.status==='needs-review',precision:place.precision};
}
