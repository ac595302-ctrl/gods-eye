import {protectArticles} from '../runtime/protectArticle';
import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {useAppStore,type AppData,type ArchivedAppData} from '../../../store/useAppStore';
import type {Article} from '../../../store/useNewsStore';
import {addToSavedCache,checkSavedArticles,mergeSavedArticles,removeFromSavedCache,readSavedArticlesCache,reconcileSavedArticles,savedArticleKeys,savedArticleRef,savedArticlesDeps,type SavedArticleRef,type SavedArticleStatus} from './savedArticlesMemory';

/** This device's saved items as references: the Saved list's items, and the items the 40-item store moved out to make
 * room (never items the operator put away). Mail and posts are left out (savedArticleRef). */
export function localSavedArticleRefs(state:{storage:Record<string,AppData[]>;archivedStorage:Record<string,ArchivedAppData[]>}){
 const moved=(state.archivedStorage.articles||[]).filter(item=>item.archiveReason!=='manual');
 return [...(state.storage.articles||[]),...moved].flatMap(item=>{const ref=savedArticleRef(item);return ref?[ref]:[];});
}

/** The saved list: empty until first needed, then as last known on this device, then as read from Memory. The device
 * copy is read only when a sync starts, so opening the Feed does not parse it. */
interface SavedArticlesSnapshot{phase:'idle'|'reading'|'ready'|'unavailable'|'pending';entries:SavedArticleRef[];message?:string}
let snapshot:SavedArticlesSnapshot={phase:'idle',entries:[]};
const listeners=new Set<()=>void>();
const publish=(next:SavedArticlesSnapshot)=>{snapshot=next;listeners.forEach(listener=>listener());};
const readSnapshot=()=>snapshot;
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};

/** The saved items (ID and saved time) the last good sync read. Opening the Feed compares it with the device's items,
 * so an article saved while the Feed was closed (by an automation, or before this change) is sent without parsing the
 * list. A failed send leaves it unchanged, so the next opening tries again. */
const LOCAL_SEEN_KEY='gods-eye:global-feed:saved-articles-local-seen:v1';
export const savedItemsSignature=(items:readonly AppData[]|undefined)=>(items||[]).map(item=>item.id+'@'+item.timestamp).join(',');
const readSeen=()=>{try{return window.localStorage.getItem(LOCAL_SEEN_KEY);}catch{return null;}};
const writeSeen=(value:string)=>{try{window.localStorage.setItem(LOCAL_SEEN_KEY,value);}catch{/* the next opening checks again */}};

let running:Promise<void>|null=null,again=false;
/** Reads Memory's list and sends the joined list when Memory lacks part of it. One run at a time; a request made during
 * a run starts one more run after it. Local reads and one write only: no model run and no provider call. */
export function syncSavedArticles():Promise<void>{
 if(running){again=true;return running;}
 running=(async()=>{
  do{
   again=false;
   if(snapshot.phase==='idle')publish({phase:'reading',entries:readSavedArticlesCache(window.localStorage).entries});
   const state=useAppStore.getState(),seen=savedItemsSignature(state.storage.articles),local=localSavedArticleRefs(state);
   try{
    protectArticles(local);
    const result=await reconcileSavedArticles(local);
    protectArticles(result.entries);
    publish(result.state==='unavailable'?{phase:'unavailable',entries:result.entries,message:result.message}:{phase:'ready',entries:result.entries});
    if(result.state!=='unavailable')writeSeen(seen);
   }catch(error){
    publish({phase:'pending',entries:mergeSavedArticles(readSavedArticlesCache(window.localStorage).entries,local),message:error instanceof Error?error.message:String(error)});
    console.warn('Global Feed saved articles are kept on this device; their Unified Memory list is pending.',error);
   }
  }while(again);
 })().finally(()=>{running=null;});
 return running;
}
let timer:ReturnType<typeof setTimeout>|undefined;
/** Debounced, so a burst of saves sends one list. The Reader calls this after it saves an article. */
export function scheduleSavedArticlesSync(delay=600){
 if(timer)clearTimeout(timer);
 timer=setTimeout(()=>{timer=undefined;void syncSavedArticles();},delay);
}

/** Takes an article off the saved list, on this device and in Memory's list. The article itself stays in Memory.
 * Returns what puts it back. The device's own copy moves to the archive as an item the person put away. */
export function removeSavedArticle(article:Pick<SavedArticleRef,'articleId'|'url'>):()=>void{
 const store=useAppStore.getState(),keys=new Set(savedArticleKeys(article)),storage=window.localStorage,same=(ref:SavedArticleRef)=>savedArticleKeys(ref).some(key=>keys.has(key));
 const items=(store.storage.articles||[]).filter(item=>{const ref=savedArticleRef(item);return ref&&same(ref);});
 // Before the first sync (a first start, or Memory not available) only the device's own item knows the article.
 const known=readSavedArticlesCache(storage).entries.find(same)||(items[0]?savedArticleRef(items[0]):null);
 const reread=()=>{publish({...snapshot,entries:readSavedArticlesCache(storage).entries});scheduleSavedArticlesSync(0);};
 removeFromSavedCache({articleId:article.articleId||known?.articleId,url:article.url||known?.url},storage,Date.now());
 items.forEach(item=>store.archiveAppData('articles',item.id));
 reread();
 return()=>{
  if(known)addToSavedCache(known,storage,Date.now());
  items.forEach(item=>useAppStore.getState().restoreArchivedAppData('articles',item.id));
  reread();
 };
}

const plural=(count:number,one:string,many:string)=>`${count} ${count===1?one:many}`;
/** A stored publication date for display: the date when it reads as one, else the stored text as it is. */
export const savedArticleDate=(value?:string)=>{if(!value)return 'Date unavailable';const at=new Date(value);return Number.isFinite(at.getTime())?at.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}):value;};
export interface UnavailableSavedArticle{ref:SavedArticleRef;reason:string}

/** The Saved list: this device's saved articles (`local`, shown as before) and the saved articles Memory keeps that this
 * device has no copy of. Those show from their references and open in the Reader by their canonical article. Each is
 * checked first: one withdrawn from Memory, or not found there, is listed as unavailable, never dropped and never
 * fetched again from its publisher. Opening reads Memory only: no model run and no provider call.
 * `read`: Memory Review is open (its tab shows the count). `check`: the Saved list itself is on screen. */
export function useSavedArticles({read,check}:{read:boolean;check:boolean},local:readonly Article[]){
 const current=useSyncExternalStore(subscribe,readSnapshot,readSnapshot);
 const stored=useAppStore(state=>state.storage.articles);
 // On opening: the device's saved items differ from what the last good sync read (the first opening after this change,
 // a save made while the Feed was closed, or a send that failed), so the list is synced once, after the Feed's first load.
 useEffect(()=>{
  const items=useAppStore.getState().storage.articles;
  if(items?.length&&savedItemsSignature(items)!==readSeen())scheduleSavedArticlesSync(4_000);
 },[]);
 // A save made while the Feed is open (the Reader, an automation) updates the list. The store copies every list on
 // any app-data save, so the saved items themselves (ID and saved time) are compared.
 const seen=useRef(savedItemsSignature(stored));
 useEffect(()=>{const next=savedItemsSignature(stored);if(seen.current!==next){seen.current=next;scheduleSavedArticlesSync();}},[stored]);
 useEffect(()=>{if(read)void syncSavedArticles();},[read]);

 const localKeys=useMemo(()=>new Set(local.flatMap(article=>savedArticleKeys({articleId:article.canonicalArticleId,url:article.link||article.url}))),[local]);
 const memoryOnly=useMemo(()=>current.entries.filter(ref=>!savedArticleKeys(ref).some(key=>localKeys.has(key))),[current.entries,localKeys]);
 const checkKey=memoryOnly.flatMap(ref=>ref.articleId?[ref.articleId]:[]).join(',');
 const [checked,setChecked]=useState<{key:string;found:Map<string,SavedArticleStatus>;failed?:boolean}|null>(null);
 useEffect(()=>{
  if(!check||!checkKey)return;
  const owner=new AbortController();
  checkSavedArticles(memoryOnly,savedArticlesDeps(),owner.signal)
   .then(found=>{if(!owner.signal.aborted)setChecked({key:checkKey,found});})
   .catch(()=>{if(!owner.signal.aborted)setChecked({key:checkKey,found:new Map(),failed:true});});
  return()=>owner.abort();
 // memoryOnly is read through checkKey, so the same articles are not checked twice.
 },[check,checkKey]);
 const status=checked?.key===checkKey?checked:null;

 const view=useMemo(()=>{
  const cards:Article[]=[],unavailable:UnavailableSavedArticle[]=[];let waiting=0;
  for(const ref of memoryOnly){
   if(!ref.articleId||!ref.revisionId){unavailable.push({ref,reason:'Not kept as an article in Unified Memory, and the Saved list on this device has no copy of it.'});continue;}
   const found=status?.found.get(ref.articleId);
   if(!status){waiting++;continue;}
   if(found?.status==='withdrawn'){unavailable.push({ref,reason:'Withdrawn from Unified Memory.'});continue;}
   if(found&&found.status!=='available'){unavailable.push({ref,reason:'Not found in Unified Memory.'});continue;}
   // The card shows the article as Memory keeps it now: its current revision (the Reader says when it changed).
   cards.push({id:'saved-memory:'+ref.articleId,title:ref.title,link:ref.url||'',...(ref.url?{url:ref.url}:{}),pubDate:ref.publishedAt||'',
    source:ref.publisher||'',...(ref.publisher?{publisherDisplayName:ref.publisher}:{}),contentSnippet:'',image:found?.status==='available'?found.image||'':'',
    canonicalArticleId:ref.articleId,canonicalRevisionId:found?.status==='available'?found.revisionId:ref.revisionId});
  }
  const notes=[
   current.phase==='reading'?'Reading your saved list from Unified Memory…':'',
   current.phase==='unavailable'?`${current.message} This list shows this device's copy.`:'',
   current.phase==='pending'?`Your saved list is on this device. Its Unified Memory record is not updated yet: ${current.message}`:'',
   waiting?`Checking ${plural(waiting,'saved article','saved articles')} in Unified Memory…`:'',
   status?.failed?`Could not check whether ${plural(cards.length,'saved article is','saved articles are')} still in Unified Memory. Opening one checks it.`:'',
   cards.length&&!status?.failed?`${plural(cards.length,'saved article','saved articles')} read back from Unified Memory.`:'',
  ].filter(Boolean);
  return {cards,unavailable,notice:notes.join(' '),count:local.length+memoryOnly.length};
 },[memoryOnly,status,current.phase,current.message,local.length]);

 const cardIds=useMemo(()=>new Set(view.cards.map(card=>card.id)),[view.cards]);
 /** Opens a card read back from Memory in the Reader by its canonical article; false for this device's own items. */
 const openFromMemory=useCallback((article:Article)=>{
  if(!cardIds.has(article.id)||!article.canonicalArticleId||!article.canonicalRevisionId)return false;
  useAppStore.getState().openWindow('reader','Article Reader',{title:article.title,newsReference:{articleId:article.canonicalArticleId,revisionId:article.canonicalRevisionId},returnTo:{title:'Global Feed'}},{width:1100,height:760});
  return true;
 },[cardIds]);
 /** The last article taken off the list, until it is put back or another one goes. */
 const [removed,setRemoved]=useState<{title:string;undo():void}|null>(null);
 const remove=useCallback((article:Pick<Article,'title'|'link'|'url'|'canonicalArticleId'>)=>{
  const back=removeSavedArticle({articleId:article.canonicalArticleId,url:article.link||article.url});
  setRemoved({title:article.title,undo:()=>{back();setRemoved(null);}});
 },[]);
 return {...view,openFromMemory,remove,removed};
}
