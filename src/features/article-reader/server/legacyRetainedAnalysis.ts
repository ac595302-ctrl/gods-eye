import { z } from 'zod';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryObject, WorldMemorySource } from '../../../types/worldMemory';
import { investigationUrlKey } from '../../../shared/investigationLensMatch';
import { sourcePolicyExpiry, type SourcePolicy } from '../../../platform/memory/adapter/sourcePolicy';
import { readerAnalysisHash, type AnalysisCacheEntry } from './analysisStore';
import { readerSummaryInput, readerSummaryOutput } from './readerSummary';
import { revalidateReaderKnowledge } from './revalidateReaderKnowledge';

const coverage = 'reader_supplied_publisher_text';
const legacyResult = readerSummaryOutput.extend({
  execution: z.object({
    route: z.string(), effort: z.string(), createdAt: z.iso.datetime(),
    inputCharacters: z.number().nonnegative(), outputCharacters: z.number().nonnegative(), elapsedMs: z.number().nonnegative(),
  }),
});

/** Earlier explicit Reader runs stored a versioned research receipt and a
 * linked analysis before the publication was admitted to canonical News.
 * Read those originals by their recorded IDs and content hashes. */
export function readLegacyReaderAnalysis(store: IntelRuntimeStore, object: WorldMemoryObject, source: WorldMemorySource | null): AnalysisCacheEntry | null {
  if (!source || source.metadata.privateTurn || object.metadata.privateTurn || object.subtype !== 'research_source_receipt' || object.metadata.coverage !== coverage) return null;
  const { title, metadata } = source;
  const { sourceUrl, publisher, publishedAt, retainedContentHash: version } = metadata;
  if (metadata.coverage !== coverage || metadata.descriptionTruncated !== false || typeof sourceUrl !== 'string'
    || typeof publisher !== 'string' || typeof version !== 'string' || version !== object.metadata.retainedContentHash) return null;
  const url = investigationUrlKey(sourceUrl);
  if (!url || !/^https?:\/\//.test(url)) return null;
  const date = typeof publishedAt === 'string' ? publishedAt : '';
  const excerpt = object.description.split('\n').slice(5).join('\n');
  if (readerAnalysisHash({ url, title, publisher, publishedAt: date, coverage, excerpt }) !== version) return null;

  const readerMayUse = (policy: SourcePolicy) => {
    const expires = sourcePolicyExpiry(policy);
    return policy.allowedApplications?.includes('article-reader') && policy.modelProcessing === 'allowed'
      && ['30_days','1_year','indefinite'].includes(policy.retention||'')&&Number.isFinite(Date.parse(policy.approvedAt||'')) && (!expires || Date.parse(expires) > Date.now());
  };
  const permitted = (objectId: string, selectedSourceId?: string) => {
    const record = store.parentRecordPolicies([objectId],{completeSourceBudget:2000})[0];
    return record?.live && ['public', 'internal'].includes(record.sensitivity) && record.sources.length > 0
      && (!selectedSourceId || record.sources.some(item => item.sourceId === selectedSourceId))
      && record.sources.every(item => ['public', 'internal'].includes(item.sensitivity) && readerMayUse(item.policy));
  };
  if (!permitted(object.id, source.id)) return null;

  const related = store.listWorldMemoryRelations({ objectIds: [object.id], query: 'derived_from', limit: 80, includeTotal: false, policyProfile: 'investigative' });
  const candidateIds = related.relations.filter(row => row.targetObjectId === object.id && row.relationType === 'derived_from').map(row => row.sourceObjectId);
  for (const candidate of store.listWorldMemoryObjectsByIds(candidateIds)) {
    const { originSurface, model, effort, evidence, omittedCount, descriptionTruncated } = candidate.metadata;
    if (candidate.metadata.privateTurn || candidate.subtype !== 'research_analysis' || originSurface !== 'article-reader' || descriptionTruncated !== false
      || !Array.isArray(evidence) || evidence.length !== 1 || evidence[0]?.id !== object.id
      || evidence[0]?.version !== version || evidence[0]?.coverage !== coverage || !permitted(candidate.id)) continue;
    const input = readerSummaryInput.safeParse({ title, url, publisher, publishedAt: date, content: excerpt, model, effort });
    if (!input.success) continue;
    const [questionLine,,, answer] = candidate.description.split('\n', 4);
    const question = 'Article analysis · ' + title;
    if (questionLine !== 'Question: ' + question || !answer
      || readerAnalysisHash({ question, answer, evidence, omittedCount }) !== candidate.metadata.retainedContentHash) continue;
    try {
      const parsed = legacyResult.safeParse(JSON.parse(answer));
      if (!parsed.success || parsed.data.execution.route !== 'codex:' + model || parsed.data.execution.effort !== effort) continue;
      const result = parsed.data;
      const knowledge = revalidateReaderKnowledge(result.knowledge, { ...input.data, kind: 'article', modelRoute: result.execution.route });
      return {
        input: input.data,
        result: { ...result, knowledge, analysisDepth: 'full', memoryRetention: { status: 'retained', objectId: candidate.id, sourceCount: 1, reusedCount: 1 } },
      };
    } catch { /* Ignore a malformed legacy result and continue looking for a valid receipt. */ }
  }
  return null;
}
