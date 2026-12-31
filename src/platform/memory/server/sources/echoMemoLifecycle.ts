import {createHash} from 'node:crypto';
import type Database from 'better-sqlite3';
import type {WorldMemorySource} from '../../../../types/worldMemory';
import {ECHO_DELETE_REASON,ECHO_MEMO_PREFIX,ECHO_MOVE_REASON,echoMemoId,echoMemoSourceId,type EchoMemoLifecycle} from '../../../../shared/echoMemoLifecycle';
import {appDataRestoreRefusal,restoreWithdrawnAppData} from './appDataRestore';
import type {AppDataTrashOwner} from './appDataTrash';

type Db={prepare(sql:string):Pick<Database.Statement,'all'|'get'|'run'>};
type LifecycleRow={state:string;generation:number;source_revision_number:number|null;deleted_reason:string|null};
const unavailable=(id:string):EchoMemoLifecycle=>({id,state:'unavailable',revision:null,pin:null});
const refusal=()=>Object.assign(Error('The memo changed or is unavailable. Check its current state in Trash before trying again.'),{statusCode:409});
const lifecycle=(db:Db,sourceId:string)=>db.prepare('SELECT state,generation,source_revision_number,deleted_reason FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(sourceId) as LifecycleRow|undefined;
function own(source:WorldMemorySource,id:string):boolean{
 return source.id===echoMemoSourceId(id)&&source.sourceApp==='files'&&source.sourceKind==='app_data'&&
   source.metadata.appDataId===id&&source.metadata.recordType==='memo';
}
export function readEchoMemoLifecycle(db:Db,owner:AppDataTrashOwner,id:string):EchoMemoLifecycle{
 if(!echoMemoId(id))return unavailable(id);
 const key=echoMemoSourceId(id),source=owner.getWorldMemorySourceById(key),row=lifecycle(db,key);
 if(!source){
  const reason=row?.deleted_reason||'',bodyDigest=reason.startsWith(ECHO_DELETE_REASON)?reason.split('.')[1]:undefined;
  return row?.state==='deleted'?{id,state:'deleted',revision:row.source_revision_number,pin:null,bodyDigest}:{id,state:'absent',revision:null,pin:null};
 }
 // No inferred ownership of a legacy generic file or another feature's appData ID.
 if(!own(source,id)||appDataRestoreRefusal(owner,source))return unavailable(id);
 const delivery=source.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
 const revision=delivery?.sourceRevisionNumber;
 if(typeof revision!=='number'||!Number.isSafeInteger(revision)||!row||!Number.isSafeInteger(row.generation))return unavailable(id);
 const payload=db.prepare('SELECT sha256 FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(source.id,'saved-file-'+source.contentHash) as {sha256:string}|undefined;
 if(!payload||!/^[a-f0-9]{64}$/.test(payload.sha256))return unavailable(id);
 const bodyDigest=payload.sha256;
 const pin=createHash('sha256').update(JSON.stringify([
   source.id,source.contentHash,bodyDigest,delivery?.policyRevision,revision,row.generation,source.deletedAt??null,source.deletedReason??null,
 ])).digest('hex');
 return {id,state:source.deletedAt?'trashed':'live',revision,pin,bodyDigest};
}
/** Guarded withdrawal intents use the existing durable queue. The reason is
 * also their idempotency witness, so a delayed retry cannot delete a restore or newer edition. */
export function withdrawEchoMemo(db:Db,owner:AppDataTrashOwner,sourceId:string,reason:string,hard:boolean):boolean{
 const id=sourceId.startsWith(ECHO_MEMO_PREFIX)?sourceId.slice(ECHO_MEMO_PREFIX.length):'';
 if(!echoMemoId(id))throw refusal();
 const prefix=hard?ECHO_DELETE_REASON:ECHO_MOVE_REASON;
 if(!reason.startsWith(prefix)||!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(reason.slice(prefix.length)))throw refusal();
 const state=readEchoMemoLifecycle(db,owner,id);
 const source=owner.getWorldMemorySourceById(sourceId);
 if(hard&&state.state==='deleted'&&lifecycle(db,sourceId)?.deleted_reason===reason)return true;
 if(!hard&&state.state==='trashed'&&source?.deletedReason===reason)return true;
 if(state.state!==(hard?'trashed':'live')||reason!==prefix+state.pin+'.'+state.bodyDigest)throw refusal();
 // The existing owner performs the source, hard-delete and lifecycle effects.
 // Do not touch workspace_originals: the audio is an independent attachment.
 return owner.deleteWorldMemorySource(sourceId,{reason,hard});
}
export function restoreEchoMemo(db:Db,owner:AppDataTrashOwner,sourceId:string,pin:string){
 const id=sourceId.startsWith(ECHO_MEMO_PREFIX)?sourceId.slice(ECHO_MEMO_PREFIX.length):'';
 const state=readEchoMemoLifecycle(db,owner,id);
 if(state.state!=='trashed'||pin!==state.pin)throw refusal();
 return restoreWithdrawnAppData(owner,sourceId);
}
