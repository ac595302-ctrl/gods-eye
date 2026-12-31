import {Suspense} from 'react';
import { lazy } from '../../../platform/lazyView';
import {ArrowRight, Check, ChevronLeft, ChevronRight, Database} from 'lucide-react';
import type {IntakeCandidate, IntakeDetail, IntakeUnit} from '../contracts/intake';
import IdentityResolution from './IdentityResolution';
import {unitLocation} from './sourcePresentation';
const RelationReview=lazy(()=>import('./RelationReview'));
type Preview = IntakeDetail & {counts: Record<string,number>;identityImpact:{existing:number;new:number};expectedGraphRevision:number};
type Props = {
  detail: IntakeDetail; candidate?: IntakeCandidate; evidenceUnit?: IntakeUnit; preview: Preview|null;
  busy: boolean; active: boolean; inspect(item: IntakeCandidate): void;
  decide(item: IntakeCandidate, value:'accepted'|'held'|'rejected',targetObjectId?:string): void;
  retry(): void; checkImpact(): void; admit(): void; back(): void; openMap(): void;
  locateDate?(): void;locate(): void; changed(value:IntakeDetail):void;
};
export default function CandidateReview(props: Props) {
  const {detail,candidate,preview} = props, {source,candidates} = detail;
  const counts={accepted:0,held:0,rejected:0,proposed:0};for(const item of candidates)counts[item.decision]++;
  const index=candidates.findIndex(item=>item.id===candidate?.id);
  const remaining=candidates.filter(item=>item.id!==candidate?.id);
  const column=candidate?.column!==undefined?source.headers[candidate.column]:undefined;
  return <aside className="analytics-evidence-review" aria-label="Source evidence review">
    <header><h2>{source.admission?'Import receipt':'Review source evidence'}</h2>
      {!candidate&&<p>{source.progress}</p>}
      {candidate&&candidates.length>1&&<div className="analytics-candidate-pager"><span>Record {index+1} of {candidates.length}</span><button aria-label="Previous proposed record" disabled={index<=0||props.busy} onClick={()=>props.inspect(candidates[index-1])}><ChevronLeft size={15}/></button><button aria-label="Next proposed record" disabled={index+1>=candidates.length||props.busy} onClick={()=>props.inspect(candidates[index+1])}><ChevronRight size={15}/></button></div>}
    </header>
    <div className="analytics-review-scroll">
      {source.error&&<p role="alert" className="analytics-review-error">{source.error}</p>}
      {props.active&&<div className="analytics-progress"><p role="status">{source.progress}</p></div>}
      {!props.active&&['failed','interrupted'].includes(source.status)&&<button className="analytics-secondary" onClick={props.retry}>Read the source again</button>}
      {candidate&&<section className="analytics-selected-proposal">
        <div className="analytics-proposal-heading"><h3>{candidate.label}</h3><span className={'analytics-decision-label '+candidate.decision}>{candidate.entityType} · {candidate.decision==='proposed'?'needs a decision':candidate.decision}</span></div>
        {source.format==='image'&&<img className="analytics-review-image" src={'/api/analytics/sources/'+encodeURIComponent(source.id)+'/original'} alt={'Original image: '+source.name}/>}<h4>{props.evidenceUnit?.textOrigin?'Recognized text · check original':'Source evidence'}</h4><blockquote>{candidate.quote}</blockquote>
        <button className="analytics-quote-location" aria-label="Show quoted source location" onClick={props.locate}>{source.name} · {props.evidenceUnit?unitLocation(props.evidenceUnit):'Locate original passage'}{column?` · ${column}`:''} <ArrowRight size={13}/></button>
        <p className="analytics-identity-basis">{props.evidenceUnit?.textOrigin?'This wording was transcribed by Codex and may contain recognition errors. Compare it with the original. ':''}{candidate.method==='native-codex'?'Codex proposes this, with the exact words of the source.':`Proposed from the ${column||'selected'} field.`} Review confirms extraction, not its real-world claims.</p>
        {candidate.subject&&<p className="analytics-identity-basis">Subject: {candidate.subject}{candidate.eventDate?' · Event date stated in source: '+(candidate.eventDateText&&candidate.eventDateText!==candidate.eventDate?`“${candidate.eventDateText}”, read as ${candidate.eventDate}`:candidate.eventDate):''}</p>}
        {candidate.eventDateEvidence&&<p className="analytics-identity-basis">Date evidence: {candidate.eventDateEvidence.sheet}!{candidate.eventDateEvidence.cell} · stored {candidate.eventDateEvidence.storedValue} · {candidate.eventDateEvidence.calendar} calendar{candidate.eventDateEvidence.cachedFormula?' · cached formula result':''}. This selected cell and its source locator accompany the admitted event. <button className="analytics-quote-location" type="button" onClick={props.locateDate}>Show date cell <ArrowRight size={12}/></button></p>}{candidate.dateOptions&&<p className="analytics-identity-basis">Date convention: {candidate.dateOptions.language||'en'} · {candidate.dateOptions.numericOrder||'reject'} numeric order.</p>}{candidate.occurrences>1&&<p className="analytics-occurrences">{candidate.occurrences} occurrences in this source; repeated labels with the same mapped identifier are grouped.</p>}
        {!source.admission&&<IdentityResolution sourceId={source.id} candidate={candidate} disabled={props.busy||props.active} choose={target=>props.decide(candidate,'accepted',target)}/>}
      </section>}
      {remaining.length>0&&<section className="analytics-proposals"><h4>Other proposed records <span>{remaining.length}</span></h4>{remaining.map(item=><button className="analytics-proposal-title" key={item.id} disabled={props.busy||props.active} onClick={()=>props.inspect(item)}><span><strong>{item.label}</strong><small>{item.entityType} · {item.decision} · {item.occurrences} source occurrence{item.occurrences===1?'':'s'}</small></span><ChevronRight size={15}/></button>)}</section>}
      <Suspense fallback={null}><RelationReview key={source.id+':'+(candidate?.unitId||'')} detail={detail} unitId={candidate?.unitId} quote={candidate?.quote} changed={props.changed} disabled={props.busy||props.active}/></Suspense>
      {source.admission&&<div className="analytics-admission-receipt"><Database size={23}/><h3>{source.admission.withdrawnAt?'Withdrawn · ':''}{source.admission.objectIds.length} record{source.admission.objectIds.length===1?'':'s'} added</h3><p>{source.admission.withdrawnAt?'These records are out of Memory. The file and your review decisions stay here.':'Every record keeps its place in the source. Records are marked as not reviewed until you review them.'}</p><button hidden={Boolean(source.admission.withdrawnAt)} className="analytics-secondary" onClick={props.openMap}>Inspect in Neural Map <ArrowRight size={14}/></button></div>}
      {!candidates.length&&!props.active&&!source.admission&&<p className="analytics-identity-basis">Prepare records from an identity field or selected source passages. Each proposal will keep its exact source location.</p>}
    </div>
    {!source.admission&&<footer>{candidate&&<div className="analytics-decision-buttons">
          <button aria-label={candidate.resolution?'Accept for existing identity':'Accept as new'} aria-pressed={candidate.decision==='accepted'} disabled={props.busy||props.active} onClick={()=>props.decide(candidate,'accepted',candidate.resolution?.objectId)}><Check size={13}/>Accept</button>
          <button aria-pressed={candidate.decision==='held'} disabled={props.busy||props.active} onClick={()=>props.decide(candidate,'held')}>Hold</button>
          <button aria-pressed={candidate.decision==='rejected'} disabled={props.busy||props.active} onClick={()=>props.decide(candidate,'rejected')}>Reject</button>
        </div>}{preview?<div className="analytics-admission-preview"><strong>{preview.counts.accepted} accepted · {preview.counts.held} held · {preview.counts.rejected} rejected</strong><p>Creates {preview.identityImpact.new} new record{preview.identityImpact.new===1?'':'s'} and attaches this source to {preview.identityImpact.existing} existing identit{preview.identityImpact.existing===1?'y':'ies'}, with one retained source record, exact mention links and {(detail.relations||[]).filter(item=>item.decision==='accepted').length} explicitly reviewed relationships. Held and rejected records stay out of Memory.</p><button className="analytics-primary" disabled={!preview.counts.accepted||Boolean(preview.counts.proposed)||props.busy} onClick={props.admit}>Add accepted records to Memory <ArrowRight size={14}/></button><button className="analytics-text-button" onClick={props.back}>Back to decisions</button></div>:<><button className="analytics-primary" disabled={props.busy||props.active||Boolean(counts.proposed)||!counts.accepted} onClick={props.checkImpact}>Review Memory impact <ArrowRight size={14}/></button><p>{counts.accepted} accepted · {counts.proposed} undecided{counts.held?` · ${counts.held} held`:''}{counts.rejected?` · ${counts.rejected} rejected`:''}</p></>}</footer>}
  </aside>;
}
