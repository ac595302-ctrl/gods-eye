import type {NodeScene} from '../../../components/nodeEngine/nodeScene';
import {isMapRecordScene} from '../../../components/nodeEngine/translators/recordShape';
import {dataNodeIndices} from '../../../components/nodeEngine/exportNodesCsv';

/** Export is an explicit local-operator action, not a cloud-model grant. Reuse
 * the canonical handoff resolver to recheck liveness, originals and inherited
 * grants immediately before download. Restricted export requires this explicit
 * action; prohibited export never passes. No cached grant authorizes a file. */
export async function verifyCsvExportAccess(scene:NodeScene,signal:AbortSignal,request:typeof fetch=fetch):Promise<()=>void>{
 const map=isMapRecordScene(scene),ids=new Set<string>(),pins=new Map<string,number>();
 const cap='Export up to 200 canonical records at a time. Narrow this data view; no records were omitted.';
 if(map&&scene.nodes.length>200)throw Error(cap);
 let until=Infinity;
 let batchVersion:string|undefined;
 const current=()=>{
  signal.throwIfAborted();
  if(!(Date.now()<until))throw Error('Source access expired. No CSV was written.');
 };
 for(const index of dataNodeIndices(scene)){
  const node=scene.cloud?scene.cloud.parts[scene.cloud.part[index]]:scene.nodes[index];
  if(map){
   const revision=scene.mapRecordRevisions?.[index];
   if(node.ref.kind!=='record'||!node.ref.id||revision===undefined||pins.has(node.ref.id))
    throw Error('Every map row needs one current Memory record and revision. Refresh or narrow the map. No CSV was written.');
   pins.set(node.ref.id,revision);
  }
  if(node.ref.kind==='record')ids.add(node.ref.id);
 }
 if(ids.size>200)throw Error(cap);
 const all=[...ids];
 for(let start=0;start<all.length;start+=60){
  current();const batch=all.slice(start,start+60);
  const response=await request('/api/world-memory/handoff',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-Graph-Check':'table-v1'},signal,
   body:JSON.stringify({version:1,origin:'neural-map',intent:'open',destination:'neural-map',records:batch.map(objectId=>({objectId,expectedRevision:pins.get(objectId)}))})});
  const result=await response.json();signal.throwIfAborted();
  if(!response.ok)throw Error('A record changed, was withdrawn or could not be checked. Refresh the map. No CSV was written.');
  // Checks are bounded to 60 rows per request. Never combine a prior
  // grant with a later edition after a silent write or a server restart.
  if(typeof result?.batchVersion!=='string'||!/^[a-f0-9]{64}$/.test(result.batchVersion)||
    (batchVersion!==undefined && result.batchVersion!==batchVersion))
    throw Error('The library changed while checking the table. Try again. No CSV was written.');
  batchVersion=result.batchVersion;
  const policy=result.policyFloor,allowed=new Set<string>();
  if(Array.isArray(result.items))for(const item of result.items){
   if(!item||!batch.includes(item.objectId)||allowed.has(item.objectId)||(map&&item.revision!==pins.get(item.objectId)))
    throw Error('The displayed records changed. Refresh the map. No CSV was written.');
   allowed.add(item.objectId);
  }
  if(policy?.expiresAt!==undefined)until=Math.min(until,Date.parse(policy.expiresAt));
  if(!policy||!['allowed','restricted'].includes(policy.exportPolicy)||!['public','internal','sensitive'].includes(policy.sensitivity)||batch.some(id=>!allowed.has(id)))throw Error('Source policy does not allow this CSV export, or a record is no longer available. No file was written.');
  current();
 }
 return current;
}
