import {useEffect,useRef,useState} from 'react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {useNativeWindowVisible} from '../../../shared/nativeVisibility';
import {useScreenShown} from '../../../platform/sessions/screenShown';
import {useAppStore} from '../../../store/useAppStore';
import type {StudioReport} from '../contracts/report';
import {BookOpen,ArrowUpRight} from 'lucide-react';
import {checkStudioDisplay,studioReportRef} from '../runtime/reportMemory';
import {useReportStudioStore} from '../runtime/reportStore';
import {reportFormat} from '../runtime/reportFormats';
import ReportDocument from './ReportDocument';
import {readerCitationLaunch} from '../../article-reader/runtime/readerLaunchIdentity';
import type {ResearchCitation} from '../../../shared/externalResearch';

export default function MemoryReportView({report,active}:{report:StudioReport;active:boolean}){
 const owner=useOwnerWindow(),native=useNativeWindowVisible(),shown=useScreenShown(),privacy=useAppStore(state=>state.privacyBlur);
 const [present,setPresent]=useState(false),[confirmed,setConfirmed]=useState<StudioReport|null>(null),[problem,setProblem]=useState('');
 const release=useRef<AbortController|null>(null);
 useEffect(()=>{
  const sync=()=>setPresent(!owner.document.hidden&&owner.document.hasFocus());
  const blur=()=>{setPresent(false);setConfirmed(null);release.current?.abort();};
  sync();owner.addEventListener('focus',sync);owner.addEventListener('blur',blur);owner.document.addEventListener('visibilitychange',sync);
  return()=>{owner.removeEventListener('focus',sync);owner.removeEventListener('blur',blur);owner.document.removeEventListener('visibilitychange',sync);};
 },[owner]);
 const visible=active&&native&&shown&&!privacy&&present;
 const allowed=useRef(false);allowed.current=visible;
 useEffect(()=>{
  setConfirmed(null);
  if(!visible)return;
  const request=new AbortController();release.current=request;
  let timer:number|undefined;
  const read=async()=>{
   try{
    await checkStudioDisplay(report,AbortSignal.any([request.signal,AbortSignal.timeout(10_000)]));
    if(request.signal.aborted||!allowed.current)return;
    setConfirmed(report);
    timer=owner.setTimeout(()=>void read(),45_000);
   }catch{
    if(request.signal.aborted)return;
    setConfirmed(null);
    useReportStudioStore.getState().retireRetained(report.id);
   }
  };
  void read();
  return()=>{request.abort();owner.clearTimeout(timer);if(release.current===request)release.current=null;};
 },[report,visible,owner]);
 const openFiles=()=>{
  const ref=studioReportRef(report);
  if(ref)useAppStore.getState().openWindow('files','Unified Files',{objectId:ref.recordId});
 };
 const openCitation=async(citation:ResearchCitation)=>{
  const signal=release.current?.signal;
  if(!signal||!allowed.current)return;
  try{
   await checkStudioDisplay(report,AbortSignal.any([signal,AbortSignal.timeout(10_000)]));
   if(signal.aborted||!allowed.current)return;
   if(citation.provider==='memory'){useAppStore.getState().openWindow('files','Unified Files',{objectId:citation.remoteId});return;}
   if(citation.provider==='news'){
    const exact=report.mapEvidence?.articles.find(item=>item.citationId===citation.id&&item.remoteId===citation.remoteId&&item.canonicalArticleId===citation.remoteId);
    const launch=exact?{title:citation.title,newsReference:{articleId:exact.canonicalArticleId,revisionId:exact.canonicalRevisionId},returnTo:{title:'Report Studio'}}:readerCitationLaunch(citation,{returnTo:{title:'Report Studio'}});
    if(launch){useAppStore.getState().openWindow('reader','Article Reader',launch);return;}
   }
   setProblem('Open this source in its owning feature. No source was transferred.');
  }catch{if(!signal.aborted)useReportStudioStore.getState().retireRetained(report.id);}
 };
 if(!visible)return null;
 return <div className="studio-session">
  <div className="studio-notice studio-saved-state" role="status">
   <span><BookOpen aria-hidden size={14}/>Saved version · Read only</span>
   <button type="button" onClick={openFiles}>Open in Unified Files<ArrowUpRight aria-hidden size={13}/></button>
  </div>
  {problem&&<div className="studio-notice" role="status">{problem}</div>}
  <div className="studio-layout studio-centered-layout" data-reading="true" data-library="false">
   <main className="studio-stage">
    {confirmed!==report?<p className="studio-notice" role="status">Checking the saved edition…</p>:
     <div className="studio-reading-workspace"><div className="studio-document">
      <ReportDocument displayOnly reportId={report.id} graphReferences={report.graphReferences}
       ownerActive={visible} title={report.title} answer={report.answer} citations={report.citations} mapEvidence={report.mapEvidence}
       asOf={report.asOf} updatedAt={report.updatedAt} importedAt={report.importedAt} agents={report.agents||[]}
       formatLabel={reportFormat(report.style?.format).label} onOpenCitation={openCitation}/>
     </div></div>}
   </main>
  </div>
 </div>;
}
