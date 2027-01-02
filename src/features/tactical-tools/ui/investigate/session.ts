import {noJson} from '../../../../shared/noJson';
import {useSyncExternalStore} from 'react';
import type {PageComparison,ToolId,ToolResult,UsernameHit} from '../../contracts/investigate';
import { trackRunningWork } from '../../../../platform/sessions/runningWork';
import {parseSavedFindingLaunch,readSavedFinding,type SavedFindingRef} from './savedFinding';
import {normalizeSearchKey,recordSearch,removeSearch,type SearchHistoryEntry} from '../../../unified-memory/searchHistory/searchHistory';
import {INVESTIGATE_TOOLS,type InvestigatePane} from './tools';

/** Why a look-up gave no result; each asks for something else to do next. `asked`: the value was refused. */
export type TroubleKind='offline'|'limit'|'asked'|'stopped'|'source';
type Runnable=Exclude<ToolId,'mail'|'shadow'>;
/** fromMemory: a finding opened again from Unified Memory; nothing was looked up. */
export interface ToolRun{/** The feature that asked, when it was not Tactical Tools: it shows the answer itself. */askedIn?:'lens';id:string;tool:ToolId;subject:string;state:'running'|'done'|'failed';fromMemory?:{recordId:string;version:string};error?:string;trouble?:TroubleKind;options?:Record<string,unknown>;result?:ToolResult<any>;progress?:{checked:number;total:number};found:UsernameHit[];startedAt:number;saved?:{recordId:string};saving?:boolean;saveError?:string;comparison?:{state:'running'|'done'|'failed';error?:string;value?:PageComparison}}
/** The look-ups of this visit, kept while the operator moves around the app. Saving to Memory is a separate choice.
 * drafts: what is typed in each tool's field and not looked up yet, so a change of tool loses nothing. note: why the
 * person is on this tool when they did not choose it. */
interface State{runs:ToolRun[];open:Partial<Record<ToolId,string>>;drafts:Partial<Record<InvestigatePane,string>>;note?:{pane:InvestigatePane;text:string}}
let state:State={runs:[],open:{},drafts:{}};
/** Results held at once. The largest kind (a page with 3,000 archived versions) takes about 0.4 MB. */
const MOST=12;
const listeners=new Set<()=>void>(),owners=new Map<string,AbortController>();
const set=(change:Partial<State>)=>{state={...state,...change};for(const listener of listeners)listener();reportToolWork();};
/** Look-ups keep running while the person moves around the app; the sidebar shows them on Tactical Tools. */
const reported=new Set<string>();
function reportToolWork(){const running=new Set(state.runs.filter(run=>run.state==='running'&&!run.fromMemory).map(run=>run.id));
 for(const run of state.runs)if(running.has(run.id)){reported.add(run.id);trackRunningWork(`tools:${run.id}`,true,{feature:run.askedIn||'tools',label:`Look-up: ${run.subject}`,life:'app',host:{kind:'app',feature:run.askedIn||'tools'},stop:()=>stopRun(run.id)});}
 // Its end is told to a person who left; a look-up that they stopped or took away says nothing.
 for(const id of [...reported])if(!running.has(id)){reported.delete(id);const run=state.runs.find(item=>item.id===id);
  trackRunningWork(`tools:${id}`,false,undefined,!run||run.trouble==='stopped'?null:run.state==='failed'?{title:`The look-up of ${run.subject} did not finish`,message:run.error,failed:true}:{title:`The look-up of ${run.subject} is ready`});}}
export const useInvestigations=<T,>(select:(value:State)=>T)=>useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener);},()=>select(state));
const patch=(id:string,change:Partial<ToolRun>)=>set({runs:state.runs.map(run=>run.id===id?{...run,...change}:run)});
/** What a part of Tactical Tools keeps for its next opening is dropped here when the feature closes. */
const emptied=new Set<()=>void>();
export const whenToolsClose=(empty:()=>void)=>{emptied.add(empty);};
let opened=0;
/** The feature is open, once for each window that shows it. When the last one closes, only its last place stays (22 Dec
 * 2026: memory at rest): the tool that was open with its result and its typed text, and what still runs or is being
 * saved. The names of the others stay in the search history; a saved one opens from Unified Memory. */
export function toolsOpened(lastPane:()=>InvestigatePane){
 opened++;
 // Checked a moment later: a feature that moves to another window closes and opens in the same instant.
 return()=>{opened--;setTimeout(()=>{
  if(opened)return;
  for(const empty of emptied)empty();
  const pane=lastPane(),own=pane==='directory'?undefined:state.open[pane],draft=state.drafts[pane];
  set({runs:state.runs.filter(run=>run.id===own||run.state==='running'||run.saving),open:own?{[pane]:own}:{},drafts:draft===undefined?{}:{[pane]:draft},note:undefined});
 },0);};
}
export const openRun=(tool:ToolId,id:string)=>set({open:{...state.open,[tool]:id},drafts:{...state.drafts,[tool]:undefined},note:undefined});
export const setDraft=(pane:InvestigatePane,value:string|undefined)=>set({drafts:{...state.drafts,[pane]:value},...(state.note?.pane===pane?{note:undefined}:{})});
/** Fills a tool's field with a value from elsewhere, and says why; nothing is looked up. */
export const handOver=(pane:InvestigatePane,value:string,text?:string)=>set({drafts:{...state.drafts,[pane]:value},note:text?{pane,text}:undefined,...(pane==='directory'?{}:{open:{...state.open,[pane]:undefined}})});
export function removeRun(id:string){owners.get(id)?.abort();owners.delete(id);set({runs:state.runs.filter(run=>run.id!==id)});}
export function stopRun(id:string){owners.get(id)?.abort();const run=state.runs.find(item=>item.id===id);if(run?.state==='running')patch(id,{state:'failed',trouble:'stopped',error:'You stopped this look-up.'});}
/** This feature's name in the app's search history. */
const HISTORY='tactical-tools';
const TROUBLE:Record<number,TroubleKind>={400:'asked',404:'asked',429:'limit',503:'offline'};
const failure=(message:string,trouble:TroubleKind)=>Object.assign(Error(message),{trouble});
async function answer<T>(response:Response):Promise<T>{const body=await response.json().catch(noJson);if(!response.ok)throw failure(body.error||'This look-up did not finish.',TROUBLE[response.status]||'source');return body as T;}
/** What went wrong, in words. A request that never got an answer has only the browser's own text, which helps nobody. */
function troubleOf(error:unknown,fallback:string):{error:string;trouble:TroubleKind}{
 const known=(error as {trouble?:TroubleKind})?.trouble;
 if(known)return {error:(error as Error).message,trouble:known};
 if(typeof navigator!=='undefined'&&navigator.onLine===false)return {error:'This computer is offline. Connect it, then try again.',trouble:'offline'};
 return {error:error instanceof TypeError||!(error instanceof Error)?fallback:error.message,trouble:'source'};
}
const post=(path:string,body:unknown,signal?:AbortSignal)=>fetch(`/api/tools/investigate/${path}`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});

function begin(tool:ToolId,subject:string,options?:Record<string,unknown>,askedIn?:ToolRun['askedIn']):[string,AbortSignal]{
 for(const run of state.runs)if(run.tool===tool&&run.state==='running')stopRun(run.id);
 const id=`${tool}-${Date.now()}-${Math.round(performance.now())}`,owner=new AbortController();
 owners.set(id,owner);
 set({runs:[{id,tool,subject,state:'running' as const,found:[],startedAt:Date.now(),...(options&&Object.keys(options).length?{options}:{}),...(askedIn?{askedIn}:{})},...state.runs].slice(0,MOST),open:{...state.open,[tool]:id},drafts:{...state.drafts,[tool]:undefined},note:undefined});
 return [id,owner.signal];
}
/** A look-up asked for from elsewhere (the Overview, a recent one, a button in another result): the same one from the
 * last ten minutes is shown again, so nothing is asked twice. The Look up button of a tool always asks. */
const FRESH=10*60_000;
export function lookUp(tool:Runnable,subject:string,options:Record<string,unknown>={},askedIn?:ToolRun['askedIn']){
 const same=(run:ToolRun)=>run.tool===tool&&run.state==='done'&&!run.fromMemory&&Date.now()-run.startedAt<FRESH&&normalizeSearchKey(run.subject)===normalizeSearchKey(subject)&&JSON.stringify(run.options||{})===JSON.stringify(options);
 const known=state.runs.find(same);
 if(known)return openRun(tool,known.id);
 return void runTool(tool,subject,options,askedIn);
}
export async function runTool(tool:Runnable,subject:string,options:Record<string,unknown>={},askedIn?:ToolRun['askedIn']){
 const [id,signal]=begin(tool,subject,options,askedIn);
 // Kept with the other recent searches of the app, in Unified Memory: sensitive, and only for models on this computer.
 recordSearch(HISTORY,subject,undefined,Date.now(),tool);
 try{
  const response=await post(tool,{subject,...options},signal);
  if(tool!=='username'||!response.ok||!response.body){patch(id,{result:await answer<ToolResult>(response),state:'done'});return;}
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='',result:ToolResult|undefined;
  for(;;){
   const {value,done}=await reader.read();
   buffer+=value||'';
   let end:number;
   while((end=buffer.indexOf('\n'))>=0){
    const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
    if(!line.trim())continue;
    const event=JSON.parse(line);
    if(event.type==='progress'){const run=state.runs.find(item=>item.id===id);patch(id,{progress:{checked:event.checked,total:event.total},...(event.hit&&run?{found:[...run.found,event.hit]}:{})});}
    else if(event.type==='result')result=event.result;
    else if(event.type==='error')throw failure(event.error,/connection/i.test(event.error)?'offline':'source');
   }
   if(done)break;
  }
  if(!result)throw Error('The look-up stopped before it finished.');
  patch(id,{result,state:'done'});
 }catch(error){if(!signal.aborted)patch(id,{state:'failed',...troubleOf(error,'This look-up did not finish. Try it again.')});}
 finally{owners.delete(id);}
}
export const retryRun=(run:ToolRun)=>run.fromMemory?void openRecent({key:run.id,tool:run.tool,label:run.subject,subject:run.subject,at:run.startedAt,savedId:run.fromMemory.recordId}):void runTool(run.tool as Runnable,run.subject,run.options,run.askedIn);
/** A finding saved to Unified Memory, opened again as it was saved (18 Dec 2026). No look-up runs and nothing is
 * saved again; a finding already open is shown, not read twice. */
export async function openSavedFinding(ref:SavedFindingRef){
 const id=`${ref.tool}-saved-${crypto.randomUUID()}`,owner=new AbortController();
 owners.set(id,owner);
 set({runs:[{id,tool:ref.tool,subject:ref.subject,state:'running' as const,fromMemory:{recordId:ref.recordId,version:ref.namespace},found:[],startedAt:Date.now()},...state.runs].slice(0,MOST),open:{...state.open,[ref.tool]:id},drafts:{...state.drafts,[ref.tool]:undefined},note:undefined});
 try{
  const result=await readSavedFinding(ref,owner.signal);
  if(result.tool!==ref.tool)throw Error('The saved finding is from another tool.');
  patch(id,{result,subject:result.subject,state:'done',saved:{recordId:ref.recordId},startedAt:Date.parse(result.retrievedAt)||Date.now()});
 }catch(error){if(!owner.signal.aborted)patch(id,{state:'failed',...troubleOf(error,'The saved finding could not be read.')});}
 finally{owners.delete(id);}
}
/** A result worked out on this computer. */
export function addLocal(result:ToolResult<any>){const [id]=begin(result.tool,result.subject);owners.delete(id);patch(id,{result,state:'done'});}
export async function saveRun(run:ToolRun,lens?:{imageId:string;signal:AbortSignal}):Promise<string|undefined>{
 if(run.saved)return run.saved.recordId;
 if(!run.result||run.saving)return;
 patch(run.id,{saving:true,saveError:undefined});
 try{
  // The data the tool's visuals are drawn from goes with the finding (Memory keeps up to 900 KB of it).
  const saved=await answer<{recordId:string}>(await (lens?
   fetch('/api/lens/pictures/'+encodeURIComponent(lens.imageId)+'/lookup-result',{method:'POST',credentials:'same-origin',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(run.result),signal:lens.signal}):post('save',run.result)));
  patch(run.id,{saved,saving:false});
  // The search leads back to what was saved from it. The time is the look-up's own, so it does not count as a second one.
  if(run.tool!=='mail'&&run.tool!=='shadow')recordSearch(HISTORY,run.subject,{id:saved.recordId,label:run.result.title},run.startedAt,run.tool);
  window.dispatchEvent(new CustomEvent('world-memory:invalidated'));
  return saved.recordId;
 }catch(error){patch(run.id,{saving:false,saveError:troubleOf(error,'Unified Memory did not confirm this save. Check Unified Files for the record.').error});}
}
export async function compareVersions(run:ToolRun,from:string,to:string){
 patch(run.id,{comparison:{state:'running'}});
 try{patch(run.id,{comparison:{state:'done',value:await answer<PageComparison>(await post('history/compare',{url:run.result!.extra.url,from,to}))}});}
 catch(error){patch(run.id,{comparison:{state:'failed',error:troubleOf(error,'The two versions could not be compared. Try again.').error}});}
}

/** One recent look-up: a result of this visit, or a search kept from an earlier one. */
export interface RecentLookup{key:string;tool:ToolId;label:string;subject:string;at:number;runId?:string;savedId?:string;historyKey?:string}
const KINDS=new Set<string>(INVESTIGATE_TOOLS.map(tool=>tool.id));
/** Newest first, each subject once per tool. A result of this visit is preferred: it opens without a new look-up. */
export function recentLookups(runs:readonly ToolRun[],entries:readonly SearchHistoryEntry[],tool?:ToolId):RecentLookup[]{
 const found=new Map<string,RecentLookup>();
 for(const run of runs){
  if(tool&&run.tool!==tool)continue;
  const key=`${run.tool}:${normalizeSearchKey(run.subject)}`;
  if(!found.has(key))found.set(key,{key,tool:run.tool,label:run.result?.title||run.subject,subject:run.subject,at:run.startedAt,runId:run.id});
 }
 for(const entry of entries){
  if(!entry.kind||!KINDS.has(entry.kind)||(tool&&entry.kind!==tool))continue;
  const key=`${entry.kind}:${normalizeSearchKey(entry.query)}`,known=found.get(key);
  if(known){known.historyKey=entry.key;known.savedId=entry.related[0]?.id;}
  else found.set(key,{key,tool:entry.kind as ToolId,label:entry.query,subject:entry.query,at:entry.lastAt,historyKey:entry.key,savedId:entry.related[0]?.id});
 }
 return [...found.values()].sort((a,b)=>b.at-a.at);
}
/** Saved recents are re-read by exact ID; selecting one never starts an external lookup. */
export async function openRecent(item:RecentLookup){
 const run=item.runId&&state.runs.find(value=>value.id===item.runId);
 const savedId=item.savedId||run?.fromMemory?.recordId||run?.saved?.recordId;
 if(savedId){
  const id=`${item.tool}-saved-${crypto.randomUUID()}`,owner=new AbortController();
  owners.set(id,owner);
  set({runs:[{id,tool:item.tool,subject:item.subject,state:'running' as const,fromMemory:{recordId:savedId,version:''},found:[],startedAt:Date.now()},...state.runs].slice(0,MOST),open:{...state.open,[item.tool]:id},drafts:{...state.drafts,[item.tool]:undefined},note:undefined});
  try{
   const response=await fetch(`/api/world-memory/objects/by-ids?ids=${encodeURIComponent(savedId)}`,{credentials:'same-origin',signal:owner.signal});
   if(!response.ok)throw Error('The saved finding is unavailable. Try reading it again.');
   const found=await response.json(),object=Array.isArray(found?.objects)?found.objects.find((value:{id?:unknown})=>value?.id===savedId):undefined,metadata=object?.metadata||{};
   const ref=parseSavedFindingLaunch({finding:{recordId:object?.id,sourceId:metadata.originSourceId,namespace:metadata.result,tool:metadata.tool,subject:metadata.subject}});
   if(!ref||ref.tool!==item.tool)throw Error('The saved finding is unavailable or cannot be read. Try reading it again.');
   const result=await readSavedFinding(ref,owner.signal);
   if(result.tool!==ref.tool)throw Error('The saved finding is from another tool.');
   if(!owner.signal.aborted)patch(id,{fromMemory:{recordId:ref.recordId,version:ref.namespace},result,subject:result.subject,state:'done',saved:{recordId:ref.recordId},startedAt:Date.parse(result.retrievedAt)||Date.now()});
  }catch{if(!owner.signal.aborted)patch(id,{state:'failed',trouble:'source',error:'The saved finding could not be read from Memory. Try reading this saved record again.'});}
  finally{owners.delete(id);}
  return;
 }
 if(item.runId)return openRun(item.tool,item.runId);
 if(item.tool!=='mail'&&item.tool!=='shadow')lookUp(item.tool,item.subject,item.tool==='domain'?{visit:false}:{});
}
export function forgetRecent(item:RecentLookup){
 for(const run of state.runs)if(run.tool===item.tool&&normalizeSearchKey(run.subject)===normalizeSearchKey(item.subject))removeRun(run.id);
 if(item.historyKey)removeSearch(HISTORY,item.historyKey);
}
