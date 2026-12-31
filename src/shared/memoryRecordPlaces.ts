import type {PlacePath} from './placePath';
import {isCurrentArticlePlace} from '../features/world-map/runtime/geographic-data/articlePlace';

/** Where a canonical record can be put on a map, from evidence the record already holds:
 * a news article's retained place for its current revision (the same place World Map uses).
 * Place mentions are not event locations; precision and review state travel with the point. */
export interface RecordPlace{id:string;placePath?:PlacePath;label:string;lat:number;lng:number;precision:'coordinates'|'city'|'region';needsReview:boolean}
export const MAX_RECORD_PLACE_IDS=500;
export function recordPlaceFrom(object:{id:string;metadata?:Record<string,any>}|null,articlePlace:unknown):RecordPlace|null{
 if(!object||!isCurrentArticlePlace(articlePlace)||articlePlace.status==='unresolved'||!articlePlace.place)return null;
 const place=articlePlace.place;
 return {id:object.id,...(place.placePath?{placePath:place.placePath}:{}),label:place.label,lat:place.lat,lng:place.lng,precision:place.precision,needsReview:articlePlace.status==='needs-review'};
}
