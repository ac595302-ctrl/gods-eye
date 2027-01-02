import type {EmbeddingIndexer,IndexRunReport} from './embeddingIndexer';
import type {EmbeddingProvider} from './embeddingProvider';

/** Keeps the meaning index current while it is on (21 Nov 2026). Before this, indexing ran only when the
 * operator pressed "Index next 25", so 2,896 of 10,257 retained articles had never been indexed and
 * meaning search could not return them. Local CPU only (no paid model); bounded runs of 25 sources at
 * background priority, so searches go first; stops when the index or this setting is turned off. */
export interface AutoIndexStatus{state:'off'|'waiting'|'indexing'|'up-to-date'|'unavailable'|'failed';lastRunAt?:string;lastReport?:Pick<IndexRunReport,'sources'|'indexed'|'skipped'|'failed'>;reason?:string}
export interface AutoIndexerOptions{
 indexer:Pick<EmbeddingIndexer,'enabled'|'busy'|'run'>&Partial<Pick<EmbeddingIndexer,'runLeads'|'runChanged'|'ensureChangesFrom'|'leadPassCompletedAt'>>;
 provider:Pick<EmbeddingProvider,'availability'>;
 /** Operator setting; default on while the index is on. */
 allowed:()=>boolean;
 /** Cheap marker of retained-record changes (counts and latest updates). After a full pass finds no work, passes
  * are skipped while it is unchanged: every pass reads each source's policy metadata (about 100 MB on the
  * operator store), which kept the backend busy every two minutes (seen 21 Nov on nov21p). */
 changeMarker?:()=>string;
 /** Full pass at least this often even without changes, so time-based policy expiry still sweeps vectors. */
 fullPassMs?:number;
 /** Keeps the last no-work marker across restarts, so a restart does not start a cold full pass. */
 idleState?:{load():{marker:string;at:number;pendingChanged?:boolean;retryAt?:number;retryFailures?:number}|undefined;save(value:{marker:string;at:number;pendingChanged?:boolean;retryAt?:number;retryFailures?:number}):void};
 /** How much background work the computer can afford: on battery or when hot, indexing waits (backgroundEnergy.ts). */
 /** Leave CPU headroom for the interactive map and reader on a visible desktop. */
 foreground?:()=>boolean;
 energy?:()=>'normal'|'reduced'|'paused';
 /** Called when a round of indexing ends (or every 200 records of a long one) and has added vectors: what compares
  * records by meaning reads them then, and needs no timer of its own. */
 onIndexed?:()=>void;
 firstDelayMs?:number;busyDelayMs?:number;idleDelayMs?:number;failureDelayMs?:number;batch?:number;
 setTimer?:(fn:()=>void,ms:number)=>{unref?:()=>void};clearTimer?:(timer:unknown)=>void;
}

/** The indexer's per-run scan cap (EmbeddingIndexer.run checks at most this many sources). */
const SCAN_WINDOW=1000;

export function createEmbeddingAutoIndexer(options:AutoIndexerOptions){
 const first=options.firstDelayMs??90_000,usualDelay=options.busyDelayMs??3_000,idle=options.idleDelayMs??120_000,waiting=Math.min(idle,120_000),failureDelay=options.failureDelayMs??600_000,usualBatch=options.batch??25;
 const setTimer=options.setTimer??((fn,ms)=>setTimeout(fn,ms)),clearTimer=options.clearTimer??((timer)=>clearTimeout(timer as ReturnType<typeof setTimeout>));
 let timer:unknown,stopped=false,running=false,leadsCompleteAt=0;
 // Marker read when the current pass began; when a pass ends with no work it becomes the idle marker.
 let passMarker:string|undefined,idleMarker:string|undefined,idleAt=0;const fullPass=options.fullPassMs??86_400_000;
 // When the current full pass started, and the change marker the last finished lead scan saw.
 let passStartedAt=0,leadsMarker:string|undefined;
 const changesOnly=Boolean(options.indexer.runChanged);
 // A stopped changed pass owns its old cursor until it succeeds. Keep that fact across restarts, even when the
 // inexpensive marker returns to its previous value, so a full pass cannot silently advance past the failed change.
 let pendingChanged=false,retryAt=0,retryFailures=0;
 const maxRetryDelay=Math.max(failureDelay,3_600_000);
 try{const saved=options.idleState?.load();if(saved&&typeof saved.marker==='string'&&Number.isFinite(saved.at)){
  idleMarker=saved.marker;idleAt=saved.at;if(changesOnly)leadsCompleteAt=saved.at;
  if(changesOnly&&saved.pendingChanged){pendingChanged=true;retryAt=Math.max(0,Math.min(Number(saved.retryAt)||0,Date.now()+maxRetryDelay));retryFailures=Math.max(0,Math.min(20,Math.floor(Number(saved.retryFailures)||0)));}
 }}catch{/* start with a full pass */}
 try{leadsCompleteAt=options.indexer.leadPassCompletedAt?.()??leadsCompleteAt;}catch{/* scan again in bounded pages */}
 const saveIdle=()=>{try{options.idleState?.save({marker:idleMarker??'',at:idleAt,...(pendingChanged?{pendingChanged:true,retryAt,retryFailures}:{})});}catch{/* kept in memory */}};
 const marker=()=>{try{return options.changeMarker?.();}catch{return undefined;}};
 const LEAD_RESCAN_MS=120_000,CHANGES_MS=600_000;
 let changedAt=Date.now();
 let status:AutoIndexStatus={state:'waiting'},gained=0;
 const schedule=(ms:number)=>{if(stopped)return;if(timer)clearTimer(timer);const handle=setTimer(()=>void tick(),ms);handle?.unref?.();timer=handle;};
 const deferChanged=(reason:string,lastReport?:AutoIndexStatus['lastReport'])=>{
  pendingChanged=true;retryFailures=Math.min(20,retryFailures+1);
  const delay=Math.min(maxRetryDelay,failureDelay*2**(retryFailures-1));
  retryAt=Date.now()+delay;status={state:'failed',reason,lastRunAt:new Date().toISOString(),...(lastReport?{lastReport}:{})};
  saveIdle();schedule(delay);
 };
 async function tick(){
  timer=undefined;
  if(stopped||running)return;
  if(!options.indexer.enabled||!options.allowed()){status={...status,state:'off'};return schedule(idle);}
  const foreground=options.foreground?.()??false;
  const batch=foreground?Math.min(5,usualBatch):usualBatch;
  const busyDelay=foreground?Math.max(6_000,usualDelay):usualDelay;
  const energy=options.energy?.()??'normal';
  if(energy!=='normal'){status={...status,state:'waiting',reason:energy==='paused'?'Waits until this computer is cooler.':'Waits until this computer is plugged in.'};return schedule(waiting);}
  if(status.reason&&status.state==='waiting'){const {reason:_waited,...rest}=status;status=rest;}
  // An operator-started run owns the indexer; check again shortly.
  if(options.indexer.busy)return schedule(busyDelay*5);
  if(pendingChanged&&Date.now()<retryAt)return schedule(retryAt-Date.now());
  const availability=await options.provider.availability().catch(()=>({available:false,reason:'The local model could not be checked.'} as {available:boolean;reason?:string;downloadRequired?:boolean}));
  if(!availability.available||availability.downloadRequired){status={state:'unavailable',reason:availability.reason||'The local model is not ready.'};return schedule(failureDelay);}
  const current=marker();
  if(!pendingChanged&&current!==undefined&&current===idleMarker&&Date.now()-idleAt<fullPass){if(status.state!=='failed')status={...status,state:'up-to-date'};return schedule(idle);}
  if(passMarker===undefined){passMarker=current;passStartedAt=Date.now();}
  running=true;status={...status,state:'indexing'};const lastRun=status.lastRunAt;
  try{
   // Leads first: every record gets a title-and-summary vector before full-body passages are indexed. The scan reads
   // every source, so it runs once, then at the full-pass interval: what changes between is indexed by the changed pass
   // below. Until 30 Nov 2026 it ran again after every change, and the news collector changes Memory each minute, so the
   // backend read all 160,000 sources over and over (20 MB/s from disk with the app idle).
   const leadsDue=!leadsCompleteAt||Date.now()-leadsCompleteAt>=fullPass||(!changesOnly&&Date.now()-leadsCompleteAt>=LEAD_RESCAN_MS&&leadsMarker!==current);
   if(!pendingChanged&&options.indexer.runLeads&&leadsDue){
    const leads=await options.indexer.runLeads(foreground?20:120);
    // A scan that reached the last source completes the title pass, also when it wrote titles on the way (3 Dec 2026:
    // it went back to the first source whenever the last scan wrote any; new articles arrive every minute, so a scan of
    // every source followed the last one all day and the full pass never came). Later records go to the changed pass.
    if(leads.exhausted){leadsCompleteAt=Date.now();leadsMarker=current;}
    if(leads.leads>0||!leads.exhausted){
     status={state:'indexing',lastRunAt:new Date().toISOString(),lastReport:{sources:leads.checked,indexed:leads.leads,skipped:0,failed:0}};
     return schedule(busyDelay);
    }
   }
   // Between full passes, only what changed since (native, 28 Nov 2026: rechecking every source on each change held the
   // backend in SQLite reads about 30% of an idle minute). During a full pass too, now and then: the pass looks at sources,
   // and a change of a record bound to one is seen here only.
   const settled=Boolean(idleAt)&&Date.now()-idleAt<fullPass;
   if(options.indexer.runChanged&&(pendingChanged||settled||Date.now()-changedAt>=CHANGES_MS)){
    let changed:Awaited<ReturnType<NonNullable<typeof options.indexer.runChanged>>>;
    try{changed=await options.indexer.runChanged(batch);}catch(error){
     if([429,503,504].includes(Number((error as {statusCode?:number})?.statusCode)))
      return deferChanged(error instanceof Error?error.message:'The meaning index will retry.');
     throw error;
    }
    const lastReport={sources:changed.sources,indexed:changed.indexed,skipped:changed.skipped,failed:changed.failed};
    if(changed.stoppedEarly){
     pendingChanged=true;
     if(changed.failed){
      return deferChanged(changed.errors[0]||'The meaning index will retry.',lastReport);
     }
     retryAt=Date.now()+busyDelay*5;status={state:'waiting',lastRunAt:new Date().toISOString(),lastReport};
     saveIdle();return schedule(busyDelay*5);
    }
    retryAt=0;retryFailures=0;
    if(changed.more){
     if(!pendingChanged){pendingChanged=true;saveIdle();}
     status={state:'indexing',lastRunAt:new Date().toISOString(),lastReport};return schedule(busyDelay);
    }
    const wasPending=pendingChanged;pendingChanged=false;changedAt=Date.now();
    status={state:changed.failed?'failed':settled?'up-to-date':'indexing',...(changed.failed?{reason:changed.errors[0]||'Some records could not be indexed.'}:{}),lastRunAt:new Date().toISOString(),lastReport};
    if(settled){idleMarker=current;passMarker=undefined;saveIdle();return schedule(changed.failed?failureDelay:idle);}
    if(wasPending)saveIdle();
    if(changed.sources)return schedule(changed.failed?failureDelay:busyDelay);
   }
   const report=await options.indexer.run(batch,undefined,'all',{wrap:false});
   // A run scans at most 1,000 sources from its saved position. A window of already-indexed sources reports
   // no work but is not the end: keep scanning soon (seen 21 Nov: 5,078 sources waited behind such windows).
   // The pass ends where the run reached the last source (3 Dec 2026: runs wrapped to the first source, so a pass
   // never ended and the backend read 2 MB every 3 s with nobody at the computer).
   const more=!report.passEnded&&(report.sources>0||report.checked>=SCAN_WINDOW);
   status={state:more?'indexing':'up-to-date',lastRunAt:new Date().toISOString(),lastReport:{sources:report.sources,indexed:report.indexed,skipped:report.skipped,failed:report.failed}};
   if(!more){idleMarker=passMarker;idleAt=Date.now();passMarker=undefined;
    // Keep any earlier saved change cursor, including work that arrived during a lead pass resumed after restart.
    try{options.indexer.ensureChangesFrom?.(new Date(passStartedAt||idleAt).toISOString());}catch{/* the next full pass covers it */}
    if(idleMarker!==undefined)try{options.idleState?.save({marker:idleMarker,at:idleAt});}catch{/* kept in memory */}}
   schedule(more?busyDelay:idle);
  }catch(error){
   const reason=error instanceof Error?error.message:String(error);
   // A concurrent manual run or a turned-off index is not a failure.
   if(/already in progress|is off/i.test(reason)){status={...status,state:'waiting'};schedule(busyDelay*5);}
   else{status={state:'failed',reason,lastRunAt:new Date().toISOString()};schedule(failureDelay);}
  }finally{
   running=false;
   if(status.lastRunAt!==lastRun)gained+=status.lastReport?.indexed||0;
   if(gained&&(status.state==='up-to-date'||status.state==='failed'||gained>=200)){gained=0;try{options.onIndexed?.();}catch{/* a reader never stops the index */}}
  }
 }
 return {
  start(){stopped=false;schedule(first);},
  /** Re-check soon, e.g. after the operator turns the index on. */
  nudge(){idleMarker=undefined;passMarker=undefined;if(!stopped&&!running)schedule(options.foreground?.()?Math.max(6_000,usualDelay):usualDelay);},
  stop(){stopped=true;if(timer)clearTimer(timer);timer=undefined;},
  running:()=>running,
  status:()=>status,
 };
}
