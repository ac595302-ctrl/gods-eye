import {noteDeskWithdrawal} from '../../../shared/deskWithdrawal';
import {sendMemoryChange,invalidatedSources,isSeenMedia} from './worldMemoryInvalidation';
import {z} from 'zod';
import {deskPreviewSchema,type DeskSelection} from '../../../shared/deskDocument';
import {deskReferenceSchema,sameGraphBinding,type GraphBinding,type DeskReference} from '../../../shared/graphReference';

const reviewSchema=deskPreviewSchema.extend({nonce:z.string().uuid()});
type Kind=GraphBinding['kind'];
/** Raw desk panels are self-contained. A policy change, unidentified write or saved file
 * change still needs a full check. A typed change to another source family cannot affect them. */
export function affectsDeskReference(event:Event,selection?:DeskSelection){
  if(isSeenMedia(event))return false;
  const ids=invalidatedSources(event);
  if(!ids||(event as CustomEvent).detail?.kind==='policy')return true;
  if(!selection)return ids.some(id=>id.startsWith('wm_app_data_files_')||id.startsWith('wm_original:')||id.startsWith('sec-xbrl:')||id.startsWith('sports-desk:'));
  if(selection.profile==='sports-panels-v1'){
    const owner='sports-desk:v2:'+selection.receipt.objectId+':';
    return ids.some(id=>id.startsWith(owner)||selection.receipt.sections.some(s=>s.sourceId===id));
  }
  const issuer=selection.pin.sourceId.slice(0,selection.pin.sourceId.lastIndexOf(':')+1);
  return ids.some(id=>id.startsWith(issuer));
}
export type DeskOffer={type:'desk-reference';kind:Kind;nonce:string;digest:string;expiresAt:number};
const offers=new Map<string,DeskOffer>();
export const isDeskTicket=(value:unknown):value is string=>typeof value==='string'&&value.startsWith('desk:');
const unavailable=()=>Error('The exact source, permission or document could not be verified. Check the saved version and try again.');
async function send(body:unknown,signal:AbortSignal){
  const response=await fetch('/api/world-memory/graph-reference',{method:'POST',credentials:'same-origin',
    cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
  if(!response.ok)throw unavailable();
  const value=await response.json();signal.throwIfAborted();return value;
}
export async function previewDesk(selection:DeskSelection,kind:Kind,signal:AbortSignal){
  const result=reviewSchema.parse(await send({action:'desk-preview',kind,selection},signal));
  if(result.expiresAt<=Date.now()||result.view.profile!==selection.profile)throw unavailable();
  return result;
}
// No selection, document content, title or source metadata in window state.
export function issueDeskOffer(review:z.infer<typeof reviewSchema>,kind:Kind){
  const ticket='desk:'+crypto.randomUUID();
  if(review.expiresAt<=Date.now()||offers.size>=32)throw unavailable();
  offers.set(ticket,{type:'desk-reference',kind,nonce:review.nonce,digest:review.digest,expiresAt:review.expiresAt});
  window.setTimeout(()=>offers.delete(ticket),Math.max(0,review.expiresAt-Date.now()));
  return ticket;
}
export function deskOffer(ticket:string,kind:Kind){
  const held=offers.get(ticket);
  return held?.kind===kind&&held.expiresAt>Date.now()?held:undefined;
}
export function dropDeskOffer(ticket:string){offers.delete(ticket);}
export async function sealDeskReference(offer:DeskOffer,binding:GraphBinding,signal:AbortSignal){
  if(binding.kind!==offer.kind||offer.expiresAt<=Date.now())throw unavailable();
  const result=await send({action:'desk-seal',nonce:offer.nonce,digest:offer.digest,binding,confirm:true},signal);
  const reference=deskReferenceSchema.parse(result.reference);
  if(!sameGraphBinding(reference,binding)||reference.until<=Date.now())throw unavailable();
  return reference;
}
export async function openDeskReference(reference:DeskReference,binding:GraphBinding,signal:AbortSignal){
  if(!sameGraphBinding(reference,binding)||reference.until<=Date.now())throw unavailable();
  const result=deskPreviewSchema.parse(await send({action:'desk-open',reference,binding},signal));
  if(result.expiresAt<=Date.now()||result.expiresAt>reference.until)throw unavailable();
  return result;
}
export async function revokeDeskReference(reference:DeskReference,binding:GraphBinding){
  if(!sameGraphBinding(reference,binding))throw unavailable();
  const result=await send({action:'desk-revoke',reference,binding},AbortSignal.timeout(12000));
  if(result.revoked!==true)throw unavailable();
  noteDeskWithdrawal(reference);
  sendMemoryChange({type:'invalidated',at:Date.now()});
}
