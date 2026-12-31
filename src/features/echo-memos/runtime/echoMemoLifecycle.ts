import {ECHO_DELETE_REASON,ECHO_MOVE_REASON,type EchoMemoLifecycle} from '../../../shared/echoMemoLifecycle';
import {withdrawAppMemory,restoreAppMemoryWithdrawal,cancelAppMemoryCapture} from '../../../platform/memory/adapter/appDataAdapter';
import {memoryContributionBlock} from '../../../platform/memory/adapter/memoryAdapterGate';

type Action='move'|'restore'|'delete';
type Deps={
 read:(id:string)=>Promise<EchoMemoLifecycle>;
 withdraw:(id:string,reason:string,hard:boolean)=>Promise<'withdrawn'|'pending'|'held'|'failed'|undefined>;
 restore:(id:string,pin:string)=>Promise<unknown>;
 cancelCapture:(id:string)=>Promise<unknown>;
 localOnly:()=>boolean;
};
export async function readEchoMemoState(id:string,signal?:AbortSignal):Promise<EchoMemoLifecycle>{
 const response=await fetch('/api/world-memory/echo-memo-lifecycle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:[id]}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15_000)]):AbortSignal.timeout(15_000)});
 if(!response.ok)throw Error('Memory could not confirm the memo. Try again.');
 const result=(await response.json())?.items?.[0] as EchoMemoLifecycle;
 if(result?.id!==id||!['live','trashed','absent','deleted','unavailable'].includes(result.state))throw Error('Memory returned an unconfirmed memo state.');
 return result;
}
const defaults:Deps={
 read:readEchoMemoState,withdraw:(id,reason,hard)=>withdrawAppMemory('files',id,reason,hard),
 restore:(id,pin)=>restoreAppMemoryWithdrawal('files',id,pin),
 cancelCapture:id=>cancelAppMemoryCapture('files',id),
 localOnly:()=>!!memoryContributionBlock('echo')||!!memoryContributionBlock('echo-memos')||!!memoryContributionBlock('files'),
};
/** Exact canonical authorization happens before editing the local compatibility
 * copy. Failed or pending operations leave that copy recoverable. The caller
 * still owns the local durable move and its rollback. */
export async function changeEchoMemo(id:string,expectedRevision:number,expectedBodyDigest:string,action:Action,deps:Deps=defaults):Promise<string>{
 const before=await deps.read(id);
 if(before.state==='unavailable')return 'Memory could not verify this memo or its current permissions. Its local copy is kept.';
 if(before.state==='absent'){
  if(action==='delete')return 'Memory has no authoritative removal receipt for this local-only memo. Its recovery copy remains in Trash.';
  // A never-retained memo may only move locally when the applicable contribution
  // is explicitly off. Do not manufacture a canonical source to undo a removal.
  if(!before.localOnly||!deps.localOnly())return 'This memo has no confirmed Memory record. Save it first, or review its local-only Memory setting.';
  await deps.cancelCapture(id);
  const recheck=await deps.read(id);
  if(recheck.state!=='absent'||!recheck.localOnly)return 'Memory changed while checking this memo. Try again.';
  return '';
 }
 if(before.state==='deleted')return action==='delete'?'':'Memory has already permanently deleted this edition.';
 if(before.revision!==expectedRevision||before.bodyDigest!==expectedBodyDigest)return 'The local and retained editions differ. Review the current Memory record before changing it.';
 const wanted=action==='move'?'trashed':action==='restore'?'live':'deleted';
 if(before.state===wanted)return '';
 if(!before.pin||action==='delete'&&before.state!=='trashed'||action==='restore'&&before.state!=='trashed'||action==='move'&&before.state!=='live')
  return 'This memo is no longer in the expected place. Refresh and try again.';
 if(action==='restore'){
  try{await deps.restore(id,before.pin);}catch{/* A reply may have been lost. Recheck exact state. */}
 }else{
  const hard=action==='delete',outcome=await deps.withdraw(id,(hard?ECHO_DELETE_REASON:ECHO_MOVE_REASON)+before.pin+'.'+expectedBodyDigest,hard);
  if(outcome!=='withdrawn'){
   if(outcome==='pending')return 'Memory has not acknowledged this move. Its recovery request is queued and the local copy is kept.';
   if(outcome==='held')return 'Memory refused this change. Its request is kept for recovery and the local copy remains.';
   return 'Memory could not keep this change. Retry when it is available.';
  }
 }
 const after=await deps.read(id);
 return after.state===wanted&&after.revision===expectedRevision&&after.bodyDigest===expectedBodyDigest?'':'Memory has not confirmed the requested state. The local copy is kept.';
}
