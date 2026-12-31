import {
  ARTICLE_TOPIC_CLASSIFIER_VERSION,
  ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION,
  ARTICLE_TOPIC_TAXONOMY_VERSION,
  classifyArticleTopics,
  isCurrentArticleTopicResult,
  normalizeArticleTopicCandidates,
  normalizeArticleTopicResult,
  type ArticleTopicResult,
} from './canonicalArticleTopics';
import type {
  CanonicalNewsProjectionStatus,
  CanonicalNewsProjectionReviewStatus,
} from '../../../../types/canonicalNews';
import {
  buildCanonicalNewsProjectionBlueprint,
  describeCanonicalNewsProjectionBlueprint,
  diffCanonicalNewsProjection,
  type CanonicalNewsExistingProjection,
  type CanonicalNewsProjectionDiff,
} from './canonicalNewsProjectionBlueprint';
import { stableHash } from '../../../../utils/stableHash';

export type CanonicalNewsV5CorrectionDisposition =
  | 'unchanged'
  | 'would-reclassify'
  | 'requires-review'
  | 'blocked-missing-provenance'
  | 'skipped';

export type CanonicalNewsV5CorrectionProjectionState = {
  id: string | null;
  projectionPolicy: 'candidate_only' | null;
  status: CanonicalNewsProjectionStatus | null;
  reviewStatus: CanonicalNewsProjectionReviewStatus | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  worldMemorySourceId: string | null;
  promotionBatchId: string | null;
};

/**
 * Immutable expectations an eventual apply command must compare inside the
 * same server transaction before writing.  This is deliberately a report
 * contract in the dry-run parent; no apply writer exists here.
 */
export type CanonicalNewsV5CorrectionCasPreconditions = {
  articleIdentityKey: string;
  revisionId: string;
  revisionNumber: number;
  currentTopic: Pick<CanonicalNewsV5TopicSnapshot, 'schemaVersion' | 'classifierVersion' | 'taxonomyVersion' | 'providerMappingVersion' | 'inputRevisionDigest' | 'sourceTextRevisionDigest'>;
  currentProjection: {
    projectionId: string | null;
    projectionPolicy: 'candidate_only' | null;
    status: CanonicalNewsProjectionStatus | null;
    reviewStatus: CanonicalNewsProjectionReviewStatus | null;
    worldMemorySourceId: string | null;
    promotionBatchId: string | null;
    objectKeys: string[];
    relationKeys: string[];
    evidenceIds: string[];
  };
  proposedTopic: Pick<CanonicalNewsV5TopicSnapshot, 'schemaVersion' | 'classifierVersion' | 'taxonomyVersion' | 'providerMappingVersion' | 'inputRevisionDigest' | 'sourceTextRevisionDigest'>;
  proposedProjection: {
    objectKeys: string[];
    relationKeys: string[];
    evidenceIds: string[];
  };
  planDigest: string;
};

export type CanonicalNewsV5CorrectionRecord = {
  articleId: string;
  articleIdentityKey: string;
  revisionId: string;
  revisionNumber: number;
  title: string;
  summary: string;
  publisher?: string;
  publisherDisplayName?: string | null;
  publisherDomain?: string | null;
  publisherResolution?: string | null;
  language: string;
  provider: string;
  observationSources?: CanonicalNewsV5CorrectionObservationSource[];
  metadata: Record<string, unknown>;
  projection: CanonicalNewsV5CorrectionProjectionState;
  projectionSnapshot?: CanonicalNewsExistingProjection | null;
};

export type CanonicalNewsV5CorrectionObservationSource = {
  provider: string;
  producerId: string;
};

export type CanonicalNewsV5TopicSnapshot = {
  valid: boolean;
  schemaVersion: number | null;
  classifierVersion: string | null;
  taxonomyVersion: string | null;
  providerMappingVersion: string | null;
  inputRevisionDigest: string | null;
  sourceTextRevisionDigest: string | null;
  classificationStatus: string | null;
  language: string | null;
  reasonCodes: string[];
  assignmentKeys: string[];
  displaySlugs: string[];
  displayCoverage: number;
};

export type CanonicalNewsV5CorrectionPlanItem = {
  articleId: string;
  articleIdentityKey: string;
  revisionId: string;
  revisionNumber: number;
  inputBasis: 'canonical-title-summary' | 'canonical-title-summary-and-structured-candidates';
  current: CanonicalNewsV5TopicSnapshot;
  proposed: CanonicalNewsV5TopicSnapshot;
  addedAssignmentKeys: string[];
  removedAssignmentKeys: string[];
  changedRelations: Array<{ conceptKey: string; from: string; to: string }>;
  projectionDiff: CanonicalNewsProjectionDiff;
  applyPreconditions: CanonicalNewsV5CorrectionCasPreconditions;
  projection: CanonicalNewsV5CorrectionProjectionState;
  observationSources: CanonicalNewsV5CorrectionObservationSource[];
  disposition: CanonicalNewsV5CorrectionDisposition;
  warnings: string[];
  preservation: {
    existingCanonicalIdentity: 'preserve';
    manualReviewDecision: 'preserve-and-require-review';
    sourceOwnedGraphEvidence: 'preserve-and-diff-before-repair';
    entityCatalogRedirects: 'preserve-and-resolve-at-apply-time';
    neuralMap: 'no-write-explicit-reviewed-promotion-only';
  };
  writePlan: {
    revisionMetadata: 'deferred-compare-and-set';
    projection: 'preserve-unless-explicitly-reviewed';
    worldMemory: 'no-write-in-dry-run';
    entityCatalog: 'no-write-in-dry-run';
    neuralMap: 'no-write-in-dry-run';
  };
};

export type CanonicalNewsV5CorrectionPlan = {
  dryRun: true;
  plannerVersion: 2;
  classifierVersion: string;
  taxonomyVersion: string;
  providerMappingVersion: string;
  scanned: number;
  wouldReclassify: number;
  unchanged: number;
  requiresReview: number;
  blockedMissingProvenance: number;
  skipped: number;
  hasMore: boolean;
  nextCursor: string | null;
  items: CanonicalNewsV5CorrectionPlanItem[];
};

const cleanText = (value: unknown, limit: number) => String(value ?? '')
  .normalize('NFKC')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, limit);

const assignmentKey = (assignment: ArticleTopicResult['assignments'][number]) => (
  assignment.slug + '|' + assignment.facet + '|' + assignment.relation
);

const conceptKey = (assignment: ArticleTopicResult['assignments'][number]) => (
  assignment.slug + '|' + assignment.facet
);

const topicSnapshot = (value: unknown): CanonicalNewsV5TopicSnapshot => {
  if (!isCurrentArticleTopicResult(value)) {
    const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const assignmentKeys = Array.isArray(record.assignments)
      ? record.assignments.flatMap((assignment) => {
        if (!assignment || typeof assignment !== 'object') return [];
        const item = assignment as Record<string, unknown>;
        const slug = cleanText(item.slug, 120);
        const facet = cleanText(item.facet, 40);
        const relation = cleanText(item.relation, 40);
        return slug && facet && relation ? [`${slug}|${facet}|${relation}`] : [];
      }).slice(0, 24)
      : [];
    const displaySlugs = Array.isArray(record.displayConceptUris)
      ? record.displayConceptUris.flatMap((uri) => {
        const bounded = cleanText(uri, 240);
        return bounded ? [bounded.split(/[/:]/u).pop() || bounded] : [];
      }).slice(0, 3)
      : [];
    return {
      valid: false,
      schemaVersion: typeof record.schemaVersion === 'number' ? record.schemaVersion : typeof record.version === 'number' ? record.version : null,
      classifierVersion: typeof record.classifierVersion === 'string' ? cleanText(record.classifierVersion, 160) : null,
      taxonomyVersion: typeof record.taxonomyVersion === 'string' ? cleanText(record.taxonomyVersion, 160) : null,
      providerMappingVersion: typeof record.providerMappingVersion === 'string' ? cleanText(record.providerMappingVersion, 160) : null,
      inputRevisionDigest: typeof record.inputRevisionDigest === 'string' ? cleanText(record.inputRevisionDigest, 160) : null,
      sourceTextRevisionDigest: typeof record.sourceTextRevisionDigest === 'string' ? cleanText(record.sourceTextRevisionDigest, 160) : null,
      classificationStatus: typeof record.classificationStatus === 'string' ? cleanText(record.classificationStatus, 40) : null,
      language: typeof record.language === 'string' ? cleanText(record.language, 32) : null,
      reasonCodes: Array.isArray(record.reasonCodes) ? record.reasonCodes.map((code) => cleanText(code, 120)).filter(Boolean).slice(0, 24) : [],
      assignmentKeys,
      displaySlugs,
      displayCoverage: displaySlugs.length,
    };
  }
  return {
    valid: true,
    schemaVersion: value.schemaVersion,
    classifierVersion: value.classifierVersion,
    taxonomyVersion: value.taxonomyVersion,
    providerMappingVersion: value.providerMappingVersion,
    inputRevisionDigest: value.inputRevisionDigest,
    sourceTextRevisionDigest: value.sourceTextRevisionDigest,
    classificationStatus: value.classificationStatus,
    language: value.language,
    reasonCodes: [...value.reasonCodes],
    assignmentKeys: value.assignments.map(assignmentKey),
    displaySlugs: value.displayConceptUris.map((uri) => uri.split(/[/:]/u).pop() || uri),
    displayCoverage: value.displayCoverage,
  };
};

const candidatesFromMetadata = (metadata: Record<string, unknown>) => {
  return normalizeArticleTopicCandidates(metadata.articleTopicCandidates);
};

const asSortedSetDifference = (left: readonly string[], right: readonly string[]) => {
  const rightSet = new Set(right);
  return [...new Set(left)].filter((value) => !rightSet.has(value)).sort();
};

const relationChanges = (currentKeys: readonly string[], proposed: ArticleTopicResult) => {
  const currentByConcept = new Map<string, string>(currentKeys.flatMap((key) => {
    const [slug, facet, relation] = key.split('|');
    return slug && facet && relation ? [[`${slug}|${facet}`, relation] as const] : [];
  }));
  const proposedByConcept = new Map<string, string>(proposed.assignments.map((assignment) => [conceptKey(assignment), assignment.relation]));
  return [...new Set([...currentByConcept.keys(), ...proposedByConcept.keys()])]
    .sort()
    .flatMap((key) => {
      const from = currentByConcept.get(key);
      const to = proposedByConcept.get(key);
      return from && to && from !== to ? [{ conceptKey: key, from, to }] : [];
    });
};

const hasPublisherControlledEvidence = (value: unknown) => {
  if (!value || typeof value !== 'object') return false;
  const assignments = (value as Record<string, unknown>).assignments;
  return Array.isArray(assignments) && assignments.some((assignment) => (
    Boolean(assignment && typeof assignment === 'object' && (assignment as Record<string, unknown>).method === 'publisher-controlled')
  ));
};

const hasManualProjectionState = (projection: CanonicalNewsV5CorrectionProjectionState) => (
  projection.reviewStatus === 'approved'
  || projection.reviewStatus === 'rejected'
  || Boolean(projection.reviewedBy || projection.reviewedAt || projection.worldMemorySourceId || projection.promotionBatchId)
  || projection.status === 'projected'
  || projection.status === 'skipped'
);

export function buildCanonicalNewsV5CorrectionPlanItem(
  record: CanonicalNewsV5CorrectionRecord,
): CanonicalNewsV5CorrectionPlanItem {
  const currentValue = record.metadata.articleTopics;
  const currentResult = isCurrentArticleTopicResult(currentValue) ? currentValue : undefined;
  const current = topicSnapshot(currentValue);
  const candidates = candidatesFromMetadata(record.metadata);
  const observationSources = [...new Map((record.observationSources || [{ provider: record.provider, producerId: '' }])
    .map((source) => ({ provider: cleanText(source.provider, 120), producerId: cleanText(source.producerId, 160) }))
    .filter((source) => source.provider)
    .map((source) => [`${source.provider}|${source.producerId}`, source])).values()];
  const metadataSourceId = typeof record.metadata.sourceId === 'string' ? cleanText(record.metadata.sourceId, 120) : '';
  const candidateProviders = [...new Set(candidates.map((candidate) => cleanText(candidate.provider, 120)).filter(Boolean))];
  const classificationProvider = metadataSourceId
    || (candidateProviders.length === 1 ? candidateProviders[0]! : '')
    || (observationSources.length === 1 ? observationSources[0]!.provider : '')
    || 'canonical-news-history';
  const dateline = typeof record.metadata.dateline === 'string'
    ? cleanText(record.metadata.dateline, 240)
    : undefined;
  const input = {
    title: cleanText(record.title, 320),
    snippet: cleanText(record.summary, 1_200),
    language: cleanText(record.language || 'und', 32) || 'und',
    provider: classificationProvider,
    ...(dateline ? { dateline } : {}),
    ...(candidates.length ? { candidates } : {}),
  };
  const hasInput = Boolean(input.title || input.snippet || input.dateline || candidates.length);
  const proposedResult = (!metadataSourceId && !candidates.length)
    ? normalizeArticleTopicResult(currentValue, input)
    : classifyArticleTopics(input);
  const proposed = topicSnapshot(proposedResult);
  const currentKeys = current.assignmentKeys;
  const proposedKeys = proposedResult.assignments.map(assignmentKey);
  const addedAssignmentKeys = asSortedSetDifference(proposedKeys, currentKeys);
  const removedAssignmentKeys = asSortedSetDifference(currentKeys, proposedKeys);
  const changedRelations = relationChanges(currentKeys, proposedResult);
  const semanticChanged = addedAssignmentKeys.length > 0
    || removedAssignmentKeys.length > 0
    || current.displaySlugs.join('|') !== proposed.displaySlugs.join('|')
    || current.classificationStatus !== proposed.classificationStatus
    || current.language !== proposed.language
    || current.reasonCodes.join('|') !== proposed.reasonCodes.join('|')
    || current.classifierVersion !== proposed.classifierVersion
    || current.taxonomyVersion !== proposed.taxonomyVersion
    || current.providerMappingVersion !== proposed.providerMappingVersion;
  // Canonical News historically persisted the V5 source-text digest, but not
  // always the structured candidate input that produced the full digest. Do
  // not manufacture a correction merely because an unavailable transport
  // context (provider/language/candidate provenance) differs. When structured
  // candidates are actually present, the full input digest is comparable.
  const fullInputComparable = Boolean(metadataSourceId || candidates.length);
  const digestChanged = !currentResult
    || current.sourceTextRevisionDigest !== proposed.sourceTextRevisionDigest
    || (fullInputComparable && current.inputRevisionDigest !== proposed.inputRevisionDigest);
  const needsUpdate = semanticChanged || digestChanged;
  const currentHasProviderEvidence = hasPublisherControlledEvidence(currentValue);
  const missingProviderProvenance = currentHasProviderEvidence && candidates.length === 0;
  const ambiguousSourceProvenance = !metadataSourceId && candidates.length === 0 && observationSources.length > 1;
  const manualProjection = hasManualProjectionState(record.projection);
  const proposedProjection = hasInput
    ? describeCanonicalNewsProjectionBlueprint(buildCanonicalNewsProjectionBlueprint({
      projectionId: record.projection.id,
      articleId: record.articleId,
      revisionId: record.revisionId,
      title: record.title,
      summary: record.summary,
      publisher: record.publisher || record.provider,
      publisherDisplayName: record.publisherDisplayName,
      publisherDomain: record.publisherDomain,
      publisherResolution: record.publisherResolution,
      worldMemorySourceId: record.projection.worldMemorySourceId,
      articleTopics: proposedResult,
    }))
    : { objects: [], relations: [] };
  const currentProjection = record.projection.worldMemorySourceId
    ? record.projectionSnapshot || {
      sourceId: record.projection.worldMemorySourceId,
      objects: [],
      relations: [],
    }
    : null;
  const projectionDiff = diffCanonicalNewsProjection(currentProjection, proposedProjection);
  const applyPreconditionInput = {
    articleIdentityKey: record.articleIdentityKey,
    revisionId: record.revisionId,
    revisionNumber: record.revisionNumber,
    currentTopic: {
      schemaVersion: current.schemaVersion,
      classifierVersion: current.classifierVersion,
      taxonomyVersion: current.taxonomyVersion,
      providerMappingVersion: current.providerMappingVersion,
      inputRevisionDigest: current.inputRevisionDigest,
      sourceTextRevisionDigest: current.sourceTextRevisionDigest,
    },
    currentProjection: {
      projectionId: record.projection.id,
      projectionPolicy: record.projection.projectionPolicy,
      status: record.projection.status,
      reviewStatus: record.projection.reviewStatus,
      worldMemorySourceId: record.projection.worldMemorySourceId,
      promotionBatchId: record.projection.promotionBatchId,
      objectKeys: [...projectionDiff.current.objectKeys].sort(),
      relationKeys: [...projectionDiff.current.relationKeys].sort(),
      evidenceIds: [...projectionDiff.current.evidenceIds].sort(),
    },
    proposedTopic: {
      schemaVersion: proposed.schemaVersion,
      classifierVersion: proposed.classifierVersion,
      taxonomyVersion: proposed.taxonomyVersion,
      providerMappingVersion: proposed.providerMappingVersion,
      inputRevisionDigest: proposed.inputRevisionDigest,
      sourceTextRevisionDigest: proposed.sourceTextRevisionDigest,
    },
    proposedProjection: {
      objectKeys: [...projectionDiff.proposed.objectKeys].sort(),
      relationKeys: [...projectionDiff.proposed.relationKeys].sort(),
      evidenceIds: [...projectionDiff.proposed.evidenceIds].sort(),
    },
  } satisfies Omit<CanonicalNewsV5CorrectionCasPreconditions, 'planDigest'>;
  const applyPreconditions: CanonicalNewsV5CorrectionCasPreconditions = {
    ...applyPreconditionInput,
    planDigest: stableHash(applyPreconditionInput),
  };
  const warnings: string[] = [];
  if (!hasInput) warnings.push('No canonical title, summary, dateline, or persisted structured candidates were available.');
  if (missingProviderProvenance) warnings.push('Current topics contain publisher-controlled evidence, but the historical structured candidates are not persisted; do not overwrite them from text-only input.');
  if (ambiguousSourceProvenance) warnings.push('Multiple observation sources share this revision and no canonical classifier source id was persisted; the historical classifier input is not safely reconstructible.');
  if (manualProjection && needsUpdate) warnings.push('A reviewed/projected lifecycle state exists; any correction requires an explicit operator decision and source-owned graph diff.');
  if (record.projection.worldMemorySourceId || record.projection.promotionBatchId) {
    warnings.push('Existing World Memory/Neural Map promotion identifiers are preserved and are not regenerated by this preview.');
  }
  const disposition: CanonicalNewsV5CorrectionDisposition = !hasInput
    ? 'skipped'
    : missingProviderProvenance || ambiguousSourceProvenance
      ? 'blocked-missing-provenance'
      : manualProjection && needsUpdate
        ? 'requires-review'
        : needsUpdate
          ? 'would-reclassify'
          : 'unchanged';
  return {
    articleId: record.articleId,
    articleIdentityKey: record.articleIdentityKey,
    revisionId: record.revisionId,
    revisionNumber: record.revisionNumber,
    inputBasis: candidates.length
      ? 'canonical-title-summary-and-structured-candidates'
      : 'canonical-title-summary',
    current,
    proposed,
    addedAssignmentKeys,
    removedAssignmentKeys,
    changedRelations,
    projectionDiff,
    applyPreconditions,
    projection: record.projection,
    observationSources,
    disposition,
    warnings,
    preservation: {
      existingCanonicalIdentity: 'preserve',
      manualReviewDecision: 'preserve-and-require-review',
      sourceOwnedGraphEvidence: 'preserve-and-diff-before-repair',
      entityCatalogRedirects: 'preserve-and-resolve-at-apply-time',
      neuralMap: 'no-write-explicit-reviewed-promotion-only',
    },
    writePlan: {
      revisionMetadata: 'deferred-compare-and-set',
      projection: 'preserve-unless-explicitly-reviewed',
      worldMemory: 'no-write-in-dry-run',
      entityCatalog: 'no-write-in-dry-run',
      neuralMap: 'no-write-in-dry-run',
    },
  };
}

export function createCanonicalNewsV5CorrectionPlan(
  items: readonly CanonicalNewsV5CorrectionRecord[],
  options: { hasMore?: boolean; nextCursor?: string | null } = {},
): CanonicalNewsV5CorrectionPlan {
  const planned = items.map(buildCanonicalNewsV5CorrectionPlanItem);
  return {
    dryRun: true,
    plannerVersion: 2,
    classifierVersion: planned[0]?.proposed.classifierVersion || ARTICLE_TOPIC_CLASSIFIER_VERSION,
    taxonomyVersion: planned[0]?.proposed.taxonomyVersion || ARTICLE_TOPIC_TAXONOMY_VERSION,
    providerMappingVersion: planned[0]?.proposed.providerMappingVersion || ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION,
    scanned: planned.length,
    wouldReclassify: planned.filter((item) => item.disposition === 'would-reclassify').length,
    unchanged: planned.filter((item) => item.disposition === 'unchanged').length,
    requiresReview: planned.filter((item) => item.disposition === 'requires-review').length,
    blockedMissingProvenance: planned.filter((item) => item.disposition === 'blocked-missing-provenance').length,
    skipped: planned.filter((item) => item.disposition === 'skipped').length,
    hasMore: options.hasMore === true,
    nextCursor: options.hasMore === true ? options.nextCursor || null : null,
    items: planned,
  };
}
