import { stableHash } from '../../../utils/stableHash';
import type {WorldMemoryIngestRequest} from '../../../types/worldMemory';

/** A public geo layer snapshot (fires, natural events, earthquakes) retained in
 * Unified Memory. Every record is kept with all of its provider fields; a large
 * snapshot is split into size-bounded parts instead of keeping a first-N sample.
 * The request limit of each layer bounds acquisition and is stated as coverage. */
export const GEO_LAYER_PART_BYTES=180_000;

export interface GeoLayerSnapshot{
  id:string;
  title:string;
  datasetId:string;
  sensitivity?:'public'|'internal';
  records:Record<string,unknown>[];
  tags:string[];
  labels:string[];
  /** Real named entities only (places, events); never synthetic row labels. */
  entities?:string[];
  metadata:Record<string,unknown>;
}

const bytes=(value:string)=>new TextEncoder().encode(value).byteLength;

export function geoLayerMemoryPackets(snapshot:GeoLayerSnapshot):WorldMemoryIngestRequest[]{
  if(!snapshot.records.length)return [];
  const parts:Record<string,unknown>[][]=[];let current:Record<string,unknown>[]=[],size=0;
  for(const record of snapshot.records){
    const length=bytes(JSON.stringify(record))+1;
    if(current.length&&size+length>GEO_LAYER_PART_BYTES){parts.push(current);current=[];size=0;}
    current.push(record);size+=length;
  }
  parts.push(current);
  let offset=0;
  return parts.map((records,index)=>{
    const first=offset;offset+=records.length;
    const part=parts.length>1?{partIndex:index+1,partCount:parts.length,recordRange:[first,offset-1]}:{};
    return {
      id:parts.length>1?snapshot.id+'_part'+(index+1)+'of'+parts.length:snapshot.id,
      title:parts.length>1?snapshot.title+' · part '+(index+1)+' of '+parts.length:snapshot.title,
      sourceApp:'world-map',
      sourceKind:'geo_location',
      scopeKey:'world-map-live-layers',
      datasetId:snapshot.datasetId,
      sensitivity:snapshot.sensitivity || 'public',
      text:[snapshot.title,'Records in this snapshot: '+snapshot.records.length+(parts.length>1?' (this part: '+records.length+')':''),
        'Layer metadata: '+JSON.stringify(snapshot.metadata),'Records: '+JSON.stringify(records)].join('\n'),
      tags:snapshot.tags,
      labels:snapshot.labels,
      entities:(snapshot.entities||[]).slice(0,120),
      metadata:{...snapshot.metadata,recordCount:snapshot.records.length,partRecordCount:records.length,...part,projection:'world-map-and-neural-map'},
    };
  });
}

/** Layers refresh every few minutes. Retaining every refresh would grow without
 * bound; retaining nothing loses evidence. Each record (by provider ID, or by
 * content when it has none) is sent when first seen and again only when its
 * content changes, so storage follows real changes. A compact per-layer
 * retained-set (full ID and content digests) survives reloads so a restart does
 * not re-send the same records as a new source. Bounded per layer; the oldest
 * digests fall out first. Storage failure only costs a possible re-send. */
export const GEO_RETAINED_LIMIT=5_000;
export const GEO_RETAINED_KEY='gods-eye:world-map:geo-retained:v1';
type RetainedStorage=Pick<Storage,'getItem'|'setItem'>;
const seenByLayer=new Map<string,Map<string,string>>();
let loadedFrom:RetainedStorage|null=null;
function load(storage:RetainedStorage|null){
  if(!storage||loadedFrom===storage)return;
  loadedFrom=storage;
  try{
    const saved=JSON.parse(storage.getItem(GEO_RETAINED_KEY)||'{}') as Record<string,[string,string][]>;
    for(const [layer,entries] of Object.entries(saved))if(Array.isArray(entries))seenByLayer.set(layer,new Map(entries.filter(entry=>Array.isArray(entry)&&entry.length===2)));
  }catch{/* unreadable set: records may be sent once more */}
}
function save(storage:RetainedStorage|null){
  if(!storage)return;
  try{storage.setItem(GEO_RETAINED_KEY,JSON.stringify(Object.fromEntries([...seenByLayer].map(([layer,seen])=>[layer,[...seen]]))));}catch{/* quota: records may be sent once more */}
}
const defaultStorage=():RetainedStorage|null=>{try{return typeof localStorage==='undefined'?null:localStorage;}catch{return null;}};
type GeoSignature=[key:string,digest:string];
function signature(record:Record<string,unknown>,idOf:(record:Record<string,unknown>)=>string,hash:(value:unknown)=>string):GeoSignature{
  const digest=hash(record);
  return [hash('id:'+(idOf(record)||'content:'+digest)),digest];
}

export function changedGeoRecords(layer:string,records:Record<string,unknown>[],idOf:(record:Record<string,unknown>)=>string,hash:(value:unknown)=>string,storage:RetainedStorage|null=defaultStorage()){
  load(storage);
  const seen=seenByLayer.get(layer);
  return records.filter(record=>{
    const [key,digest]=signature(record,idOf,hash);
    return seen?.get(key)!==digest;
  });
}

/** Only a durable queue acknowledgement may suppress a later capture. Merely
 * seeing a provider record is not retention: disk/import/transport staging can
 * fail, and that record must remain eligible after both refresh and restart. */
export function acknowledgeGeoRecords(layer:string,records:Record<string,unknown>[],idOf:(record:Record<string,unknown>)=>string,hash:(value:unknown)=>string,storage:RetainedStorage|null=defaultStorage()){
  acknowledgeSignatures(layer,records.map(record=>signature(record,idOf,hash)),storage);
}
function acknowledgeSignatures(layer:string,receipts:GeoSignature[],storage:RetainedStorage|null){
  load(storage);
  const seen=seenByLayer.get(layer)||new Map<string,string>();seenByLayer.set(layer,seen);
  for(const [key,digest] of receipts){
    seen.delete(key);seen.set(key,digest);
    if(seen.size>GEO_RETAINED_LIMIT)seen.delete(seen.keys().next().value!);
  }
  if(receipts.length)save(storage);
}

export type GeoCapture=(packet:WorldMemoryIngestRequest)=>Promise<{status:string}|undefined>|undefined;

/** Stage complete bounded parts sequentially, committing dedupe markers only
 * for the parts the shared encrypted journal actually accepted. No new queue
 * or source authority: pending writes/recovery remain owned by Unified Memory. */
export async function stageGeoLayerChanges(layer:string,snapshot:Omit<GeoLayerSnapshot,'id'>,idOf:(record:Record<string,unknown>)=>string,hash:(value:unknown)=>string,capture:GeoCapture,storage:RetainedStorage|null=defaultStorage()){
  const changed=changedGeoRecords(layer,snapshot.records,idOf,hash,storage);
  if(!changed.length)return {staged:0,rejected:0};
  // Match the serialized payload, not a provider object mutated while an
  // asynchronous capture is pending. Keep digests rather than duplicate bodies.
  const receipts=changed.map(record=>signature(record,idOf,hash));
  const packets=geoLayerMemoryPackets({...snapshot,records:changed,
    id:`wm_world_map_${layer}_${hash(changed.map(record=>idOf(record)+':'+hash(record)).join('|')).slice(0,24)}`,
    metadata:{...snapshot.metadata,snapshotRecordCount:snapshot.records.length,changedRecordCount:changed.length,basis:'new_or_changed_since_last_retained'}});
  let offset=0,staged=0,rejected=0;
  for(const packet of packets){
    const count=Number(packet.metadata?.partRecordCount||0),partReceipts=receipts.slice(offset,offset+count);offset+=count;
    // Let thrown failures reach the caller; neither this part nor the remaining
    // parts have been marked retained, so all can be retried on the next refresh.
    const result=await capture(packet);
    if(result?.status==='stored-pending'){
      acknowledgeSignatures(layer,partReceipts,storage);staged+=count;
    }else rejected+=count;
  }
  return {staged,rejected};
}
export function resetGeoLayerRetention(){seenByLayer.clear();loadedFrom=null;}

/** One journal boundary for every map observation. Keep the durable bridge out
 * of the map's initial load and propagate failures to the requesting owner. */
export async function retainGeoSnapshot(layer: string, snapshot: Omit<GeoLayerSnapshot, 'id'>,
  idOf: (row: Record<string,unknown>) => string = row => String(row.id)) {
  const { queueWorldMemoryIngest } = await import('../../unified-memory/runtime/worldMemoryIngestBridge');
  const { rejected } = await stageGeoLayerChanges(layer, snapshot, idOf, stableHash, queueWorldMemoryIngest);
  if (rejected) throw Error('Memory journal did not accept ' + rejected + ' records.');
}

export function queueGeoLayerWorldMemory(layer: string, snapshot: Omit<GeoLayerSnapshot, 'id' | 'records'> & {
  records: any[]; idOf: (record: any) => string;
}) {
  void retainGeoSnapshot(layer, snapshot, snapshot.idOf).catch(() =>
    console.warn('World Map could not stage these records. Retrying on the next read.', layer));
}
