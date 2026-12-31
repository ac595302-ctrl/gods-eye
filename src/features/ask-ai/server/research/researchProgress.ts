import type {ResearchEvent,ResearchTrace} from '../../../../shared/externalResearch';
import type {ResearchProgress} from '../../../../shared/researchProgress';
/** A host observation, never a guessed model thought or completion estimate.
 * No per-token events, artificial percentage or idle deadline extension. */
export function startResearchProgress(runId:string,startedAt:number,limitMs:number|undefined,emit:(event:ResearchEvent)=>void,signal:AbortSignal,intervalMs=10000,minimumGapMs=1500){
 let phase:ResearchProgress['phase']='preparing',lastActivity='Preparing the current research turn',lastAt=startedAt,lastPublishedAt=0,closed=false;
 const publish=()=>{if(closed||signal.aborted)return;const now=Date.now();lastPublishedAt=now;emit({type:'progress',progress:{runId,phase,elapsedMs:Math.max(0,now-startedAt),...(limitMs === undefined ? {} : {limitMs}),lastActivity,quietMs:Math.max(0,now-lastAt)}});};
 const observe=(next:ResearchProgress['phase'],label:string)=>{phase=next;lastActivity=label.slice(0,240);lastAt=Date.now();if(lastAt-lastPublishedAt>=minimumGapMs)publish();};
 const active=new Map<string,{phase:ResearchProgress['phase'];label:string}>();
 const trace=(t:ResearchTrace)=>{
  const reading=t.tool==='feed_read'||t.tool==='neural_read'||t.tool==='memory_read'||t.tool==='dataset_read'||t.tool==='public_source_media'||t.tool==='codex_web_search'&&/^(?:Open page|Find in page)(?: ·|$)/.test(t.summary);
  const searching=['live_search','live_map','feed_search','neural_search','memory_search','codex_web_search'].includes(t.tool);
  if(t.state==='running')active.set(t.id,{phase:reading?'reading':searching?'searching':'working',label:'Started: '+t.summary});else active.delete(t.id);
  const pending=[...active.values()].at(-1);observe(pending?.phase||'working',pending?.label||`${t.state==='completed'?'Finished':t.state==='failed'?'Failed':t.state==='cancelled'?'Stopped':'Started'}: ${t.summary}`);
 };
 const timer=setInterval(publish,intervalMs);timer.unref?.();publish();
 return {observe,trace,dispose(){closed=true;clearInterval(timer);}};
}
