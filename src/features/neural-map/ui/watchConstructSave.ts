import {findRetainedAppRecord,receiveAppRecord} from '../../../platform/memory/adapter/appDataReceiver';
import {readNodeConstruct,type SavedNodeConstruct} from '../../../shared/nodeConstruct';
import type {NodeConstructLaunch} from '../../../shared/nodeConstructLocator';

/** Staging is not a commit. Listen for the canonical bridge's actual completion,
 * then verify the exact retained content before binding a workspace to it. */
export function watchConstructSave(input:{
 sourceId:string;
 expected:SavedNodeConstruct;
 isCurrent():boolean;
 verified(pointer:NodeConstructLaunch):void;
 pending(message:string):void;
 unverified?():void;
}):AbortController{
 const owner=new AbortController();let checking=false;
 const check=async()=>{
  if(checking||owner.signal.aborted||!input.isCurrent())return;
  checking=true;
  try{
   const ref=await findRetainedAppRecord(input.sourceId,owner.signal);
   if(!ref)return;
   const received=await receiveAppRecord(ref,readNodeConstruct,owner.signal);
   if(received.status!=='received'||JSON.stringify(received.value)!==JSON.stringify(input.expected)||owner.signal.aborted||!input.isCurrent())return;
   input.verified({recordId:ref.recordId,sourceId:ref.sourceId,namespace:ref.namespace,action:'open'});
   owner.abort();
  }catch{
   if(!owner.signal.aborted)input.pending('The save is still pending. Your current construct is preserved.');
  }finally{checking=false;}
 };
 const changed=()=>void check();
 // The explicit delivery lifecycle (memoryDeliveryState): committed → verify; held → say why. A slow
 // commit no longer times out into a false error; it keeps waiting and verifies when Memory confirms.
 const delivery=(event:Event)=>{
  const detail=(event as CustomEvent<{sourceId?:string;phase?:string;reason?:string}>).detail;
  if(detail?.sourceId!==input.sourceId||owner.signal.aborted||!input.isCurrent())return;
  if(detail.phase==='committed')void check();
  else if(detail.phase==='held'){input.pending(`Memory did not accept this save: ${detail.reason||'see Settings › Data & recovery'}. Your current construct is preserved.`);input.unverified?.();owner.abort();}
  else if(detail.phase==='staged'&&detail.reason)input.pending(`${detail.reason} Your current construct is preserved.`);
 };
 window.addEventListener('world-memory:invalidated',changed);
 window.addEventListener('world-memory:delivery-state',delivery);
 const slow=setTimeout(()=>{if(input.isCurrent()&&!owner.signal.aborted)input.pending('Waiting for Memory to confirm the save. Your current construct is preserved.');},30000);
 const bound=setTimeout(()=>{if(input.isCurrent()){input.pending('Memory has not confirmed the save. Your current construct is preserved; retry Save.');input.unverified?.();}owner.abort();},600000);
 owner.signal.addEventListener('abort',()=>{
  clearTimeout(slow);clearTimeout(bound);window.removeEventListener('world-memory:invalidated',changed);window.removeEventListener('world-memory:delivery-state',delivery);
 },{once:true});
 return owner;
}
