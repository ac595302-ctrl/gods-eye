import {useCallback,useEffect,useRef,useState} from 'react';
import {flushAppMemory,planAppMemoryWrite,writeAppMemory,type AdapterItem,type AdapterPlan} from '../../../../platform/memory/adapter/appDataAdapter';
import {listRetainedAppRecords,receiveAppRecord,type ReceivedAppRecord,type RetainedAppRecordRef} from '../../../../platform/memory/adapter/appDataReceiver';
import {normalizeWatchlistGroups} from './watchlistGroups';
import {validSavedViews} from './commandRegistry';
import {validHoldings} from './holdingsCsv';
import {validPaperAccount} from '../../shared/paperLedger';
import {validOptionScenarios} from '../../shared/optionsModel';
import {drawingsSummary,validChartDrawings,type ChartDrawing} from '../../shared/chartDrawings';
import {validWatchLayouts} from '../../shared/watchlistTable';

/** Stock Desk's saved lists (watchlist, watchlist groups, saved screens,
 * saved strategies, saved desk views, holdings, the paper account,
 * options scenarios and chart drawings) are canonical records: one record per list with a stable ID,
 * written and read back through the shared adapter. Browser storage is a cache.
 * Tickers stay typed instrument references whose listing is unresolved; nothing
 * here guesses an exchange, issuer or currency. */
export type StockListKind='watchlist'|'watchlist-groups'|'screeners'|'strategies'|'views'|'holdings'|'paper-account'|'option-scenarios'|'peer-lists'|'chart-drawings'|'watchlist-columns';
export const STOCK_LISTS_FEATURE='stock-desk-lists';
export const STOCK_LIST_SCHEMA='gods-eye.stock-desk-list.v1';
export const STOCK_LIST_MARKER_KEY='gods-eye:stock-desk:memory-retained:v1';
const LABEL:Record<StockListKind,string>={watchlist:'Watchlist','watchlist-groups':'Watchlist groups',screeners:'Saved screens',strategies:'Saved strategies',views:'Saved views',holdings:'Holdings','paper-account':'Paper account','peer-lists':'Peer lists','option-scenarios':'Options scenarios','chart-drawings':'Chart drawings','watchlist-columns':'Watchlist columns'};
const SYMBOL=/^[A-Z0-9.\-^=]{1,24}$/;
const asRecord=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};

function listSymbols(kind:StockListKind,items:unknown[]):string[]{
 const symbols=kind==='watchlist'?items:kind==='watchlist-groups'?items.flatMap(group=>Array.isArray(asRecord(group).symbols)?asRecord(group).symbols:[]):kind==='holdings'||kind==='chart-drawings'?items.map(item=>asRecord(item).symbol):kind==='peer-lists'?items.flatMap(item=>[asRecord(item).symbol,...(Array.isArray(asRecord(item).peers)?asRecord(item).peers:[])]):[];
 return [...new Set(symbols.filter((symbol):symbol is string=>typeof symbol==='string'&&SYMBOL.test(symbol)))].slice(0,400);
}
/** What is in a list, in words. A row in Unified Files shows this; without it every list read as the same note. */
function listSummary(kind:StockListKind,items:unknown[]):string{
 if(kind==='chart-drawings')return drawingsSummary(items as ChartDrawing[]);
 const symbols=kind==='paper-account'?listSymbols('holdings',items.flatMap(item=>Array.isArray(asRecord(item).trades)?asRecord(item).trades:[])):listSymbols(kind,items);
 // Lists that hold no symbols of their own are named by their entries.
 const names=symbols.length?symbols:items.map(item=>{const row=asRecord(item);return kind==='watchlist-columns'?row.list||'General':row.name||row.symbol;}).filter((name):name is string=>typeof name==='string'&&Boolean(name));
 return `${LABEL[kind]}: ${names.length?[...new Set(names)].join(', '):items.length?items.length+' saved':'empty'}.`;
}
/** Exact, bounded shapes per list. Anything else is unsupported, never repaired into a list. */
export function validStockList(kind:StockListKind,value:unknown):unknown[]|null{
 if(!Array.isArray(value))return null;
 if(kind==='watchlist')return value.length<=400&&value.every(symbol=>typeof symbol==='string'&&SYMBOL.test(symbol))?value:null;
 if(kind==='watchlist-groups'){const groups=normalizeWatchlistGroups(value);return groups.length===value.length?groups:null;}
 if(kind==='strategies')return value.length<=500&&value.every(item=>typeof asRecord(item).id==='string')?value:null;
 if(kind==='views')return validSavedViews(value);
 if(kind==='holdings')return validHoldings(value);
 // Peers the operator added to a company's peer table: the company and up to twelve other symbols.
 if(kind==='peer-lists')return value.length<=200&&value.every(item=>{const row=asRecord(item);return typeof row.symbol==='string'&&SYMBOL.test(row.symbol)&&Array.isArray(row.peers)&&row.peers.length<=12&&row.peers.every((peer:unknown)=>typeof peer==='string'&&SYMBOL.test(peer)&&peer!==row.symbol)&&new Set(row.peers).size===row.peers.length;})&&new Set(value.map(item=>asRecord(item).symbol)).size===value.length?value:null;
 if(kind==='option-scenarios')return validOptionScenarios(value);
 if(kind==='chart-drawings')return validChartDrawings(value);
 // The columns and the order of each list, by the list's name.
 if(kind==='watchlist-columns')return validWatchLayouts(value);
 // One account per list: its starting cash and every paper order with its fill.
 if(kind==='paper-account')return value.length===1&&validPaperAccount(value[0])?value:null;
 return value.length<=500&&value.every(item=>Object.keys(asRecord(item)).length>0)?value:null;
}
export function stockListItem(kind:StockListKind,items:unknown[],savedAt:number):AdapterItem{
 const symbols=listSymbols(kind,items);
 return {id:kind,type:'stock-'+kind,scope:'stock-desk-list:'+kind,timestamp:savedAt,
  content:{title:`Stock Desk ${LABEL[kind].toLowerCase()} (${items.length})`,data:{schema:STOCK_LIST_SCHEMA,kind,savedAt,items,
   instruments:symbols.map(symbol=>({symbol,providerNamespace:null,listing:'unresolved'})),
   // Search and research read a record's text: a list's symbols, or each drawing with its instrument and day.
   summary:listSummary(kind,items),
   basis:'operator_list',note:'Operator-saved list. A ticker is a research symbol, not a verified listing or issuer.'}},
  memoryContract:{record:'app_snapshot',labels:['Stock Desk',LABEL[kind]],
   ...(kind==='holdings'||kind==='paper-account'||kind==='chart-drawings'?{sensitivity:'sensitive' as const,
    policy:{modelProcessing:'local_only' as const,exportPolicy:'restricted' as const,
      allowedApplications:kind==='holdings'?[STOCK_LISTS_FEATURE,'alerts']:[STOCK_LISTS_FEATURE]}}:{})}};
}
export function decodeStockList(kind:StockListKind){
 return (payload:unknown)=>{
  const root=asRecord(payload),data=[asRecord(root.content).data,asRecord(asRecord(root.data).content).data,root.data].map(asRecord).find(item=>item.schema===STOCK_LIST_SCHEMA&&item.kind===kind);
  if(!data||!Number.isFinite(data.savedAt))return null;
  const items=validStockList(kind,data.items);
  return items?{items,savedAt:Number(data.savedAt)}:null;
 };
}

type Marker=Record<string,number>;
type MarkerStorage=Pick<Storage,'getItem'|'setItem'>;
const readMarker=(storage:MarkerStorage):Marker=>{try{const parsed=JSON.parse(storage.getItem(STOCK_LIST_MARKER_KEY)||'{}');return parsed&&typeof parsed==='object'?parsed:{};}catch{return {};}};
const writeMarker=(storage:MarkerStorage,kind:StockListKind,savedAt:number)=>{try{storage.setItem(STOCK_LIST_MARKER_KEY,JSON.stringify({...readMarker(storage),[kind]:savedAt}));}catch{/* the marker only avoids resending */}};
/** Lists changed on this device whose Memory write has not succeeded yet (a failed send, or a change made just before
 * the view closed). The next open sends them unless Memory holds a newer list (Fable review, 24 Nov 2026). */
export const STOCK_LIST_PENDING_KEY='gods-eye:stock-desk:memory-pending:v1';
const readPending=(storage:MarkerStorage):Record<string,number>=>{try{const parsed=JSON.parse(storage.getItem(STOCK_LIST_PENDING_KEY)||'{}');return parsed&&typeof parsed==='object'?parsed:{};}catch{return {};}};
const writePending=(storage:MarkerStorage,kind:StockListKind,at:number|null)=>{try{const next={...readPending(storage)};if(at===null)delete next[kind];else next[kind]=at;storage.setItem(STOCK_LIST_PENDING_KEY,JSON.stringify(next));}catch{/* best effort */}};
/** A change written to the device copy from outside the open view (a Recycle Bin restore): the next open sends it. */
function markEdited(storage:MarkerStorage,kind:StockListKind,now:number) {
 const stamp=Math.max(now,Math.floor(readPending(storage)[kind]||0)+1,Math.floor(readMarker(storage)[kind]||0)+1);
 writePending(storage,kind,stamp);
 return stamp;
}
export const markStockListEdited=(kind:StockListKind)=>markEdited(window.localStorage,kind,Date.now());

export interface StockListDeps{
 write:(plan:AdapterPlan)=>Promise<unknown>;
 flush?:(sourceId:string)=>Promise<void>;
 list:(input:{limit:number;topic:string;signal?:AbortSignal})=>Promise<RetainedAppRecordRef[]>;
 receive:<T>(ref:RetainedAppRecordRef,decode:(payload:unknown)=>T|null,signal?:AbortSignal)=>Promise<ReceivedAppRecord<T>>;
 storage:MarkerStorage;
 now:()=>number;
}
const defaults=():StockListDeps=>({write:writeAppMemory,flush:flushAppMemory,list:input=>listRetainedAppRecords(STOCK_LISTS_FEATURE,input),receive:receiveAppRecord,storage:window.localStorage,now:Date.now});

type ListSend={work:()=>Promise<number>;done:Promise<number>;resolve:(at:number)=>void;reject:(e:unknown)=>void;stamp:number};
type Writer={active:ListSend;next?:ListSend};
// One owner per list. A rapid edit replaces only the waiting copy. The
// inflight edition cannot clear the marker or win over a later edit.
const writers=new WeakMap<MarkerStorage,Map<StockListKind,Writer>>();
class ReplacedEdit extends Error {}
function enqueueList(storage:MarkerStorage,kind:StockListKind,stamp:number,work:()=>Promise<number>){
 let map=writers.get(storage);
 if(!map){map=new Map();writers.set(storage,map);}
 const owner=map.get(kind), latest=owner?.next||owner?.active;
 if(latest && stamp===latest.stamp)return latest.done;
 if(latest && stamp<latest.stamp)return Promise.reject(new ReplacedEdit());
 let resolve!:(at:number)=>void,reject!:(error:unknown)=>void;
 const done=new Promise<number>((yes,no)=>{resolve=yes;reject=no;});
 const job={work,stamp,done,resolve,reject};
 if(owner) {
  owner.next?.reject(new ReplacedEdit());
  owner.next=job;
 } else {
  const writer:Writer={active:job};
  map.set(kind,writer);
  void (async()=>{
   for(;;){
    const operation=writer.active;
    try{operation.resolve(await operation.work());}catch(error){operation.reject(error);}
    if(!writer.next){map.delete(kind);break;}
    writer.active=writer.next;
    writer.next=undefined;
   }
  })();
 }
 return job.done;
}
export async function retainStockList(kind:StockListKind,items:unknown[],deps:StockListDeps=defaults(),stamp?:number){
 const valid=validStockList(kind,items);
 if(!valid)throw Error(`This ${LABEL[kind].toLowerCase()} is not in a format Memory accepts; the device copy is kept.`);
 const claim=stamp??markEdited(deps.storage,kind,deps.now());
 const savedAt=stamp===undefined?claim:Math.max(Math.floor(stamp),(readMarker(deps.storage)[kind]||0)+1);
 const plan=planAppMemoryWrite(STOCK_LISTS_FEATURE,stockListItem(kind,valid,savedAt));
 if(plan.mode!=='retained')throw Error(plan.reason);
 return enqueueList(deps.storage,kind,claim,async()=>{
  const result=asRecord(await deps.write(plan));
  if(result.skipped||result.rejected)throw Error('Memory declined this list. The device copy is kept.');
  if(result.status==='stored-pending'||result.status==='session-pending'){
   if(!deps.flush || !plan.packet.id || plan.packet.id!==result.sourceId)throw Error('Waiting for Memory delivery.');
   await deps.flush(plan.packet.id);
   const confirmed=await readStockList(kind,deps);
   if(!confirmed || confirmed.savedAt!==savedAt || JSON.stringify(confirmed.items)!==JSON.stringify(valid))
    throw Error('Memory has not confirmed this edition of the list.');
  } else if(!result.receipt || (!result.objectId && !result.result?.source?.id)) {
   throw Error('Memory has not confirmed saving this list.');
  }
  if(savedAt>(readMarker(deps.storage)[kind]||0))writeMarker(deps.storage,kind,savedAt);
  if(readPending(deps.storage)[kind]===claim)writePending(deps.storage,kind,null);
  return savedAt;
 });
}
export async function readStockList(kind:StockListKind,deps:StockListDeps=defaults(),signal?:AbortSignal){
 const [ref]=await deps.list({limit:1,topic:'stock-'+kind,signal});
 if(!ref)return null;
 const received=await deps.receive(ref,decodeStockList(kind),signal);
 if(received.status!=='received')throw Error(received.message);
 return received.value;
}
/** On open: a newer Memory list (saved in another window or profile) replaces
 * the device copy; a device list never sent before is sent once. A default list
 * shown on a fresh profile is never sent, so it cannot overwrite saved work. */
export async function reconcileStockList(kind:StockListKind,local:{items:unknown[];saved:boolean;editedAt?:number;latest?:()=>unknown[]},apply:(items:unknown[])=>void,deps:StockListDeps=defaults(),signal?:AbortSignal){
 const initialPending=readPending(deps.storage)[kind]||0;
 const retained=await readStockList(kind,deps,signal);
 signal?.throwIfAborted();
 const current=()=>local.latest?.()??local.items;
 const marker=readMarker(deps.storage)[kind]||0,pending=readPending(deps.storage)[kind]||0;
 const editedAt=local.editedAt||0;
 if(pending && pending!==initialPending && pending!==editedAt)throw new ReplacedEdit();
 const localAt=Math.max(editedAt,pending);
 if(retained&&retained.savedAt>marker&&!(localAt>retained.savedAt)){
  if(localAt===retained.savedAt && JSON.stringify(current())!==JSON.stringify(retained.items))
    throw Error('A different edition of this list was saved at the same time.');
  apply(retained.items);
  writeMarker(deps.storage,kind,retained.savedAt);
  if(pending===readPending(deps.storage)[kind])writePending(deps.storage,kind,null);
  return {action:'applied' as const,items:retained.items};
 }
 if(localAt||(local.saved&&!marker&&local.items.length)){
  const items=current();
  if(!pending && editedAt)writePending(deps.storage,kind,editedAt);
  await retainStockList(kind,items,deps,localAt||undefined);
  signal?.throwIfAborted();
  return {action:'sent' as const,items};
 }
 return {action:'kept' as const,items:local.items};
}

/** A change that Memory did not take is said once for each list, until Memory takes it. */
const told=new Set<StockListKind>();
const tellPending=(kind:StockListKind)=>{if(told.has(kind))return;told.add(kind);void import('../../../../platform/notifications/notify').then(({notify})=>notify({featureId:'alco',level:'warning',passing:true,title:`${LABEL[kind]}: saved on this device only`,message:'Unified Memory did not take the change. It is sent again with the next change, or when you open Stock Desk again.'}));};

/** Keeps one list in step with Memory: read back on open, then send each real
 * change (debounced). Nothing is sent before the read-back finishes. */
export function useStockListMemory(kind:StockListKind,value:unknown[],apply:(items:unknown[])=>void,storageKey:string){
 const [initialText]=useState(()=>JSON.stringify(value));
 const state=useRef({ready:false,seen:initialText,editedAt:0,sending:0});
 const applyRef=useRef(apply);applyRef.current=apply;
 const initial=useRef(value),latest=useRef(value);latest.current=value;
 const [readyTick,setReadyTick]=useState(0);
 const send=useCallback((items:unknown[],stamp:number)=>{
  const current=state.current;
  if(!stamp||current.sending===stamp||readPending(window.localStorage)[kind]!==stamp)return;
  current.sending=stamp;
  void retainStockList(kind,items,defaults(),stamp).then(()=>{
   if(current.editedAt===stamp)current.editedAt=0;
   told.delete(kind);
  }).catch(error=>{
   if(error instanceof ReplacedEdit || current.editedAt!==stamp)return;
   tellPending(kind);
   console.warn(`Stock Desk ${LABEL[kind].toLowerCase()} is saved on this device; its Memory record is pending.`,error);
  }).finally(()=>{if(current.sending===stamp)current.sending=0;});
 },[kind]);
 useEffect(()=>{
  const owner=new AbortController();let saved=false;
  const current=state.current;
  current.ready=false;
  try{saved=window.localStorage.getItem(storageKey)!==null;}catch{saved=false;}
  void reconcileStockList(kind,{items:initial.current,saved,get editedAt(){return current.editedAt;},latest:()=>latest.current},items=>{
   current.seen=JSON.stringify(items);
   current.editedAt=0;
   applyRef.current(items);
  },defaults(),owner.signal).then(result=>{
   if(owner.signal.aborted)return;
   if(result.action==='sent'&&JSON.stringify(result.items)===current.seen&&!readPending(window.localStorage)[kind])current.editedAt=0;
   current.ready=true;
   setReadyTick(tick=>tick+1);
  }).catch(error=>{
   if(owner.signal.aborted)return;
   current.ready=true;
   setReadyTick(tick=>tick+1);
   if(error instanceof ReplacedEdit)return;
   if(readPending(window.localStorage)[kind])tellPending(kind);
   console.warn(`Stock Desk ${LABEL[kind].toLowerCase()}: Unified Memory is unavailable; the device copy is shown.`,error);
  });
  return ()=>owner.abort();
 },[kind,storageKey]);
 useEffect(()=>{
  const current=state.current,text=JSON.stringify(value);
  // Stamp the edit rather than the later callback. A → B → A is a real
  // edit while B is in flight. Closing the view cannot lose its intent.
  if(text!==current.seen){
   current.seen=text;
   current.editedAt=markStockListEdited(kind);
  }
  if(!current.ready||!current.editedAt)return;
  const stamp=current.editedAt;
  const timer=window.setTimeout(()=>send(value,stamp),600);
  return ()=>window.clearTimeout(timer);
 },[kind,value,readyTick,send]);
 useEffect(()=>()=>{if(state.current.ready)send(latest.current,state.current.editedAt);},[send]);
 // Callers whose own effects change the list (a paper fill) wait for this, so an automatic change is never taken for
 // an operator edit made during the read-back (Fable review, 24 Nov 2026).
 return readyTick>0;
}
