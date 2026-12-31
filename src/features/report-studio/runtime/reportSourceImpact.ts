import {normalizeCanonicalNewsUrl} from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';
import type { StudioReport } from '../contracts/report';
import type { InvestigationContext } from '../../../shared/investigationContext';
import { investigationContextKey,investigationInputs } from '../../../shared/investigationContext';
import { pinnedContextVersion } from '../../../shared/investigationChecks';

export interface ReportSourceReference {
  reportId: string;
  title: string;
  updatedAt: number;
  capturedAt?: string;
  references: Array<{ location: 'same-location' | 'same-source'; version?: string; unitId?: string;viaArtifact?:string }>;
  citationOnly: boolean;
  citationKind?: 'publisher-url' | 'canonical-memory-id';
}
export {sameSource,capturedSourceReferences} from '../../../shared/sourceDependencies';
import {capturedSourceReferences} from '../../../shared/sourceDependencies';
export function reportsReferencingSource(reports: readonly StudioReport[], context: InvestigationContext): ReportSourceReference[] {
  return reports.flatMap(report => {
    const references: ReportSourceReference['references'] = [];
    const seen = new Set<string>();
    for (const item of report.investigationSnapshot?.investigation.annotations || []) {
      const captured = item.context;
      if (!captured) continue;
      for(const reference of capturedSourceReferences(captured,context)){const key = JSON.stringify(reference);if (!seen.has(key)) { references.push(reference); seen.add(key); }}
    }
    const receipts = [...report.citations, ...(report.investigationSnapshot?.receipts || [])];
    const citationOnly = !references.length && receipts.some(citation => context.kind === 'article' ? Boolean(citation.url && (normalizeCanonicalNewsUrl(citation.url)||citation.url) === (normalizeCanonicalNewsUrl(context.url)||context.url)) : context.kind === 'memory' && citation.provider === 'memory' && citation.remoteId === context.objectId);
    if (!references.length && !citationOnly) return [];
    return [{ reportId: report.id, title: report.title, updatedAt: report.updatedAt, capturedAt: references.length ? report.investigationSnapshot?.capturedAt : undefined, references, citationOnly, ...(citationOnly ? { citationKind: context.kind === 'memory' ? 'canonical-memory-id' as const : 'publisher-url' as const } : {}) }];
  }).sort((a, b) => b.updatedAt - a.updatedAt || a.reportId.localeCompare(b.reportId));
}
