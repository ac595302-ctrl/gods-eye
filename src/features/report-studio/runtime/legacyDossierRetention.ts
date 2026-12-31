import type {DossierData} from '../../../types/intel';
import {legacyDossierArchivePacket,legacyDossierArchiveBodySchema,LEGACY_DOSSIER_ARCHIVE_MAX_BYTES,
 legacyDossierReceiptSchema,type LegacyDossierRequest,type LegacyDossierReceipt} from '../../../shared/legacyDossierArchive';
import {serializeWorldMemoryCapture} from '../../unified-memory/runtime/worldMemoryStructuredCapture';
import {createWorldMemoryIngressEnvelope} from '../../unified-memory/runtime/worldMemoryIngressIdentity';
import {noJson} from '../../../shared/noJson';

const sha=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),byte=>byte.toString(16).padStart(2,'0')).join('');
type Owner={id:string;updatedAt:number};
type Write=(request:LegacyDossierRequest,signal?:AbortSignal)=>Promise<unknown>;
export async function prepareLegacyDossierArchive(owner:Owner,data:DossierData):Promise<LegacyDossierRequest>{
 if(!owner.id||owner.id.length>300||!Number.isSafeInteger(owner.updatedAt)||owner.updatedAt<0)throw Error('The saved dossier has no stable edition.');
 const body=JSON.stringify(legacyDossierArchiveBodySchema.parse(JSON.parse(serializeWorldMemoryCapture({
  profile:data.profile,timeline:data.timeline,network:data.network,
 }))));
 if(new TextEncoder().encode(body).byteLength>LEGACY_DOSSIER_ARCHIVE_MAX_BYTES)throw Error('This legacy archive exceeds 1 MiB. Its original report is unchanged.');
 const [sessionDigest,digest]=await Promise.all([sha(owner.id),sha(body)]);
 return {packet:legacyDossierArchivePacket(sessionDigest,owner.updatedAt,digest),archive:{body,sha256:digest}};
}
const saveArchive:Write=async(request,signal)=>{
 const deadline=AbortSignal.timeout(20_000);
 const response=await fetch('/api/world-memory/legacy-dossier/archive',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify(request),signal:signal?AbortSignal.any([signal,deadline]):deadline});
 const result=await response.json().catch(noJson);
 if(!response.ok)throw Error(typeof result?.error==='string'?result.error.slice(0,300):'The private archive was not confirmed.');
 return result;
};
export async function retainPreparedLegacyDossier(request:LegacyDossierRequest,signal?:AbortSignal,write:Write=saveArchive):Promise<LegacyDossierReceipt>{
 signal?.throwIfAborted();
 const response=legacyDossierReceiptSchema.safeParse(await write(request,signal));
 signal?.throwIfAborted();
 if(!response.success)throw Error('Unified Memory did not confirm the exact private archive edition.');
 const confirmed=response.data,{packet,archive}=request;
 // The neutral source's retention deadline and lifecycle generation are host-owned.
 const expected=createWorldMemoryIngressEnvelope({...packet,policy:{...packet.policy,expiresAt:confirmed.expiresAt}},{generation:confirmed.generation}).delivery!;
 if(confirmed.sourceId!==packet.id||confirmed.revision!==packet.metadata.sourceRevisionNumber||confirmed.digest!==archive.sha256||
  confirmed.contentRevision!==expected.contentRevision||confirmed.policyRevision!==expected.policyRevision||
  confirmed.deliveryKey!==expected.deliveryKey||Date.parse(confirmed.expiresAt)<=Date.now()||
  Date.parse(confirmed.expiresAt)>Date.now()+365*86_400_000+1000)
  throw Error('Unified Memory did not confirm the exact private archive edition.');
 return confirmed;
}

export async function retainLegacyDossier(owner:Owner,data:DossierData,signal?:AbortSignal,write?:Write){
 return retainPreparedLegacyDossier(await prepareLegacyDossierArchive(owner,data),signal,write);
}
