import {noJson} from '../../../../shared/noJson';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import React,{Suspense,useEffect,useRef,useState} from 'react';
import { lazy } from '../../../../platform/lazyView';
import {REVIEW_TEXT,STEP_TEXT,whenWords,type Chain,type ChainEdge as Edge,type ChainNode as Node,type Review} from './chainModel';
import './eventChain.css';

const EventChainPathView=lazy(()=>import('./EventChainPathView'));

/** Event chain section of the shared record inspector (Neural Map, Unified Files; 22 Nov 2026).
 * It reads only when opened: a local read over canonical relationships, never a model call.
 * Sequence, dependency and causal steps keep their own words; a hypothesis never reads as a fact. */
type Change={kind:string;sourceId?:string;title?:string;from?:string;to?:string;label?:string};
interface Frozen{status:'available';bundle:{frozenAt:string;question?:string;subject:{id:string;label:string};nodes:Node[];edges:Edge[]};
 steps:Array<{edgeId:string;needsReview:boolean;changes:Change[];unchangedRevisions:Array<{title:string}>}>;summary:{steps:number;needsReview:number;unchanged:number;pathsNeedingReview:number;newSteps:number}}

const when=(node?:Node)=>node?whenWords(node):'';
const fetchJson=async<T,>(url:string,init?:RequestInit):Promise<T>=>{
 const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...init});
 const value=await response.json().catch(noJson);
 if(!response.ok)throw Error((value as {error?:string}).error||`The chain is unavailable (${response.status}).`);
 return value as T;
};

/** Earliest step first; undated steps after the dated ones, in their recorded order. */
function inTimeOrder(edges:Edge[],nodes:Map<string,Node>){
 const at=(id:string)=>{const time=nodes.get(id)?.time;return time?.basis==='occurrence'&&time.iso?time.iso:'~';};
 return [...edges].sort((a,b)=>at(a.from).localeCompare(at(b.from))||at(a.to).localeCompare(at(b.to)));
}

function Step({edge,nodes,onNavigate}:{edge:Edge;nodes:Map<string,Node>;onNavigate:(id:string)=>void}){
 const from=nodes.get(edge.from),to=nodes.get(edge.to);
 return <article className="event-chain-step">
  <div className="event-chain-row">
   <button type="button" className="canonical-related-record" onClick={()=>onNavigate(edge.from)}><strong>{from?.label||'A record'}</strong><small>{when(from)}</small></button>
   <span>{STEP_TEXT[edge.relationType]||edge.relationType.replace(/_/g,' ')}</span>
   <button type="button" className="canonical-related-record" onClick={()=>onNavigate(edge.to)}><strong>{to?.label||'A record'}</strong><small>{when(to)}</small></button>
  </div>
  <small className="event-chain-status" data-review={edge.review}>{REVIEW_TEXT[edge.review]}</small>
  {edge.edgeClass==='causal'&&<p>{edge.mechanism?`How, according to the source: ${edge.mechanism}`:'No source says how this happened.'}</p>}
  {edge.namedAlternatives.length>0&&<p>Other explanations the source names: {edge.namedAlternatives.join('; ')}</p>}
  {edge.sources.map(source=><blockquote key={source.sourceId}>{source.excerpts[0]||'No retained passage.'}<small>{source.title}</small></blockquote>)}
  {(edge.sources.length>1||edge.withdrawnSources>0)&&<small>{edge.sources.length} {edge.sources.length===1?'source':'sources'}{edge.independentSources<edge.sources.length?`, ${edge.independentSources} independent`:''}{edge.withdrawnSources?` · ${edge.withdrawnSources} withdrawn, not shown`:''}</small>}
 </article>;
}

const CHAIN_KEY='source-record:wm_app_data_analysis-chains_';
/** The inspector's one entry: a saved chain shows its review, an event its live chain. */
export default function RecordChain({record,onNavigate}:{record:{id:string;kind:string;canonicalKey:string};onNavigate:(id:string)=>void}){
 return record.canonicalKey?.startsWith(CHAIN_KEY)?<FrozenChainReview bundleId={record.canonicalKey.slice(CHAIN_KEY.length)} onNavigate={onNavigate}/>
  :record.kind==='event'?<EventChainDetails recordId={record.id} onNavigate={onNavigate}/>:null;
}

function EventChainDetails({recordId,onNavigate}:{recordId:string;onNavigate:(id:string)=>void}){
 const [direction,setDirection]=useState<'upstream'|'downstream'|null>(null);
 const [chain,setChain]=useState<Chain|null>(null),[error,setError]=useState(''),[saved,setSaved]=useState<{recordId:string|null;created:boolean}|null>(null),[busy,setBusy]=useState(false);
 const [pathView,setPathView]=useState(false);
 useEffect(()=>{setDirection(null);setChain(null);setSaved(null);setError('');setPathView(false);},[recordId]);
 useEffect(()=>{
  if(!direction)return;
  const owner=new AbortController();setChain(null);setError('');setSaved(null);
  void fetchJson<Chain>('/api/world-memory/analysis/chain?'+new URLSearchParams({subjectId:recordId,direction,depth:'3'}),{signal:owner.signal})
   .then(value=>{if(!owner.signal.aborted)setChain(value);}).catch(reason=>{if(!owner.signal.aborted)setError(reason.message);});
  return()=>owner.abort();
 },[recordId,direction]);
 // The answer belongs to the chain that was saved: another record or direction that is open by then does not get it.
 const shown=useRef('');shown.current=`${recordId}|${direction}`;
 const save=async()=>{
  if(!direction)return;const mine=shown.current;setBusy(true);setError('');
  try{const answer=await fetchJson<{recordId:string|null;created:boolean}>('/api/world-memory/analysis/chains',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({subjectId:recordId,direction,depth:3})});if(shown.current===mine)setSaved(answer);}
  catch(reason){if(shown.current===mine)setError(reason instanceof Error?reason.message:'The chain was not saved.');}finally{setBusy(false);}
 };
 const nodes=new Map((chain?.nodes||[]).map(node=>[node.id,node]));
 return <section aria-label="Event chain"><h4>Event chain</h4>
  <div className="canonical-record-pages">
   <button type="button" aria-pressed={direction==='upstream'} onClick={()=>setDirection('upstream')}>What led to this</button>
   <button type="button" aria-pressed={direction==='downstream'} onClick={()=>setDirection('downstream')}>What followed</button>
   <button type="button" onClick={()=>setPathView(true)}>Open path view</button>
  </div>
  {pathView&&<Suspense fallback={null}><EventChainPathView subjectId={recordId} initialDirection={direction||'both'} onClose={()=>setPathView(false)}/></Suspense>}
  {direction&&!chain&&!error&&<LoadingSkeleton label="Reading recorded steps" count={3} height={32} />}
  {error&&<p role="alert">{error}</p>}
  {chain&&!chain.edges.length&&<p>No recorded {direction==='upstream'?'cause, dependency or earlier step':'consequence or later step'} for this record.</p>}
  {chain&&chain.edges.length>0&&<>
   {chain.paths.filter(path=>path.kind==='indirect').slice(0,6).map(path=><p key={path.edgeIds.join()}>{path.nodeIds.map(id=>nodes.get(id)?.label||'A record').join(' → ')}<small>{' '}· weakest step: {REVIEW_TEXT[path.weakest].toLowerCase()}{path.hasGap?' · has a gap':''}</small></p>)}
   {chain.explanations.map(item=><p key={item.effectId}>Competing explanations for “{nodes.get(item.effectId)?.label}”: {item.edgeIds.map(id=>nodes.get(chain.edges.find(edge=>edge.id===id)!.from)?.label).join(' or ')}. Neither is established until reviewed.</p>)}
   {inTimeOrder(chain.edges,nodes).map(edge=><Step key={edge.id} edge={edge} nodes={nodes} onNavigate={onNavigate}/>)}
   {chain.gaps.length>0&&<details open><summary>Gaps ({chain.gaps.length})</summary>{chain.gaps.map((gap,index)=><p key={index}>{gap.text}</p>)}</details>}
   {(chain.truncated.nodes||chain.truncated.edges)&&<p>More steps are recorded than this view reads. Open a step to continue from there.</p>}
   <div className="canonical-record-pages">
    <button type="button" disabled={busy||chain.truncated.nodes||chain.truncated.edges} aria-busy={busy||undefined} onClick={()=>void save()}>{busy?'Saving the chain…':'Save this chain for review'}</button>
    {saved?.recordId&&<button type="button" onClick={()=>onNavigate(saved.recordId!)}>Open saved chain</button>}
   </div>
   {saved&&<small>{saved.created?'Saved to Unified Memory. When a source is corrected, the saved chain names the steps it changes.':'This exact chain is already saved.'}</small>}
   <small>{chain.limits.join(' ')}</small>
  </>}
 </section>;
}

function describe(change:Change):React.ReactNode{
 switch(change.kind){
  case 'source-revised':return `${change.title} was revised and the passage for this step changed.`;
  case 'source-withdrawn':return `${change.title} no longer supports this step.`;
  case 'source-added':return `${change.title} now also supports this step.`;
  case 'review-changed':return `Its status changed from ${REVIEW_TEXT[change.from as Review]?.toLowerCase()} to ${REVIEW_TEXT[change.to as Review]?.toLowerCase()}.`;
  case 'mechanism-changed':return 'The stated mechanism changed.';
  case 'relation-removed':return 'This step is no longer recorded.';
  case 'date-changed':return <>The date of “{change.label}” changed from <span className="event-chain-date">{change.from||'unknown'}</span> to <span className="event-chain-date">{change.to||'unknown'}</span>.</>;
  default:return 'Changed.';
 }
}

/** A saved chain, rechecked against Unified Memory now. What it said then stays as saved. */
export function FrozenChainReview({bundleId,onNavigate}:{bundleId:string;onNavigate:(id:string)=>void}){
 const [value,setValue]=useState<Frozen|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  const owner=new AbortController();setValue(null);setError('');
  void fetchJson<Frozen>('/api/world-memory/analysis/chains/'+encodeURIComponent(bundleId),{signal:owner.signal})
   .then(result=>{if(!owner.signal.aborted)setValue(result);}).catch(reason=>{if(!owner.signal.aborted)setError(reason.message);});
  return()=>owner.abort();
 },[bundleId]);
 if(error)return <section><h4>Saved event chain</h4><p role="alert">{error}</p></section>;
 if(!value)return <section><h4>Saved event chain</h4><p role="status">Checking each step against current sources…</p></section>;
 const nodes=new Map(value.bundle.nodes.map(node=>[node.id,node]));
 const review=value.steps.filter(step=>step.needsReview);
 return <section aria-label="Saved event chain"><h4>Saved event chain</h4>
  {value.bundle.question&&<p>{value.bundle.question}</p>}
  <p>{review.length?`${review.length} of ${value.summary.steps} steps need review since this was saved on ${new Date(value.bundle.frozenAt).toLocaleDateString()}. The other ${value.summary.unchanged} are unchanged.`
   :`All ${value.summary.steps} steps are as they were when saved on ${new Date(value.bundle.frozenAt).toLocaleDateString()}.`}{value.summary.newSteps?` ${value.summary.newSteps} new steps were recorded since; save the chain again to include them.`:''}</p>
  {review.map(step=>{const edge=value.bundle.edges.find(item=>item.id===step.edgeId)!;return <article key={step.edgeId}>
   <p><strong>{nodes.get(edge.from)?.label}</strong> → <strong>{nodes.get(edge.to)?.label}</strong></p>
   {step.changes.map((change,index)=><p key={index}>{describe(change)}</p>)}
  </article>;})}
  <details><summary>As saved: {value.bundle.subject.label}</summary>
   {value.bundle.edges.map(edge=><p key={edge.id}>{nodes.get(edge.from)?.label} ({when(nodes.get(edge.from))}) {STEP_TEXT[edge.relationType]||edge.relationType.replace(/_/g,' ')} {nodes.get(edge.to)?.label} ({when(nodes.get(edge.to))}) · {REVIEW_TEXT[edge.review]}</p>)}
   <button type="button" onClick={()=>onNavigate(value.bundle.subject.id)}>Open {value.bundle.subject.label}</button>
  </details>
 </section>;
}
