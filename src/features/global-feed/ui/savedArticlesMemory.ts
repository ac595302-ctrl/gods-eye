import type {AdapterItem} from '../../../platform/memory/adapter/appDataAdapter';
import type {ReceivedAppRecord,RetainedAppRecordRef} from '../../../platform/memory/adapter/appDataReceiver';

/** Global Feed's saved articles in Unified Memory (18 Dec 2026). The Saved list read only this device's store, which
 * keeps 40 items and is lost with the browser store. Now one canonical list record keeps a REFERENCE to each saved
 * article, written and read back through the shared app adapter. It holds no article text: the article itself is
 * canonical in Memory, and the Reader keeps its publisher text and analysis with it.
 * Each reference: the canonical article and revision IDs, the record ID when known, the link, title, publisher, the
 * publication date as stored (left out when missing) and when it was saved.
 * The list is a union: the newer reference of an article wins; what it lacks is taken from the older one. An article
 * that a person removes (22 Dec 2026) is kept as a removal with its time, so another copy of the list never brings it
 * back; saving it again later does. A removal is about the list only: the article stays in Memory.
 * Browser storage keeps a copy of the list (a cache) and a pending mark, so a failed send is sent again.
 * Mail and posts stay on this device only: their titles are private and never go into this list. */
export const SAVED_ARTICLES_FEATURE='feed-saved-articles';
export const SAVED_ARTICLES_SCHEMA='gods-eye.feed-saved-articles.v1';
const RECORD_TYPE='feed-saved-articles';
/** The bound: the 500 most recently saved articles. An older reference leaves the list; its article stays in Memory. */
export const SAVED_ARTICLES_LIMIT=500;
export const SAVED_ARTICLES_CACHE_KEY='gods-eye:global-feed:saved-articles-memory:v1';
/** The status route takes at most this many article IDs per request. */
export const SAVED_ARTICLE_STATUS_BATCH=200;

export interface SavedArticleRef{
 title:string;url?:string;articleId?:string;revisionId?:string;objectId?:string;publisher?:string;
 /** As stored on the saved article. Never filled with "now". */
 publishedAt?:string;
 savedAt:number;
}
/** An article that a person took off the list: one of its keys (savedArticleKeys) and when. */
export interface SavedArticleRemoval{key:string;at:number}
export const SAVED_REMOVALS_LIMIT=1000;
export type SavedArticleStatus={articleId:string;status:'available';revisionId:string;image?:string}|{articleId:string;status:'withdrawn'|'unknown'};

const asRecord=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};
const ID=/^[A-Za-z0-9._:-]{1,180}$/;
const PRIVATE_KINDS=new Set(['email','twitter']);
/** A text field within its bound, or missing. A longer value is left out, never cut. */
const text=(value:unknown,max:number)=>typeof value==='string'&&value.trim()&&value.trim().length<=max?value.trim():undefined;
const link=(value:unknown)=>{const url=text(value,4000);if(!url)return undefined;try{return /^https?:$/.test(new URL(url).protocol)?url:undefined;}catch{return undefined;}};
const id=(value:unknown)=>typeof value==='string'&&ID.test(value)?value:undefined;

/** One reference in a fixed field order, so a list read back compares equal to the list sent. Null for a bad shape. */
function cleanRef(value:unknown):SavedArticleRef|null{
 const row=asRecord(value),title=text(row.title,2000),savedAt=row.savedAt;
 if(!title||typeof savedAt!=='number'||!Number.isFinite(savedAt)||savedAt<0)return null;
 const articleId=id(row.articleId),revisionId=id(row.revisionId);
 // The article and its revision travel together: one without the other cannot open the article.
 const pair=articleId&&revisionId?{articleId,revisionId}:{};
 const url=link(row.url),objectId=id(row.objectId),publisher=text(row.publisher,300),publishedAt=text(row.publishedAt,64);
 return {title,...(url?{url}:{}),...pair,...(objectId&&articleId&&revisionId?{objectId}:{}),...(publisher?{publisher}:{}),...(publishedAt?{publishedAt}:{}),savedAt};
}
/** The exact list a record keeps, or null for any other shape (never repaired into a list). */
export function validSavedArticles(value:unknown):SavedArticleRef[]|null{
 if(!Array.isArray(value)||value.length>SAVED_ARTICLES_LIMIT)return null;
 const refs=value.map(cleanRef);
 return refs.every((ref):ref is SavedArticleRef=>ref!==null)?refs:null;
}

/** The reference of one saved item on this device (the Reader's `articles` store). Null for mail, posts and items
 * without a title. */
export function savedArticleRef(item:{content?:unknown;timestamp?:unknown;scope?:unknown}):SavedArticleRef|null{
 const article=asRecord(asRecord(item.content).article);
 if(PRIVATE_KINDS.has(article.sourceType))return null;
 return cleanRef({title:article.title,url:link(article.link)||link(article.url)||link(article.sourceUrl)||link(item.scope),
  articleId:article.canonicalArticleId,revisionId:article.canonicalRevisionId,objectId:article.canonicalObjectId,
  publisher:text(article.publisherDisplayName,300)||text(article.source,300)||text(article.siteName,300),publishedAt:article.pubDate,savedAt:item.timestamp});
}

const urlKey=(url:string)=>{try{const parsed=new URL(url);return 'url:'+parsed.hostname.toLowerCase().replace(/^www\./,'')+parsed.pathname.replace(/\/+$/,'')+parsed.search;}catch{return 'url:'+url;}};
export const savedArticleKeys=(ref:Pick<SavedArticleRef,'articleId'|'url'>)=>[...(ref.articleId?['article:'+ref.articleId]:[]),...(ref.url?[urlKey(ref.url)]:[])];
/** The newer reference wins; a field it lacks is taken from the older reference of the same article. */
function fill(newer:SavedArticleRef,older:SavedArticleRef):SavedArticleRef{
 const pair=newer.articleId?{}:older.articleId?{articleId:older.articleId,revisionId:older.revisionId,...(older.objectId?{objectId:older.objectId}:{})}:{};
 const objectId=!newer.objectId&&newer.articleId&&older.articleId===newer.articleId?older.objectId:undefined;
 return cleanRef({...newer,...pair,...(objectId?{objectId}:{}),url:newer.url||older.url,publisher:newer.publisher||older.publisher,publishedAt:newer.publishedAt||older.publishedAt})||newer;
}
/** One list from several: each article once (by canonical ID or link), newest saved first, at most 500. */
export function mergeSavedArticles(...lists:ReadonlyArray<readonly SavedArticleRef[]>):SavedArticleRef[]{
 const all=lists.flat().map((ref,order)=>({ref,order})).sort((a,b)=>b.ref.savedAt-a.ref.savedAt||a.order-b.order).map(item=>item.ref);
 const kept:SavedArticleRef[]=[],at=new Map<string,number>();
 for(const ref of all){
  const index=savedArticleKeys(ref).map(key=>at.get(key)).find(value=>value!==undefined);
  if(index===undefined){savedArticleKeys(ref).forEach(key=>at.set(key,kept.length));kept.push(ref);continue;}
  kept[index]=fill(kept[index],ref);
  savedArticleKeys(kept[index]).forEach(key=>{if(!at.has(key))at.set(key,index);});
 }
 return kept.slice(0,SAVED_ARTICLES_LIMIT);
}

/** Removals from several lists: the newest per key, newest first. A bad row is left out. */
export function mergeRemovals(...lists:ReadonlyArray<unknown>):SavedArticleRemoval[]{
 const at=new Map<string,number>();
 for(const row of lists.flatMap(list=>Array.isArray(list)?list:[]).map(asRecord))
  if(typeof row.key==='string'&&row.key.length<=4200&&/^(?:article|url):./.test(row.key)&&Number.isFinite(row.at)&&row.at>(at.get(row.key)??0))at.set(row.key,row.at);
 return [...at].map(([key,time])=>({key,at:time})).sort((a,b)=>b.at-a.at||(a.key<b.key?-1:1)).slice(0,SAVED_REMOVALS_LIMIT);
}
/** The list without the articles removed after they were saved. */
export function withoutRemoved(refs:readonly SavedArticleRef[],removed:readonly SavedArticleRemoval[]):SavedArticleRef[]{
 const at=new Map(removed.map(item=>[item.key,item.at]));
 return refs.filter(ref=>!savedArticleKeys(ref).some(key=>(at.get(key)??-1)>=ref.savedAt));
}

/** The readable sentence research and the record view show (appRecordText reads `summary`). */
export function savedArticlesSummary(refs:readonly SavedArticleRef[]){
 if(!refs.length)return 'Global Feed has no saved articles.';
 const named=refs.slice(0,3).map(ref=>`“${ref.title}”${ref.publisher?` (${ref.publisher})`:''}`);
 const list=named.length>1?named.slice(0,-1).join(', ')+' and '+named[named.length-1]:named[0];
 return `Global Feed has ${refs.length} saved ${refs.length===1?'article':'articles'}; the newest ${named.length===1?'is':'are'} ${list}.`;
}
export function savedArticlesItem(refs:readonly SavedArticleRef[],savedAt:number,removed:readonly SavedArticleRemoval[]=[]):AdapterItem{
 return {id:'saved-articles',type:RECORD_TYPE,scope:RECORD_TYPE,timestamp:savedAt,
  content:{title:`Global Feed saved articles (${refs.length})`,data:{schema:SAVED_ARTICLES_SCHEMA,savedAt,entries:refs,...(removed.length?{removed}:{}),summary:savedArticlesSummary(refs),basis:'operator_list'}},
  memoryContract:{record:'app_snapshot',labels:['Global Feed','Saved articles']}};
}
export function decodeSavedArticles(payload:unknown){
 const root=asRecord(payload),data=[asRecord(root.content).data,asRecord(asRecord(root.data).content).data,root.data].map(asRecord).find(item=>item.schema===SAVED_ARTICLES_SCHEMA);
 if(!data||typeof data.savedAt!=='number'||!Number.isFinite(data.savedAt))return null;
 const entries=validSavedArticles(data.entries);
 const removed=mergeRemovals(data.removed);
 return entries?{entries,savedAt:data.savedAt as number,...(removed.length?{removed}:{})}:null;
}

/** This device's copy of the list. `sentAt` is the list last queued to Memory or read from it; `pendingAt` marks a
 * send that has not been accepted yet (a failure, or a send cut off when the view closed). */
interface SavedArticlesCache{entries:SavedArticleRef[];removed?:SavedArticleRemoval[];sentAt?:number;pendingAt?:number}
type CacheStorage=Pick<Storage,'getItem'|'setItem'>;
export function readSavedArticlesCache(storage:CacheStorage):SavedArticlesCache{
 try{
  const value=asRecord(JSON.parse(storage.getItem(SAVED_ARTICLES_CACHE_KEY)||'{}'));
  const number=(key:string)=>typeof value[key]==='number'&&Number.isFinite(value[key])?{[key]:value[key] as number}:{};
  const removed=mergeRemovals(value.removed);
  return {entries:validSavedArticles(value.entries)||[],...(removed.length?{removed}:{}),...number('sentAt'),...number('pendingAt')};
 }catch{return {entries:[]};}
}
const writeCache=(storage:CacheStorage,cache:SavedArticlesCache)=>{try{storage.setItem(SAVED_ARTICLES_CACHE_KEY,JSON.stringify(cache));}catch{/* the copy only speeds up the next opening */}};

/** Takes one article off this device's copy of the list; the next sync tells Memory. */
export function removeFromSavedCache(article:Pick<SavedArticleRef,'articleId'|'url'>,storage:CacheStorage,now:number){
 const cache=readSavedArticlesCache(storage),removed=mergeRemovals(cache.removed,savedArticleKeys(article).map(key=>({key,at:now})));
 writeCache(storage,{...cache,entries:withoutRemoved(cache.entries,removed),removed});
}
/** Puts a reference on this device's copy of the list as saved now (Undo of a removal): always later than its removal,
 * also when the clock was set back in between. */
export function addToSavedCache(ref:SavedArticleRef,storage:CacheStorage,now:number){
 const cache=readSavedArticlesCache(storage),keys=new Set(savedArticleKeys(ref));
 const removedAt=Math.max(0,...(cache.removed||[]).filter(item=>keys.has(item.key)).map(item=>item.at));
 writeCache(storage,{...cache,entries:mergeSavedArticles([{...ref,savedAt:Math.max(now,removedAt+1)}],cache.entries)});
}

export interface SavedArticlesDeps{
 write(item:AdapterItem):Promise<unknown>;
 list(input:{limit:number;topic:string;signal?:AbortSignal}):Promise<RetainedAppRecordRef[]>;
 receive<T>(ref:RetainedAppRecordRef,decode:(payload:unknown)=>T|null,signal?:AbortSignal):Promise<ReceivedAppRecord<T>>;
 status(articleIds:string[],signal?:AbortSignal):Promise<SavedArticleStatus[]>;
 storage:CacheStorage;
 now():number;
}
// The adapter loads only when the list is read or sent, so the Feed and the Reader do not carry it at first view.
const adapter=()=>import('../../../platform/memory/adapter/appDataAdapter');
const receiver=()=>import('../../../platform/memory/adapter/appDataReceiver');
export const savedArticlesDeps=():SavedArticlesDeps=>({
 write:async item=>{
  const module=await adapter(),result=await module.writeAppMemory(module.planAppMemoryWrite(SAVED_ARTICLES_FEATURE,item));
  // Delivered from the bridge's journal now rather than at its next quiet moment.
  void module.flushAppMemory().catch(()=>undefined);
  return result;
 },
 list:async input=>(await receiver()).listRetainedAppRecords(SAVED_ARTICLES_FEATURE,input),
 receive:async(ref,decode,signal)=>(await receiver()).receiveAppRecord(ref,decode,signal),
 status:async(articleIds,signal)=>{
  const response=await fetch('/api/news/canonical/references/status',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({articleIds}),signal});
  if(!response.ok)throw Error('Unified Memory could not check the saved articles.');
  const body=asRecord(await response.json());
  return Array.isArray(body.items)?body.items as SavedArticleStatus[]:[];
 },
 storage:window.localStorage,
 now:Date.now,
});

export class SavedArticlesUnreadable extends Error{}
/** Memory's list, or null when Memory holds none. Throws when a list exists but cannot be read (withdrawn, or a format
 * this build does not know): the caller then sends nothing, so an unread list is never overwritten. */
export async function readSavedArticles(deps:SavedArticlesDeps=savedArticlesDeps(),signal?:AbortSignal){
 const [ref]=await deps.list({limit:1,topic:RECORD_TYPE,signal});
 if(!ref)return null;
 const received=await deps.receive(ref,decodeSavedArticles,signal);
 if(received.status!=='received')throw new SavedArticlesUnreadable(received.message);
 return received.value;
}

/** Sends one list. `stamp` is this send's pending mark: success clears it only if no later send replaced it. */
export async function retainSavedArticles(refs:readonly SavedArticleRef[],deps:SavedArticlesDeps=savedArticlesDeps(),removed:readonly SavedArticleRemoval[]=readSavedArticlesCache(deps.storage).removed||[]){
 const entries=validSavedArticles([...refs]);
 if(!entries)throw Error('The saved-articles list is not in a format Memory accepts; this device keeps its copy.');
 const savedAt=deps.now(),stamp=savedAt+Math.random();
 const gone=removed.length?{removed:[...removed]}:{};
 writeCache(deps.storage,{...readSavedArticlesCache(deps.storage),entries,...gone,pendingAt:stamp});
 const result=asRecord(await deps.write(savedArticlesItem(entries,savedAt,removed)));
 // Settings › Memory switched off for Global Feed: said, never called saved.
 if(result.status==='working-state'||result.status==='canonical-owner')throw Error(typeof result.reason==='string'?result.reason:'Unified Memory did not take the saved-articles list.');
 const now=readSavedArticlesCache(deps.storage);
 writeCache(deps.storage,{entries:now.entries,...(now.removed?{removed:now.removed}:{}),sentAt:savedAt,...(now.pendingAt!==undefined&&now.pendingAt!==stamp?{pendingAt:now.pendingAt}:{})});
 return savedAt;
}

export type SavedArticlesResult={state:'synced'|'sent'|'kept';entries:SavedArticleRef[]}|{state:'unavailable';entries:SavedArticleRef[];message:string};
const same=(a:readonly unknown[],b:readonly unknown[])=>JSON.stringify(a)===JSON.stringify(b);
/** Brings this device and Memory into step. Memory's list, this device's copy and the device's saved items are joined.
 * Nothing is sent when Memory already holds that list, or when this device queued the same list and Memory has not
 * taken it yet. Otherwise the joined list is sent: the first time this runs, that sends the device's items (backfill). */
export async function reconcileSavedArticles(local:readonly SavedArticleRef[],deps:SavedArticlesDeps=savedArticlesDeps(),signal?:AbortSignal):Promise<SavedArticlesResult>{
 const cache=readSavedArticlesCache(deps.storage);
 let retained:Awaited<ReturnType<typeof readSavedArticles>>;
 try{retained=await readSavedArticles(deps,signal);}
 catch(error){
  if(signal?.aborted)throw error;
  return {state:'unavailable',entries:withoutRemoved(mergeSavedArticles(cache.entries,local),cache.removed||[]),message:error instanceof SavedArticlesUnreadable?error.message:'Unified Memory could not be read.'};
 }
 signal?.throwIfAborted();
 const removed=mergeRemovals(retained?.removed,cache.removed),entries=withoutRemoved(mergeSavedArticles(retained?.entries||[],cache.entries,local),removed);
 if(retained&&same(entries,retained.entries)&&same(removed,retained.removed||[])){
  writeCache(deps.storage,{entries,...(removed.length?{removed}:{}),sentAt:Math.max(retained.savedAt,cache.sentAt||0)});
  return {state:'synced',entries};
 }
 const queued=cache.pendingAt===undefined&&cache.sentAt!==undefined&&cache.sentAt>(retained?.savedAt||0)&&same(entries,cache.entries)&&same(removed,cache.removed||[]);
 if(queued||!(entries.length||removed.length))return {state:'kept',entries};
 await retainSavedArticles(entries,deps,removed);
 return {state:'sent',entries};
}

/** Whether each article is still kept in Memory, and its current revision. Batches of 200; a local read only. */
export async function checkSavedArticles(refs:readonly SavedArticleRef[],deps:Pick<SavedArticlesDeps,'status'>=savedArticlesDeps(),signal?:AbortSignal){
 const ids=[...new Set(refs.flatMap(ref=>ref.articleId?[ref.articleId]:[]))],found=new Map<string,SavedArticleStatus>();
 for(let at=0;at<ids.length;at+=SAVED_ARTICLE_STATUS_BATCH){
  const batch=ids.slice(at,at+SAVED_ARTICLE_STATUS_BATCH);
  for(const item of await deps.status(batch,signal))if(batch.includes(item?.articleId))found.set(item.articleId,item);
  signal?.throwIfAborted();
 }
 return found;
}
