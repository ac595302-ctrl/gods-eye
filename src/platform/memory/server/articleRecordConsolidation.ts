import type {IntelRuntimeStore} from './intelRuntimeStore';
import {namedBackgroundWork} from '../../process/server/backgroundWork';

/** F-095 backfill in the running app: legacy per-revision publication records merge
 * into one record per article through the audited, reversible merge owner. Small
 * batches with pauses keep the synchronous database work short; a later start
 * resumes from what is left, and with nothing left a start costs one query. */
export function scheduleArticleRecordConsolidation(store:Pick<IntelRuntimeStore,'consolidateCanonicalNewsArticleRecords'>&Partial<Pick<IntelRuntimeStore,'articleRecordsPending'>>,options:{startDelayMs?:number;pauseMs?:number;batch?:number;log?:(message:string)=>void}={}){
  const log=options.log||(message=>console.log(message));
  const totals={articles:0,mergedRecords:0,skipped:0,batches:0};
  let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,after:string|undefined;
  const step=()=>{
    if(stopped)return;
    try{
      const result=store.consolidateCanonicalNewsArticleRecords({afterArticleId:after,limit:options.batch??20});
      totals.articles+=result.articles;totals.mergedRecords+=result.mergedRecords;totals.skipped+=result.skipped;totals.batches+=1;
      if(result.nextAfterArticleId){after=result.nextAfterArticleId;timer=setTimeout(()=>void namedBackgroundWork('article-records',step),options.pauseMs??1500);timer.unref?.();return;}
      if(totals.articles)log(`Article records consolidated: ${totals.articles} articles, ${totals.mergedRecords} records merged with redirects, ${totals.skipped} left for review.`);
    }catch(error){
      // Each article commits on its own; nothing partial is left. Retry on the next start.
      log('Article record consolidation paused: '+(error instanceof Error?error.message:String(error)));
    }
  };
  // Nothing writes this legacy shape now, so most starts have no work. Ask first: the paged run
  // scans on the main thread, and that froze every request for about 3 s after each boot.
  const start=async()=>{
    try{if(store.articleRecordsPending&&!await store.articleRecordsPending())return;}
    catch(error){log('Article record consolidation paused: '+(error instanceof Error?error.message:String(error)));return;}
    step();
  };
  timer=setTimeout(()=>void namedBackgroundWork('article-records',start),options.startDelayMs??30_000);timer.unref?.();
  return {stop(){stopped=true;if(timer)clearTimeout(timer);},totals};
}
