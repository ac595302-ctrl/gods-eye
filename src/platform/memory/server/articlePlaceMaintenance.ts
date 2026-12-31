import type {IntelRuntimeStore} from './intelRuntimeStore';
import {yieldToForeground} from '../../../server/foregroundPriority';
import {backgroundEnergy} from '../../../server/power/backgroundEnergy';
import fs from 'node:fs';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {ARTICLE_PLACE_RESOLVER_VERSION,type ArticlePlaceResult} from '../../../features/world-map/runtime/geographic-data/articlePlace';
import {onNewsRevisionCreated} from './newsRevisionSignal';
import {namedBackgroundWork} from '../../process/server/backgroundWork';

/** Where the last pass got to (3 Dec 2026). Each app start used to begin a new pass from the first revision, reading
 * every title, summary and body only to find their places already current: on the operator's Mac about 20 minutes of
 * reading at 0.4-1.6 MB/s after every start. The point reached is kept with the resolver version that made it; a start
 * goes on from there. A new resolver version, or a week since that sweep began, starts from the first row again (a
 * store rewrite can renumber rows). */
export interface PlaceProgress{load():number|undefined;save(rowid:number):void}
const FULL_PASS_MS=7*86_400_000;
export function placeProgressFile(file=godsEyeDataPath('article-places.json'),version=ARTICLE_PLACE_RESOLVER_VERSION,now=()=>Date.now()):PlaceProgress{
  // When the sweep that began at the first row started; rows up to the saved one were checked since then.
  let sweepStartedAt=0;
  return {
    load(){
      try{
        const value=JSON.parse(fs.readFileSync(file,'utf8')),started=Number(value?.sweepStartedAt)||0;
        if(value?.resolver===version&&Number.isSafeInteger(value.rowid)&&value.rowid>0&&now()-started<FULL_PASS_MS){sweepStartedAt=started;return value.rowid;}
      }catch{/* no saved point */}
      sweepStartedAt=now();
      return undefined;
    },
    save(rowid){try{fs.writeFileSync(file,JSON.stringify({resolver:version,rowid,sweepStartedAt}),{mode:0o600});}catch{/* the next start reads from the first row */}},
  };
}

type PlaceStore=Pick<IntelRuntimeStore,'readCanonicalNewsPlacePage'|'writeCanonicalNewsRevisionPlaces'> & Partial<Pick<IntelRuntimeStore,'path'>>;
export interface CanonicalNewsPlaceBackfillResult{dryRun:boolean;scanned:number;updated:number;unchanged:number;skipped:number;resolved:number;needsReview:number;unresolved:number;hasMore:boolean;nextCursor:string|null;complete:boolean;nextRowid?:number}

let running=false;
/** F-008: resolve the place named by retained News revisions, one bounded page per call.
 * Deterministic: no model, network or paid call. The city catalogue is released between runs,
 * so a run loads it only when a page has work and gives it back afterwards. Runs are
 * serialized so one run's release can never empty the catalogue under another. */
export async function recomputeCanonicalNewsRevisionPlaces(store:PlaceStore,input:{dryRun?:boolean;limit?:number;cursor?:string;onlyMissing?:boolean;afterRowid?:number}={}):Promise<CanonicalNewsPlaceBackfillResult>{
  if(running)throw Object.assign(new Error('A place recompute is already running.'),{statusCode:409});
  running=true;
  let toRelease:{releaseNewsCityGazetteer():void}|undefined;
  try{
    const dryRun=input.dryRun!==false;
    // The page and writes are bounded. Resolution yields between small groups.
    const limit=Math.max(1,Math.min(Number(input.limit||200),1_000));
    const page=store.readCanonicalNewsPlacePage({limit,cursor:input.cursor,onlyMissing:input.onlyMissing,afterRowid:input.afterRowid});
    const result:CanonicalNewsPlaceBackfillResult={dryRun,scanned:page.revisions.length,updated:0,unchanged:0,skipped:0,resolved:0,needsReview:0,unresolved:0,hasMore:page.hasMore,nextCursor:page.nextCursor,complete:!page.hasMore,...('nextRowid' in page&&typeof page.nextRowid==='number'?{nextRowid:page.nextRowid}:{})};
    const pending=page.revisions.filter(revision=>{
      if(revision.current){result.unchanged+=1;return false;}
      if(!revision.title.trim()&&!revision.summary.trim()){result.skipped+=1;return false;}
      return true;
    });
    if(!pending.length)return result;
    const [{resolveArticlePlace},gazetteer]=await Promise.all([
      import('../../../features/world-map/runtime/geographic-data/articlePlaceResolver'),
      import('../../../features/world-map/runtime/geographic-data/newsGeoExtraction'),
    ]);
    if(!gazetteer.newsCityGazetteerReady())toRelease=gazetteer;
    await gazetteer.warmNewsCityGazetteer();
    // A region-only result must never be stored as this revision's place.
    if(!gazetteer.newsCityGazetteerReady())throw new Error('The city catalogue did not load.');
    const places:Array<{revisionId:string;articlePlace:ArticlePlaceResult}>=[];
    let resumeAt=performance.now()+30;
    for(const revision of pending){
      if(performance.now()>=resumeAt){
        await yieldToForeground({quietMs:20,maxWaitMs:120});
        // An idle timer owned by another reader may have released the
        // catalogue while the foreground took priority.
        if(!gazetteer.newsCityGazetteerReady()){
          await gazetteer.warmNewsCityGazetteer();
          toRelease=gazetteer;
          if(!gazetteer.newsCityGazetteerReady())throw new Error('The city catalogue did not reload.');
        }
        resumeAt=performance.now()+30;
      }
      places.push({revisionId:revision.id,articlePlace:resolveArticlePlace({title:revision.title,summary:revision.summary,content:revision.content,source:revision.publisher,category:revision.category,tags:revision.tags})});
    }
    for(const {articlePlace}of places){
      result.updated+=1;
      if(articlePlace.status==='resolved')result.resolved+=1;
      else if(articlePlace.status==='needs-review')result.needsReview+=1;
      else result.unresolved+=1;
    }
    if(!dryRun)store.writeCanonicalNewsRevisionPlaces(places);
    return result;
  }finally{
    running=false;
    toRelease?.releaseNewsCityGazetteer();
  }
}

/** Keeps retained revisions' places current in small pages between other work. Nothing pending
 * means no catalogue load. A failure pauses until the next start; revisions without a place
 * still resolve locally on the map.
 *
 * Pages walk forward in storage order from a remembered row (24 Nov 2026). Asking for "the next 100 without a place",
 * or for any page ordered by creation time, made SQLite read and sort every revision, bodies included: seconds per
 * page on a 67,000-revision store, with every view waiting. A page now reads the next `batch` rows by position (about
 * 1 ms) and skips current ones; after a full pass only rows added since are read, also after a restart (PlaceProgress).
 * Views are answered first before each page. */
export function scheduleArticlePlaceMaintenance(store:PlaceStore,options:{progress?:PlaceProgress;run?:typeof recomputeCanonicalNewsRevisionPlaces;startDelayMs?:number;pauseMs?:number;idleMs?:number;batch?:number;log?:(message:string)=>void;nudgeDelayMs?:number;nudgeGapMs?:number;subscribe?:(listener:()=>void)=>()=>void}={}){
  const log=options.log||(message=>console.log(message));
  const run=options.run||recomputeCanonicalNewsRevisionPlaces;
  const totals={scanned:0,resolved:0,needsReview:0,unresolved:0,batches:0};
  const progress=options.progress??(process.env.GODS_EYE_DESKTOP_TOKEN?placeProgressFile():undefined);
  let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,afterRowid=progress?.load()??0,pages=0,savedRowid=afterRowid;
  // 'start' until the first pass, 'busy' while pages run, 'resting' between passes (news program pass 2, 4 Dec 2026).
  let phase:'start'|'busy'|'resting'='start',dueAt=0,finishedAt=0;
  const keep=()=>{if(!progress||afterRowid===savedRowid)return;savedRowid=afterRowid;progress.save(afterRowid);};
  const after=(delay:number)=>{if(stopped)return;if(timer)clearTimeout(timer);dueAt=Date.now()+delay;timer=setTimeout(()=>void namedBackgroundWork('article-places',step),delay);timer.unref?.();};
  const rest=(delay:number)=>{phase='resting';finishedAt=Date.now();after(delay);};
  /* A new revision shortens the rest: the sweep reads only rows added since its last pass, so new articles get a
   * place in about a minute. Revisions arriving together share one run, and runs stay at least two minutes apart,
   * because each run with work loads the city catalogue (0.1-0.4 s of this thread and about 35 MB, given back after). */
  const nudge=()=>{
    if(stopped||phase!=='resting')return;
    const at=Math.max(Date.now()+(options.nudgeDelayMs??45_000),finishedAt+(options.nudgeGapMs??120_000));
    if(at<dueAt)after(at-Date.now());
  };
  const unsubscribe=(options.subscribe??onNewsRevisionCreated)(nudge);
  const step=async()=>{
    if(stopped)return;
    if(backgroundEnergy()!=='normal')return rest(options.idleMs??30*60_000);
    phase='busy';
    try{
      await yieldToForeground();
      if(stopped)return;
      // Resolver changes revisit older receipts. Leave headroom for the WAL,
      // user saves and recovery. Never advance the cursor on a skipped page.
      if(store.path && store.path!==':memory:'){
        const space=await fs.promises.statfs(store.path);
        if(space.bavail*space.bsize < 512*1024*1024){
          log('Article place maintenance paused for low disk space.');
          keep();
          return rest(options.idleMs??30*60_000);
        }
      }
      if(stopped)return;
      const result=await run(store,{dryRun:false,onlyMissing:false,limit:options.batch??200,afterRowid});
      if(typeof result.nextRowid==='number')afterRowid=result.nextRowid;
      totals.scanned+=result.scanned;totals.resolved+=result.resolved;totals.needsReview+=result.needsReview;totals.unresolved+=result.unresolved;if(result.scanned)totals.batches+=1;
      if(result.hasMore){if(++pages%25===0)keep();after(options.pauseMs??2_000);return;}
      keep();
      if(totals.resolved+totals.needsReview+totals.unresolved){log(`Article places retained: ${totals.resolved} resolved, ${totals.needsReview} need review, ${totals.unresolved} unresolved, over ${totals.batches} pages.`);totals.scanned=totals.resolved=totals.needsReview=totals.unresolved=totals.batches=0;}
      rest(options.idleMs??30*60_000);
    }catch(error){
      if((error as {statusCode?:number}).statusCode===409){after(options.pauseMs??60_000);return;}
      log('Article place maintenance paused: '+(error instanceof Error?error.message:String(error)));
      phase='start';
    }
  };
  after(options.startDelayMs??5*60_000);
  return {stop(){stopped=true;unsubscribe();if(timer)clearTimeout(timer);},totals,nudge};
}
