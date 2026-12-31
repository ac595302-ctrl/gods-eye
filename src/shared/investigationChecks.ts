import {z} from 'zod';
import type {InvestigationContext} from './investigationContext';
const observedVersion=z.string().regex(/^[a-f0-9]{64}(?::(?:active|withdrawn))?$/);
/** A saved operator check, never a verification claim or source authorization. */
export const investigationCheckSchema=z.object({
 checkedAt:z.string().datetime(),state:z.enum(['unchanged','changed','unavailable','untracked']),
 detail:z.string().max(600),baseline:z.string().max(300),observedVersion:observedVersion.optional(),
}).strict();
export type InvestigationCheck=z.infer<typeof investigationCheckSchema>;
export function sameInvestigationCheck(a:InvestigationCheck,b?:InvestigationCheck){
 return Boolean(b&&a.checkedAt===b.checkedAt&&a.baseline===b.baseline&&a.state===b.state&&a.detail===b.detail&&a.observedVersion===b.observedVersion);
}
/** Latest change per pinned source, retained until explicitly reviewed. It is
 * a bounded review queue, not an exhaustive version history or a monitor. */
export const investigationChangeSchema=z.object({
 baseline:z.string().max(300),observedVersion:observedVersion.optional(),firstDetectedAt:z.string().datetime(),detectedAt:z.string().datetime(),
 state:z.enum(['changed','restored']),updates:z.number().int().min(1).max(1000000),reviewedAt:z.string().datetime().optional(),
}).strict().refine(v=>Date.parse(v.firstDetectedAt)<=Date.parse(v.detectedAt)&&(!v.reviewedAt||Date.parse(v.reviewedAt)>=Date.parse(v.detectedAt)),'Change timestamps must be ordered.');
export type InvestigationChange=z.infer<typeof investigationChangeSchema>;
export function sourceChangeNeedsReview(item:{contextChange?:InvestigationChange;contextCheck?:InvestigationCheck}){
 return item.contextChange?!item.contextChange.reviewedAt:item.contextCheck?.state==='changed';
}
export function contextCheckBaseline(context:InvestigationContext){
 if(context.kind==='artifact')return JSON.stringify([context.kind,context.artifactId,context.artifactRevision]);
 if(context.kind==='analytics')return JSON.stringify([context.kind,context.sourceId,context.sourceRevision,Boolean(context.withdrawn),...(context.evidenceRevision?[context.evidenceRevision]:[])]);
 if(context.kind==='memory')return JSON.stringify([context.kind,context.objectId,context.textRevision||'unversioned']);
 return context.kind; // These kinds are explicitly untracked; there is no version comparison.
}
export function pinnedContextVersion(context:InvestigationContext){
 return context.kind==='artifact'?context.artifactRevision:context.kind==='analytics'?(context.evidenceRevision||context.sourceRevision)+':'+(context.withdrawn?'withdrawn':'active'):context.kind==='memory'?context.textRevision:undefined;
}
export function matchesContextVersion(context:InvestigationContext,version:string){
 return context.kind==='analytics'?/^[a-f0-9]{64}:(active|withdrawn)$/.test(version):(context.kind==='artifact'||context.kind==='memory'&&Boolean(context.textRevision))&&/^[a-f0-9]{64}$/.test(version);
}
