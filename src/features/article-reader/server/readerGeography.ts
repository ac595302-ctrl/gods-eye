import {resolveNewsLocationDetailed} from '../../world-map/runtime/geographic-data/newsGeoExtraction';
import {normalizeEntityAlias} from '../../../platform/memory/server/identity/entityIdentity';
/** Shared World Map resolver, invoked only on a quote-supported place name.
 * A representative place point is never upgraded to an event's actual location. */
export function readerMentionGeography(name:string,quote:string){
 if(!quote.toLocaleLowerCase().includes(name.toLocaleLowerCase()))return null;
 const location=resolveNewsLocationDetailed({title:name,content:quote});
 if(!location||location.needsAIReview||location.precision==='region'||normalizeEntityAlias(location.label)!==normalizeEntityAlias(name))return null;
 return {lat:location.lat,lng:location.lng,label:location.label,precision:location.precision||'city',basis:'source_supported_place_mention',method:location.method,resolverScore:location.confidence,calibratedProbability:false,eventLocation:false,evidence:[quote,...location.evidence],policy:'reader-place-mention/v1'};
}
