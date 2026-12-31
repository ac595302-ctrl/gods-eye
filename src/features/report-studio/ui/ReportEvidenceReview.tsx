import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,ChevronDown,FileText,RefreshCw,X} from 'lucide-react';
import {coverageLabels,investigationCoverage,type InvestigationReport} from '../../../shared/investigationReport';
import type {InvestigationContext} from '../../../shared/investigationContext';
import type {ResearchCitation} from '../../../shared/externalResearch';
import {sourceDay} from '../runtime/sourceDay';
import {conversationClient} from '../../ask-ai/ui/research/conversationClient';
const supportLabel={supports:'Supports this claim',challenges:'Challenges this claim',unresolved:'Support unresolved'};
const independenceLabel={independent:'the sources are independent','shared-origin':'the sources share one origin',unknown:'not known if the sources are independent'};
const kindLabel=(item:{kind:string;questionState?:string})=>item.kind==='question'?(item.questionState==='resolved'?'Question, answered':'Open question'):item.kind.charAt(0).toUpperCase()+item.kind.slice(1);
const providerLabel:Record<string,string>={news:'News',memory:'Unified Memory',map:'World Map',web:'Web',x:'X',gmail:'Gmail'};

/** Inspect the captured evidence without rewriting it or starting research. */
export default function ReportEvidenceReview({snapshot,mode,active,onOpenSource,onOpenCitation,onClose,id}:{
 snapshot:InvestigationReport;mode:'prepare'|'saved';active:boolean;
 onClose?():void;id?:string;
 onOpenSource(context:InvestigationContext):void;onOpenCitation(citation:ResearchCitation):void;
}){
 const coverage=investigationCoverage(snapshot),annotations=snapshot.investigation.annotations;
 const openQuestions=annotations.filter(item=>item.kind==='question'&&item.questionState!=='resolved').length;
 const [checking,setChecking]=useState(false),[notice,setNotice]=useState(''),request=useRef<AbortController|null>(null);
 const closeButton=useRef<HTMLButtonElement>(null);
 useEffect(()=>{if(mode==='saved')closeButton.current?.focus({preventScroll:true});},[mode]);
 useEffect(()=>{setNotice('');setChecking(false);return()=>{request.current?.abort();request.current=null;};},[snapshot,active]);
 const check=async()=>{
  if(request.current||!active)return;
  const controller=new AbortController();request.current=controller;setChecking(true);setNotice('');
  try{
   const current=await conversationClient.read(snapshot.conversationId,AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]));
   if(controller.signal.aborted||request.current!==controller)return;
   setNotice((current.investigation?.revision||0)===snapshot.investigation.revision
    ?'The saved investigation still has this annotation revision. Source freshness is described only by the captured source checks.'
    :'The investigation has changed since this report snapshot. Create a new report from its current evidence to include those edits.');
  }catch{if(!controller.signal.aborted&&request.current===controller)setNotice('The originating investigation is unavailable on this device. Its captured evidence remains in this report.');}
  finally{if(request.current===controller){request.current=null;setChecking(false);}}
 };
 const title=mode==='prepare'?'Before you brief · '+coverage.itemsNeedingReview+' '+(coverage.itemsNeedingReview===1?'item needs':'items need')+' review':'Investigation evidence';
 const counts=<small>{coverage.claims} {coverage.claims===1?'claim':'claims'} · {openQuestions} open {openQuestions===1?'question':'questions'}</small>;
 const body=<div className="studio-evidence-body">
   <div className="studio-evidence-origin"><span>Captured investigation</span><h3>{snapshot.title}</h3><small>Revision {snapshot.investigation.revision} · {new Date(snapshot.capturedAt).toLocaleDateString()}</small></div>
   {notice&&<p className="studio-evidence-check" role="status">{notice}</p>}
   {!annotations.length&&<p>No claims, source annotations or open questions were captured. This is not evidence of complete coverage.</p>}
   <div className="studio-evidence-items">{annotations.map(item=>{
    const issues=coverage.issues.filter(issue=>issue.id===item.id&&coverageLabels[issue.kind]!==kindLabel(item));
    return <article key={item.id} className="studio-evidence-item">
     <div className="studio-evidence-kind">{kindLabel(item)}</div>
     <h4>{item.text}</h4>
     {!!issues.length&&<ul className="studio-evidence-gaps">{issues.map(issue=><li key={issue.kind}>{coverageLabels[issue.kind]}</li>)}</ul>}
     {item.assessment&&<div className="studio-evidence-assessment"><p><strong>{supportLabel[item.assessment.support]}; {independenceLabel[item.assessment.independence]}</strong>{item.assessment.rationale}</p>{item.assessment.alternative&&<p><strong>Alternative explanation</strong>{item.assessment.alternative}</p>}</div>}
     {item.context&&<div className="studio-evidence-source"><button type="button" aria-label={'Open captured source · '+item.context.title} onClick={()=>onOpenSource(item.context!)}><FileText size={14}/><span>{item.context.title}</span><ArrowUpRight size={13}/></button><small>{item.context.kind==='artifact'?'Historical '+item.context.artifactType+' · '+item.context.operation:item.context.kind==='memory'?'Opens the current retained record':item.context.kind==='analytics'?'Retained file version '+item.context.sourceRevision.slice(0,8):item.context.kind==='article'?'Publisher link · version not captured':'Saved symbol and observation range'}</small>{'quote'in item.context&&item.context.quote&&<blockquote>{item.context.quote}</blockquote>}</div>}
     {(!!item.evidence.length||item.contextCheck||item.contextChange||(item.context&&('textRevision'in item.context||item.context.timeRange)))&&<details className="studio-evidence-receipt-details"><summary>{item.evidence.length?item.evidence.length+(item.evidence.length===1?' source':' sources')+' and their history':'History of this source'}</summary>
      {item.context?.kind==='memory'&&<p className="studio-evidence-stamp">{item.context.textRevision?'Pinned version '+item.context.textRevision.slice(0,8):'No pinned version'}. The current retained record opens.</p>}
      {item.context?.timeRange&&<p className="studio-evidence-stamp">{item.context.timeRange.basis} time retained · {item.context.timeRange.start}{item.context.timeRange.end!==item.context.timeRange.start?' — '+item.context.timeRange.end:''}</p>}
      {!!item.evidence.length&&<div className="studio-evidence-receipts">{item.evidence.map(ref=>{const receipt=snapshot.receipts.find(r=>r.turnId===ref.turnId&&r.citationId===ref.citationId);return receipt&&<button type="button" key={ref.turnId+'\n'+ref.citationId} onClick={()=>onOpenCitation({...receipt,id:receipt.citationId})}><FileText size={13}/><span>{receipt.title}<small>{[providerLabel[receipt.provider]||receipt.provider,receipt.date&&sourceDay(receipt.date),'kept with this report'].filter(Boolean).join(', ')}</small></span><ArrowUpRight size={12}/></button>;})}</div>}
      {item.contextCheck&&<p className="studio-evidence-stamp">Source check · {item.contextCheck.state} · {new Date(item.contextCheck.checkedAt).toLocaleString()}</p>}
      {item.contextChange&&<p className="studio-evidence-stamp">Source change · {item.contextChange.reviewedAt?'reviewed':'needs review'} · detected {new Date(item.contextChange.detectedAt).toLocaleString()}</p>}
     </details>}
    </article>;
   })}</div>
   {!!snapshot.outputs?.length&&<section aria-label="Captured outputs"><h3>Captured outputs</h3>{snapshot.outputs.map(output=><article className="studio-evidence-item" key={output.context.artifactId}><h4>{output.context.title}</h4>{output.state==='unavailable'?<p>{output.detail}</p>:<><p>Complete historical result, recipe and input locations retained with this brief. Later source or output removal does not alter this copy.</p><details className="studio-evidence-receipt-details"><summary>Exact result and operation trail</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(JSON.parse(output.content),null,2)}</pre></details></>}</article>)}</section>}
   <details className="studio-evidence-snapshot"><summary>About this snapshot</summary><p>Captured {new Date(snapshot.capturedAt).toLocaleString()}. Operator assessments are judgments, not verification. Later edits do not change this snapshot.</p><button type="button" disabled={checking||!active} onClick={()=>void check()}><RefreshCw size={13}/>{checking?'Checking…':'Check originating investigation'}</button></details>
  </div>;
 return mode==='saved'?<aside id={id} className="studio-evidence-review studio-evidence-inspector" aria-label="Report evidence" onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose?.();}}}>
  <header className="studio-evidence-heading"><FileText size={17}/><div><strong>{title}</strong>{counts}</div><button ref={closeButton} type="button" aria-label="Close evidence" onClick={onClose}><X size={16}/></button></header>{body}
 </aside>:<details className="studio-evidence-review studio-evidence-preflight" open><summary><FileText size={17}/><span><strong>{title}</strong>{counts}</span><ChevronDown className="studio-evidence-chevron" size={16}/></summary>{body}</details>;
}
