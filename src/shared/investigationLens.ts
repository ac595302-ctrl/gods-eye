import {z} from 'zod';
const range=z.object({start:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),end:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}).strict().refine(v=>Number.isFinite(Date.parse(v.start))&&Number.isFinite(Date.parse(v.end))&&new Date(v.start).toISOString().slice(0,10)===v.start&&new Date(v.end).toISOString().slice(0,10)===v.end&&v.start<=v.end&&Date.parse(v.end)-Date.parse(v.start)<=370*86400000,'Choose a valid range of at most 370 days.');
export const investigationEntityKinds=['entity','event','location','identifier'] as const;
/** A canonical Unified Memory record chosen by the operator. The label is a display snapshot; identity is the object ID. */
export const investigationEntitySchema=z.object({objectId:z.string().trim().min(1).max(180).regex(/^[^,\s]+$/),label:z.string().trim().min(1).max(500),kind:z.enum(investigationEntityKinds)}).strict();
export const investigationLensSchema=z.object({terms:z.array(z.string().trim().min(1).max(100)).max(8),entities:z.array(investigationEntitySchema).max(8).optional(),entityMatch:z.enum(['linked','linked-or-name']).optional(),symbol:z.string().regex(/^[A-Z0-9.\-^=]{1,24}$/).optional(),publicationRange:range.optional(),observationRange:range.optional()}).strict().refine(v=>!v.entities||new Set(v.entities.map(e=>e.objectId)).size===v.entities.length,'Each Memory record can be selected once.');
export type InvestigationLens=z.infer<typeof investigationLensSchema>;
export type InvestigationEntity=z.infer<typeof investigationEntitySchema>;

/** Server-resolved identity of a selected record: merges followed, linked source URLs bounded. */
export const resolvedInvestigationEntitySchema=z.object({
 requestedId:z.string().max(180),objectId:z.string().max(180),state:z.enum(['active','merged','withheld','deleted','missing']),
 label:z.string().max(500),kind:z.string().max(40),aliases:z.array(z.string().max(200)).max(16),symbol:z.string().regex(/^[A-Z0-9.\-^=]{1,24}$/).optional(),
 urls:z.array(z.string().max(4000)).max(2000),sourceCount:z.number().int().nonnegative(),truncated:z.boolean(),
}).strict();
export const investigationEntityEvidenceSchema=z.object({graphRevision:z.number().int().nonnegative(),entities:z.array(resolvedInvestigationEntitySchema).max(8)}).strict();
export type ResolvedInvestigationEntity=z.infer<typeof resolvedInvestigationEntitySchema>;
export type InvestigationEntityEvidence=z.infer<typeof investigationEntityEvidenceSchema>;
export {investigationEntityUsable} from './investigationEntityState';
