import {memoryRecordLabel} from '../../../shared/memoryRecordLabel';
import {useEffect,useMemo,useState} from 'react';
import {forgetKept,forgetKeptRecords,keep,readKept,refusedRead} from '../../../platform/keptState';
import {intelRuntimeClient} from '../../../application/clients/intelRuntimeClient';
import type {WorldMemoryObject} from '../../../types/worldMemory';
import type {MemoryLibraryCollection} from '../../../shared/memoryRecordPresentation';

const emptyRecords:WorldMemoryObject[]=[],noIds:string[]=[];
/** A result and its selection belong to the exact collection/search that read
 * them. Refresh may retain that scope's content; another scope never borrows it.
 * Data stays server-owned and is revalidated rather than copied into a cache. */
/** Saved by the app rather than by a person. They group together and are not the default selection. */
export const isAutomaticLibraryRecord=(record:Parameters<typeof memoryRecordLabel>[0]&{subtype?:unknown})=>record.subtype==='market_workspace_snapshot'||memoryRecordLabel(record)==='Activity record';

/** `initialObjectId` was asked for (a link, a launch); `remembered` was open when the person left. */
export function useLibraryCatalog(collection:MemoryLibraryCollection,query:string,paging:{offset:number;epoch:number},initialObjectId?:string,browse=true,origin='',remembered='',paused=false,arrival?:WorldMemoryObject){
 const scope=JSON.stringify([collection,query.trim(),browse,origin]);
 // Back in the Library: the list it had is there in the first frame, and is read again below (platform/keptState.ts).
 type Page={scope:string;objects:WorldMemoryObject[];hasMore:boolean;answered?:boolean};
 const start=():Page=>(browse&&!arrival&&readKept<Page>('library:'+scope))||{scope,objects:emptyRecords,hasMore:false};
 const [first]=useState(()=>scope);
 const [result,setResult]=useState(start);
 // A collection switch does not remount Files. Restore just that exact page,
 // then revalidate it, as on re-entry. Never persist a pending or failed read.
 if(result.scope!==scope)setResult(start());
 // Records that the server refused to open since the last refresh. Their rows go as well, whichever answer came first.
 const [refusals,setRefusals]=useState<{epoch:number;ids:string[];reason:string}>({epoch:paging.epoch,ids:noIds,reason:''});
 const [blockedArrival,blockArrival]=useState('');
 const refused=refusals.epoch===paging.epoch||blockedArrival?refusals.ids:noIds;
 const objects=useMemo(()=>refused.length?result.objects.filter(object=>!refused.includes(object.id)):result.objects,[result,refused]);
 useEffect(()=>{if(result.answered&&!refused.length)keep('library:'+result.scope,{scope:result.scope,objects:objects.slice(0,50),hasMore:objects.length>50||result.hasMore,answered:true});},[result,objects,refused]);
 const [selection,setSelection]=useState({scope,id:initialObjectId||remembered||result.objects[0]?.id||'',chosen:Boolean(initialObjectId)});
 const [focused,setFocused]=useState<{scope:string;object:WorldMemoryObject}|null>(null);
 const [read,setRead]=useState({scope:'',busy:true,error:''});
 // About the one record that is open. `error` is about the list: the list can be fine while its record is not.
 const [note,setNote]=useState({scope:'',id:'',epoch:0,text:''});
 const records=result.scope===scope?objects:emptyRecords;
 const selected=selection.scope===scope?selection.id:'';
 const [browsed,leaveArrival]=useState(false);
 const received=!browsed&&first===scope&&selected===arrival?.id&&!refused.includes(selected)?arrival:undefined;
 const select=(id:string)=>{blockArrival('');leaveArrival(true);setSelection({scope,id,chosen:true});};
 /** The record on show was refused: its row and its name leave with it. One that the person opened says why; one that was
  * only open when they left gives way to the first of the list. */
 const refuse=(id:string,reason:string)=>{
  if(received&&received.id===id)blockArrival(id);
  leaveArrival(true);forgetKeptRecords();setFocused(null);
  setRefusals(current=>({epoch:paging.epoch,ids:[...(current.epoch===paging.epoch?current.ids:noIds),id],reason}));
 };
 useEffect(()=>{
  if(!browse||paused){setRead({scope,busy:false,error:''});return;}
  const owner=new AbortController();
  setRead({scope,busy:true,error:''});
  const timer=setTimeout(()=>{
   void intelRuntimeClient.listWorldMemoryObjects({query:query.trim(),wordStarts:true,collection,limit:50,offset:paging.offset,includeRelations:false,includeTotal:false,policyProfile:'operator-catalog',...(origin?{provenance:{apps:[origin]}}:{}),signal:AbortSignal.any([owner.signal,AbortSignal.timeout(20_000)])})
    .then(page=>{
     if(owner.signal.aborted)return;
     setResult(previous=>{
      if(!paging.offset||previous.scope!==scope)return {scope,objects:page.objects,hasMore:page.hasMore,answered:true};
      const seen=new Set(previous.objects.map(row=>row.id));
      return {scope,objects:[...previous.objects,...page.objects.filter(row=>!seen.has(row.id))],hasMore:page.hasMore,answered:true};
     });
     setSelection(previous=>previous.scope===scope&&previous.id?previous:{scope,chosen:false,id:(page.objects.find(object=>!isAutomaticLibraryRecord(object))||page.objects[0])?.id||''});
     setRead({scope,busy:false,error:''});
    }).catch(reason=>{
     if(owner.signal.aborted)return;
     // Not permitted any more: the rows leave the screen and the store. A read that only failed keeps them beside the reason.
     if(refusedRead(reason)){leaveArrival(true);forgetKeptRecords();setFocused(null);setSelection({scope,id:'',chosen:false});setResult({scope,objects:emptyRecords,hasMore:false});}
     setRead({scope,busy:false,error:reason.message||'The library could not be read.'});
    });
  },query.trim()&&!paging.offset?100:0);
  return()=>{clearTimeout(timer);owner.abort();};
 },[scope,paging.offset,paging.epoch,paused]);
 useEffect(()=>{if(initialObjectId)setSelection({scope,id:initialObjectId,chosen:true});},[initialObjectId]);
 useEffect(()=>{
  if(paused)return;
  if(received||!selected||records.some(record=>record.id===selected)){setFocused(null);return;}
  const owner=new AbortController(),say=(text:string)=>setNote({scope,id:selected,epoch:paging.epoch,text});
  // Gone, withdrawn or not permitted: nothing of it stays. A record that the person opened says so; one that was only open
  // when they left gives way to the first of the list.
  const gone=()=>{
   forgetKept('record:'+selected,'dossier:'+selected,'follow:'+selected);setFocused(null);
   if(selection.chosen){if(!refused.includes(selected))say('This record is no longer available.');}
   else if(records.length)setSelection({scope,id:(records.find(object=>!isAutomaticLibraryRecord(object))||records[0]).id,chosen:false});
  };
  if(refused.includes(selected)){gone();return;}
  void intelRuntimeClient.listWorldMemoryObjectsByIds([selected],owner.signal).then(page=>{
   if(owner.signal.aborted)return;
   if(page.objects[0])setFocused({scope,object:page.objects[0]});else gone();
  }).catch(reason=>{if(owner.signal.aborted)return;if(refusedRead(reason))gone();else say(reason.message);});
  return()=>owner.abort();
 },[scope,selected,records,paused,received]);
 const active=received||records.find(record=>record.id===selected)||(focused?.scope===scope&&focused.object.id===selected?focused.object:undefined);
 const notice=selection.chosen&&refused.includes(selected)?refusals.reason:note.scope===scope&&note.id===selected&&note.epoch===paging.epoch?note.text:'';
 // A collection that was empty at the last answer says so at once; it is read again without a sign.
 const empty=result.scope===scope&&result.answered&&!result.objects.length&&!paging.offset;
 return {records,active,received,select,refuse,hasMore:result.scope===scope&&result.hasMore,busy:browse&&!paused&&(read.scope!==scope||read.busy)&&!empty,error:read.scope===scope?read.error:'',notice};
}
