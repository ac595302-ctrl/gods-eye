import {z} from 'zod';
import {SPEECH_RECORDING_SECONDS} from '../platform/speech/shared/speech';
const passage=z.object({id:z.string().min(1).max(80),text:z.string().trim().min(1).max(4000),start:z.number().min(0).max(SPEECH_RECORDING_SECONDS),end:z.number().min(0).max(SPEECH_RECORDING_SECONDS)}).strict().refine(v=>v.end>=v.start);
export const nativePreparationSchema=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('echo'),model:z.string().min(1).max(200),effort:z.string().max(30).optional(),passages:z.array(passage).min(1).max(30)}).strict(),
 z.object({kind:z.literal('workflow'),model:z.string().min(1).max(200),effort:z.string().max(30).optional(),goal:z.string().trim().min(1).max(8000),appId:z.string().min(1).max(80),mode:z.enum(['deterministic','ai-assisted','hybrid'])}).strict(),
]);
export type NativePreparation=z.infer<typeof nativePreparationSchema>;
export const echoAnalysisSchema=z.object({summary:z.string().min(1).max(5000),findings:z.array(z.object({text:z.string().min(1).max(1200),passageId:z.string().max(80),quote:z.string().min(1).max(1500)}).strict()).max(20),questions:z.array(z.string().min(1).max(600)).max(12)}).strict();
export type EchoAnalysis=z.infer<typeof echoAnalysisSchema>;
const step=z.object({label:z.string().min(1).max(200),type:z.enum(['read_app_data','filter','transform','internal_http','parse_article','run_intel_search','build_dossier_context','call_ai','write_app_data','sandbox_js','emit_trace']),config:z.record(z.string(),z.unknown())}).strict();
export const workflowDraftSchema=z.object({name:z.string().min(1).max(200),description:z.string().max(4000),steps:z.array(step).min(1).max(24),tests:z.array(z.object({name:z.string().max(200),input:z.unknown(),expected:z.string().max(1200)}).strict()).max(12)}).strict();
export function validateNativePreparationResult(input:NativePreparation,raw:unknown){
 if(input.kind==='workflow')return workflowDraftSchema.parse(raw);
 const value=echoAnalysisSchema.parse(raw);
 for(const finding of value.findings){const p=input.passages.find(p=>p.id===finding.passageId);if(!p||!p.text.includes(finding.quote))throw Error('A finding did not quote an exact selected passage. Retry after reviewing the transcript.');}
 return value;
}
