import {planAppMemoryWrite,writeAppMemory} from '../../../platform/memory/adapter/appDataAdapter';
import { checkedPlaces, MAX_SAVED_PLACES, savedPlaceRequests, type SavedPlace } from '../../../shared/savedNeuralPlaces';
import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';
import {MEMORY_MAP_LAYER_SCHEMA,memoryMapLayerSchema,LAYER_COLORS,MAX_LAYER_RECORDS,MEMORY_MAP_LAYER_FEATURE,buildMemoryMapLayer,type LayerPlace,type MemoryMapLayer} from '../../../shared/memoryMapLayer';
import {MAX_RECORD_PLACE_IDS,type RecordPlace} from '../../../shared/memoryRecordPlaces';
import {memoryRecordType} from '../../../shared/memoryRecordPresentation';

/** Neural Map → World Map: the records in the current view become a named map layer (only records
 * whose sources record a coordinate), retained in Unified Memory under one stable record per layer. */
/** One layer per Neural Map workspace: sending the same map again revises that layer (same ID), not a copy. */
export const workspaceLayerId=(workspaceId:string)=>('layer-neural-'+String(workspaceId).replace(/[^A-Za-z0-9._:-]/g,'-')).slice(0,120);
/** A stable palette colour per layer ID, so two maps sent to World Map are not both drawn in one colour. */
export const layerColorFor=(id:string)=>{let hash=0;for(const ch of id)hash=(hash*31+ch.charCodeAt(0))>>>0;return LAYER_COLORS[hash%LAYER_COLORS.length];};
export function mapLayerFromGraph(input:{name:string;scope:string;nodes:readonly any[];links:readonly any[];places?:ReadonlyMap<string,LayerPlace>;id?:string}):MemoryMapLayer{
 const id=(node:any)=>String(node.entity?.metadata?.worldMemoryNodeId||node.id);
 const end=(value:any)=>String(typeof value==='object'&&value?value.id:value);
 return buildMemoryMapLayer({name:input.name,scope:input.scope,places:input.places,...(input.id?{id:input.id,color:layerColorFor(input.id)}:{}),
  nodes:input.nodes.filter(node=>!node.isDecorative).map(node=>({id:id(node),label:String(node.entity?.displayLabel||node.name||node.label||node.id),type:memoryRecordType({kind:node.entity?.kind,subtype:node.entity?.subtype,metadata:node.entity?.metadata} as any),metadata:node.entity?.metadata})),
  links:input.links.map(link=>({source:end(link.source),target:end(link.target),label:String(link.label||link.relation||link.type||'related')}))});
}
// The v1 saved format has no edge identity, status or direction. Do not
// retain a geometry hint or relation label as evidence of an assertion.
export async function prepareSavedMapLayer(nodes: Parameters<typeof savedPlaceRequests>[0], id:string, name:string,
 signal:AbortSignal, fetcher:typeof fetch=fetch) {
 const rows=savedPlaceRequests(nodes), checked:SavedPlace[]=[];
 let memberships=0;
 for(let index=0;index<rows.length;index+=MAX_RECORD_PLACE_IDS){
  signal.throwIfAborted();
  const page=rows.slice(index,index+MAX_RECORD_PLACE_IDS);
  const response=await fetcher('/api/world-memory/record-places',{method:'POST',signal,credentials:'same-origin',
   cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({savedLayer:page})});
  if(!response.ok)throw Error(response.status===422?'Narrow the view to at most 200 saved places and 2,000 source memberships.':'A record or its permission changed. Refresh the map and try again.');
  const places=checkedPlaces(page,await response.json());
  memberships+=places.reduce((n,row)=>n+row.pin.sources.length,0);
  if(checked.length+places.length>MAX_SAVED_PLACES||memberships>2000)throw Error('Narrow the view to at most 200 saved places and 2,000 source memberships.');
  checked.push(...places);
 }
 signal.throwIfAborted();
 const layer=memoryMapLayerSchema.parse({schema:MEMORY_MAP_LAYER_SCHEMA,id,name:name||'Neural Map layer',color:layerColorFor(id),
  createdAt:new Date().toISOString(),from:{feature:'neural-map',scope:'Saved locations only'},placements:checked.map(item=>item.placement),
  relations:[],records:rows.length,unplaced:rows.length-checked.length});
 return {layer,pins:checked.map(item=>item.pin)};
}

export async function retainMapLayer(layer:MemoryMapLayer,pins?:CanonicalParentPin[]){
 const parents=[...new Set([...layer.placements.map(item=>item.id),...layer.placements.flatMap(item=>item.sourceRecordId?[item.sourceRecordId]:[])])];
 if(parents.length>MAX_SAVED_PLACES)throw Error('Choose at most 200 contributing records.');
 if(layer.id.startsWith('layer-neural-')&&(!pins?.length||pins.length!==parents.length||layer.relations.length||
   parents.some((id,index)=>id!==pins[index].objectId)))throw Error('Check each saved place before retaining this map.');
 return writeAppMemory(planAppMemoryWrite(MEMORY_MAP_LAYER_FEATURE,{id:layer.id,type:'geo_layer_snapshot',scope:`${MEMORY_MAP_LAYER_FEATURE}:${layer.id}`,timestamp:Date.parse(layer.createdAt),
  content:{title:`Map layer: ${layer.name}`,data:layer},memoryContract:{record:"geo_layer_snapshot",labels:["World Map","Map layer","Neural Map"],
  // The placed records, then any source record whose recorded place a placement uses (so the layer cites its evidence).
  parentRecordIds:parents,...(pins?{parentRecordPins:pins}:{})}}));
}

export const graphRecordId=(node:any)=>String(node?.entity?.metadata?.worldMemoryNodeId||node?.id);
/** Retained places for the records in view, read in bounded pages (no geocoding, no model call). */
export async function readRecordPlaces(ids:readonly string[],signal?:AbortSignal,fetcher:typeof fetch=fetch):Promise<Map<string,LayerPlace>>{
 const places=new Map<string,LayerPlace>(),unique=[...new Set(ids)].slice(0,MAX_LAYER_RECORDS);
 for(let index=0;index<unique.length;index+=MAX_RECORD_PLACE_IDS){
  const response=await fetcher('/api/world-memory/record-places',{method:'POST',signal,credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({objectIds:unique.slice(index,index+MAX_RECORD_PLACE_IDS)})});
  if(!response.ok)throw Error(`Record places could not be read (${response.status}).`);
  for(const row of ((await response.json()).places||[]) as RecordPlace[])places.set(row.id,{label:row.label,lat:row.lat,lng:row.lng,precision:row.precision,needsReview:row.needsReview});
 }
 return places;
}
/** What the operator reads after a send: placed, approximate and unplaced counts, in plain words. */
export function mapLayerSummary(layer:MemoryMapLayer){
 const approximate=layer.placements.filter(item=>item.approximate).length,review=layer.placements.filter(item=>item.needsReview).length;
 if(!layer.placements.length)return `None of the ${layer.records.toLocaleString()} records in this view has a recorded location or a place its article names, so there is nothing to put on the map.`;
 return `${layer.placements.length.toLocaleString()} of ${layer.records.toLocaleString()} records placed${approximate?` (${approximate.toLocaleString()} only at region level)`:''}${review?`; ${review.toLocaleString()} ${review===1?'place still needs':'places still need'} review`:''}${layer.unplaced?`; ${layer.unplaced.toLocaleString()} ${layer.unplaced===1?'has':'have'} no location`:''}${layer.notChecked?`; ${layer.notChecked.toLocaleString()} not checked (a layer holds up to ${MAX_LAYER_RECORDS.toLocaleString()} records; narrow the map to include them)`:''}.`;
}
