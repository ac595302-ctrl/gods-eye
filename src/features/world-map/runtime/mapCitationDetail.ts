import type {NewsGeoPoint} from './geographic-data/newsGeoExtraction';
type CapturedPlace={id:string;title:string;lat:number;lng:number};
/** Inspect the exact already-captured source. News must keep its identity,
 * image, location evidence and precision, not degrade into a generic place.
 * This selection does not authorize a camera change or a new source read. */
export function mapCitationDetail(id:string,places:readonly CapturedPlace[],news:readonly NewsGeoPoint[]){
  const point=news.find(item=>item.id===id);
  if(point)return{...point,name:point.title,newsGeoPoint:point};
  const place=places.find(item=>item.id===id);
  return place?{...place,name:place.title}:null;
}
