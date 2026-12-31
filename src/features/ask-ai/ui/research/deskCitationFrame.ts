import type {ResearchCitation} from '../../../../shared/externalResearch';
import {isSeenMedia,listenForMemoryChanges} from '../../../unified-memory/runtime/worldMemoryInvalidation';

type Frame={key:string;expiresAt:number};
const live=new WeakMap<ResearchCitation,Frame>();
// Private transport metadata only. No properties are added to the citation
// object copied to saved conversation turns, report drafts or model context.
export function rememberDeskAccess(citation:ResearchCitation,raw:unknown){
  if(citation.provider!=='memory'||!raw||typeof raw!=='object')return;
  const {key,expiresAt}=raw as Frame;
  if(typeof key==='string'&&/^[0-9a-f-]{36}$/.test(key)&&Number.isSafeInteger(expiresAt))
    live.set(citation,{key,expiresAt});
}
export function deskCitationRequest(citation:ResearchCitation){
  const frame=live.get(citation);
  return frame?{deskAccess:{key:frame.key,citationId:citation.id}}:{};
}
export function isDeskCitation(citation:ResearchCitation){return live.has(citation);}
export function deskExpired(citation:ResearchCitation){return (live.get(citation)?.expiresAt||0)<=Date.now();}
export function validDeskExcerpt(citation:ResearchCitation,data:any){
  const held=live.get(citation);
  if(data?.object?.id!==citation.remoteId)return false;
  if(!held)return !data?.deskExcerpt;
  return data.deskExcerpt===true&&data.expiresAt===held.expiresAt&&held.expiresAt>Date.now()&&
    Array.isArray(data.peers)&&!data.peers.length&&data.object.sourceUrl==null&&
    typeof data.object.description==='string'&&data.object.description.length<=2500&&
    data.textPage?.offset===0&&data.textPage?.nextOffset===null;
}
export function watchDeskExcerpt(citation:ResearchCitation,owner:Window,clear:()=>void){
  const held=live.get(citation);
  if(!held)return ()=>{};
  if(held.expiresAt<=Date.now()||owner.document.hidden){clear();return ()=>{};}
  const release=listenForMemoryChanges(),targets=new Set([owner,window]);
  const invalidate=(event:Event)=>{if(!isSeenMedia(event))clear();};
  const timer=owner.setTimeout(clear,Math.min(45_000,held.expiresAt-Date.now()));
  for(const target of targets)target.addEventListener('world-memory:invalidated',invalidate);
  owner.document.addEventListener('visibilitychange',clear);
  owner.addEventListener('pagehide',clear);
  let stopped=false;
  return ()=>{
    if(stopped)return;
    stopped=true;
    owner.clearTimeout(timer);
    owner.document.removeEventListener('visibilitychange',clear);
    owner.removeEventListener('pagehide',clear);
    for(const target of targets)target.removeEventListener('world-memory:invalidated',invalidate);
    release();
  };
}
