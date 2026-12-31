import type Database from 'better-sqlite3';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {serverReceiveRefusal} from './adapter/memoryAdapterRoutes';
import {selectedSourceOffer} from '../../../features/unified-memory/runtime/sourceExport';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import {isLegacyDossierSource,isLegacyDossierNamespace} from '../../../shared/legacyDossierArchive';
import type {WorldMemoryReadService} from './worldMemoryReadService';

const request=z.object({
 host:z.enum(['files','neural-map']),objectRevision:z.number().int().nonnegative(),
 sourceId:z.string().min(1).max(256),contentHash:z.string().max(64),sourceUpdatedAt:z.string().max(64),
 generation:z.number().int().nonnegative().nullable(),policyRevision:z.string().max(64),
 approvedAt:z.string().max(64),expiresAt:z.string().max(64).nullable(),
 payload:z.object({namespace:z.string().regex(/^[-a-z0-9]{1,80}$/),sha256:z.string().regex(/^[a-f0-9]{64}$/),
    byteSize:z.number().int().min(1).max(1024*1024)}).strict().nullable(),
}).strict();
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
function requireAccess(v:unknown,statusCode=409):asserts v{
 if(!v)throw Object.assign(Error('The selected source changed or cannot be exported. Refresh the record.'),{statusCode});
}

// The display endpoint is also used to reopen saved work. Downloads have their
// own owner check, selected-source projection and release audit.
export async function exportSelectedSource(store:IntelRuntimeStore,reads:Pick<WorldMemoryReadService,'record'>,
 id:string,body:unknown,signal:AbortSignal){
 const parsed=request.safeParse(body);
 requireAccess(parsed.success&&id.length>0&&id.length<=256,400);
 const {payload,...pin}=parsed.data;
 requireAccess(!isLegacyDossierSource({id:pin.sourceId})&&!isLegacyDossierNamespace(payload?.namespace),403);
 const db=(store as unknown as {db:Database.Database}).db;
 const authorize=()=>{
  signal.throwIfAborted();
  requireAccess(!serverReceiveRefusal(pin.host),403);
  const row=db.prepare(`SELECT l.source_id AS lifecycleOwner,l.state,l.generation,l.content_revision,l.policy_revision,
    p.namespace,p.sha256,p.byte_size AS byteSize
    FROM intel_world_memory_objects o
    JOIN intel_world_memory_object_sources m ON m.object_id=o.id
    JOIN intel_world_memory_sources s ON s.id=m.source_id
    LEFT JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
    LEFT JOIN intel_world_memory_payloads p ON p.source_id=s.id AND p.namespace=?
    WHERE o.id=? AND s.id=? AND o.deleted_at IS NULL AND s.deleted_at IS NULL
      AND o.quarantine_status='clear' AND s.quarantine_status='clear'
      AND length(CAST(s.metadata_json AS BLOB))<=131072 AND length(CAST(o.metadata_json AS BLOB))<=131072
      AND length(CAST(s.title AS BLOB))<=4096 LIMIT 1`).get(payload?.namespace??null,id,pin.sourceId) as
      {lifecycleOwner:string|null;state:string|null;generation:number|null;content_revision:string|null;policy_revision:string|null;namespace:string;sha256:string;byteSize:number}|undefined;
  requireAccess(row);
  const object=store.getWorldMemoryObjectIdentity(id),source=store.getWorldMemorySourceById(pin.sourceId);
  requireAccess(object?.id===id&&source?.id===pin.sourceId&&!isLegacyDossierSource(source));
  const offer=selectedSourceOffer(object,source,pin.host,[row]);
  requireAccess(offer,403);
  requireAccess(isDeepStrictEqual(pin,offer.pin));
  // Pre-lifecycle sources with a live owner policy can provide a receipt only.
  requireAccess(pin.generation===null?row.lifecycleOwner===null&&!payload:
   row.state==='live'&&row.generation===pin.generation&&row.content_revision===pin.contentHash&&row.policy_revision===pin.policyRevision);
  if(payload)requireAccess(offer.payload&&payload.namespace===row.namespace&&payload.sha256===row.sha256&&payload.byteSize===row.byteSize);
  return {schema:'gods-eye.source-receipt/v1',recordId:id,recordRevision:object.revision,
   sourceId:source.id,sourceApp:source.sourceApp,sourceKind:source.sourceKind,title:source.title,
   contentHash:source.contentHash,updatedAt:source.updatedAt};
 };
 const before=store.withWorldMemoryReadSnapshot(authorize);
 // Keep catalog admission and body decryption on the ordinary read worker.
 const record=await reads.record({id,sourceId:pin.sourceId,payloadNamespace:payload?.namespace},signal);
 signal.throwIfAborted();
 requireAccess(record?.object.id===id&&record.object.revision===pin.objectRevision&&record.selectedSource===pin.sourceId);
 const selected=selectedSourceOffer(record.object,record.selectedSourceRecord,pin.host,[]);
 requireAccess(selected&&isDeepStrictEqual(pin,selected.pin));
 let text=JSON.stringify(before);
 if(payload){
  const value=record.sourceData as {schema?:unknown;content?:{data?:{largePayload?:unknown}}}|null;
  requireAccess(record.sourceDataAvailable&&value!=null&&value.schema!=='gods-eye.memory-payload-parts/v1'&&
    value.content?.data?.largePayload===undefined,422);
  text=JSON.stringify(value);
  requireAccess(Buffer.byteLength(text)===payload.byteSize&&sha(text)===payload.sha256);
 }
 const receipt=sha(JSON.stringify({id,pin,payload,digest:sha(text)}));
 db.transaction(()=>{
  requireAccess(isDeepStrictEqual(before,authorize()));
  db.prepare(`INSERT INTO intel_world_memory_mutation_audit
   (id,request_id,producer_id,action,target_type,target_id,before_revision,after_revision,payload_hash,created_at)
   VALUES(?,?,?,?, 'source',?,NULL,NULL,?,?)`).run(randomUUID(),randomUUID(),pin.host,
    payload?'source_payload_release':'source_receipt_release',pin.sourceId,receipt,new Date().toISOString());
 }).immediate();
 return {text,filename:payload?'source-data.json':'source-receipt.json'};
}
