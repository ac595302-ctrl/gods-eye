import type {WorldMemoryObject,WorldMemoryRelation} from '../../../types/worldMemory';
import {EncryptedDeliveryJournal,MEMORY_JOURNAL_LIMITS,type JournalEntry} from './worldMemoryDeliveryJournal';

/** Operator edits made in the entity inspector (manual entities and the links
 * between them) are canonical Unified Memory writes. They used to be
 * fire-and-forget: a failed request was logged and the link stayed only in the
 * map's local store. Each write is now a pending operation in the encrypted
 * delivery journal until the server acknowledges it.
 *
 * Disposition: delivery journal for canonical object/relation writes, not a
 * research store. Owner: Unified Memory. Identity: one row per target
 * (`object:<id>` / `relation:<id>`), so the latest edit of a target replaces an
 * undelivered older one. Bounds: the shared journal limits. Invalidation: an
 * acknowledged write removes its row; an older acknowledgement never removes a
 * newer edit. Recovery: rows that cannot be delivered are kept, counted in the
 * Memory sync notice and retried from Settings → Data. */

type ObjectInput=Partial<WorldMemoryObject>&Pick<WorldMemoryObject,'kind'|'displayLabel'>&{id:string};
type RelationInput=Partial<WorldMemoryRelation>&Pick<WorldMemoryRelation,'sourceObjectId'|'targetObjectId'|'relationType'>&{id:string};
export type EntityMemoryOperation=
  |{id:string;kind:'object-upsert';input:ObjectInput}
  |{id:string;kind:'object-delete';objectId:string;reason:string}
  |{id:string;kind:'relation-upsert';input:RelationInput}
  |{id:string;kind:'relation-delete';relationId:string;reason:string};
type Without<T,K extends keyof any>=T extends unknown?Omit<T,K>:never;
export type EntityMemoryChange=Without<EntityMemoryOperation,'id'>;

export interface EntityMemoryTransport{
  upsertObject(input:ObjectInput):Promise<{id:string}>;
  deleteObject(objectId:string,reason:string):Promise<unknown>;
  upsertRelation(input:RelationInput):Promise<unknown>;
  deleteRelation(relationId:string,reason:string):Promise<unknown>;
}
export interface EntityMemoryOperationStore{
  stage(operation:EntityMemoryOperation,token:string):Promise<unknown>;
  complete(id:string,token:string):Promise<boolean>;
  requireRecovery(id:string,token:string,code:string):Promise<boolean>;
  recover(limit:number,pendingOnly:boolean):Promise<JournalEntry<EntityMemoryOperation>[]>;
  status():Promise<{items:number;failureCounts:Record<string,number>}>;
}
export interface EntityMemoryHooks{
  /** Current endpoints of a link; a delivered object write may have remapped a local entity ID to its canonical ID. */
  currentEndpoints?(relationId:string):{source:string;target:string}|null;
  objectDelivered?(localId:string,canonicalId:string):void;
  changed?():void;
  /** Once after a flush that wrote something: open lists can read it now. */
  delivered?(revoked:boolean):void;
}

export const ENTITY_MEMORY_RETRY={attempts:8,baseMs:1_000,maxMs:30_000,flushDelayMs:250};
// Objects first so a link's endpoints exist; link removals before object removals.
const PHASE:Record<EntityMemoryOperation['kind'],number>={'object-upsert':0,'relation-upsert':1,'relation-delete':2,'object-delete':3};

export const entityMemoryOperationId=(change:EntityMemoryChange)=>change.kind.startsWith('object')
  ?'object:'+(change.kind==='object-upsert'?change.input.id:(change as {objectId:string}).objectId)
  :'relation:'+(change.kind==='relation-upsert'?change.input.id:(change as {relationId:string}).relationId);

const statusOf=(error:unknown)=>{const value=Number((error as {status?:unknown;statusCode?:unknown})?.status??(error as {statusCode?:unknown})?.statusCode);return Number.isFinite(value)?value:0;};
/** Retry what can succeed later: no response, server errors, throttling, and a
 * link whose endpoint object has not been acknowledged yet. Other client errors
 * are held for recovery rather than retried forever or dropped. */
function classify(operation:EntityMemoryOperation,error:unknown):'done'|'retry'|'hold'{
  const status=statusOf(error);
  if(status===404&&operation.kind.endsWith('delete'))return 'done';
  if(!status||status>=500||status===408||status===429)return 'retry';
  if(status===409&&operation.kind==='relation-upsert')return 'retry';
  return 'hold';
}

type Pending={token:string;operation:EntityMemoryOperation;attempts:number;seq:number;nextAt:number};
export class EntityMemoryDelivery{
  private pending=new Map<string,Pending>();
  private seq=0;
  private flushing:Promise<void>|null=null;
  private timer:ReturnType<typeof setTimeout>|undefined;
  private failedOnce=new Set<string>();
  private lastError:string|null=null;
  private journalAvailable=true;
  private again=false;
  private disposed=false;
  // Local entity ID → canonical ID learned from acknowledged object writes this session.
  private canonicalIds=new Map<string,string>();
  private staging=new Map<string,number>();
  private backlog=false;
  private resuming:Promise<number>|null=null;
  constructor(private readonly transport:EntityMemoryTransport,private readonly store:EntityMemoryOperationStore,private readonly hooks:EntityMemoryHooks={},private readonly retry=ENTITY_MEMORY_RETRY){}

  /** Records the change durably, then delivers it. Delivery continues in this
   * session even if the journal is unavailable; the error is surfaced. */
  async enqueue(change:EntityMemoryChange){
    const operation={...change,id:entityMemoryOperationId(change)} as EntityMemoryOperation,token=crypto.randomUUID(),seq=++this.seq;
    // Stage before the write becomes deliverable: an acknowledgement must find
    // its journal row, or the row would outlive the delivery. Stages commit in
    // call order, so the newest edit of a target is the one left pending.
    this.staging.set(operation.id,(this.staging.get(operation.id)||0)+1);
    try{await this.store.stage(operation,token);this.journalAvailable=true;}
    catch(error){this.journalAvailable=false;this.lastError=(error instanceof Error?error.message:'Local delivery storage is unavailable.')+' Unsaved Memory edits are kept in this window only until delivered.';}
    finally{const left=(this.staging.get(operation.id)||1)-1;if(left)this.staging.set(operation.id,left);else this.staging.delete(operation.id);}
    const current=this.pending.get(operation.id);
    if(!current||current.seq<seq)this.pending.set(operation.id,{token,operation,attempts:0,seq,nextAt:0});
    this.hooks.changed?.();this.schedule(this.retry.flushDelayMs);
  }

  /** Loads undelivered writes from an earlier session, twenty at a time. Local,
   * idempotent server writes only: no model or provider call is replayed.
   * `includeRecovery` also retries rows held after an earlier failure. */
  async resume(includeRecovery=false){
    if(this.resuming)return this.resuming;
    this.resuming=(async()=>{
      let loaded=0;const seen=new Set<string>();
      for(let round=0;round<60;round++){
        const entries=await this.store.recover(20,!includeRecovery);
        let added=0;
        for(const entry of entries){
          if(seen.has(entry.id)||this.pending.has(entry.id)||this.staging.has(entry.id))continue;
          seen.add(entry.id);
          this.pending.set(entry.id,{token:entry.token,operation:entry.packet,attempts:0,seq:++this.seq,nextAt:0});added++;
        }
        this.backlog=entries.length>=20;loaded+=added;
        if(!added)break;
        this.hooks.changed?.();
        await this.flush();
        if(!this.backlog)break;
      }
      return loaded;
    })().finally(()=>{this.resuming=null;});
    return this.resuming;
  }

  flush():Promise<void>{
    if(this.flushing){this.again=true;return this.flushing;}
    clearTimeout(this.timer);this.timer=undefined;
    this.flushing=this.deliverAll().finally(()=>{
      this.flushing=null;
      if(this.again){this.again=false;void this.flush();}
      else if(!this.pending.size&&this.backlog&&!this.resuming){this.backlog=false;void this.resume();}
    });
    return this.flushing;
  }

  async status(){
    let held=0,failureCounts:Record<string,number>={};
    try{const status=await this.store.status();failureCounts=status.failureCounts;held=Object.values(failureCounts).reduce((sum,count)=>sum+count,0);}
    catch(error){this.lastError=error instanceof Error?error.message:'Local delivery status is unavailable.';}
    const waiting=[...this.pending.keys()].filter(id=>this.failedOnce.has(id)).length;
    return {pending:this.pending.size,waiting,held,failureCounts,error:this.lastError,journalAvailable:this.journalAvailable};
  }

  /** Stops scheduled retries in this window; journal rows stay for the next session. */
  dispose(){this.disposed=true;clearTimeout(this.timer);this.timer=undefined;}

  private schedule(delay:number){
    if(this.timer||this.disposed)return;
    this.timer=setTimeout(()=>{this.timer=undefined;void this.flush();},delay);
  }

  private async deliverAll(){
    const now=Date.now();
    const batch=[...this.pending.entries()].sort(([,a],[,b])=>PHASE[a.operation.kind]-PHASE[b.operation.kind]||a.seq-b.seq);
    let wrote=false,revoked=false;
    for(const [id,entry] of batch){
      if(this.pending.get(id)?.token!==entry.token||entry.nextAt>now)continue;
      try{
        await this.deliver(entry.operation);wrote=true;
        if(entry.operation.kind==='object-delete'||entry.operation.kind==='relation-delete')revoked=true;
        await this.settle(id,entry,'done');
      }catch(error){
        const outcome=classify(entry.operation,error);
        if(outcome==='done'){
          // A missing deletion target is already withdrawn; open views must
          // still retire copies they may have read before that withdrawal.
          if(entry.operation.kind==='object-delete'||entry.operation.kind==='relation-delete'){wrote=true;revoked=true;}
          await this.settle(id,entry,'done');continue;
        }
        entry.attempts++;this.failedOnce.add(id);
        this.lastError=error instanceof Error?error.message:String(error);
        if(outcome==='hold'||entry.attempts>=this.retry.attempts){
          const status=statusOf(error);
          await this.settle(id,entry,status?'http-'+status:'attempt-limit');
        }else entry.nextAt=Date.now()+Math.min(this.retry.maxMs,this.retry.baseMs*2**(entry.attempts-1));
      }
    }
    if(this.pending.size){
      const next=Math.min(...[...this.pending.values()].map(entry=>entry.nextAt));
      this.schedule(Math.max(this.retry.flushDelayMs,next-Date.now()));
    }else if(this.journalAvailable)this.lastError=null;
    this.hooks.changed?.();
    if(wrote)this.hooks.delivered?.(revoked);
  }

  private async settle(id:string,entry:Pending,outcome:'done'|string){
    if(this.pending.get(id)?.token===entry.token){this.pending.delete(id);this.failedOnce.delete(id);}
    try{
      if(outcome==='done')await this.store.complete(id,entry.token);
      else await this.store.requireRecovery(id,entry.token,outcome);
    }catch(error){this.lastError=error instanceof Error?error.message:'Local delivery could not be updated.';}
  }

  private async deliver(operation:EntityMemoryOperation){
    switch(operation.kind){
      case 'object-upsert':{
        const canonical=await this.transport.upsertObject(operation.input);
        if(canonical?.id&&canonical.id!==operation.input.id){
          this.canonicalIds.set(operation.input.id,canonical.id);
          this.hooks.objectDelivered?.(operation.input.id,canonical.id);
        }
        return;
      }
      case 'object-delete':return void await this.transport.deleteObject(operation.objectId,operation.reason);
      case 'relation-upsert':{
        const current=this.hooks.currentEndpoints?.(operation.input.id);
        const source=current?.source||operation.input.sourceObjectId,target=current?.target||operation.input.targetObjectId;
        const resolve=(id:string)=>this.canonicalIds.get(id)||id;
        return void await this.transport.upsertRelation({...operation.input,sourceObjectId:resolve(source),targetObjectId:resolve(target)});
      }
      case 'relation-delete':return void await this.transport.deleteRelation(operation.relationId,operation.reason);
    }
  }
}

const validOperation=(id:string,operation:EntityMemoryOperation)=>Boolean(operation&&operation.id===id&&operation.kind in PHASE);
export const createEntityMemoryJournal=()=>new EncryptedDeliveryJournal<EntityMemoryOperation>('gods-eye-entity-memory-delivery-v1',MEMORY_JOURNAL_LIMITS,validOperation);
