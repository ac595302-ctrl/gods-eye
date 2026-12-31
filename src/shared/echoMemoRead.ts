import {z} from 'zod';
import {echoAnalysisSchema} from './nativePreparation';
import {SPEECH_RECORDING_SECONDS} from '../platform/speech/shared/speech';

const id=z.string().regex(/^[A-Za-z0-9._:-]{1,180}$/);
const hash=z.string().regex(/^[a-f0-9]{64}$/);
export const echoMemoReadRefSchema=z.object({
 recordId:id,sourceId:z.string().regex(/^wm_app_data_files_[A-Za-z0-9._:-]{1,180}$/),
 namespace:z.string().regex(/^saved-file-[a-f0-9]{16,64}$/),pin:hash.optional(),
}).strict();
export type EchoMemoReadRef=z.infer<typeof echoMemoReadRefSchema>;
export interface EchoMemoListRow extends EchoMemoReadRef {
 title:string; savedAt:number; bodyDigest:string; expiresAt:string|null;
}
const passage=z.object({id:z.string().min(1).max(80),start:z.number().min(0).max(SPEECH_RECORDING_SECONDS),
 end:z.number().min(0).max(SPEECH_RECORDING_SECONDS),text:z.string().max(4000)}).strict().refine(p=>p.end>=p.start);
const original=z.object({
 id,sha256:hash,bytes:z.number().int().positive().max(32*1024*1024),
 name:z.string().min(1).max(300),mimeType:z.string().max(120),createdAt:z.string().max(100),
}).strict();
export const echoMemoDisplayDataSchema=z.object({
 version:z.literal(2),subject:z.string().max(300).optional(),fileName:z.string().max(300),
 analysis:z.null().optional(),audioSrc:z.literal('').optional(),original:original.optional(),
 mimeType:z.string().max(120).optional(),passages:z.array(passage).max(120).optional(),
 review:echoAnalysisSchema.optional(),reviewModel:z.string().max(200).optional(),
 reviewedPassages:z.array(passage).max(120).optional(),checked:z.array(z.string().max(80)).max(120).optional(),
 memoScope:z.string().max(260).optional(),timestamp:z.number().int().nonnegative().optional(),
}).strict().superRefine((value,ctx)=>{
 const ids=new Set((value.passages??[]).map(p=>p.id));
 if(ids.size!==(value.passages??[]).length||(value.checked??[]).some(item=>!ids.has(item)))
  ctx.addIssue({code:'custom',message:'Saved passage identities are inconsistent.'});
 if(value.review){
  const reviewed=new Map((value.reviewedPassages??[]).map(p=>[p.id,p]));
  if(value.review.findings.some(f=>!reviewed.get(f.passageId)?.text.includes(f.quote)))
   ctx.addIssue({code:'custom',message:'A saved finding has no exact retained quotation.'});
 }
});
const file=z.object({name:z.string().max(300),type:z.literal('application/json'),kind:z.literal('application/json').optional(),
 sourceApp:z.enum(['ECHO MEMOS','echo-memos']),memoryProjection:z.literal('none').optional(),data:echoMemoDisplayDataSchema}).strict();
export const echoMemoEnvelopeSchema=z.object({
 feature:z.literal('files'),id,type:z.literal('file'),scope:z.string().min(1).max(260),
 timestamp:z.number().int().nonnegative(),content:file,
}).strict();
export type EchoMemoEnvelope=z.infer<typeof echoMemoEnvelopeSchema>;
export interface EchoMemoDisplay {
 ref:EchoMemoListRow;
 /** This is a bounded, display-only copy. The app must never persist it in useAppSession. */
 memo:EchoMemoEnvelope['content']['data'];
 audio:{state:'available';id:string;sha256:string;grant:string;expiresAt:string|null}|{state:'unavailable';message:string}|{state:'none'};
}
