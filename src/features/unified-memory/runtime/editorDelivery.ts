import {editorDeliverySchema,type EditorDelivery} from '../../../shared/entityEditing';
import {checkEditorItems} from './entityEditor';
import {isSeenMedia,listenForMemoryChanges} from './worldMemoryInvalidation';

const changed=()=>new Error('This record changed or is no longer available here. Reopen it in the entity editor.');
export function parseEditorDelivery(raw:unknown,target:EditorDelivery['target'],id:unknown,nonce?:string){
  const parsed=editorDeliverySchema.safeParse(raw);
  if(!parsed.success||parsed.data.target!==target||parsed.data.ref.id!==id||
    (target==='neural-map'&&parsed.data.nonce!==nonce))throw changed();
  return parsed.data;
}

// Opening a window can be arbitrarily delayed. The destination owns its read,
// including a final stamp and application grant check after the bytes arrive.
export async function verifyEditorDelivery(ticket:EditorDelivery,signal:AbortSignal){
  signal.throwIfAborted();
  const stop=listenForMemoryChanges();
  let changedDuringCheck=false;
  const invalidate=(event:Event)=>{
    if(!isSeenMedia(event))changedDuringCheck=true;
  };
  window.addEventListener('world-memory:invalidated',invalidate);
  try{
    for(let attempt=0;attempt<2;attempt++){
      changedDuringCheck=false;
      const [allowed]=await checkEditorItems([ticket.ref],AbortSignal.any([signal,AbortSignal.timeout(10_000)]),ticket.target);
      signal.throwIfAborted();
      if(!allowed)throw changed();
      if(!changedDuringCheck)return;
    }
    throw changed();
  }finally{
    window.removeEventListener('world-memory:invalidated',invalidate);
    stop();
  }
}

export function requireEditorObject(ticket:EditorDelivery,id:unknown,revision:unknown){
  if(ticket.ref.id!==id||ticket.revision!==revision)throw changed();
}
