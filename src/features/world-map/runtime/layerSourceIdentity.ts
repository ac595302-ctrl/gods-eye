import type {LayerTable} from './computedLayer';

/** A loaded table's identity is the instance the operator loaded, never its filename: two files called
 * permits.csv stay two sources. Refreshing the same source deliberately keeps the instance and records a new
 * content revision. */
export type LayerSourceInstance={instanceId:string;name:string;contentHash:string;rows:number;revisedAt:string};
/** FNV-1a 64-bit over the header and every row, so a revision is recognisable without storing the table twice. */
export function layerContentHash(table:Pick<LayerTable,'headers'|'rows'>){
 let high=0xcbf29ce4,low=0x84222325;
 const feed=(text:string)=>{
  for(let index=0;index<text.length;index+=1){
   low^=text.charCodeAt(index);
   const lowProduct=Math.imul(low,0x1b3)>>>0,carry=Math.floor((low*0x1b3)/4294967296);
   high=(Math.imul(high,0x1b3)+Math.imul(low,0x100)+carry)>>>0;low=lowProduct;
  }
 };
 feed(table.headers.join('\u001f'));
 for(const row of table.rows){feed('\u001e');feed(row.join('\u001f'));}
 return high.toString(16).padStart(8,'0')+low.toString(16).padStart(8,'0');
}
const newId=()=>globalThis.crypto?.randomUUID?.()??`${Date.now().toString(36)}-${Math.random().toString(36).slice(2,12)}`;
export function newLayerSource(table:LayerTable,now=new Date()):LayerSourceInstance{
 return {instanceId:newId(),name:table.name,contentHash:layerContentHash(table),rows:table.rows.length,revisedAt:now.toISOString()};
}
/** A deliberate refresh of the same source: same instance, new revision. */
export function reviseLayerSource(previous:LayerSourceInstance,table:LayerTable,now=new Date()):LayerSourceInstance{
 return {...previous,contentHash:layerContentHash(table),rows:table.rows.length,revisedAt:now.toISOString()};
}
export const computedLayerRecordId=(source:Pick<LayerSourceInstance,'instanceId'>)=>`computed-layer:${source.instanceId}`;
/** An Analytics source is one source however often it is opened here: keeping it again updates one record. */
export function analyticsLayerSource(table:LayerTable&{analyticsSourceId:string},now=new Date()):LayerSourceInstance{
 return {instanceId:'analytics-'+table.analyticsSourceId,name:table.name,contentHash:layerContentHash(table),rows:table.rows.length,revisedAt:now.toISOString()};
}
/** A live dataset is one source however often it is opened or revised: keeping it again updates one record, whose
 * content records the dataset revision it was kept from. */
export function liveDatasetLayerSource(table:LayerTable&{liveDataset:{datasetId:string}},now=new Date()):LayerSourceInstance{
 return {instanceId:'dataset-'+table.liveDataset.datasetId,name:table.name,contentHash:layerContentHash(table),rows:table.rows.length,revisedAt:now.toISOString()};
}
/** A publisher dataset is identified by its revision, not by the session that loaded it: keeping the same
 * revision again updates one record, and a new revision is a new record. */
export const datasetLayerRecordId=(dataset:{datasetId:string;revision:string})=>`computed-layer:${dataset.datasetId}@${dataset.revision}`;
