/** Readable view of a map-layer snapshot record (owner, 25 Nov 2026: these records showed raw JSON as their main
 * content in Unified Files). Two producers write the geo_layer_snapshot type:
 * - World Map live layers (NASA EONET, USGS, NASA FIRMS, Feodo Tracker): the provider records as JSON in the source
 *   text (runtime/geoLayerMemory). The view lists each record's own fields: no geocoding, no inferred values.
 * - Neural Map layers sent to World Map: a memory-map-layer payload with its placed records.
 * A read projection only; the exact provider data stays downloadable from the record. */
import {decodeMemoryMapLayer} from './memoryMapLayer';
import {fireConfidence} from './fireFacts';
export interface GeoSnapshotRow {id:string;title:string;kind?:string;time?:string;lat?:number;lng?:number;place?:string;detail?:string;url?:string}
export interface GeoSnapshotView {
 source:'live-layer'|'map-layer';
 provider?:string;coverage?:string;capturedAt?:string;
 /** Records in the whole snapshot, and in this part when the snapshot was split. */
 total:number;inPart:number;part?:{index:number;count:number};
 rows:GeoSnapshotRow[];rowsOmitted:number;
 /** Map layers: records in the view that had no recorded place, and records past the layer bound. */
 unplaced?:number;notChecked?:number;relations?:number;
}
export const GEO_SNAPSHOT_ROW_LIMIT=300;

const text=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():undefined;
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:typeof value==='string'&&value.trim()&&Number.isFinite(Number(value))?Number(value):undefined;
const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const isoTime=(value:unknown)=>{
 if(typeof value==='number'&&Number.isFinite(value))return new Date(value).toISOString();
 return text(value);
};

/** One row per provider record, from that record's own fields. Unknown layers fall back to common field names. */
export function geoSnapshotRow(layer:string,value:unknown,index:number):GeoSnapshotRow{
 const row=record(value);
 const id=text(row.id)||String(index+1);
 if(layer==='eonet'||'categoryTitle' in row){
  const magnitude=record(row.latestMagnitude);
  return {id,title:text(row.title)||id,kind:text(row.categoryTitle),time:text(row.latestDate),lat:number(row.lat),lng:number(row.lng),url:text(row.url),
   detail:[text(row.status),number(magnitude.value)!==undefined?`${number(magnitude.value)} ${text(magnitude.unit)||''}`.trim():''].filter(Boolean).join(' · ')||undefined};
 }
 if(layer==='stormAlerts'){
  const props=record(row.properties),geometry=record(row.geometry);
  return {id:text(props.id)||id,title:text(props.event)||id,kind:text(props.status),time:text(props.sent),place:text(props.areaDesc),
   url:text(row.id)?.startsWith('https://api.weather.gov/alerts/')?text(row.id):undefined,
   detail:[text(props.severity),text(props.expires)?'Expires '+text(props.expires):'',text(geometry.type)?'Published area '+text(geometry.type):'Area names / zones only'].filter(Boolean).join(' · ')};
 }
 if(layer==='usgs'||('properties' in row&&'geometry' in row)){
  const properties=record(row.properties),coordinates=Array.isArray(record(row.geometry).coordinates)?record(row.geometry).coordinates as unknown[]:[];
  const magnitude=number(properties.mag),depth=number(coordinates[2]);
  return {id,title:text(properties.place)||text(properties.title)||id,kind:magnitude!==undefined?`Magnitude ${magnitude}`:'Earthquake',time:isoTime(properties.time),
   lng:number(coordinates[0]),lat:number(coordinates[1]),url:text(properties.url),detail:depth!==undefined?`${depth} km deep`:undefined};
 }
 if(layer==='feodo'||row.source==='feodo'){
  const labels=Array.isArray(row.labels)?row.labels.filter((label):label is string=>typeof label==='string'):[];
  return {id,title:text(row.value)||id,kind:labels.join(', ')||'Botnet C2 server',time:text(row.lastSeen)||text(row.firstSeen),place:[text(row.country),text(row.network)].filter(Boolean).join(' · ')||undefined,detail:text(row.status)};
 }
 if(layer==='firms'||'acqDate' in row){
  const time=text(row.acqDate)?`${text(row.acqDate)}${text(row.acqTime)?` ${String(row.acqTime).padStart(4,'0').replace(/^(\d\d)(\d\d)$/,'$1:$2')} UTC`:''}`:undefined;
  const frp=number(row.frp);
  return {id,title:'Fire detection',kind:[text(row.instrument),text(row.satellite)].filter(Boolean).join(' · ')||undefined,time,lat:number(row.latitude)??number(row.lat),lng:number(row.longitude)??number(row.lng),
   detail:[frp!==undefined?`${frp} MW radiative power`:'',text(row.confidence)?`confidence ${text(row.confidence)}`:''].filter(Boolean).join(' · ')||undefined};
 }
 return {id,title:text(row.title)||text(row.name)||text(row.label)||id,kind:text(row.type)||text(row.category),time:text(row.time)||text(row.date),
  lat:number(row.latitude)??number(row.lat),lng:number(row.longitude)??number(row.lng),url:text(row.url)};
}

/** Parses the live-layer source text: title, record count, layer metadata and the records of this part. */
export function parseLiveLayerText(source:string):{metadata:Record<string,unknown>;records:unknown[];total?:number}|null{
 const recordsAt=source.indexOf('\nRecords: ');
 if(recordsAt<0)return null;
 try{
  const records=JSON.parse(source.slice(recordsAt+'\nRecords: '.length));
  if(!Array.isArray(records))return null;
  const metadataLine=source.slice(0,recordsAt).split('\n').find(line=>line.startsWith('Layer metadata: '));
  const metadata=metadataLine?record(JSON.parse(metadataLine.slice('Layer metadata: '.length))):{};
  const total=Number(/Records in this snapshot: (\d+)/.exec(source)?.[1]);
  return {metadata,records,...(Number.isFinite(total)?{total}:{})};
 }catch{return null;}
}

export function liveLayerView(sourceText:string,sourceMetadata:Record<string,unknown>):GeoSnapshotView|null{
 const parsed=parseLiveLayerText(sourceText);
 if(!parsed)return null;
 const metadata={...parsed.metadata,...sourceMetadata};
 const layer=text(metadata.layer)==='threats'?'eonet':text(metadata.layer)==='earthquakes'?'usgs':text(metadata.layer)==='cyberC2'?'feodo':text(metadata.layer)||'';
 const rows=parsed.records.slice(0,GEO_SNAPSHOT_ROW_LIMIT).map((value,index)=>geoSnapshotRow(layer,value,index));
 const partIndex=number(metadata.partIndex),partCount=number(metadata.partCount);
 return {source:'live-layer',provider:text(metadata.provider),coverage:text(metadata.coverage),capturedAt:text(metadata.capturedAt),
  total:number(metadata.snapshotRecordCount)??parsed.total??parsed.records.length,inPart:parsed.records.length,
  ...(partIndex&&partCount&&partCount>1?{part:{index:partIndex,count:partCount}}:{}),rows,rowsOmitted:Math.max(0,parsed.records.length-rows.length)};
}

/** A Neural Map layer's saved payload, read by the layer's own schema-checked decoder (shared/memoryMapLayer). */
export function mapLayerView(payload:unknown):GeoSnapshotView|null{
 const layer=decodeMemoryMapLayer(payload);
 if(!layer)return null;
 const placements=layer.placements;
 const rows=placements.slice(0,GEO_SNAPSHOT_ROW_LIMIT).map((item,index)=>({id:item.id||String(index+1),title:text(item.label)||item.id||'Record',kind:text(item.type),
  lat:item.lat,lng:item.lng,place:text(item.basis),detail:[item.approximate?'approximate place':'',item.needsReview?'place needs review':''].filter(Boolean).join(' · ')||undefined}));
 return {source:'map-layer',provider:'Neural Map',coverage:text(layer.from.scope),capturedAt:text(layer.createdAt),total:layer.records,inPart:placements.length,
  rows,rowsOmitted:Math.max(0,placements.length-rows.length),unplaced:layer.unplaced,notChecked:layer.notChecked,relations:layer.relations.length};
}
