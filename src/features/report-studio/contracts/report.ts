import { graphReferenceSchema } from '../../../shared/graphReference';
import { z } from 'zod';
import { canonicalParentPinSchema } from '../../../shared/canonicalParentPins';
import {investigationReportSchema} from '../../../shared/investigationReport';
import {reportBasisSchema} from '../runtime/reportBasis';
import {reportStyleSchema} from '../runtime/reportFormats';
const citation = z.object({ newsReference:z.object({articleId:z.string().min(1).max(180),revisionId:z.string().min(1).max(180)}).strict().optional(), id: z.string().max(256), provider: z.enum(['gmail','x','news','map','memory']), remoteId: z.string().max(256), title: z.string().max(1000), url: z.string().max(4000).optional(), image: z.string().max(4000).optional(), author: z.string().max(500).optional(), date: z.string().max(100).optional() }).strict();
export const reportAgentReceiptSchema=z.object({id:z.string().max(120),name:z.string().max(200),task:z.string().max(1600),state:z.enum(['queued','running','completed','failed','cancelled']),summary:z.string().max(1600).optional(),startedAt:z.string().max(40).optional(),endedAt:z.string().max(40).optional()}).strict();
// Kept separately from model-generated citations. Canonical Memory checks every
// object revision and source version again before admitting derived work.
export const reportMapPinsSchema = z.array(canonicalParentPinSchema.refine(pin => /^wmobj_[0-9a-f]{24}$/.test(pin.objectId)
    && pin.sources.length === 1 && /^wm_app_data_world-map-(?:views_|captures_map-capture:)[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(pin.sources[0].sourceId)))
    .min(1).max(5).refine(pins => new Set(pins.map(pin => pin.objectId)).size === pins.length);
const cardCitation = z.string().regex(/^C[1-9]\d{0,4}$/);
const mapEvidenceSchema = z.object({
  parents: reportMapPinsSchema,
  // Describes only the historical feed cut and existing citation positions.
  // The saved operator decisions themselves always come from Memory.
  card: z.object({
    version: z.literal(1), recordId: z.string().regex(/^wmobj_[0-9a-f]{24}$/),
    at: z.number().int().min(0).max(8640000000000000), totalReported: z.number().int().min(0).max(5000),
    savedCitation: cardCitation, checkedCitations: z.array(cardCitation).max(36),
    reportedCitations: z.array(cardCitation).max(12),
    // Positions of unavailable checks in the exact saved watch. No headline
    // or article data survives in this receipt for an excluded source.
    omittedChecks: z.array(z.number().int().min(0).max(23)).max(24).optional(),
  }).strict().optional(),
  articles: z.array(z.object({
    citationId: z.string().regex(/^C\d+$/), remoteId: z.string().min(1).max(256),
    canonicalArticleId: z.string().min(1).max(256).optional(), canonicalRevisionId: z.string().min(1).max(256),
  }).strict()).max(36),
}).strict();
export const studioReportSchema = z.object({ version: z.literal(1), id: z.string().uuid(), title: z.string().min(1).max(200), question: z.string().max(4000), answer: z.string().max(256000), citations: z.array(citation), flowParents: z.array(canonicalParentPinSchema).min(1).max(200).refine(pins => new Set(pins.map(pin => pin.objectId)).size === pins.length).optional(), mapEvidence: mapEvidenceSchema.optional(), graphReferences: z.array(graphReferenceSchema).min(1).max(8).optional(), investigationSnapshot:investigationReportSchema.optional(), basedOn:reportBasisSchema.optional(), agents:z.array(reportAgentReceiptSchema).max(16).optional(), style:reportStyleSchema.optional(), asOf:z.string().max(40).optional(), conversationId: z.string().uuid().optional(), importedAt:z.number().finite().nonnegative().optional(), importSourceId:z.string().uuid().optional(), createdAt: z.number().finite(), updatedAt: z.number().finite() }).strict().superRefine((report,ctx) => {
  const markers = [...report.answer.matchAll(/^\s*```godseye-graph-ref-v1\s*\n([A-Za-z0-9-]{1,180})\s*\n\s*```\s*$/gmi)].map(match => match[1]);
  const refs = report.graphReferences ?? [];
  if (markers.length !== refs.length || new Set(markers).size !== markers.length ||
      refs.some(ref => ref.kind !== 'report' || ref.documentId !== report.id || !markers.includes(ref.elementId)) ||
      new Set(refs.map(ref => ref.elementId)).size !== refs.length || (refs.length && (report.mapEvidence || report.flowParents)))
    ctx.addIssue({ code: 'custom', message: 'Graph reference binding is invalid.', path: ['graphReferences'] });
});
export type StudioReport = z.infer<typeof studioReportSchema>;
/** Keep a title preamble separate from an explicitly authored overview. */
export function publicationReportSections(answer: string, title: string) {
  const sections = reportSections(answer), hasOverview = sections.slice(1).some(section => /^executive (?:overview|summary)$/i.test(section.title));
  return sections.map((section, index) => !index && section.title === title ? { ...section, title: hasOverview ? 'Report context' : 'Executive overview' } : section);
}
export function publicationReportTitle(answer:string,fallback:string){
  let fence='';for(const line of answer.split('\n')){const marker=line.match(/^ {0,3}(`{3,}|~{3,})/);if(marker){if(!fence)fence=marker[1];else if(marker[1][0]===fence[0]&&marker[1].length>=fence.length)fence='';continue;}if(!fence){const heading=line.match(/^ {0,3}#\s+(.+?)\s*#*$/);if(heading)return heading[1].trim().slice(0,200).replace(/[\uD800-\uDBFF]$/,'');}}
  return (fallback.trim()||'Untitled report').slice(0,200).replace(/[\uD800-\uDBFF]$/,'');
}
export function reportSections(answer: string) {
  const rows: Array<{ id: string; title: string; text: string }> = [];
  let title = 'Overview', lines: string[] = [], fence = '';
  const flush = () => { if (lines.join('\n').trim()) rows.push({ id: 'section-' + rows.length, title, text: lines.join('\n').trim() }); lines = []; };
  for (const line of answer.split('\n')) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) { if (!fence) fence = marker[1]; else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = ''; lines.push(line); continue; }
    const heading = !fence && line.match(/^ {0,3}#{1,3}\s+(.+?)\s*#*$/);
    if (heading) { flush(); title = heading[1]; } else lines.push(line);
  }
  flush();
  return rows.length ? rows : [{ id: 'section-0', title: 'Overview', text: answer }];
}
