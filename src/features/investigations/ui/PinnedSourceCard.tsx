import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,MoreHorizontal} from 'lucide-react';
import {useAppStore} from '../../../store/useAppStore';
import type {IntelAnnotation} from '../../../shared/intelInvestigation';
import {investigationContextText,investigationLaunch} from '../../../shared/investigationContext';
import {contextCheckBaseline,sameInvestigationCheck} from '../../../shared/investigationChecks';
import type {ContextCheck} from './contextChecks';
import {intakeClient} from '../../analytics/ui/intakeClient';
import SourceCover from '../../analytics/ui/SourceCover';
import type {IntakeSource} from '../../analytics/contracts/intake';
import {unitLocation} from '../../analytics/ui/sourcePresentation';
import SourceReportReferences from './SourceReportReferences';
import {captureReportWithOutputs} from './captureReport';
import {conversationClient} from '../../ask-ai/ui/research/conversationClient';
import {EvidenceActions} from './EvidenceNavigation';
import UniversalHandoffMenu from '../../unified-memory/ui/UniversalHandoffMenuLazy';
const kindLabels={artifact:'Saved result',analytics:'File in Analytics',memory:'Record in Memory',market:'Market data',article:'Article'};
export default function PinnedSourceCard({item,investigationTitle,investigationId,mode,check,busy,remove,review}:{item:IntelAnnotation;investigationTitle:string;investigationId:string;mode:'context'|'changes';check?:ContextCheck;busy:boolean;remove():void;review():void}){
 const context=item.context!,root=useRef<HTMLElement>(null),[visible,setVisible]=useState(false),[source,setSource]=useState<IntakeSource|null>(null),[location,setLocation]=useState(''),[menu,setMenu]=useState(false),[reportBusy,setReportBusy]=useState(false),[reportError,setReportError]=useState('');
 const openWindow=useAppStore(state=>state.openWindow);
 useEffect(()=>{const owner=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setVisible(true);owner.disconnect();}});if(root.current)owner.observe(root.current);return()=>owner.disconnect();},[]);
 useEffect(()=>{setSource(null);setLocation('');if(!visible||context.kind!=='analytics'||mode!=='context')return;const owner=new AbortController();void intakeClient.detail(context.sourceId,owner.signal).then(value=>{if(!owner.signal.aborted)setSource(value.source);}).catch(()=>{});if(context.unitId)void intakeClient.unit(context.sourceId,context.unitId,owner.signal).then(({unit})=>{if(!owner.signal.aborted)setLocation(unitLocation(unit));}).catch(()=>{});return()=>owner.abort();},[context.kind,context.kind==='analytics'?context.sourceId:'',context.kind==='analytics'?context.unitId:'',mode,visible]);
 const saved=check||(item.contextCheck?.baseline===contextCheckBaseline(context)?item.contextCheck:undefined);
 const unsaved=Boolean(check&&!sameInvestigationCheck(check,item.contextCheck));
 return <article ref={root} className={'investigation-source-card'+(mode==='changes'?' is-check':'')}>
  {source&&mode==='context'&&<div className="investigation-source-cover"><SourceCover source={source}/></div>}
  <div className="investigation-source-copy"><div className="investigation-source-kind"><span>{kindLabels[context.kind]}</span>{mode==='context'&&<button type="button" aria-label={'Actions for '+context.title} aria-expanded={menu} onClick={()=>setMenu(value=>!value)}><MoreHorizontal size={16}/></button>}</div>
  <h4>{context.title}</h4>{context.kind==='analytics'&&context.quote&&<blockquote>{context.quote}</blockquote>}
  {context.kind==='analytics'&&<small>{location||(context.unitId?'One passage':'The whole file')}</small>}
  {context.kind==='artifact'&&<><small>{context.operation} · saved {new Date(context.capturedAt).toLocaleDateString(undefined,{dateStyle:'medium'})}</small><p>{context.summary}</p><details><summary>Made from {context.inputs.length} {context.inputs.length===1?'source':'sources'}</summary>{context.inputs.map((input,index)=><button key={index} onClick={()=>{const target=investigationLaunch(input);openWindow(target.type,target.title,target.data);}}>{input.title}<ArrowUpRight size={12}/></button>)}</details></>}
  {context.kind==='article'&&<small>{new URL(context.url).hostname}</small>}
  {context.timeRange&&<small>{[...new Set([context.timeRange.start,context.timeRange.end].map(time=>new Date(time).toLocaleDateString(undefined,{dateStyle:'medium'})))].join(' to ')}</small>}
  {mode==='changes'&&<div className="investigation-source-check" data-state={saved?.state||'pending'}><strong>{saved?{unchanged:'Not changed',changed:'Changed since pinning',unavailable:'Cannot check this source',untracked:'Changes cannot be seen'}[saved.state]:'Not checked'}</strong>{saved&&<><p>{saved.detail}</p><time dateTime={saved.checkedAt}>Checked {new Date(saved.checkedAt).toLocaleString()}{unsaved?' · Unsaved, this visit only':''}</time></>}</div>}
  {mode==='changes'&&item.contextChange&&<details className="investigation-change-receipt"><summary>{item.contextChange.reviewedAt?'Reviewed change':item.contextChange.state==='restored'?'Pinned version restored · needs review':'Saved change · needs review'}</summary><p>{item.contextChange.updates===1?'One change':`${item.contextChange.updates} changes`} since {new Date(item.contextChange.firstDetectedAt).toLocaleDateString(undefined,{dateStyle:'medium'})}; the last on {new Date(item.contextChange.detectedAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}.{item.contextChange.reviewedAt?' You read it on '+new Date(item.contextChange.reviewedAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})+'.':''}</p></details>}
  {mode==='changes'&&<SourceReportReferences context={context} observedVersion={saved?.observedVersion}/>}
  <div className="investigation-item-actions"><button onClick={()=>{const target=investigationLaunch(context);openWindow(target.type,target.title,{...target.data,evidenceNavigation:{context}});}}>Open source <ArrowUpRight size={12}/></button><EvidenceActions context={context}/>{context.kind==='memory'&&mode==='context'&&<UniversalHandoffMenu origin="investigations" records={[{id:context.objectId,displayLabel:context.title}]}/>}{mode==='changes'&&item.contextChange&&!item.contextChange.reviewedAt&&<button disabled={busy||unsaved} onClick={review}>Mark reviewed</button>}{menu&&mode==='context'&&<><button onClick={()=>openWindow('notepad','Notepad',{source:'Investigation: '+investigationTitle,context:investigationContextText(context),investigationContext:context})}>To notes</button><button disabled={reportBusy||busy} onClick={async()=>{setReportBusy(true);setReportError('');try{const current=await conversationClient.read(investigationId);if(!current.investigation?.annotations.some(annotation=>annotation.id===item.id))throw Error('This pin changed. Refresh the investigation before capturing its brief.');const investigationSnapshot=await captureReportWithOutputs(current);openWindow('report-studio','Report Studio',{source:'Investigation: '+investigationTitle,investigationSnapshot,evidenceNavigation:{context}});}catch(reason){setReportError(reason instanceof Error?reason.message:'Report capture unavailable.');}finally{setReportBusy(false);}}}>{reportBusy?'Capturing…':'To report'}</button><button disabled={busy} onClick={remove}>Unpin</button></>}</div>
  {reportError&&<p role="alert">{reportError}</p>}</div>
 </article>;
}
