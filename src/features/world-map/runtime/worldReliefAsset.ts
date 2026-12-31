import {WORLD_RELIEF_URL,WORLD_RELIEF_DATA_URL_LIMIT} from '../contracts/basemap';
let pending:Promise<string|null>|undefined;
/** One bounded packaged asset read in the parent. The opaque scene stays
 * networkless and receives only a host-owned JPEG, never an arbitrary URL. */
export function loadWorldReliefDataUrl(){
  return pending??=fetch(WORLD_RELIEF_URL,{credentials:'same-origin'}).then(async response=>{
    if(!response.ok)throw Error('Packaged relief unavailable');
    const blob=await response.blob();
    if(blob.type!=='image/jpeg'||blob.size>260_000)throw Error('Packaged relief format/budget changed');
    return await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>{const value=String(reader.result);if(value.length>WORLD_RELIEF_DATA_URL_LIMIT||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value))reject(Error('Invalid relief transport'));else resolve(value);};reader.onerror=()=>reject(Error('Relief could not be decoded'));reader.readAsDataURL(blob);
    });
  }).catch(()=>null);
}
