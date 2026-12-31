import type {WorldMemorySource} from '../../../../types/worldMemory';
import {sourcePolicyExpiry} from '../../adapter/sourcePolicy';

/** Owners whose withdrawal is not the operator's own removal of saved app data.
 * Their records come back only through that owner (Analytics, News review,
 * connector grants, parent restore), never through this generic action. */
const OWNER_WITHDRAWALS=[/^parent_withdrawn$/,/^canonical_news/,/^agent_memory_/,/^connector/,/^analytics_/,/^retention/,/^policy/,/^source_hard_deleted$/];
/** True when another owner or a policy withdrew the record (it is not in the operator's Trash). */
export const isOwnerWithdrawal=(reason:string)=>OWNER_WITHDRAWALS.some(pattern=>pattern.test(reason));

export type AppDataRestoreRefusal='not_found'|'not_app_data'|'owner_withdrawal'|'quarantined'|'expired'|'parent_unavailable';
export type AppDataRestoreResult=
 |{status:'restored'|'already_live';sourceId:string}
 |{status:'refused';sourceId:string;reason:AppDataRestoreRefusal;message:string};

export interface AppDataRestoreOwner{
 getWorldMemorySourceById(sourceId:string):WorldMemorySource|null;
 parentRecordPolicies(objectIds:string[]):Array<{objectId:string;live:boolean;sources?:unknown[]}>;
 restoreWorldMemorySource(sourceId:string):WorldMemorySource|null;
}

const refuse=(sourceId:string,reason:AppDataRestoreRefusal,message:string):AppDataRestoreResult=>({status:'refused',sourceId,reason,message});

/** Why a withdrawn saved record cannot be restored here, or null when it can. The
 * same rules decide the Restore action and which records are listed as restorable. */
export function appDataRestoreRefusal(owner:AppDataRestoreOwner,source:WorldMemorySource,now=Date.now()):{reason:AppDataRestoreRefusal;message:string}|null{
 if(source.sourceKind!=='app_data')return {reason:'not_app_data',message:'This record belongs to another owner. Restore it from that feature.'};
 const reason=String(source.deletedReason||'');
 if(isOwnerWithdrawal(reason))return {reason:'owner_withdrawal',message:'This record was removed by its owner or a policy, not by a saved-data withdrawal. It cannot be restored here.'};
 if(source.quarantineStatus&&source.quarantineStatus!=='clear')return {reason:'quarantined',message:'This record is quarantined and stays withdrawn until it is reviewed.'};
 const policy=source.metadata.policyEnvelope as Parameters<typeof sourcePolicyExpiry>[0];
 const expiry=sourcePolicyExpiry(policy);
 if(expiry&&Date.parse(expiry)<=now)return {reason:'expired',message:'This record reached the end of its retention period and cannot be restored.'};
 // A parent with no live source receipt is as unavailable as a withdrawn one (same rule as capture lineage).
 const parents=Array.isArray(source.metadata.parentRecordIds)?source.metadata.parentRecordIds.filter((id):id is string=>typeof id==='string'):[];
 if(parents.length&&owner.parentRecordPolicies(parents).some(parent=>!parent.live||!parent.sources?.length))return {reason:'parent_unavailable',message:'A record this one was derived from is withdrawn or unavailable. Restore that record first.'};
 return null;
}

/** Restores saved app data the operator withdrew. It never revives a record whose
 * retention ended, whose parent is gone, that is quarantined, or that another
 * owner withdrew; the record returns under its original ID, revision and policy. */
export function restoreWithdrawnAppData(owner:AppDataRestoreOwner,sourceId:string,now=Date.now()):AppDataRestoreResult{
 const source=owner.getWorldMemorySourceById(sourceId);
 // A hard delete removes the row; there is nothing left to restore.
 if(!source)return refuse(sourceId,'not_found','This saved record no longer exists in Unified Memory.');
 if(source.sourceKind!=='app_data')return refuse(sourceId,'not_app_data','This record belongs to another owner. Restore it from that feature.');
 if(!source.deletedAt)return {status:'already_live',sourceId};
 const refusal=appDataRestoreRefusal(owner,source,now);
 if(refusal)return refuse(sourceId,refusal.reason,refusal.message);
 return owner.restoreWorldMemorySource(sourceId)?{status:'restored',sourceId}:refuse(sourceId,'not_found','This saved record no longer exists in Unified Memory.');
}

export interface RestorableRecord{sourceId:string;title:string;sourceApp:string;deletedAt:string;deletedReason:string}
