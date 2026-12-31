import {useEffect,useState,useRef} from 'react';
import type {AppData} from '../../../store/useAppStore';
import {isEchoMemoContent,echoMemoId,type EchoMemoLifecycle} from '../../../shared/echoMemoLifecycle';
import {reconcileEchoMemoCompatibility,echoMemoBodyDigest} from './echoMemoCompatibility';
import {listenForMemoryChanges,invalidatedSources} from '../../unified-memory/runtime/worldMemoryInvalidation';

/** Status only for the current bounded local compatibility cache. No report
 * body, audio, graph read or provider request. */
export function useEchoMemoLifecycle(enabled:boolean,files:AppData[],trash:AppData[]){
 // An edit can keep the same ID. A status from before that edit cannot
 // authorize or mask the new compatibility copy.
 const key=enabled?JSON.stringify([...new Map([...files,...trash]
  .filter(item=>isEchoMemoContent(item.content)).map(item=>[item.id,item.timestamp] as const))]
  .sort(([a],[b])=>a.localeCompare(b)).slice(0,80)):'[]';
 const current=useRef({files,trash});current.current={files,trash};
 const [state,setState]=useState<{key:string;items:Record<string,EchoMemoLifecycle>}>({key:'[]',items:{}});
 useEffect(()=>{
  const ids=(JSON.parse(key) as [string,number][]).map(([id])=>id);
  if(!ids.length)return;
  let controller:AbortController|null=null;
  const ownedSources=new Set(ids.map(id=>'wm_app_data_files_'+id));
  const refresh=async(event?:Event)=>{
   const sources=event&&invalidatedSources(event);
   if(sources&&!sources.some(id=>ownedSources.has(id)))return;
   controller?.abort();
   const owned=new AbortController();controller=owned;
   try{
    const response=await fetch('/api/world-memory/echo-memo-lifecycle',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids}),signal:AbortSignal.any([owned.signal,AbortSignal.timeout(15000)])});
    if(!response.ok)throw Error('Memo state unavailable');
    const payload=await response.json();
    if(owned.signal.aborted||controller!==owned)return;
    if(!Array.isArray(payload.items)||payload.items.length!==ids.length)throw Error('Incomplete memo state');
    const items:Record<string,EchoMemoLifecycle>={};
    for(const item of payload.items){
     if(!echoMemoId(item?.id)||!ids.includes(item.id)||items[item.id]||!['live','trashed','deleted','absent','unavailable'].includes(item.state))throw Error('Unconfirmed memo state');
     const held=[...current.current.files,...current.current.trash].find(candidate=>candidate.id===item.id);
     items[item.id]={...item,matchesLocal:!!held&&held.timestamp===item.revision&&!!item.bodyDigest&&await echoMemoBodyDigest(held)===item.bodyDigest};
    }
    if(owned.signal.aborted||controller!==owned)return;
    setState({key,items});
    for(const item of Object.values(items))if(item.state==='live'||item.state==='trashed'||item.state==='deleted')void reconcileEchoMemoCompatibility(item.id,item.revision,item.bodyDigest,item.state,owned.signal).catch(()=>{});
   }catch{
    if(!owned.signal.aborted&&controller===owned)setState({key,items:{}});
   }
  };
  void refresh();
  const release=listenForMemoryChanges();window.addEventListener('world-memory:invalidated',refresh);
  return()=>{controller?.abort();release();window.removeEventListener('world-memory:invalidated',refresh);};
 },[key]);
 return state.key===key?state.items:{};
}
