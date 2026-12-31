import {investigationInputs} from '../../../shared/investigationContext';
import {useEffect,useMemo,useSyncExternalStore} from 'react';
import {conversationClient,onInvestigationSaved} from '../../ask-ai/ui/research/conversationClient';
import {investigationEntityEvidenceSchema,type InvestigationEntityEvidence,type InvestigationLens} from '../../../shared/investigationLens';
import {compileInvestigationLens,investigationLensMatch,type InvestigationLensItem} from '../../../shared/investigationLensMatch';
import {useScreenShown} from '../../../platform/sessions/screenShown';
import type {SavedResearchConversation} from '../../../shared/researchConversations';

import {INVESTIGATION_SCOPE_PREFIX,investigationScopeChat} from '../../../shared/investigationRecord';
import {investigations} from '../runtime/investigationsClient';
import {investigationSelection,onInvestigationSelection,selectInvestigation} from './investigationSelection';
export {selectInvestigation} from './investigationSelection';
const listeners=new Set<()=>void>();
const selected=investigationSelection().id;
type Snapshot={refreshedAt?:number;id:string;chat:SavedResearchConversation|null;evidence?:InvestigationEntityEvidence;state:'idle'|'loading'|'ready'|'failed';evidenceState:'none'|'loading'|'ready'|'failed';error?:string};
let snapshot:Snapshot={id:selected,chat:null,state:selected?'loading':'idle',evidenceState:'none'},generation=0,controller:AbortController|undefined,loadedAt=0;
const emit=()=>{for(const listener of listeners)listener();};
const publish=(next:Snapshot)=>{snapshot=next;emit();};
export function investigationAnchors(chat:SavedResearchConversation|null){
 const investigation=chat?.investigation,ids=[...(investigation?.focus?.entities?.map(e=>e.objectId)||[])],urls:string[]=[];
 for(const item of investigation?.annotations||[]){
  for(const context of item.context?investigationInputs(item.context):[]){if(context.kind==='article')urls.push(context.url);if(context.kind==='memory')ids.push(context.objectId);}
  for(const ref of item.evidence){const citation=chat?.turns.find(t=>t.id===ref.turnId)?.citations.find(c=>c.id===ref.citationId);if(citation?.url)urls.push(citation.url);}
 }
 return {ids:[...new Set(ids)].slice(0,8),urls:[...new Set(urls)].slice(0,200),pinnedIds:[...new Set((investigation?.annotations||[]).flatMap(a=>a.context?investigationInputs(a.context).flatMap(context=>context.kind==='memory'?[context.objectId]:[]):[]))].slice(0,80)};
}
async function resolveEvidence(owner:number){
 const ids=investigationAnchors(snapshot.chat).ids;
 if(!ids.length){publish({...snapshot,evidence:undefined,evidenceState:'none'});return;}
 publish({...snapshot,evidence:undefined,evidenceState:'loading'});
 try{
  const response=await fetch('/api/world-memory/entity-evidence?ids='+encodeURIComponent(ids.join(',')),{credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller?AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Memory links could not be read.');
  const evidence=investigationEntityEvidenceSchema.parse(await response.json());
  if(owner===generation)publish({...snapshot,evidence,evidenceState:'ready'});
 }catch{if(owner===generation&&!controller?.signal.aborted)publish({...snapshot,evidence:undefined,evidenceState:'failed'});}
}
export async function refreshInvestigationScope(){
 const id=snapshot.id,owner=++generation;controller?.abort();controller=new AbortController();loadedAt=Date.now();
 if(!id){publish({id:'',chat:null,state:'idle',evidenceState:'none'});return;}
 publish({...snapshot,state:'loading',error:undefined});
 try{const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),chat=id.startsWith(INVESTIGATION_SCOPE_PREFIX)?investigationScopeChat(await investigations.open(id.slice(INVESTIGATION_SCOPE_PREFIX.length),signal)):await conversationClient.read(id,signal);if(owner!==generation)return;publish({id,chat,state:'ready',evidenceState:'none',refreshedAt:Date.now()});await resolveEvidence(owner);}
 catch{if(owner===generation&&!controller.signal.aborted)publish({id,chat:null,state:'failed',evidenceState:'none',error:'This saved investigation is unavailable. Retry or choose another; its old filter is not applied.'});}
}
function loadSelection(id:string,chat?:SavedResearchConversation){controller?.abort();++generation;publish({id,chat:chat?.id===id?chat:null,state:id?'loading':'idle',evidenceState:'none'});
 if(chat?.id===id){controller=new AbortController();loadedAt=Date.now();publish({...snapshot,state:'ready'});void resolveEvidence(generation);}else void refreshInvestigationScope();
}
onInvestigationSelection(()=>{const {id,chat}=investigationSelection();loadSelection(id,chat);});
onInvestigationSaved(value=>{if(snapshot.id!==value.id||!snapshot.chat)return;controller?.abort();controller=new AbortController();++generation;publish({...snapshot,chat:{...snapshot.chat,investigation:value.investigation},state:'ready'});void resolveEvidence(generation);});
export function useInvestigationLens(){
 const current=useSyncExternalStore(listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},()=>snapshot);
 useEffect(()=>{if(current.id&&!current.chat&&current.state==='loading'&&!loadedAt)void refreshInvestigationScope();},[current.id,current.chat,current.state]);
 return useMemo(()=>{
  const anchors=investigationAnchors(current.chat),resolved=new Map(current.evidence?.entities.map(e=>[e.requestedId,e]));
  const urls=[...anchors.urls,...anchors.pinnedIds.flatMap(id=>resolved.get(id)?.urls||[])];
  const saved=current.chat?.investigation?.focus;
  const focus:InvestigationLens|undefined=saved||(anchors.pinnedIds.length||urls.length?{terms:[]}:undefined);
  const compiled=compileInvestigationLens(focus,urls,current.evidence,anchors.pinnedIds);
  return {...current,focus,anchors,match:(item:InvestigationLensItem)=>investigationLensMatch(compiled,item),matches:(item:InvestigationLensItem)=>investigationLensMatch(compiled,item)!==null};
 },[current]);
}
export type ScopeSurface={surface:'Feed'|'World Map'|'Timeline'|'Stock Desk';query?:string;loaded:number;matched:number;detail?:string};
const surfaces=new Map<symbol,ScopeSurface>(),surfaceListeners=new Set<()=>void>();let surfaceSnapshot:ScopeSurface[]=[];
const updateSurfaces=()=>{surfaceSnapshot=[...surfaces.values()];for(const listener of surfaceListeners)listener();};
export function useInvestigationSurface(value:ScopeSurface){
 const token=useMemo(()=>Symbol(),[]),shown=useScreenShown();
 useEffect(()=>{if(!shown)return;surfaces.set(token,value);updateSurfaces();return()=>{surfaces.delete(token);updateSurfaces();};},[token,value.surface,value.query,value.loaded,value.matched,value.detail,shown]);
}
export function useInvestigationSurfaces(){return useSyncExternalStore(listener=>{surfaceListeners.add(listener);return()=>{surfaceListeners.delete(listener);};},()=>surfaceSnapshot);}
