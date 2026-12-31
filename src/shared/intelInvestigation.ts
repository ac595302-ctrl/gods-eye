import {investigationLensSchema} from './investigationLens';
import { z } from 'zod';
import {contextCheckBaseline,investigationCheckSchema,investigationChangeSchema,matchesContextVersion,pinnedContextVersion} from './investigationChecks';
import { investigationContextSchema } from './investigationContext';
import { memoryCursorSchema, memoryOffsetSchema } from './memoryPaging';

/** Operator annotations are not verified facts, model instructions, or Unified Memory. */
export const intelAnnotationSchema = z.object({
  id: z.string().uuid(), kind: z.enum(['note', 'claim', 'question', 'decision']),
  text: z.string().trim().min(1).max(3000),
  questionState: z.enum(['open','resolved']).optional(),
  context: investigationContextSchema.optional(),
  useForResearch: z.boolean().optional(),
  assessment:z.object({support:z.enum(['supports','challenges','unresolved']),independence:z.enum(['independent','shared-origin','unknown']),rationale:z.string().trim().min(1).max(1200),alternative:z.string().max(1200).optional()}).strict().optional(),
  contextCheck:investigationCheckSchema.optional(),
  contextChange:investigationChangeSchema.optional(),
  evidence: z.array(z.object({ turnId: z.string().min(1).max(160), citationId: z.string().min(1).max(256) }).strict()).max(12),
}).strict().refine(value=>!value.assessment||value.kind==='claim','Only claims have evidence assessments.').refine(value=>!value.assessment||value.assessment.support==='unresolved'||value.evidence.length>0||Boolean(value.context),'Support judgments require a source location.').refine(value=>!value.questionState||value.kind==='question','Only questions have an open/resolved state.').superRefine((value,ctx)=>{
 if(value.useForResearch&&value.context?.kind!=='memory')ctx.addIssue({code:'custom',message:'Research context must reference a pinned Memory record.'});
 for(const receipt of [value.contextCheck,value.contextChange])if(receipt&&(!value.context||receipt.baseline!==contextCheckBaseline(value.context)))ctx.addIssue({code:'custom',message:'A saved check or change must describe its pinned source and version.'});
 for(const receipt of [value.contextCheck,value.contextChange])if(receipt?.observedVersion&&(!value.context||!matchesContextVersion(value.context,receipt.observedVersion)))ctx.addIssue({code:'custom',message:'Observed versions must match the tracked source kind.'});
 if(value.context&&value.contextCheck?.observedVersion){const check=value.contextCheck;const expected=check.observedVersion===pinnedContextVersion(value.context)?'unchanged':'changed';if(check.state!==expected)ctx.addIssue({code:'custom',message:'Check state must match its observed version.'});}
 if(value.context&&value.contextChange){const change=value.contextChange;if(!pinnedContextVersion(value.context)||change.state!==(change.observedVersion&&change.observedVersion===pinnedContextVersion(value.context)?'restored':'changed'))ctx.addIssue({code:'custom',message:'Change state must match its tracked source and observed version.'});}
});
export const intelInvestigationSchema = z.object({
  focus:investigationLensSchema.optional(), version: z.literal('intel-investigation/v1'), revision: z.number().int().nonnegative(),
  annotations: z.array(intelAnnotationSchema).max(1000),
}).strict().superRefine((value, ctx) => {
  const selectedMemory=value.annotations.filter(item=>item.useForResearch);
  if(new Set(selectedMemory.map(item=>item.context?.kind==='memory'?item.context.objectId:item.id)).size!==selectedMemory.length)ctx.addIssue({code:'custom',message:'Select each research Memory record once.'});
  if(selectedMemory.length>8)ctx.addIssue({code:'custom',message:'Select at most eight Memory records for research.'});
  if (new Set(value.annotations.map(item => item.id)).size !== value.annotations.length) ctx.addIssue({ code: 'custom', message: 'Annotation IDs must be unique.' });
  // Stable across revision rollover and fork ID remapping. Reserve the maximum
  // serialized reference size; IDs and host transformations cannot grow the budget.
  const content = JSON.stringify(value.annotations.map(({ text, kind, evidence, context, useForResearch, questionState, contextCheck, contextChange, assessment }) => ({ text, kind, evidenceCount: evidence.length, context, useForResearch, questionState, contextCheck, contextChange, assessment })));
  const reserved = value.annotations.length * 64 + value.annotations.reduce((sum, item) => sum + item.evidence.length * 512, 0);
  // Each chat is its own file now (27 Dec 2026), so notes have the room of a long investigation.
  if (content.length + reserved > 2_000_000) ctx.addIssue({ code: 'custom', message: 'Investigation annotations exceed their storage budget.' });
});
export type IntelInvestigation = z.infer<typeof intelInvestigationSchema>;
export type IntelAnnotation = z.infer<typeof intelAnnotationSchema>;
export const emptyIntelInvestigation = (): IntelInvestigation => ({ version: 'intel-investigation/v1', revision: 0, annotations: [] });

export const intelContextSearchSchema = z.object({ query: z.string().trim().min(2).max(200), kind: z.enum(['news', 'memory']), offset: memoryOffsetSchema.default(0), cursor: memoryCursorSchema.optional() }).strict().refine(value => !value.cursor || value.kind === 'memory' && !value.offset, 'Memory cursors cannot be combined with offset or news paging.');
export const intelContextSourceSchema = z.object({ newsReference:z.object({articleId:z.string().min(1).max(180),revisionId:z.string().min(1).max(180)}).strict().optional(), id: z.string().min(1).max(256), provider: z.enum(['news', 'memory']), remoteId: z.string().min(1).max(256), title: z.string().max(500), excerpt: z.string().max(700), url: z.string().max(4000).optional(), author: z.string().max(500).optional(), date: z.string().max(100).optional() }).strict();
export const intelContextSearchResultSchema = z.object({ sources: z.array(intelContextSourceSchema).max(12), nextOffset: memoryOffsetSchema.nullable(), nextCursor: memoryCursorSchema.nullable().optional(), graphRevision: z.number().int().nonnegative().optional() }).strict();
export type IntelContextSource = z.infer<typeof intelContextSourceSchema>;
export type IntelContextSearchResult = z.infer<typeof intelContextSearchResultSchema>;
