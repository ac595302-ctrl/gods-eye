import {artifactContextsEqual} from '../contracts/artifactContextIdentity';
import {useEffect,useState,type CSSProperties} from 'react';
import {ArrowLeft,Calculator,ChartNoAxesCombined,Download,FileText,Library} from 'lucide-react';
import type {ArtifactContext} from '../../../shared/investigationContext';
import {investigationLaunch} from '../../../shared/investigationContext';
import type {InvestigationCheck} from '../../../shared/investigationChecks';
import {parseAnalyticsOutputLaunch} from '../../../shared/analyticsOutputLocator';
import {receiveAppRecord} from '../../../platform/memory/adapter/appDataReceiver';
import {useAppStore} from '../../../store/useAppStore';
import {useOpenAnalytics} from './openHere';
import InvestigationPin from '../../investigations/ui/InvestigationPin';
import SourceReportReferences from '../../investigations/ui/SourceReportReferences';
import {checkInvestigationContext} from '../../investigations/ui/contextChecks';
import {formatMeasure} from '../contracts/measureValue';
import {analyticsOutputReportContext,readCalculationArtifact,type CalculationArtifact,type DerivedArtifact} from '../contracts/derivedArtifact';
import './derivedOutput.css';

export function VerifiedAnalyticsOutput({launch,onLibrary,onBack}:{launch:unknown;onLibrary():void;onBack?():void}){
 const [state,setState]=useState<{status:'loading'}|{status:'blocked';message:string;recordId?:string}|{status:'verified';artifact:DerivedArtifact;context:ArtifactContext;recordId:string;sourceId:string;memoryFallbackNotice?:string}>({status:'loading'});
 const [invalidation,setInvalidation]=useState(0);
 const openWindow=useAppStore(store=>store.openWindow);
 useEffect(()=>{
  const onInvalidate=()=>setInvalidation(value=>value+1);
  window.addEventListener('world-memory:invalidated',onInvalidate);
  return()=>window.removeEventListener('world-memory:invalidated',onInvalidate);
 },[]);
 useEffect(()=>{
  const parsed=parseAnalyticsOutputLaunch(launch);
  if(!parsed){
   setState({status:'blocked',message:'This Analytics output link is invalid or references a foreign source. No calculation or model was run.'});
   return;
  }
  const owner=new AbortController();
  setState({status:'loading'});
  void (async()=>{
   const received=await receiveAppRecord({recordId:parsed.recordId,sourceId:parsed.sourceId,namespace:parsed.namespace,title:''},readCalculationArtifact,owner.signal);
   if(owner.signal.aborted)return;
   if(received.status!=='received'){
    setState({
     status:'blocked',
     recordId:parsed.recordId,
     message:received.status==='unavailable'
      ?'This Analytics output is unavailable in Unified Memory because its source was withdrawn or revoked.'
      :received.message,
    });
    return;
   }
   if(received.value.context.artifactId!==parsed.artifactId||received.value.context.artifactRevision!==parsed.artifactRevision){
    setState({
     status:'blocked',
     recordId:parsed.recordId,
     message:'This result changed after the link was made. Open it from Analytics to see the current one.',
    });
    return;
   }
   try{
    const response=await fetch('/api/analytics/outputs/'+encodeURIComponent(parsed.artifactId),{credentials:'same-origin',signal:owner.signal,cache:'no-store'});
    if(owner.signal.aborted)return;
    if(response.ok){
     const body=await response.json();
     if(artifactContextsEqual(body.artifact?.context,received.value.context)){
      setState({status:'verified',artifact:body.artifact,context:body.artifact.context,recordId:parsed.recordId,sourceId:parsed.sourceId});
      return;
     }
     setState({
      status:'verified',
      artifact:received.value,
      context:received.value.context,
      recordId:parsed.recordId,
      sourceId:parsed.sourceId,
      memoryFallbackNotice:'This is the saved version that the link names. Analytics has a different one now.',
     });
     return;
    }
   }catch{
    if(owner.signal.aborted)return;
   }
   setState({
    status:'verified',
    artifact:received.value,
    context:received.value.context,
    recordId:parsed.recordId,
    sourceId:parsed.sourceId,
    memoryFallbackNotice:'The source is not on this device. This is the result that Unified Memory holds; it was not calculated again.',
   });
  })();
  return()=>owner.abort();
 },[launch,invalidation]);

 if(state.status==='loading'){
  return <section className="derived-output" aria-label="Historical derived output"><p role="status" className="ge-late">Checking the saved result…</p></section>;
 }
 if(state.status==='blocked'){
  return <section className="derived-output" aria-label="Historical derived output">
   <header><div className="derived-output-heading"><Calculator size={22}/><div><small>Analytics · output verification</small><h1>Analytics output unavailable</h1></div></div><div className="derived-output-actions">{onBack&&<button type="button" onClick={onBack}><ArrowLeft size={14}/>Back to the source</button>}<button type="button" onClick={onLibrary}>All outputs</button>{state.recordId&&<button type="button" onClick={()=>openWindow('files','Unified Files',{objectId:state.recordId})}><Library size={14}/>Open Unified Files</button>}</div></header>
   <p role="alert">{state.message}</p>
  </section>;
 }
 return <DerivedOutput context={state.context} initialArtifact={state.artifact} memoryFallbackNotice={state.memoryFallbackNotice} canonicalRecordId={state.recordId} canonicalSourceId={state.sourceId} onLibrary={onLibrary} onBack={onBack}/>;
}

export default function DerivedOutput({context,onLibrary,onBack,initialArtifact,memoryFallbackNotice,canonicalRecordId,canonicalSourceId}:{context:ArtifactContext;onLibrary():void;onBack?():void;initialArtifact?:DerivedArtifact;memoryFallbackNotice?:string;canonicalRecordId?:string;canonicalSourceId?:string}){
 const [artifact,setArtifact]=useState<DerivedArtifact|undefined>(initialArtifact),[error,setError]=useState(''),[check,setCheck]=useState<InvestigationCheck>(),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[confirmRemove,setConfirmRemove]=useState(false);
 const openWindow=useAppStore(state=>state.openWindow);
 const openAnalytics=useOpenAnalytics();
 useEffect(()=>{
  if(initialArtifact){setArtifact(initialArtifact);setError('');return;}
  const owner=new AbortController();setArtifact(undefined);setError('');
  void fetch('/api/analytics/outputs/'+encodeURIComponent(context.artifactId),{credentials:'same-origin',signal:owner.signal,cache:'no-store'}).then(async response=>{const value=await response.json();if(!response.ok)throw Error(value.error||'Historical output unavailable.');if(!artifactContextsEqual(value.artifact?.context,context))throw Error('The result has changed since this copy was saved. The summary and sources below belong to the older copy.');if(!owner.signal.aborted)setArtifact(value.artifact);}).catch(reason=>{if(!owner.signal.aborted)setError(reason.message);});
  return()=>owner.abort();
 },[context,initialArtifact]);
 useEffect(()=>{const owner=new AbortController();setBusy(true);void checkInvestigationContext(context,owner.signal).then(value=>{if(!owner.signal.aborted)setCheck(value);}).catch(()=>{if(!owner.signal.aborted&&!memoryFallbackNotice)setError('The sources could not be compared. The saved result did not change.');}).finally(()=>{if(!owner.signal.aborted)setBusy(false);});return()=>owner.abort();},[context,refresh,memoryFallbackNotice]);
 const calculationArtifact=artifact&&'receipt'in artifact?artifact as CalculationArtifact:undefined;
 const receipt=calculationArtifact?.receipt,chart=calculationArtifact?.chart,workflow=artifact&&'workflow'in artifact?artifact.workflow:undefined,groups=receipt?.result.groups,minimum=Math.min(0,...(groups||[]).map(group=>group.value||0)),maximum=Math.max(0,...(groups||[]).map(group=>group.value||0)),span=maximum-minimum||1,Icon=context.artifactType==='chart'?ChartNoAxesCombined:Calculator;
 return <section className="derived-output" aria-label="Historical derived output">
  <header><div className="derived-output-heading"><Icon size={22}/><div><h1>{context.title}</h1></div></div><div className="derived-output-actions">{onBack&&<button type="button" onClick={onBack}><ArrowLeft size={14}/>Back to the source</button>}<button type="button" onClick={onLibrary}>All outputs</button>{canonicalRecordId&&<button type="button" onClick={()=>openWindow('files','Unified Files',{objectId:canonicalRecordId})}><Library size={14}/>Unified Files</button>}{calculationArtifact&&<button type="button" onClick={()=>openWindow('report-studio','Report Studio',analyticsOutputReportContext(calculationArtifact,{recordId:canonicalRecordId,sourceId:canonicalSourceId}),{width:1240,height:780})}><FileText size={14}/>Cite in Report Studio</button>}<InvestigationPin context={context}/></div></header>
  <div className="derived-output-meta"><span>{context.operation}</span><span title={context.artifactRevision}>Saved {new Date(context.capturedAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</span></div>
  {memoryFallbackNotice&&<p role="status" className="derived-output-fallback-notice">{memoryFallbackNotice}</p>}
  <div className="derived-output-body"><main>
   <section className="derived-output-result"><strong className={receipt?undefined:'is-summary'}>{receipt?receipt.result.value===null?'No numeric values':formatMeasure(receipt.result.value,receipt.result.measure):context.summary}</strong><p>{receipt?`From ${receipt.result.included} of ${receipt.result.rows} records${receipt.result.blank?`, ${receipt.result.blank} blank`:''}${receipt.result.invalid?`, ${receipt.result.invalid} left out`:''}`:context.operation}</p>{error&&<p role="alert">{error}</p>}{!artifact&&!error&&<p role="status">Reading the saved result…</p>}</section>
   {chart&&groups&&<figure className="derived-output-chart"><figcaption>{receipt!.headers[receipt!.recipe.groupBy!]} · {context.operation}</figcaption><ol>{groups.map((group,index)=><li key={index}><span title={group.key}>{group.key}</span><div style={{'--zero':(-minimum/span*100)+'%'} as CSSProperties}><i style={{left:((Math.min(0,group.value||0)-minimum)/span*100)+'%',width:(Math.abs(group.value||0)/span*100)+'%'}} data-negative={(group.value||0)<0}/></div><strong>{group.value===null?'No values':formatMeasure(group.value,receipt!.result.measure)}</strong></li>)}</ol></figure>}
   {receipt&&<details className="derived-output-recipe"><summary>How it was calculated</summary><p>Version {context.artifactRevision}</p><p>{receipt.result.numericBasis}</p>{receipt.result.cells&&<p>{receipt.result.cells.sheet}!{receipt.result.cells.measureColumn}{receipt.result.cells.firstRow}:{receipt.result.cells.measureColumn}{receipt.result.cells.lastRow} · header row {receipt.result.cells.headerRow}</p>}<p>Blank values are excluded. Nonnumeric exclusion: {receipt.recipe.excludeInvalid?'explicitly allowed':'refused'}. {receipt.result.cachedFormulaCells} cached formula results; no formula execution.</p><pre>{JSON.stringify({receiptId:receipt.id,recipe:receipt.recipe,unitOrdinals:receipt.unitOrdinals,headers:receipt.headers},null,2)}</pre></details>}
   {workflow&&<section><h2>Result of a workflow</h2><p>{workflow.unversionedInputs>0&&`${workflow.unversionedInputs} of its sources cannot be compared with a newer version. `}This is a copy of the result and its sources; it does not say that its conclusions are right.</p><details><summary>The full saved content</summary><p>Version {context.artifactRevision}</p><pre>{JSON.stringify(workflow.capturedPayload,null,2)}</pre></details></section>}
   <SourceReportReferences context={context} label="Used by"/>
  </main><aside aria-label="Sources of this result"><section><h2>Made from</h2>{context.parents?.map(parent=><div className="derived-output-input" key={parent.artifactId}><strong>{parent.title}</strong><button type="button" onClick={async()=>{try{const response=await fetch('/api/analytics/outputs/'+encodeURIComponent(parent.artifactId),{credentials:'same-origin',cache:'no-store'});const value=await response.json();if(!response.ok||value.artifact?.context?.artifactRevision!==parent.artifactRevision)throw Error('The result that this one was made from is gone or has changed. This saved result did not change.');openAnalytics('Saved result',{artifactContext:value.artifact.context});}catch(reason){setError(reason instanceof Error?reason.message:'The result that this one was made from cannot be opened.');}}}>Open it</button></div>)}{context.inputs.map((input,index)=><div className="derived-output-input" key={index}><strong>{input.title}</strong><small title={input.kind==='analytics'?input.sourceRevision:undefined}>{input.kind==='analytics'?'Source in Analytics':input.kind==='memory'?'Record in Memory':input.kind==='article'?'Article':'Market data'}</small><button type="button" onClick={()=>{const target=investigationLaunch(input);if(target.type==='analytics')openAnalytics(target.title,target.data);else openWindow(target.type,target.title,target.data);}}>Open it</button></div>)}</section><section className="derived-output-check" data-state={check?.state}><h2>{check?.state==='changed'?'A source changed: read the result again':check?.state==='unchanged'?workflow?'The saved copy is complete':'The sources did not change':check?.state==='unavailable'?'The sources cannot be read':'Are the sources still the same?'}</h2><p>{check?.detail||'Comparing the inputs with the saved ones…'}</p>{check&&<small>Checked {new Date(check.checkedAt).toLocaleString()}</small>}<button type="button" disabled={busy} onClick={()=>setRefresh(value=>value+1)}>{busy?'Checking…':'Check the sources again'}</button></section><div className="derived-output-file-actions">{artifact&&<button type="button" onClick={()=>{const value={...artifact,sourceRefs:[{source:'Derived output',createdAt:Date.parse(context.capturedAt),context}]};const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='derived-output.json';a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}}><Download size={14}/>Download historical output</button>}{artifact&&!memoryFallbackNotice&&<button type="button" className="is-destructive" onClick={()=>setConfirmRemove(true)}>Remove saved result</button>}</div>{confirmRemove&&<section role="alertdialog" aria-label="Remove result"><h2>Remove this snapshot?</h2><p>Download the historical output first. Investigation pins and saved briefs keep their captured summaries and input references, but this device will no longer hold the full result. Sources, recipes and separate file copies remain.</p><button type="button" className="is-destructive" disabled={busy} onClick={async()=>{setBusy(true);try{const response=await fetch('/api/analytics/outputs/'+encodeURIComponent(context.artifactId),{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:context.artifactRevision})});if(!response.ok)throw Error('Output could not be removed.');setArtifact(undefined);setError('The full snapshot was removed from this device. Its captured summary remains historical.');setConfirmRemove(false);setRefresh(value=>value+1);}catch(reason){setError(reason instanceof Error?reason.message:'Removal failed.');}finally{setBusy(false);}}}>Remove snapshot</button><button type="button" onClick={()=>setConfirmRemove(false)}>Keep snapshot</button></section>}</aside></div>
 </section>;
}
