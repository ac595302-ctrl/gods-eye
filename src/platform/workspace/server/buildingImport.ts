import {readBuildingFootprints} from '../../../shared/buildingFootprints';
import {buildingImportPolicy} from './buildingImportPolicy';

/** Existing original worker only. No upload to a provider, derived geometry
 * cache, second ingest or writable permission on a pre-existing original. */
export function checkBuildingImport(view:unknown,bytes:Uint8Array,name:string,bound:boolean){
  if(bound||view===undefined||!name.toLowerCase().endsWith('.geojson'))throw Error('Choose an unbound .geojson file.');
  buildingImportPolicy(view);
  readBuildingFootprints(bytes);
}
