import {
  articleTopicKnowledgeAssignments,
  type ArticleTopicAssignment,
  type ArticleTopicResult,
} from './canonicalArticleTopics';
import { normalizeCanonicalNewsPublisher } from './canonicalNewsIdentity';
import type { WorldMemoryPromotionBatchRequest } from '../../../../types/worldMemory';

/**
 * The reviewed Canonical News projection is intentionally described once.
 * The live promotion command and the read-only V5 correction planner both use
 * this blueprint; neither is allowed to invent a second topic-to-graph map.
 */
export type CanonicalNewsProjectionBlueprintInput = {
  projectionId?: string | null;
  articleId: string;
  revisionId: string;
  revisionNumber?: number | null;
  title: string;
  summary: string;
  publisher: string;
  publisherDisplayName?: string | null;
  publisherDomain?: string | null;
  publisherResolution?: string | null;
  worldMemorySourceId?: string | null;
  articleTopics?: ArticleTopicResult;
  approvalMode?: 'operator_review' | 'automatic_policy';
  /** A page found by web discovery (an encyclopedia entry, a profile, a records page) is a web page, not a news article. */
  sourceKind?: 'article' | 'web-page';
};

export type CanonicalNewsProjectionBlueprint = {
  objects: WorldMemoryPromotionBatchRequest['objects'];
  relations: WorldMemoryPromotionBatchRequest['relations'];
  promotableAssignments: ArticleTopicAssignment[];
};

export type CanonicalNewsProjectionObjectDescriptor = {
  key: string;
  localReference: string;
  kind: string;
  subtype: string | null;
  displayLabel: string;
  upstreamId: string | null;
  canonicalTopicUri: string | null;
  evidenceIds: string[];
};

export type CanonicalNewsProjectionRelationDescriptor = {
  key: string;
  localReference: string;
  relationType: string;
  sourceReference: string;
  targetReference: string;
  canonicalTopicUri: string | null;
  evidenceIds: string[];
};

export type CanonicalNewsExistingProjection = {
  sourceId: string;
  objects: CanonicalNewsProjectionObjectDescriptor[];
  relations: CanonicalNewsProjectionRelationDescriptor[];
};

export type CanonicalNewsProjectionDiff = ReturnType<typeof diffCanonicalNewsProjection>;

const metadataRecord = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
);

const stringOrNull = (value: unknown) => {
  const text = String(value ?? '').trim();
  return text || null;
};

const evidenceIds = (value: unknown) => (
  Array.isArray(value)
    ? [...new Set(value.map((item) => String(item).trim()).filter(Boolean))].slice(0, 32)
    : []
);

export const describeCanonicalNewsProjectionObjectRecord = (input: {
  localReference: string;
  kind: string;
  subtype?: string | null;
  displayLabel: string;
  metadata?: unknown;
}): CanonicalNewsProjectionObjectDescriptor => {
  const metadata = metadataRecord(input.metadata);
  const upstreamId = stringOrNull(metadata.upstreamId);
  const canonicalTopicUri = stringOrNull(metadata.canonicalTopicUri);
  return {
    key: upstreamId || `client-ref:${input.localReference}`,
    localReference: input.localReference,
    kind: input.kind,
    subtype: stringOrNull(input.subtype),
    displayLabel: String(input.displayLabel || '').trim(),
    upstreamId,
    canonicalTopicUri,
    evidenceIds: evidenceIds(metadata.canonicalTopicEvidenceIds),
  };
};

export const describeCanonicalNewsProjectionObject = (
  clientRef: string,
  object: WorldMemoryPromotionBatchRequest['objects'][number]['object'],
) => describeCanonicalNewsProjectionObjectRecord({
  localReference: clientRef,
  kind: object.kind,
  subtype: object.subtype,
  displayLabel: object.displayLabel,
  metadata: object.metadata,
});

export const describeCanonicalNewsProjectionRelationRecord = (input: {
  localReference: string;
  sourceReference: string;
  targetReference: string;
  relationType: string;
  metadata?: unknown;
  evidenceIds?: unknown;
}): CanonicalNewsProjectionRelationDescriptor => {
  const metadata = metadataRecord(input.metadata);
  const canonicalTopicUri = stringOrNull(metadata.canonicalTopicUri);
  const relationType = String(input.relationType || '').trim();
  return {
    // The publisher mention is the sole non-topic relation in this blueprint.
    // Its database endpoints are generated object ids, so they are not a
    // semantic identity and must not make an otherwise identical projection
    // look changed after a restart or redirect resolution.
    key: canonicalTopicUri
      ? `topic:${canonicalTopicUri}|${relationType}`
      : relationType === 'mentions'
        ? 'relation:mentions'
        : `refs:${input.sourceReference}->${input.targetReference}|${relationType}`,
    localReference: input.localReference,
    relationType,
    sourceReference: input.sourceReference,
    targetReference: input.targetReference,
    canonicalTopicUri,
    evidenceIds: [...new Set([
      ...evidenceIds(metadata.canonicalTopicEvidenceIds),
      ...evidenceIds(input.evidenceIds),
    ])].slice(0, 32),
  };
};

export const describeCanonicalNewsProjectionRelation = (
  relation: WorldMemoryPromotionBatchRequest['relations'][number],
) => describeCanonicalNewsProjectionRelationRecord({
  localReference: relation.clientRef,
  sourceReference: relation.sourceRef,
  targetReference: relation.targetRef,
  relationType: relation.relation.relationType,
  metadata: relation.relation.metadata,
});

/** The one Memory record of a canonical publication (see canonicalWorldMemoryObjectKey). */
export const canonicalNewsArticleObjectKey = (articleId: string) => `upstream:evidence:canonical-news-article:${articleId.trim().toLowerCase()}`;

export function buildCanonicalNewsProjectionBlueprint(
  input: CanonicalNewsProjectionBlueprintInput,
): CanonicalNewsProjectionBlueprint {
  const promotableAssignments = articleTopicKnowledgeAssignments(input.articleTopics)
    .filter((assignment) => assignment.facet === 'subject' || assignment.facet === 'place' || assignment.facet === 'event');
  const resolvedLabel = String(input.publisherDisplayName || input.publisher || 'Unknown publisher').trim() || 'Unknown publisher';
  // An unresolved publisher is keyed by its own site, never one shared "Unknown publisher" source that merges unrelated
  // publishers (25 Nov 2026: 2,338 records from 150 feeds and web pages shared one). An aggregator's host names no publisher.
  const site = String(input.publisherDomain || '').trim().toLowerCase();
  const publisherLabel = resolvedLabel === 'Unknown publisher' && site && !/(?:^|\.)google\.[a-z.]+$/.test(site) ? site : resolvedLabel;
  const approvalMode = input.approvalMode || 'operator_review';
  const approvalMetadata = approvalMode === 'automatic_policy'
    ? { operatorReviewed: false, automaticPolicyId: 'canonical-news-auto-project-v1' }
    : { operatorReviewed: true };
  const originSourceId = input.worldMemorySourceId || undefined;
  const projectionId = input.projectionId || undefined;
  const evidenceRef = 'article';
  const publisherRef = 'publisher';
  const objects: WorldMemoryPromotionBatchRequest['objects'] = [
    {
      clientRef: evidenceRef,
      object: {
        kind: 'evidence',
        // A typed record: queries and health checks can ask for news articles by type.
        subtype: 'news_article',
        // F-060: a projected publication is source evidence, never a legacy candidate.
        epistemicClass: 'evidence',
        displayLabel: input.title,
        description: input.summary || input.title,
          metadata: {
            // F-095: one Memory record per publication. Revisions are history on
            // that record (canonicalRevisionId names the head), never sibling records.
            upstreamId: `canonical-news-article:${input.articleId}`,
            canonicalArticleId: input.articleId,
            canonicalRevisionId: input.revisionId,
            ...(input.revisionNumber ? { canonicalRevisionNumber: input.revisionNumber } : {}),
            ...(input.sourceKind === 'web-page' ? { canonicalSourceKind: 'web-page' } : {}),
            ...(projectionId ? { canonicalProjectionId: projectionId } : {}),
            originSourceId,
        },
      },
    },
    {
      clientRef: publisherRef,
      object: {
        kind: 'source',
        epistemicClass: 'raw_observation',
        displayLabel: publisherLabel,
        metadata: {
          upstreamId: `canonical-news-publisher:${normalizeCanonicalNewsPublisher(publisherLabel)}`,
          publisherDomain: input.publisherDomain || null,
          publisherResolution: input.publisherResolution || null,
          originSourceId,
        },
      },
    },
    ...promotableAssignments.map((assignment, index) => ({
      clientRef: `concept-${index}`,
      object: {
        kind: assignment.facet === 'place' ? 'location' as const : assignment.facet === 'event' ? 'event' as const : 'entity' as const,
        subtype: assignment.facet === 'subject' ? 'topic' : `article-${assignment.facet}`,
        // Classifier output about the article; not an observed fact or identity decision.
        epistemicClass: 'derived_classification',
        displayLabel: assignment.label,
        metadata: {
          upstreamId: `canonical-news-concept:${assignment.id}`,
          canonicalTopicId: assignment.canonicalId,
          canonicalTopicSlug: assignment.slug,
          canonicalTopicUri: assignment.conceptUri,
          canonicalTopicFacet: assignment.facet,
          canonicalTopicRelation: assignment.relation,
          canonicalTopicEvidenceIds: assignment.evidenceIds,
          canonicalTopicEvidenceStrength: assignment.evidenceStrength,
          canonicalTopicClassifierVersion: assignment.classifierVersion,
          canonicalTopicTaxonomyVersion: assignment.taxonomyVersion,
          originSourceId,
        },
      },
    })),
  ];
  const relations: WorldMemoryPromotionBatchRequest['relations'] = [
    {
      clientRef: 'mentions-publisher',
      sourceRef: evidenceRef,
      targetRef: publisherRef,
      relation: { relationType: 'mentions', description: `Publisher credit: ${publisherLabel}.`, metadata: { ...approvalMetadata, originSourceId, relationContext:'publisher_credit', confidenceOrigin:'unassessed' } },
    },
    ...promotableAssignments.map((assignment, index) => ({
      clientRef: `tagged-${index}`,
      sourceRef: evidenceRef,
      targetRef: `concept-${index}`,
      relation: {
        relationType: 'tagged_with',
        description: `Topic association: ${assignment.label}.`,
        evidence: (input.articleTopics?.evidence || []).filter(entry=>assignment.evidenceIds.includes(entry.id)).slice(0,8).map(entry=>({text:entry.text,field:entry.field,evidenceId:entry.id,provider:entry.provider,canonicalRevisionId:input.revisionId})),
        metadata: {
          ...approvalMetadata,
          originSourceId,
          canonicalTopicUri: assignment.conceptUri,
          canonicalTopicFacet: assignment.facet,
          canonicalTopicRelation: assignment.relation,
          canonicalTopicEvidenceIds: assignment.evidenceIds,
          canonicalTopicEvidenceStrength: assignment.evidenceStrength,
          confidenceOrigin:'unassessed',
          canonicalTopicClassifierVersion: assignment.classifierVersion,
          canonicalTopicTaxonomyVersion: assignment.taxonomyVersion,
        },
      },
    })),
  ];
  return {
    objects,
    relations,
    promotableAssignments,
  };
}

export function describeCanonicalNewsProjectionBlueprint(
  blueprint: CanonicalNewsProjectionBlueprint,
) {
  return {
    objects: blueprint.objects.map((entry) => describeCanonicalNewsProjectionObject(entry.clientRef, entry.object)),
    relations: blueprint.relations.map(describeCanonicalNewsProjectionRelation),
  };
}

export function diffCanonicalNewsProjection(
  current: CanonicalNewsExistingProjection | null,
  proposed: ReturnType<typeof describeCanonicalNewsProjectionBlueprint>,
) {
  const currentObjects = current?.objects || [];
  const currentRelations = current?.relations || [];
  const currentObjectKeys = [...new Set(currentObjects.map((entry) => entry.key))].sort();
  const proposedObjectKeys = [...new Set(proposed.objects.map((entry) => entry.key))].sort();
  const currentRelationKeys = [...new Set(currentRelations.map((entry) => entry.key))].sort();
  const proposedRelationKeys = [...new Set(proposed.relations.map((entry) => entry.key))].sort();
  const difference = (left: readonly string[], right: readonly string[]) => {
    const rightSet = new Set(right);
    return left.filter((value) => !rightSet.has(value));
  };
  const retainedObjectKeys = proposedObjectKeys.filter((key) => currentObjectKeys.includes(key));
  const retainedRelationKeys = proposedRelationKeys.filter((key) => currentRelationKeys.includes(key));
  const currentEvidenceIds = [...new Set([
    ...currentObjects.flatMap((entry) => entry.evidenceIds),
    ...currentRelations.flatMap((entry) => entry.evidenceIds),
  ])].sort();
  const proposedEvidenceIds = [...new Set([
    ...proposed.objects.flatMap((entry) => entry.evidenceIds),
    ...proposed.relations.flatMap((entry) => entry.evidenceIds),
  ])].sort();
  const descriptorSignature = (entry: CanonicalNewsProjectionObjectDescriptor | CanonicalNewsProjectionRelationDescriptor) => JSON.stringify({
    key: entry.key,
    ...( 'kind' in entry
      ? {
        kind: entry.kind,
        subtype: entry.subtype,
        displayLabel: entry.displayLabel,
        upstreamId: entry.upstreamId,
        canonicalTopicUri: entry.canonicalTopicUri,
      }
      : {
        relationType: entry.relationType,
        canonicalTopicUri: entry.canonicalTopicUri,
      }),
    evidenceIds: entry.evidenceIds,
  });
  const changedObjectKeys = proposedObjectKeys.filter((key) => {
    const before = currentObjects.find((entry) => entry.key === key);
    const after = proposed.objects.find((entry) => entry.key === key);
    return Boolean(before && after && descriptorSignature(before) !== descriptorSignature(after));
  });
  const changedRelationKeys = proposedRelationKeys.filter((key) => {
    const before = currentRelations.find((entry) => entry.key === key);
    const after = proposed.relations.find((entry) => entry.key === key);
    return Boolean(before && after && descriptorSignature(before) !== descriptorSignature(after));
  });
  return {
    sourceId: current?.sourceId || null,
    current: {
      objectCount: currentObjectKeys.length,
      relationCount: currentRelationKeys.length,
      objectKeys: currentObjectKeys,
      relationKeys: currentRelationKeys,
      evidenceIds: currentEvidenceIds,
      objects: currentObjects,
      relations: currentRelations,
    },
    proposed: {
      objectCount: proposedObjectKeys.length,
      relationCount: proposedRelationKeys.length,
      objectKeys: proposedObjectKeys,
      relationKeys: proposedRelationKeys,
      evidenceIds: proposedEvidenceIds,
      objects: proposed.objects,
      relations: proposed.relations,
    },
    addedObjectKeys: difference(proposedObjectKeys, currentObjectKeys),
    removedObjectKeys: difference(currentObjectKeys, proposedObjectKeys),
    retainedObjectKeys,
    changedObjectKeys,
    addedRelationKeys: difference(proposedRelationKeys, currentRelationKeys),
    removedRelationKeys: difference(currentRelationKeys, proposedRelationKeys),
    retainedRelationKeys,
    changedRelationKeys,
    addedEvidenceIds: difference(proposedEvidenceIds, currentEvidenceIds),
    removedEvidenceIds: difference(currentEvidenceIds, proposedEvidenceIds),
    sharedConceptKeys: retainedObjectKeys.filter((key) => key.startsWith('canonical-news-concept:')),
  };
}
