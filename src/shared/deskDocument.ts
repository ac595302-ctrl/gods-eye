import {z} from 'zod';
import {sportsGraphSelectionSchema} from './sportsGraphSelection';
import {sportsReviewPanelSchema} from './sportsReview';

// Service audience only. No generic application has this identifier.
export const deskDisplayAudience='desk-document-display-v1';
export const deskLeaseMs=60_000;
export const deskMaximumMs=24*60*60*1000;
export const deskHash=z.string().regex(/^[a-f0-9]{64}$/);
const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const version=z.string().regex(/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(d=>Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d);
const accession=z.string().regex(/^\d{10}-\d{2}-\d{6}$/);
const key=z.string().min(1).max(100);
const view=z.enum(['annual','quarterly']);
export const filingFactSchema=z.object({
  view,metric:key,label:key,statement:z.enum(['income','balance','cash']),unit:z.enum(['USD','USD/shares','shares']),
  start:date.optional(),end:date,value:z.number().finite(),accession,form:key,filed:date,
  beforeSplit:z.number().finite().positive().optional(),
  revised:z.object({first:z.number().finite(),firstFiled:date}).strict().optional(),
}).strict().refine(v=>v.filed>=v.end&&(!v.start||v.start<=v.end)&&(!v.revised||v.revised.firstFiled<=v.filed));
export type FilingFact=z.infer<typeof filingFactSchema>;
export const filingFactsSchema=z.object({
  profile:z.literal('sec-filed-facts-v1'),cik:z.string().regex(/^\d{10}$/),newest:accession,
  facts:z.array(filingFactSchema).min(1).max(256),
}).strict();
export const filingPinSchema=z.object({
  objectId:z.string().regex(/^wmobj_[a-f0-9]{24}$/),revision,
  sourceId:z.string().regex(/^sec-xbrl:\d{10}:\d{10}-\d{2}-\d{6}$/),
  generation:revision,contentRevision:version,policyRevision:version,factsHash:deskHash,
}).strict();
export type FilingPin=z.infer<typeof filingPinSchema>;
export const deskSelectionSchema=z.discriminatedUnion('profile',[
  z.object({profile:z.literal('sports-panels-v1'),receipt:sportsGraphSelectionSchema}).strict(),
  z.object({profile:z.literal('sec-filed-facts-v1'),pin:filingPinSchema,view,metric:key,end:date}).strict(),
]);
export type DeskSelection=z.infer<typeof deskSelectionSchema>;
export const deskViewSchema=z.discriminatedUnion('profile',[
  z.object({profile:z.literal('sports-panels-v1'),title:z.string().min(1).max(220),
    checkedAt:z.string().max(48),review:z.enum(['verified','unreviewed']),
    rootSource:z.string().max(256),panels:z.array(sportsReviewPanelSchema).min(1).max(2)}).strict(),
  z.object({profile:z.literal('sec-filed-facts-v1'),cik:z.string().regex(/^\d{10}$/),
    fact:filingFactSchema,sourceId:filingPinSchema.shape.sourceId,review:z.enum(['verified','unreviewed'])}).strict(),
]);
export type DeskView=z.infer<typeof deskViewSchema>;
export const deskPreviewSchema=z.object({view:deskViewSchema,digest:deskHash,expiresAt:revision}).strict();
export type DeskPreview=z.infer<typeof deskPreviewSchema>;
