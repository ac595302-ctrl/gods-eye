import type {Detail, Outcome} from './client';
import {modelLabel} from '../../../shared/modelName';
import {predictionBasis} from '../../report-studio/runtime/reportBasis';

/** Report Studio receives the prediction as a cited model claim, with its frozen evidence list and
 * canonical record ID; the report keeps them as sources. Opening it makes no model call. */
export function predictionReportContext(detail:Detail){
 const percent=(value?:number|null)=>typeof value==='number'?`${Math.round(value*100)}%`:'';
 const prediction=detail.prediction||{},outcomes:Outcome[]=prediction.question?.outcomes||[];
 const label=(id?:string)=>outcomes.find(item=>item.id===id)?.label||id||'—';
 const members=detail.pack?.members||[];
 const lines=[`Prediction (model claim, not reviewed): ${prediction.question?.text}`,`Subjects: ${prediction.subjectLabel}`,`Settles by ${String(prediction.question?.horizon||'').slice(0,10)}; evidence known to ${prediction.cutoff}; model ${modelLabel(String(prediction.model||''))}`,
  `Predicted: ${label(prediction.outcome)}${prediction.probabilities?` (${percent(prediction.probabilities[prediction.outcome])}, not calibrated)`:''}; ${prediction.band} band (an eligibility label, not a probability)`,
  ...(prediction.probabilities?[`Stated probabilities: ${outcomes.map(item=>`${item.label} ${percent(prediction.probabilities[item.id]||0)}`).join(', ')}`]:[]),
  `Outcomes and how each settles:\n${outcomes.map(item=>`- ${item.label}: ${item.criterion} (${item.resolvingSourceKind})`).join('\n')}`,
  `Argument (bracketed IDs are evidence sources below):\n${prediction.argument||''}`,
  ...(prediction.reasons?[[...(prediction.reasons.startingRate?[`Chance before the evidence (the model's own estimate, no source): ${percent(prediction.reasons.startingRate.probability)}. ${prediction.reasons.startingRate.why}`]:[]),...prediction.reasons.points.map((point:{toward:string;text:string})=>`- For ${label(point.toward)}: ${point.text}`),...(prediction.reasons.wouldChange?[`What would change it: ${prediction.reasons.wouldChange}`]:[])].join('\n')].filter(Boolean):[]),
  ...(Array.isArray(prediction.critic)&&prediction.critic.length?[`Critic objections:\n${prediction.critic.map((item:any)=>`- ${item.text}`).join('\n')}`]:[]),
  ...(detail.resolved?[`Resolved: ${label(detail.resolved.outcome)} (source ${detail.resolved.sourceId})${typeof detail.resolved.brier==='number'?`; Brier ${detail.resolved.brier}`:''}`]:['Not resolved yet.']),
  `Evidence pack ${detail.pack?.packId||''} (${members.length} sources, frozen at the cutoff):\n${members.map(item=>`[${item.sourceId}] ${item.title} (learned ${String(item.knownAt).slice(0,10)}${item.publishedAt?`, published ${String(item.publishedAt).slice(0,10)}`:''})${item.cited?' — cited':''}`).join('\n')}`,
  `Canonical record: predictions record ${detail.predictionId}`];
 return {title:`Prediction: ${prediction.question?.text||''}`.slice(0,160),question:`Write a short brief on this prediction: what it says, the evidence it rests on, what would change it, and what remains uncertain. Keep it labelled as a model forecast.`,
  ...(detail.recordId&&detail.modelsMayRead?{memoryRecordIds:[detail.recordId],brief:[...lines.slice(0,4),prediction.probabilities?lines[4]:'',`Argument:\n${String(prediction.argument||'').replace(/\s*\[[^\]]{1,220}\]/g,'')}`,`Evidence read (${members.length}): ${members.map(item=>item.title).join('; ')}`].filter(Boolean).join('\n\n')}:{}),
  context:lines.join('\n\n'),citations:members.filter(item=>item.cited).map(item=>({id:item.sourceId,title:item.title})),source:'Predictions',sourcePredictionId:detail.predictionId,basedOn:[predictionBasis(detail)]};
}
