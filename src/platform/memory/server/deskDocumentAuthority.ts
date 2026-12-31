import {randomUUID} from 'node:crypto';
import type Database from 'better-sqlite3';
import {z} from 'zod';
import {deskReferenceSchema,graphBindingSchema,sameGraphBinding,type DeskReference} from '../../../shared/graphReference';
import {deskHash,deskLeaseMs,deskMaximumMs,deskSelectionSchema,type DeskSelection} from '../../../shared/deskDocument';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import type {WorldMemoryReadService} from './worldMemoryReadService';
import {readDeskDocument,requireDesk} from './deskDocumentRead';
import {prepareDeskPermits,saveDeskPermit,revokeDeskPermit} from './deskPermit';
import {currentDeskOwner} from './deskOwnerWitness';

const proof=z.object({selection:deskSelectionSchema,digest:deskHash}).strict();
type Verified=z.infer<typeof proof>;
const target={binding:graphBindingSchema,reference:deskReferenceSchema};
const operation=z.discriminatedUnion('action',[
  z.object({action:z.literal('desk-preview'),selection:deskSelectionSchema,kind:z.enum(['report','sheet'])}).strict(),
  z.object({action:z.literal('desk-seal'),binding:graphBindingSchema,nonce:z.string().uuid(),digest:deskHash,confirm:z.literal(true)}).strict(),
  z.object({action:z.literal('desk-open'),...target}).strict(),
  z.object({action:z.literal('desk-revoke'),...target}).strict(),
]);

type Vault={
  seal(data:Buffer,context:string):Buffer;
  open(data:Buffer,context:string):Buffer;
};
const purpose=(ref:Omit<DeskReference,'sealed'>)=>JSON.stringify(['gods-eye.desk-document.v1',ref.kind,ref.documentId,ref.elementId,ref.permit,ref.until]);

/** A review can be used once and is bounded to the chosen document kind.
 * Only its nonce leaves the sender. The authority rows survive restarts.
 * The document owner's next protected save must also acknowledge the permit. */
export function deskDocumentAuthority(db:Database.Database,store:IntelRuntimeStore,
  reads:Pick<WorldMemoryReadService,'sportsGraphSelection'|'deskOwnerWitness'>,vault:Vault){
  type Review={kind:'report'|'sheet';expiresAt:number;selection:DeskSelection;digest:string};
  const pending=new Map<string,Review>();
  let installed=false;
  const ensure=()=>{if(!installed){prepareDeskPermits(db);installed=true;}};
  return async(raw:unknown,signal:AbortSignal)=>{
    const input=operation.parse(raw);
    signal.throwIfAborted();
    const now=Date.now();
    for(const [nonce,review] of pending)if(review.expiresAt<=now)pending.delete(nonce);
    if(input.action==='desk-preview'){
      const value=await readDeskDocument(db,store,reads,input.selection,signal);
      signal.throwIfAborted();
      requireDesk(pending.size<64&&value.expiresAt>Date.now());
      const nonce=randomUUID();
      pending.set(nonce,{kind:input.kind,selection:input.selection,digest:value.digest,expiresAt:value.expiresAt});
      const timeout=setTimeout(()=>pending.delete(nonce),deskLeaseMs);
      timeout.unref?.();
      return {...value,nonce};
    }
    const binding=input.binding;
    ensure();
    if(input.action==='desk-seal'){
      const review=pending.get(input.nonce);
      pending.delete(input.nonce);
      requireDesk(review&&review.kind===binding.kind&&review.digest===input.digest&&review.expiresAt>now);
      const result=await readDeskDocument(db,store,reads,review.selection,signal);
      signal.throwIfAborted();
      requireDesk(review.digest===result.digest&&Math.min(review.expiresAt,result.expiresAt)>Date.now());
      const item={...binding,version:2 as const,permit:randomUUID(),until:Date.now()+deskMaximumMs};
      const check:Verified={selection:review.selection,digest:result.digest};
      const sealed=vault.seal(Buffer.from(JSON.stringify(check),'utf8'),purpose(item)).toString('base64url');
      const reference=deskReferenceSchema.parse({...item,sealed});
      saveDeskPermit(db,reference,Date.now());
      return {reference};
    }
    const reference=input.reference;
    requireDesk(sameGraphBinding(binding,reference));
    if(input.action==='desk-revoke'){
      // Removal works after the source itself has become inaccessible.
      revokeDeskPermit(db,reference);
      return {revoked:true};
    }
    const stamp=store.withWorldMemoryReadSnapshot(()=>currentDeskOwner(db,reference).stamp);
    const sealed=Buffer.from(reference.sealed,'base64url');
    requireDesk(sealed.toString('base64url')===reference.sealed&&sealed.length>28);
    const check=proof.parse(JSON.parse(vault.open(sealed,purpose(reference)).toString('utf8')));
    const witnessed=await reads.deskOwnerWitness({ref:reference,stamp},signal);
    signal.throwIfAborted();
    requireDesk(witnessed===stamp&&store.withWorldMemoryReadSnapshot(()=>currentDeskOwner(db,reference).stamp)===stamp);
    const result=await readDeskDocument(db,store,reads,check.selection,signal);
    signal.throwIfAborted();
    const done=Date.now();
    requireDesk(result.digest===check.digest&&result.expiresAt>done&&
      store.withWorldMemoryReadSnapshot(()=>currentDeskOwner(db,reference).stamp)===stamp);
    return {...result,expiresAt:Math.min(reference.until,result.expiresAt)};
  };
}
