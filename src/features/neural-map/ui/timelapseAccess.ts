import {noJson} from '../../../shared/noJson';
import type {TimelapseSource} from '../../../components/nodeEngine/timelapse/provenance';

/** A timelapse of source-backed work is a new copy of it, so its records are read again under current policy before a
 * file leaves the app, and before one is kept in the original-file store, which cannot carry a record's grants. The same
 * canonical handoff resolver the data export uses decides; no earlier answer is reused. */
export async function checkTimelapseSources(ids:readonly string[],purpose:'export'|'save',signal:AbortSignal,request:typeof fetch=fetch):Promise<TimelapseSource[]>{
 const records=[...new Set(ids.filter(Boolean))];
 if(!records.length)return [];
 if(records.length>200)throw Error('A timelapse covers up to 200 canonical records. Narrow this construct; none were left out.');
 signal.throwIfAborted();
 const read=await request('/api/world-memory/objects/by-ids?ids='+records.map(encodeURIComponent).join(','),{credentials:'same-origin',cache:'no-store',signal});
 const value=await read.json().catch(noJson);
 if(!read.ok)throw Error(value.error||'Source records could not be read. No file was written.');
 const revisions=new Map<string,number>();
 for(const object of Array.isArray(value.objects)?value.objects:[]){
  if(typeof object?.id!=='string'||object.deletedAt||(object.quarantineStatus&&object.quarantineStatus!=='clear')||object.reviewStatus==='rejected'||object.sourceCount===0)continue;
  revisions.set(object.id,Number(object.revision));
 }
 const missing=records.filter(id=>!revisions.has(id)).length;
 if(missing)throw Error(`${missing===1?'One source record is':`${missing} source records are`} no longer available. No file was written.`);
 const refused=purpose==='export'?'Source policy does not allow exporting this construct. No file was written.'
  :'Some source records are restricted in ways the file store cannot keep, so the video was not saved to Memory. It can still be downloaded if export is allowed.';
 for(let start=0;start<records.length;start+=60){
  signal.throwIfAborted();const batch=records.slice(start,start+60);
  const response=await request('/api/world-memory/handoff',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},signal,
   body:JSON.stringify({version:1,origin:'neural-map',intent:'open',destination:'neural-map',records:batch.map(objectId=>({objectId}))})});
  const result=await response.json().catch(noJson);signal.throwIfAborted();
  if(!response.ok)throw Error(result.error||'Source access could not be verified. No file was written.');
  const policy=result.policyFloor,allowed=new Set(Array.isArray(result.items)?result.items.map((item:{objectId?:string})=>item.objectId):[]);
  if(!policy||batch.some(id=>!allowed.has(id)))throw Error(refused);
  const permitted=purpose==='export'
   ?['allowed','restricted'].includes(policy.exportPolicy)&&policy.sensitivity!=='restricted'
   :policy.exportPolicy!=='prohibited'&&['public','internal'].includes(policy.sensitivity);
  if(!permitted)throw Error(refused);
 }
 return records.map(recordId=>({recordId,revision:revisions.get(recordId)!}));
}
