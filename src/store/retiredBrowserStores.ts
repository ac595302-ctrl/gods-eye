import {writeAppMemoryItem,type AdapterItem,type AppMemoryOptions} from '../platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../features/unified-memory/runtime/worldMemoryIngressIdentity';

/** Browser stores whose features no longer exist. Their keys are removed. */
export const RETIRED_BROWSER_KEYS=['intelligence-graph-v1','gods-eye:pixelrag-settings:v1'];
export const LEGACY_INTEL_SESSIONS_KEY='intel-search-store';
const FEATURE='intel-search-history';

type Storage_=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
type Write=(feature:string,item:AdapterItem,options:AppMemoryOptions)=>Promise<unknown>;
const record=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};

/** F-114: an earlier Intel Search conversation becomes one canonical Research conversation
 * record, so an investigation can select it. The whole session stays in it: messages,
 * evidence, findings and events; a large one is kept as a referenced original by the adapter.
 * It is unreviewed history, local-only by default like other saved work, and a session run on
 * the private local profile also stays sensitive. */
export function legacySessionMemoryItem(session:Record<string,any>):{item:AdapterItem;options:AppMemoryOptions}|null{
 const messages=Array.isArray(session.messages)?session.messages:[];
 if(!messages.length||typeof session.id!=='string'||!session.id)return null;
 const times=messages.map(message=>Date.parse(String(record(message).timestamp))).filter(Number.isFinite);
 const privateLocal=record(session.swarmQuickOverrides).defaultModelProfile==='private-local';
 const id=('legacy-intel-session-'+session.id).replace(/[^a-zA-Z0-9_.:-]+/g,'-').slice(0,180);
 return {
  item:{id,type:'research_conversation',timestamp:times.length?Math.max(...times):0,scope:'legacy-intel-session:'+session.id,
   content:{title:String(session.name||'Earlier Intel Search conversation').slice(0,300),sessionId:session.id,scope:session.scope,reviewStatus:'unreviewed',
    messages,blackboard:session.blackboard,meaningState:session.meaningState,investigationEvents:session.investigationEvents}},
  options:{memory:{record:'research_conversation',labels:['Intel Search','Earlier conversation'],titleFields:['content.title'],
   ...(privateLocal?{sensitivity:'sensitive' as const,policy:{modelProcessing:'local_only' as const,exportPolicy:'prohibited' as const}}:{})}},
 };
}

/** Posts to the canonical route: only the server's reply counts as acknowledgement. The
 * delivery journal's 'stored-pending' is not enough to drop the browser's only copy. */
export const acknowledgedLegacySessionWrite:Write=(feature,item,options)=>writeAppMemoryItem(feature,item,options,{
 write:async plan=>{
  if(plan.mode!=='retained')throw Error('This conversation was not eligible for Memory: '+plan.reason);
  const response=await fetch('/api/world-memory/ingest-v2',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(createWorldMemoryIngressEnvelope(plan.packet))});
  if(!response.ok)throw Error('Memory did not accept this conversation ('+response.status+').');
  return {status:'committed'};
 },
 retainOriginal:async(file,signal)=>(await import('../platform/workspace/client/originalClient')).retainOriginal(file,signal),
});

/** Removes retired keys and moves earlier conversations into Memory. A conversation leaves the
 * browser only once its write is acknowledged; one that failed stays and retries next start.
 * Unreadable stored data is left untouched. */
export async function retireBrowserStores(storage:Storage_=localStorage,write:Write=acknowledgedLegacySessionWrite){
 for(const key of RETIRED_BROWSER_KEYS)storage.removeItem(key);
 const outcome={saved:0,failed:0,skipped:0,unreadable:false};
 const raw=storage.getItem(LEGACY_INTEL_SESSIONS_KEY);
 if(!raw)return outcome;
 let persisted:Record<string,any>;
 try{persisted=record(JSON.parse(raw));}catch{outcome.unreadable=true;return outcome;}
 const sessions=record(persisted.state).sessions;
 if(!Array.isArray(sessions)){outcome.unreadable=true;return outcome;}
 const failed:unknown[]=[];
 for(const session of sessions){
  const planned=legacySessionMemoryItem(record(session));
  if(!planned){outcome.skipped+=1;continue;}
  try{await write(FEATURE,planned.item,planned.options);outcome.saved+=1;}
  catch{outcome.failed+=1;failed.push(session);}
 }
 if(failed.length)storage.setItem(LEGACY_INTEL_SESSIONS_KEY,JSON.stringify({...persisted,state:{...record(persisted.state),sessions:failed}}));
 else storage.removeItem(LEGACY_INTEL_SESSIONS_KEY);
 return outcome;
}
