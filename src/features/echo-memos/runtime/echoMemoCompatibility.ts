import {durableAppFileBuckets,useAppStore,type AppData,type ArchivedAppData} from '../../../store/useAppStore';
import {planAppDataAdmission} from '../../../store/appDataRetention';
import {isEchoMemoContent} from '../../../shared/echoMemoLifecycle';
import {changeEchoMemo} from './echoMemoLifecycle';

type Action='move'|'restore'|'delete';
const same=(a:AppData|undefined,b:AppData|undefined)=>JSON.stringify(a)===JSON.stringify(b);
const actions=new Set<string>();
export async function echoMemoBodyDigest(item:AppData):Promise<string>{
 const text=JSON.stringify({feature:'files',id:item.id,type:item.type,scope:item.scope,timestamp:item.timestamp,content:item.content});
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),byte=>byte.toString(16).padStart(2,'0')).join('');
}
function exact(items:AppData[]|undefined,id:string){return items?.find(item=>item.id===id);}

/** A single local storage projection moves the exact item. Its source timestamp
 * is preserved for later canonical restore; no addAppData capture is issued. */
function commit(item:AppData,action:Action,source?:'files'|'trash'):string{
 const state=useAppStore.getState(),from=source??(action==='move'?'files':'trash'),to=action==='move'?'trash':'files';
 if(!same(exact(durableAppFileBuckets(false)?.storage[from],item.id),item))return 'The persisted memo changed during this request. Its recovery copy is kept.';
 if(!same(exact(state.storage[from],item.id),item))return 'The local memo changed during this request. Its copy is kept.';
 let storage={...state.storage,[from]:(state.storage[from]||[]).filter(entry=>entry.id!==item.id)};
 let archive=state.archivedStorage;
 if(action!=='delete'){
  const there=exact(storage[to],item.id);
  if(there&&!same(there,item))return 'Another edition already occupies that place. Both copies are kept.';
  const admitted=planAppDataAdmission({storage,archive,feature:to,item,now:Date.now()});
  if(admitted.receipt.status==='rejected'||admitted.receipt.archived.length)return 'There is no room for this move. Its original copy is kept.';
  storage=admitted.storage;archive=admitted.archive as Record<string,ArchivedAppData[]>;
 }
 useAppStore.setState({storage,archivedStorage:archive});
 const durable=durableAppFileBuckets();
 if(!durable||exact(durable.storage[from],item.id)||action!=='delete'&&!same(exact(durable.storage[to],item.id),item)){
  useAppStore.setState({storage:state.storage,archivedStorage:state.archivedStorage});
  durableAppFileBuckets();
  return 'Memory confirmed the change, but this device could not commit its local copy. Retry to reconcile it.';
 }
 return '';
}

export async function moveEchoMemoCompatibility(id:string,action:Action):Promise<string>{
 if(actions.has(id))return 'This memo already has a change in progress.';
 actions.add(id);
 const run=async()=>{
  const from=action==='move'?'files':'trash';
  const item=exact(useAppStore.getState().storage[from],id);
  if(!item||!isEchoMemoContent(item.content))return 'The memo is no longer in the expected place.';
  if(!same(exact(durableAppFileBuckets()?.storage[from],id),item))
   return 'This device could not confirm the recovery copy. Retry when its storage is available.';
  const problem=await changeEchoMemo(id,item.timestamp,await echoMemoBodyDigest(item),action);
  return problem||commit(item,action);
 };
 try{
  return await (typeof navigator!=='undefined'&&navigator.locks?.request?navigator.locks.request('ge-echo-memo:'+id,run):run());
 }catch(error){return error instanceof Error?error.message:'The memo change could not be confirmed.';}
 finally{actions.delete(id);}
}

/** Reconcile an exact proven canonical edition after a Memory action in another
 * view or after a crash between acknowledgement and local cache transfer. */
export async function reconcileEchoMemoCompatibility(id:string,revision:number|null,bodyDigest:string|undefined,target:'live'|'trashed'|'deleted',signal?:AbortSignal):Promise<void>{
 if(revision===null||!bodyDigest||signal?.aborted||actions.has(id))return;
 actions.add(id);
 const run=async()=>{
  const state=useAppStore.getState();
  const active=exact(state.storage.files,id),trashed=exact(state.storage.trash,id);
  if(active&&trashed)return; // Keep potentially conflicting copies for explicit review.
  const item=active||trashed;
  if(!item||!isEchoMemoContent(item.content)||item.timestamp!==revision||await echoMemoBodyDigest(item)!==bodyDigest||signal?.aborted)return;
  if(target==='live'&&trashed||target==='trashed'&&active||target==='deleted'){
   const source=active?'files':'trash';
   if(!same(exact(durableAppFileBuckets(false)?.storage[source],id),item))return;
   commit(item,target==='live'?'restore':target==='trashed'?'move':'delete',source);
  }
 };
 try{await (typeof navigator!=='undefined'&&navigator.locks?.request?navigator.locks.request('ge-echo-memo:'+id,{ifAvailable:true},lock=>lock?run():undefined):run());}
 finally{actions.delete(id);}
}
