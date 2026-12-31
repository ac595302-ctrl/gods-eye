import {listRetainedAppRecords,receiveAppRecord} from '../../../platform/memory/adapter/appDataReceiver';
import {decodeMapLayerEdits,MAP_LAYER_EDITS_FEATURE,type MapLayerEdits} from '../../../shared/mapLayerEdits';
export {decodeMapLayerEdits};

/** The operator's layer edit sets read back from Unified Memory (bounded: 20 records), each validated. Loaded on first
 * use by mapLayerEditsStore.ts so World Map's first view does not carry the schemas. */
export async function readAllLayerEdits():Promise<MapLayerEdits[]>{
 const sets:MapLayerEdits[]=[];
 for(const ref of await listRetainedAppRecords(MAP_LAYER_EDITS_FEATURE,{limit:20})){const received=await receiveAppRecord(ref,decodeMapLayerEdits);if(received.status==='received')sets.push(received.value);}
 return sets;
}
