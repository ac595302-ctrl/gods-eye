import {EncryptedDeliveryJournal,MEMORY_JOURNAL_LIMITS,type JournalEntry} from './worldMemoryDeliveryJournal';

/** An operator removal that has not reached canonical Memory yet. Durable intent, not data. */
export type WithdrawalIntent={id:string;reason:string;hard:boolean;requestedAt:string};
/** withdrawn: Memory confirmed it. pending: Memory was unreachable; kept and retried. held: Memory refused it (a 4xx
 * other than 404/408/429), so it is kept for the operator's Recover action instead of being retried forever. failed: it
 * could not reach Memory and could not be kept on this device. */
export type WithdrawalOutcome='withdrawn'|'pending'|'held'|'failed';
type WithdrawalJournal=Pick<EncryptedDeliveryJournal<WithdrawalIntent>,'stage'|'complete'|'cancel'|'status'|'recover'|'requireRecovery'>;
type Send=(sourceId:string,options:{reason:string;hard:boolean})=>Promise<unknown>;

export const createWithdrawalJournal=()=>new EncryptedDeliveryJournal<WithdrawalIntent>('gods-eye-memory-withdrawal-v1',MEMORY_JOURNAL_LIMITS,
  (id,intent)=>intent.id===id&&typeof intent.reason==='string'&&typeof intent.hard==='boolean');

/** F-020: a failed DELETE used to resolve after a console warning, leaving the canonical
 * record live while the local copy was gone. The intent is now journaled before the
 * request and completed only when Memory confirms the removal (or has no such source).
 * Pending removals join the one Memory sync notice and its Recover action, and are
 * retried after any later successful removal. A newer capture of the same source
 * supersedes its pending removal. */
export class WorldMemoryWithdrawalDelivery {
  private error:string|null=null;
  private retrying?:Promise<number>;
  constructor(private readonly journal:WithdrawalJournal,private readonly send:Send){}

  async withdraw(sourceId:string,reason:string,hard:boolean):Promise<WithdrawalOutcome>{
    const intent:WithdrawalIntent={id:sourceId,reason:reason.slice(0,240),hard,requestedAt:new Date().toISOString()},token=crypto.randomUUID();
    let durable=true;
    try{await this.journal.stage(intent,token);}catch{durable=false;}
    const outcome=await this.attempt(intent,durable?token:null);
    if((outcome==='pending'||outcome==='held')&&!durable){this.error='A removal could not reach Memory and could not be kept on this device. Remove the item again when Memory is available.';return 'failed';}
    if(outcome==='withdrawn')void this.retryPending();
    return outcome;
  }

  /** A newer capture of this source wins over its unsent removal. */
  supersede(sourceId:string){return this.journal.cancel(sourceId).catch(()=>false);}

  /** Waiting removals are retried automatically; held ones (refused, or unreadable on this device) wait for Recover.
   * Each held row carries its failure code, which is what the journal counts. */
  async status(){
    try{const current=await this.journal.status();const held=Object.values(current.failureCounts).reduce((sum,count)=>sum+count,0),waiting=Math.max(0,current.items-held);
      return {waiting,held,failureCounts:{...(waiting?{'removal-pending':waiting}:{}),...current.failureCounts},error:this.error};}
    // An unavailable journal is reported when a removal actually needed it (withdraw()).
    catch{return {waiting:0,held:0,failureCounts:{},error:this.error};}
  }

  /** Explicit recovery: retry every held removal (at most twenty per action). */
  recover(){return this.retryPending(false);}

  private retryPending(pendingOnly=true){
    this.retrying??=(async()=>{
      let done=0;
      try{
        const entries:JournalEntry<WithdrawalIntent>[]=await this.journal.recover(20,pendingOnly);
        for(const entry of entries)if(await this.attempt(entry.packet,entry.token)==='withdrawn')done++;
      }catch{/* status() reports journal availability */}
      return done;
    })().finally(()=>{this.retrying=undefined;});
    return this.retrying;
  }

  private async attempt(intent:WithdrawalIntent,token:string|null):Promise<WithdrawalOutcome>{
    try{
      await this.send(intent.id,{reason:intent.reason,hard:intent.hard});
    }catch(error){
      // 404: Memory holds no such source, so there is nothing left to withdraw.
      const status=(error as {status?:number})?.status;
      if(status!==404){
        // A refusal will not change on retry: hold it with its reason for the operator's Recover action.
        if(token&&typeof status==='number'&&status>=400&&status<500&&status!==408&&status!==429){
          await this.journal.requireRecovery(intent.id,token,'removal-refused-'+status).catch(()=>false);
          this.error='Memory refused a removal. It is kept on this device; use Recover after checking the record.';
          return 'held';
        }
        this.error='A removal could not reach Memory yet. It is kept on this device and will be retried.';
        return 'pending';
      }
    }
    if(token)await this.journal.complete(intent.id,token).catch(()=>false);
    if(this.error?.startsWith('A removal')||this.error?.startsWith('Memory refused a removal'))this.error=null;
    return 'withdrawn';
  }
}
