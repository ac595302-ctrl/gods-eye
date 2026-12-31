import React,{useCallback,useEffect,useRef,useState} from 'react';
import type {PredictionReasons,PriceReceiptProof} from '../contracts/prediction';
import type {PriceSelection} from '../../../shared/priceHistory';
import {PriceHistoryPanel} from './PriceHistoryPanel';
import {Check,ChevronDown,ChevronLeft,CircleAlert,FileText,Loader2,RefreshCw,Trash2,X} from 'lucide-react';
import {useAppStore} from '../../../store/useAppStore';
import LightArt from '../../../shared/ui/LightArt';
import ReaderResearchControl from '../../article-reader/ui/ReaderResearchControl';
import type {ResearchSelection} from '../../ask-ai/runtime/researchSelection';
import {RelatedMemory} from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import UniversalHandoffMenu from '../../unified-memory/ui/UniversalHandoffMenuLazy';
import AddToInvestigation from '../../investigations/ui/AddToInvestigation';
import {predictionReportContext} from './predictionReport';
import {ForecastSpread} from './PredictionVisuals';
import {ForecastTree} from './AnswerTree';
import {BaseRateNote,RunProgress} from './RunProgress';
import {actionLabel,bandLabel,countedForecasts,dateLabel,dateTimeLabel,percent,sentence} from './words';
import {modelLabel} from '../../../shared/modelName';
import PublisherMark from '../../global-feed/ui/PublisherMark';
import {predictionsClient,type Detail,type Job,type Member,type Outcome} from './client';

/** Labels for the combined-forecast briefs (contracts/prediction.ts FORECAST_FRAMES). */
const FRAME_LABELS:Record<string,string>={outside_view:'Outside view',inside_view:'Evidence view',red_team:'Red team'};
/** How firm the number is: what each forecast said by itself, what the model says with no evidence, and how coarse it is. */
function Firmness({prediction,outcomeLabel}:{prediction:any;outcomeLabel(id:string):string}){
 const chosen=prediction.outcome as string,label=outcomeLabel(chosen),samples=countedForecasts(prediction),own=prediction.probabilities?.[chosen] as number|undefined;
 const values=samples.flatMap(item=>typeof item.probabilities?.[chosen]==='number'?[item.probabilities[chosen]]:[]),low=Math.min(...values),high=Math.max(...values),control=prediction.control?.probabilities?.[chosen] as number|undefined;
 const moved=typeof own==='number'&&typeof control==='number'?Math.round((own-control)*100):null;
 return <div className="predictions-firmness">
  <p><strong>{label} {low===high?percent(low):`${percent(low)} to ${percent(high)}`}</strong> in {values.length} separate forecasts{prediction.ensemble.excluded?` (${prediction.ensemble.excluded} invalid, left out)`:''}: {samples.map(item=>`${item.frame?FRAME_LABELS[item.frame]||item.frame:'forecast'} ${percent(item.probabilities?.[chosen])}${item.before?` (${percent(item.before[chosen])} before its faults were corrected)`:''}`).join(', ')}. The forecast is their average.</p>
  {moved!==null&&<p><strong>{Math.abs(moved)<=3?'The evidence hardly moved it':`The evidence moved it by ${moved>0?'+':'−'}${Math.abs(moved)} points`}</strong>: asked with no evidence, the same model says {label} {percent(control)}.</p>}
  <p>A model answers in steps of about five points. Read a difference of less than that as none.</p>
 </div>;
}

function openReport(detail:Detail){useAppStore.getState().openWindow('report-studio','Report Studio',predictionReportContext(detail),{width:1240,height:780});}

/** One saved prediction: the question, the answer with its chance, why, how sure the number is, and what it read. */
export function PredictionDetail({predictionId,onChanged,onOpen,onBack,onDelete}:{predictionId:string;onDelete(question:string,recordIds:string[]):void;onChanged():void;onOpen(id:string):void;onBack():void}){
 const [detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{const owner=new AbortController();predictionsClient.detail(predictionId,owner.signal).then(setDetail).catch(cause=>{if(!owner.signal.aborted)setError(cause.message);});return()=>owner.abort();},[predictionId,reload]);
 const changed=useCallback(()=>{setReload(value=>value+1);onChanged();},[onChanged]);
 const back=<button type="button" className="predictions-back" onClick={onBack}><ChevronLeft size={15} strokeWidth={1.5} aria-hidden="true"/>All predictions</button>;
 if(error)return <div className="predictions-detail">{back}<p className="predictions-error" role="alert">{error}</p></div>;
 if(!detail)return <div className="predictions-detail">{back}<p className="predictions-muted" role="status"><Loader2 className="predictions-spin" size={14} aria-hidden="true"/>Opening the prediction…</p></div>;
 const prediction=detail.prediction||{};
 const outcomes:Outcome[]=prediction.question?.outcomes||[];
 const outcomeLabel=(id?:string)=>outcomes.find(item=>item.id===id)?.label||id||'—';
 const members=detail.pack?.members||[];
 const title=(id:string)=>members.find(item=>item.sourceId===id)?.title||id;
 const number=(id:string)=>members.findIndex(item=>item.sourceId===id)+1;
 const publishers=new Set(members.flatMap(item=>item.publisher?[item.publisher.toLowerCase()]:[])).size;
 const latest=prediction.status==='committed'&&!detail.supersededBy&&!detail.resolved&&detail.status==='available';
 const due=Date.parse(prediction.question?.horizon)<Date.now();
 // The saved number for the chosen outcome, and how far the separate forecasts are from each other.
 const own=prediction.probabilities?.[prediction.outcome] as number|undefined;
 const separate=countedForecasts(prediction).flatMap(item=>typeof item.probabilities?.[prediction.outcome]==='number'?[item.probabilities[prediction.outcome]]:[]);
 const pack=detail.pack,packWords=pack?[pack.selection?`Chosen by the question from ${pack.selection.considered.toLocaleString()} sources.`:'',pack.window?`Only what was learned since ${dateLabel(pack.window.knownSince)}; ${pack.window.outsideCount} earlier ${pack.window.outsideCount===1?'source is':'sources are'} not included.`:'',pack.exclusions?`${pack.exclusions} ${pack.exclusions===1?'source was':'sources were'} not allowed.`:''].filter(Boolean):[];
 const question=String(prediction.question?.text||''),sure=prediction.status==='committed'&&prediction.probabilities;
 return <article className="predictions-detail">
  {back}
  {/* The lead card: the question, then its answers on branches as wide as their chances. */}
  <section className="predictions-lead ge-card ge-card-clear" aria-label="Forecast">
   <LightArt className="predictions-lead-art" x={0.84} y={0.04} strength={0.6}/>
   <header className="predictions-detail-head"><div><h2>{question}</h2>
    <p>{detail.about?.length?`About ${detail.about.join(', ')}. `:''}Asked on {dateLabel(prediction.cutoff)} with {members.length?`${members.length} ${members.length===1?'source':'sources'} and `:''}{modelLabel(String(prediction.model||''))}.</p></div>
    <div className="predictions-detail-actions">
    {prediction.status==='committed'&&detail.status==='available'&&<button type="button" className="ge-btn" title="Open this prediction, its argument and its evidence list in Report Studio" onClick={()=>openReport(detail)}><FileText size={15} strokeWidth={1.5} aria-hidden="true"/>To report</button>}
    {detail.recordId&&detail.status==='available'&&<AddToInvestigation className="ge-btn" label="Investigation" items={[{kind:'record',objectId:detail.recordId,title:(question||'Prediction').slice(0,500),subtitle:`${prediction.subjectLabel||'Prediction'} · settles by ${dateLabel(prediction.question?.horizon)}`.slice(0,240),from:'Predictions'}]}/>}
    {/* The prediction's subject hands on through the same Open in / Send to menu as every other feature. */}
    {typeof prediction.subjectId==='string'&&prediction.subjectId&&<UniversalHandoffMenu origin="predictions" className="ge-btn" label="Handoff" records={[...(detail.recordId&&detail.recordId!==prediction.subjectId&&detail.status==='available'?[{id:detail.recordId,kind:'evidence',displayLabel:question||'Prediction'}]:[]),{id:prediction.subjectId,displayLabel:String(prediction.subjectLabel||'Prediction subject')}]}/>}
    {!!detail.recordIds?.length&&<button type="button" className="ge-btn ge-btn-icon" aria-label="Delete this prediction" title={detail.recordIds.length>1?'Move it and its earlier versions to the Recycle Bin':'Move to the Recycle Bin'} onClick={()=>onDelete(question,detail.recordIds!)}><Trash2 strokeWidth={1.5} aria-hidden="true"/></button>}</div></header>
   {prediction.status==='committed'&&<ForecastTree outcomes={outcomes} values={prediction.probabilities} chosen={prediction.outcome} horizon={String(prediction.question?.horizon||'')} happened={detail.resolved?.outcome}>
    <p className="predictions-verdict-note">{detail.resolved&&<span className={`predictions-tag ${detail.resolved.outcome===prediction.outcome?'is-right':'is-wrong'}`}>Resolved: {outcomeLabel(detail.resolved.outcome)}</span>}
     <span>{typeof own==='number'?(separate.length>1?`The average of ${separate.length} separate forecasts, from ${percent(Math.min(...separate))} to ${percent(Math.max(...separate))}. `:'The chance that the model stated. '):''}Not calibrated.</span></p>
   </ForecastTree>}
  </section>
  {detail.status==='unavailable'&&<p className="predictions-error" role="alert">{detail.reason}</p>}
  {detail.supersededBy&&<p className="predictions-banner">A later version updated this prediction. <button type="button" className="predictions-link" onClick={()=>onOpen(detail.supersededBy!)}>Open the latest</button></p>}
  {latest&&due&&<p className="predictions-banner">The day has come. Record what happened below, with the source that shows it.</p>}
  {latest&&detail.newEvidence.count>0&&<UpdateBanner detail={detail} onStarted={()=>onChanged()} onOpen={onOpen}/>}
  {prediction.status==='rejected'&&<UpdateBanner detail={detail} rejected onStarted={()=>onChanged()} onOpen={onOpen}/>}
  <div className="predictions-detail-grid"><div className="predictions-detail-main">
  {prediction.status==='rejected'&&<section className="predictions-card ge-card"><h3>Rejected by host checks</h3><ul>{(prediction.problems||[]).map((item:string)=><li key={item}>{item}</li>)}</ul></section>}
  {prediction.status==='committed'&&<section className="predictions-card ge-card" aria-label="Why"><h3>Why</h3>
   {thesis(String(prediction.argument||'')).map((part,index)=>part&&<p key={index} className={index?'predictions-argument':'predictions-argument is-thesis'}><Argument text={part} title={title} number={number}/></p>)}
   {prediction.reasons&&<Reasons reasons={prediction.reasons} outcomes={outcomes} chosen={String(prediction.outcome)} title={title} number={number}/>}
   <p className="predictions-note">This is the model’s own claim; nobody reviewed it. {prediction.promptCoverage?`The model saw all ${prediction.promptCoverage.members} evidence items${prediction.promptCoverage.excerpted?` (${prediction.promptCoverage.excerpted} shortened to ${prediction.promptCoverage.memberTextChars} characters)`:''}.`:''}{prediction.processing?.cloudGrant?' Cloud model used under the owner’s permission.':''}</p>
  </section>}
  {Array.isArray(prediction.critic)&&prediction.critic.length>0&&<details className="predictions-card ge-card"><summary>What could be wrong with it<small>{prediction.critic.length}</small><ChevronDown size={15} strokeWidth={1.5} aria-hidden="true"/></summary>
   <ul>{prediction.critic.map((item:any,index:number)=><li key={index}><Argument text={String(item.text||'')} title={title} number={number}/></li>)}</ul>
   {prediction.revision?.response&&<p className="predictions-note">What the model changed: <Argument text={String(prediction.revision.response)} title={title} number={number}/></p>}</details>}
  {prediction.status==='committed'&&<Recommendations items={detail.recommendations} title={title} number={number} onChanged={changed}/>}
  {prediction.status==='committed'&&detail.status==='available'&&!detail.resolved&&<Resolve predictionId={predictionId} outcomes={outcomes} members={members} open={due} onChanged={changed}/>}
  </div><div className="predictions-detail-side">
  {sure&&<section className="predictions-card ge-card" aria-label="How sure is this number"><h3>How sure is this number</h3>
   <Probabilities values={prediction.probabilities} outcomes={outcomes} chosen={prediction.outcome} resolved={detail.resolved} samples={countedForecasts(prediction)} control={prediction.control?.probabilities}/>
   {prediction.ensemble&&<Firmness prediction={prediction} outcomeLabel={outcomeLabel}/>}
   <p className="predictions-note" title={prediction.bandRule?String(prediction.bandRule):undefined}>Evidence coverage: {(bandLabel[prediction.band]||prediction.band||'').toLowerCase()}{publishers>1?`, ${members.length} sources from ${publishers} publishers`:''}. It says how much was read, not how likely the answer is.</p>
   {prediction.baseRate&&<BaseRateNote rate={prediction.baseRate} outcomes={outcomes}/>}
  </section>}
  {detail.history.length>1&&<section className="predictions-card ge-card"><h3>Versions</h3><ol className="predictions-history">{detail.history.map(item=><li key={item.predictionId}>
   {item.predictionId===predictionId?<strong>{outcomeLabel(item.outcome)}{typeof item.probability==='number'?`, ${percent(item.probability)}`:''}</strong>
    :<button type="button" className="predictions-link" onClick={()=>onOpen(item.predictionId)}>{item.status==='committed'?outcomeLabel(item.outcome):item.status}{typeof item.probability==='number'?`, ${percent(item.probability)}`:''}</button>}
   <span>evidence to {dateTimeLabel(item.cutoff)}</span></li>)}</ol></section>}
  {detail.pack&&<details className="predictions-card ge-card" open={members.length<=16}><summary>What it read<small>{members.length}</small><ChevronDown size={15} strokeWidth={1.5} aria-hidden="true"/></summary>
   {packWords.length>0&&<p className="predictions-note">{packWords.join(' ')}</p>}
   <ol className="predictions-evidence">{members.map((item,index)=><li key={item.sourceId} id={`evidence-${item.sourceId}`} className={item.cited?'is-cited':''}>
    <span className="predictions-cite-number ge-figure">{index+1}</span>
    <div>{item.publisher&&<span className="predictions-evidence-publisher"><PublisherMark article={{source:item.publisher,link:item.link||''}} missing="none"/>{item.publisher}</span>}
     {item.link?<button type="button" className="predictions-evidence-title" title="Open in Article Reader" onClick={()=>useAppStore.getState().openWindow('reader','Article Reader',{link:item.link,url:item.link,title:item.title,source:item.publisher||'',pubDate:item.publishedAt||'',worldMemorySourceId:item.sourceId,readerAccess:'retained-display/v1',returnTo:{title:'Predictions'}},{width:1100,height:760})}>{item.title}</button>:<span className="predictions-evidence-title">{item.title}</span>}
     <small>{memberDates(item)}</small></div></li>)}</ol>
   <p className="predictions-note">Only what the app held before the forecast was made is used. A report that came later cannot change it.</p>
  </details>}
  </div></div>
  {/* After the answer and its evidence: on top it pushed both out of view. */}
  {prediction.question?.text&&<RelatedMemory featureId="predictions" query={String(prediction.question.text)} title="Related in Memory" />}
 </article>;
}

/** The model's stated probability per outcome. Recorded before resolution; not calibrated. */
function Probabilities({values,outcomes,chosen,resolved,samples,control}:{values:Record<string,number>;outcomes:Outcome[];chosen:string;resolved?:Detail['resolved'];samples?:Array<{frame?:string;probabilities?:Record<string,number>}>;control?:Record<string,number>|null}){
 return <ForecastSpread values={values} outcomes={outcomes} chosen={chosen} resolved={resolved} samples={samples} control={control}>
  <p className="predictions-note">Recorded before anybody knew the outcome{typeof resolved?.brier==='number'?`. Brier score ${resolved.brier}; 0 is perfect`:'; scored when the day comes'}.</p>
 </ForecastSpread>;
}

/** Run the same question again: on new evidence (an update that keeps the earlier version), or after a rejection. */
function UpdateBanner({detail,rejected=false,onStarted,onOpen}:{detail:Detail;rejected?:boolean;onStarted():void;onOpen(id:string):void}){
 const [selection,setSelection]=useState<ResearchSelection|null>(null),[job,setJob]=useState<Job|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const prediction=detail.prediction,required=prediction.question?.requiredPriceEvidence as PriceReceiptProof|undefined;
 const [reviewPrice,setReviewPrice]=useState(false),[selectedPrice,setSelectedPrice]=useState<PriceSelection|null>(null);
 const activePrice=useRef<PriceSelection|null>(null);
 const priceReady=useCallback((value:PriceSelection|null)=>{activePrice.current=value;setSelectedPrice(value);},[]);
 const start=async()=>{if(!selection)return;setBusy(true);setError('');
  try{
   let question=prediction.question;
   if(required&&reviewPrice){
    const selected=activePrice.current;
    if(!selected||selected.symbol!==required.symbol||selected.currency!==required.currency||
       selected.level!==required.level||selected.horizon!==required.horizon)throw Error('Review the matching daily closes first.');
    const kept=await predictionsClient.keepPriceHistory(selected);
    if(activePrice.current!==selected)throw Error('The price selection changed. Review it before sending.');
    question={...question,requiredPriceEvidence:kept.receipt};
   }
   setJob(await predictionsClient.run(question,{model:selection.model,effort:selection.effort},rejected?undefined:detail.predictionId));onStarted();
  }catch(cause){setError((cause as Error).message);}finally{setBusy(false);}
 };
 if(job)return <RunProgress initial={job} onSettled={onStarted} onDone={result=>{setJob(null);if(result?.predictionId)onOpen(result.predictionId);}}/>;
 return <section className="predictions-banner">
  <div>{rejected?<strong>Run this question again</strong>:<><strong>{detail.newEvidence.count} new evidence item{detail.newEvidence.count===1?'':'s'} since this prediction</strong>
   <ul>{detail.newEvidence.items.map(item=><li key={item.sourceId}>{item.title} <span>{dateLabel(item.boundAt)}</span></li>)}</ul></>}
   {error&&<p className="predictions-error" role="alert">{error}</p>}</div>
  {required&&<div style={{flex:'1 1 100%',minWidth:0}}>
   <button type="button" className="ge-btn" disabled={busy} aria-expanded={reviewPrice} onClick={()=>setReviewPrice(value=>!value)}>
    {reviewPrice?'Close price review':'Review current daily closes'}
   </button>
   {reviewPrice&&<PriceHistoryPanel question={{symbol:required.symbol,currency:required.currency,level:required.level,thresholdVersion:1}}
    horizon={required.horizon} onReady={priceReady}/>}
  </div>}
  <div className="predictions-banner-actions"><ReaderResearchControl remember="Predictions" contextLabel="Predictions model" onSelection={setSelection}/>
   <button type="button" className="ge-btn ge-btn-primary" disabled={!selection||busy||(reviewPrice&&!selectedPrice)} onClick={()=>void start()}><RefreshCw size={14} aria-hidden="true"/>{rejected?'Run again':'Update prediction'}</button></div>
 </section>;
}

/** When a source was published, when the app got it (if that was another day), and whether the argument uses it. */
const memberDates=(item:Member)=>{const published=item.publishedAt?dateLabel(item.publishedAt):'',known=dateLabel(item.knownAt);
 return [published||`Kept ${known}`,published&&published!==known?`kept here ${known}`:'',item.cited?'used in the answer':'',item.access==='available'?'':item.access].filter(Boolean).join(', ');};
/** The first sentence is the answer in short; the rest is how it got there. A citation stays with its sentence. */
const thesis=(text:string):string[]=>{const end=/[.!?](?:\s*\[[^\]]{1,220}\])*\s+(?=[\p{Lu}“"])/u.exec(text);return end&&end.index<320?[text.slice(0,end.index+end[0].length).trim(),text.slice(end.index+end[0].length).trim()]:[text];};
/** The argument with each [source ID] shown as its number in the evidence table. */
function Argument({text,title,number}:{text:string;title(id:string):string;number(id:string):number}){
 const parts=text.split(/\s*(\[[^\]]{1,220}\])/g);
 return <>{parts.map((part,index)=>{const id=part.match(/^\[(.+)\]$/)?.[1];
  return id?<button key={index} type="button" className="predictions-cite" title={title(id)} aria-label={`Source ${number(id)}: ${title(id)}`} onClick={event=>event.currentTarget.ownerDocument.getElementById(`evidence-${id}`)?.scrollIntoView({block:'center',behavior:'smooth'})}>{number(id)||'?'}</button>:<React.Fragment key={index}>{part}</React.Fragment>;})}</>;
}

/** The reasons in parts: where the chance starts, what the reports say for each answer, what would move it, and whether the
 * figures stand in the sources that are named for them. The app checked the last part; no model did. */
function Reasons({reasons,outcomes,chosen,title,number}:{reasons:PredictionReasons;outcomes:Outcome[];chosen:string;title(id:string):string;number(id:string):number}){
 const label=(id:string)=>outcomes.find(item=>item.id===id)?.label||id,groups=[...outcomes].sort((a,b)=>Number(b.id===chosen)-Number(a.id===chosen)).map(item=>({...item,points:reasons.points.filter(point=>point.toward===item.id)})).filter(item=>item.points.length),{checked,missing}=reasons.figures;
 return <div className="predictions-reasons">
  {reasons.startingRate&&<div><h4>Before the evidence: {percent(reasons.startingRate.probability)} for {label(chosen)}</h4><p>{reasons.startingRate.why}</p><p className="predictions-note">The model’s own estimate. It has no source.</p></div>}
  {groups.length>0&&<div className="predictions-reasons-sides">{groups.map(item=><div key={item.id}><h4>What speaks for {item.label}</h4><ul>{item.points.map((point,index)=><li key={index}><Argument text={point.text} title={title} number={number}/></li>)}</ul></div>)}</div>}
  {reasons.wouldChange&&<div><h4>What would change it</h4><p>{reasons.wouldChange}</p></div>}
  {(checked>0||Boolean(reasons.leftOut))&&<p className={missing.length?'predictions-reasons-check is-missing':'predictions-reasons-check'}>{missing.length?<CircleAlert size={15} strokeWidth={1.6} aria-hidden="true"/>:<Check size={15} strokeWidth={1.8} aria-hidden="true"/>}<span>
   {checked>0&&(missing.length?`${missing.length===1?'One figure is':`${missing.length} figures are`} not in the source that is named: ${missing.map(item=>`${item.figure} (source ${item.sourceIds.map(number).join(', ')})`).join('; ')}. Read ${missing.length===1?'it':'them'} there before you use ${missing.length===1?'it':'them'}. `:checked===1?'The one figure in these reasons stands in the source that is named for it. ':`All ${checked} figures in these reasons stand in the sources that are named for them. `)}
   {reasons.leftOut?`${reasons.leftOut===1?'One point':`${reasons.leftOut} points`} named no source and ${reasons.leftOut===1?'is':'are'} left out.`:''}</span></p>}
 </div>;
}

/** The prompt's own evidence numbers ([P4]) mean nothing on screen; the rationale carries the citations. */
const plainText=(value?:string)=>String(value||'').replace(/\s*\[P\d+\]/g,'').trim();
function Recommendations({items,title,number,onChanged}:{items:Detail['recommendations'];title:React.ComponentProps<typeof Argument>['title'];number:React.ComponentProps<typeof Argument>['number'];onChanged():void}){
 const [busy,setBusy]=useState(''),[error,setError]=useState(''),[reasons,setReasons]=useState<Record<string,string>>({});
 const decide=async(id:string,decision:'accept'|'reject')=>{setBusy(id);setError('');try{await predictionsClient.decide(id,decision,reasons[id]||'');onChanged();}catch(cause){setError((cause as Error).message);}finally{setBusy('');}};
 if(!items.length)return null;
 return <section className="predictions-card ge-card"><h3>What to do</h3>
  {error&&<p className="predictions-error" role="alert">{error}</p>}
  {items.map(item=>item.status==='none'?<p key={item.recommendationId} className="predictions-note">No recommendation. {item.explanation}{item.refused?.length?` (${item.refused.join(' ')})`:''}</p>
   :<div key={item.recommendationId} className="predictions-recommendation">
    <div className="predictions-recommendation-head"><strong>{actionLabel[String(item.action)]||sentence(String(item.action||'').replace(/_/g,' '))}</strong>{item.targetLabel&&<span>{item.targetLabel}</span>}{item.status!=='open'&&<span className={`predictions-tag ${item.status==='accepted'?'is-right':item.status==='rejected'?'is-wrong':'is-quiet'}`}>{item.status}</span>}</div>
    <p><Argument text={item.rationale||''} title={title} number={number}/></p>
    <dl><dt>What it gives</dt><dd>{plainText(item.expectedEffect)}</dd><dt>Risk</dt><dd>{plainText(item.risk)}</dd>{item.reversibility&&item.reversibility!=='reversible'?<><dt>Can be undone</dt><dd>{item.reversibility==='irreversible'?'No':sentence(String(item.reversibility).replace(/_/g,' '))}</dd></>:null}{item.tripwires?.length?<><dt>Watch for</dt><dd>{item.tripwires.map((wire,index)=><span key={index}>{plainText(wire)}</span>)}</dd></>:null}</dl>
    {item.status==='open'&&<div className="predictions-decide">
     <input aria-label="Reason (optional)" placeholder="Reason (optional)" value={reasons[item.recommendationId]||''} onChange={event=>setReasons(value=>({...value,[item.recommendationId]:event.target.value}))}/>
     <button type="button" className="ge-btn" disabled={busy===item.recommendationId} onClick={()=>void decide(item.recommendationId,'reject')}>Reject</button>
     <button type="button" className="ge-btn" disabled={busy===item.recommendationId} onClick={()=>void decide(item.recommendationId,'accept')}>Accept</button>
    </div>}
   </div>)}
  {items.some(item=>item.status==='open')&&<p className="predictions-note">Accept or Reject only records your decision. Nothing is sent, scheduled or bought.</p>}
 </section>;
}

function Resolve({predictionId,outcomes,members,open=false,onChanged}:{predictionId:string;outcomes:Outcome[];members:Member[];open?:boolean;onChanged():void}){
 const [outcome,setOutcome]=useState(''),[source,setSource]=useState<{sourceId:string;title:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [query,setQuery]=useState(''),[found,setFound]=useState<Array<{sourceId:string;title:string;createdAt:string}>>([]),[focused,setFocused]=useState(false);
 useEffect(()=>{if(source||query.trim().length<2){setFound([]);return;}const owner=new AbortController();
  const timer=window.setTimeout(()=>predictionsClient.sources(query,owner.signal).then(value=>setFound(value.sources)).catch(()=>{}),220);
  return()=>{owner.abort();window.clearTimeout(timer);};},[query,source]);
 const save=async()=>{if(!source)return;setBusy(true);setError('');try{await predictionsClient.resolve(predictionId,outcome,source.sourceId);onChanged();}catch(cause){setError((cause as Error).message);}finally{setBusy(false);}};
 return <details className="predictions-card ge-card" open={open||undefined}><summary>Record the outcome<ChevronDown size={15} strokeWidth={1.5} aria-hidden="true"/></summary>
  <p className="predictions-note">When the day comes, choose what happened and the source that shows it. Every version of this forecast is scored with it.</p>
  <div className="predictions-row">
   <label className="predictions-field"><span>What happened</span><select value={outcome} onChange={event=>setOutcome(event.target.value)}><option value="">Choose…</option>{outcomes.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
   <div className="predictions-field"><span>Source that settles it</span>
    {source?<div className="predictions-subject-chip"><span><strong>{source.title}</strong></span><button type="button" className="predictions-icon-button" aria-label="Change source" onClick={()=>setSource(null)}><X size={14} aria-hidden="true"/></button></div>
     :<div className="predictions-subject-search"><input aria-label="Find the settling source" placeholder="Search Memory for the report that settles it…" value={query} onFocus={()=>setFocused(true)} onBlur={()=>window.setTimeout(()=>setFocused(false),150)} onChange={event=>setQuery(event.target.value)}/>
      {(found.length>0||(focused&&!query&&members.length>0))&&<div className="predictions-subject-results" role="listbox" aria-label="Sources">{(found.length?found:members.map(item=>({sourceId:item.sourceId,title:item.title,createdAt:item.knownAt}))).map(item=>
       <button key={item.sourceId} type="button" role="option" aria-selected="false" onClick={()=>{setSource({sourceId:item.sourceId,title:item.title});setQuery('');}}><strong>{item.title}</strong><span>{dateLabel(item.createdAt)}</span></button>)}</div>}
     </div>}
   </div>
  </div>
  {error&&<p className="predictions-error" role="alert">{error}</p>}
  <div className="predictions-actions"><button type="button" className="ge-btn ge-btn-primary" disabled={!outcome||!source||busy} onClick={()=>void save()}>Save outcome</button></div>
 </details>;
}
