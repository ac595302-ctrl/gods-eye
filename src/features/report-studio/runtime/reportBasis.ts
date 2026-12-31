import {z} from 'zod';

/** What a report was based on when it was written: a snapshot of each cited prediction's state.
 * The report keeps the snapshot; opening the report compares it with the prediction now. No model call. */
export const reportPredictionBasisSchema=z.object({
 kind:z.literal('prediction'),id:z.string().min(1).max(200),capturedAt:z.string().max(40),question:z.string().max(1000),
 outcome:z.string().max(200).optional(),outcomeLabel:z.string().max(400).optional(),probability:z.number().min(0).max(1).optional(),
 resolved:z.object({outcome:z.string().max(200),correct:z.boolean().optional()}).strict().nullable(),newEvidence:z.number().int().min(0).max(100000),
}).strict();
export const reportBasisSchema=z.array(reportPredictionBasisSchema).max(8);
export type ReportPredictionBasis=z.infer<typeof reportPredictionBasisSchema>;

/** The parts of a current prediction read that the check needs (Predictions GET /api/predictions/:id). */
export interface CurrentPrediction{status:'available'|'unavailable';prediction?:{outcome?:string;probabilities?:Record<string,number>;question?:{outcomes?:Array<{id:string;label:string}>}};resolved?:{outcome:string}|null;supersededBy?:string|null;newEvidence?:{count:number}}
export type BasisChange={kind:'unavailable'|'resolved'|'superseded'|'new_evidence';text:string;openPredictionId:string};

export function predictionBasis(detail:{predictionId:string;prediction?:any;resolved?:{outcome:string}|null;newEvidence?:{count:number}},now=new Date()):ReportPredictionBasis{
 const prediction=detail.prediction||{},outcomes:Array<{id:string;label:string}>=prediction.question?.outcomes||[];
 const label=(id?:string)=>outcomes.find(item=>item.id===id)?.label;
 const probability=prediction.probabilities?.[prediction.outcome];
 return {kind:'prediction',id:detail.predictionId,capturedAt:now.toISOString(),question:String(prediction.question?.text||'').slice(0,1000),
  ...(prediction.outcome?{outcome:String(prediction.outcome).slice(0,200)}:{}),...(label(prediction.outcome)?{outcomeLabel:label(prediction.outcome)!.slice(0,400)}:{}),
  ...(typeof probability==='number'&&probability>=0&&probability<=1?{probability}:{}),
  resolved:detail.resolved?{outcome:detail.resolved.outcome,correct:detail.resolved.outcome===prediction.outcome}:null,newEvidence:Math.max(0,Math.trunc(detail.newEvidence?.count||0))};
}

/** Compare a report's snapshot with the prediction now. Every change says what happened; none rewrites the report. */
export function predictionBasisChanges(basis:ReportPredictionBasis,current:CurrentPrediction|null):BasisChange[]{
 const open=basis.id;
 if(!current||current.status!=='available')return [{kind:'unavailable',text:'The prediction this report cites can no longer be read (it was withdrawn or its record is unavailable). Check the report before you rely on it.',openPredictionId:open}];
 const outcomes=current.prediction?.question?.outcomes||[],label=(id:string)=>outcomes.find(item=>item.id===id)?.label||id;
 const changes:BasisChange[]=[];
 if(current.resolved&&!basis.resolved){const correct=current.resolved.outcome===basis.outcome;
  changes.push({kind:'resolved',text:`The prediction has been settled since this report: the outcome was “${label(current.resolved.outcome)}”, so the forecast in this report was ${correct?'correct':'not correct'}.`,openPredictionId:open});}
 if(current.supersededBy)changes.push({kind:'superseded',text:'A newer version of this prediction exists. This report describes the older version.',openPredictionId:current.supersededBy});
 const added=(current.newEvidence?.count||0)-basis.newEvidence;
 if(!current.resolved&&!current.supersededBy&&added>0)changes.push({kind:'new_evidence',text:`${added} new evidence item${added===1?'':'s'} about the subject arrived after this report. The forecast has not been updated with ${added===1?'it':'them'}.`,openPredictionId:open});
 return changes;
}
