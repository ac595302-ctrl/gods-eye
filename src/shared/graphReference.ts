import {z} from 'zod';

const id=z.string().min(1).max(180).refine(s=>s===s.trim()&&!/[\u0000-\u001f\u007f]/.test(s));
export const graphBindingSchema=z.object({
  kind:z.enum(['report','sheet']),documentId:id,elementId:id,
}).strict();
export type GraphBinding=z.infer<typeof graphBindingSchema>;
export const ordinaryGraphReferenceSchema=graphBindingSchema.extend({
  version:z.literal(1),sealed:z.string().min(40).max(96*1024).regex(/^[A-Za-z0-9_-]+$/),
}).strict();
export const deskReferenceSchema=ordinaryGraphReferenceSchema.extend({
  version:z.literal(2),permit:z.string().uuid(),until:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict();
export type DeskReference=z.infer<typeof deskReferenceSchema>;
export const graphReferenceSchema=z.discriminatedUnion('version',[ordinaryGraphReferenceSchema,deskReferenceSchema]);
export type GraphReference=z.infer<typeof graphReferenceSchema>;
export function sameGraphBinding(a:GraphBinding,b:GraphBinding){
  return a.kind===b.kind&&a.elementId===b.elementId&&a.documentId===b.documentId;
}
