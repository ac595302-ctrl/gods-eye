import {
  defaultArticleTopicRelation,
  resolveArticleTopicProviderMapping,
} from './canonicalArticleTopicProviders';
import type { ArticleTopicCandidate, ArticleTopicEvidenceField } from './canonicalArticleTopics';
import {
  ARTICLE_TOPIC_CLASSIFIER_VERSION,
  ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION,
  ARTICLE_TOPIC_REGISTRY,
  ARTICLE_TOPIC_TAXONOMY_VERSION,
} from './canonicalArticleTopics';
import { resolveArticleSourceRatings } from '../sources-review/newsSourceCatalog';

export type CanonicalNewsV5ProviderAuditSource = {
  id: string;
  name: string;
  url?: string;
  tags?: readonly string[];
};

export type CanonicalNewsV5ProviderAuditSourceResult = {
  id: string;
  name: string;
  feedHostname: string | null;
  providerFamilyKey: string;
  providerFamilyBasis: 'feed-host' | 'google-aggregator' | 'source-id';
  isGoogleAggregator: boolean;
  reviewedMappingIds: string[];
  structuredMetadataStatus: 'reviewed-provider' | 'unmapped-provider';
  sourceRatingStatus: 'rated' | 'unrated';
  sourceRatingBasis: 'registered-source' | 'resolved-publisher' | 'unavailable';
};

export type CanonicalNewsV5ProviderAuditFamily = {
  key: string;
  basis: 'feed-host' | 'google-aggregator' | 'source-id';
  feedHostname: string | null;
  sourceIds: string[];
  sourceNames: string[];
  sourceCount: number;
  reviewedProviderSourceCount: number;
  unmappedProviderSourceCount: number;
  googleAggregatorSourceCount: number;
  ratedSourceCount: number;
};

export type CanonicalNewsV5ProviderAudit = {
  classifierVersion: string;
  taxonomyVersion: string;
  providerMappingVersion: string;
  topicAuthority: 'src/features/global-feed/runtime/canonical-news/canonicalArticleTopics.ts';
  rssCandidateAuthority: 'src/features/global-feed/runtime/canonical-news/canonicalArticleTopicRssAdapter.ts';
  candidateConsumer: 'src/features/global-feed/server/ingestion/unifiedNewsService.ts';
  canonicalAdmissionConsumer: 'src/features/global-feed/server/canonical/canonicalNewsBridge.ts';
  sourceRatingAuthority: 'src/features/global-feed/runtime/sources-review/newsSourceCatalog.ts';
  registeredConceptCount: number;
  registeredSourceCount: number;
  reviewedProviderSourceCount: number;
  unmappedProviderSourceCount: number;
  googleAggregatorSourceCount: number;
  ratedSourceCount: number;
  unratedSourceCount: number;
  providerFamilyCount: number;
  unmappedProviderFamilyCount: number;
  unmappedSourceIds: string[];
  googleAggregatorSourceIds: string[];
  sources: CanonicalNewsV5ProviderAuditSourceResult[];
  providerFamilies: CanonicalNewsV5ProviderAuditFamily[];
  producerLedger: Array<{
    id: 'rss-feed-runtime';
    runtimePath: 'src/features/global-feed/server/ingestion/unifiedNewsService.ts#normalizeRssItem';
    adapterPath: 'src/features/global-feed/runtime/canonical-news/canonicalArticleTopicRssAdapter.ts#extractRssArticleTopicCandidates';
    rawPayload: 'rss-parser-item';
    providerIdentity: 'registered-source-id';
    publisherIdentity: 'resolved-separately-from-item-source-label';
    aggregatorPolicy: 'google-source-id-remains-aggregator-until-publisher-resolution';
    authority: 'candidate-production-only-classifier-remains-canonical';
    fields: readonly ['categories', 'category', 'dc:subject', 'keywords', 'keyword'];
    bounds: { candidates: 24; malformed: 'drop'; delimitedValues: 'split-and-normalize' };
    fixtureIds: readonly ['nyt-glocations-and-keywords', 'guardian-keyword-array', 'ap-dc-subject', 'iptc-term-node'];
  }>;
  unavailableProducerBoundaries: Array<{
    kind: 'json-ld';
    status: 'no-production-parser';
    policy: 'normalized-fixtures-do-not-authorize-a-runtime-producer';
  }>;
  candidateContract: Array<{
    field: ArticleTopicEvidenceField;
    defaultRelation: string;
    providerTrust: 'exact-reviewed-provider-and-compatible-vocabulary-when-supplied';
    malformedBehavior: 'bounded-normalize-and-drop-invalid';
  }>;
  sourceRatingContract: {
    scope: 'source';
    aggregatorPolicy: 'google-news-is-unrated-unless-the-article-publisher-is-resolved';
    unknownPolicy: 'preserve-unknown-and-do-not-invent-values';
  };
  revisionContract: {
    sourceTextDigest: 'articleTopicSourceTextDigest';
    fullInputDigest: 'articleTopicInputDigest';
    candidateTransportFieldsIncluded: true;
  };
  warnings: string[];
};

export type CanonicalNewsV5ProviderAuditSummary = {
  auditMode: 'static-provider-boundary-summary';
  classifierVersion: string;
  taxonomyVersion: string;
  providerMappingVersion: string;
  registeredConceptCount: number;
  registeredSourceCount: number;
  reviewedProviderSourceCount: number;
  unmappedProviderSourceCount: number;
  googleAggregatorSourceCount: number;
  ratedSourceCount: number;
  unratedSourceCount: number;
  providerFamilyCount: number;
  unmappedProviderFamilyCount: number;
  prioritizedUnmappedFamilies: Array<{
    key: string;
    basis: CanonicalNewsV5ProviderAuditFamily['basis'];
    feedHostname: string | null;
    sourceCount: number;
    reviewedProviderSourceCount: number;
    unmappedProviderSourceCount: number;
    googleAggregatorSourceCount: number;
    ratedSourceCount: number;
    sampleSourceIds: string[];
    omittedSourceCount: number;
  }>;
  omittedUnmappedFamilyCount: number;
  warnings: string[];
};

type StructuredArticleTopicEvidenceField = Exclude<ArticleTopicEvidenceField, 'title' | 'snippet' | 'body'>;

const STRUCTURED_FIELDS: readonly StructuredArticleTopicEvidenceField[] = [
  'rss-category',
  'publisher-keyword',
  'jsonld-about',
  'jsonld-content-location',
  'jsonld-keywords',
];

const isGoogleAggregator = (source: CanonicalNewsV5ProviderAuditSource) => (
  (!source.url && source.id.toLocaleLowerCase('en-US').startsWith('google-'))
  || source.name.toLocaleLowerCase('en-US').startsWith('google news')
  || normalizedHostname(source.url || '') === 'news.google.com'
);

const normalizedHostname = (value: string) => {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    const hostname = parsed.hostname.toLocaleLowerCase('en-US').replace(/^www\./u, '');
    return hostname || null;
  } catch {
    return null;
  }
};

const providerFamilyFor = (source: CanonicalNewsV5ProviderAuditSource, googleAggregator: boolean) => {
  if (googleAggregator) {
    return {
      key: 'google-aggregator:news.google.com',
      basis: 'google-aggregator' as const,
      feedHostname: normalizedHostname(source.url || '') || 'news.google.com',
    };
  }
  const feedHostname = normalizedHostname(source.url || '');
  if (feedHostname) return { key: `feed-host:${feedHostname}`, basis: 'feed-host' as const, feedHostname };
  const sourceId = source.id.normalize('NFKC').toLocaleLowerCase('en-US').trim();
  return { key: `source-id:${sourceId}`, basis: 'source-id' as const, feedHostname: null };
};

const mappingIdsFor = (provider: string) => [...new Set(STRUCTURED_FIELDS.flatMap((sourceField) => {
  const mapping = resolveArticleTopicProviderMapping({ provider, sourceField });
  return mapping ? [mapping.id] : [];
}))].sort();

const ratingFor = (source: CanonicalNewsV5ProviderAuditSource) => resolveArticleSourceRatings({
  sourceId: source.id,
  source: source.name,
  provider: source.id,
});

/**
 * Audit the boundary between the configured feed registry and the reviewed
 * provider-metadata mappings.  Unmapped sources are reported, never promoted
 * automatically; ordinary article text remains the fallback evidence path.
 */
export function buildCanonicalNewsV5ProviderAudit(
  sources: readonly CanonicalNewsV5ProviderAuditSource[],
): CanonicalNewsV5ProviderAudit {
  const seen = new Set<string>();
  const results: CanonicalNewsV5ProviderAuditSourceResult[] = [];
  for (const source of sources) {
    const id = String(source.id || '').normalize('NFKC').trim();
    const name = String(source.name || '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
    if (!id || !name) throw new Error('Provider audit sources require non-empty id and name.');
    const normalizedId = id.toLocaleLowerCase('en-US');
    if (seen.has(normalizedId)) throw new Error(`Provider audit has duplicate source id: ${id}.`);
    seen.add(normalizedId);
    const reviewedMappingIds = mappingIdsFor(id);
    const ratings = ratingFor({ id, name, tags: source.tags });
    const googleAggregator = isGoogleAggregator({ ...source, id, name });
    const providerFamily = providerFamilyFor({ ...source, id, name }, googleAggregator);
    results.push({
      id,
      name,
      feedHostname: providerFamily.feedHostname,
      providerFamilyKey: providerFamily.key,
      providerFamilyBasis: providerFamily.basis,
      isGoogleAggregator: googleAggregator,
      reviewedMappingIds,
      structuredMetadataStatus: reviewedMappingIds.length ? 'reviewed-provider' : 'unmapped-provider',
      sourceRatingStatus: ratings.status,
      sourceRatingBasis: ratings.basis,
    });
  }
  results.sort((left, right) => left.id.localeCompare(right.id));
  const unmappedSourceIds = results.filter((source) => source.structuredMetadataStatus === 'unmapped-provider').map((source) => source.id);
  const googleAggregatorSourceIds = results.filter((source) => source.isGoogleAggregator).map((source) => source.id);
  const ratedSourceCount = results.filter((source) => source.sourceRatingStatus === 'rated').length;
  const familiesByKey = new Map<string, CanonicalNewsV5ProviderAuditFamily>();
  for (const source of results) {
    const family = familiesByKey.get(source.providerFamilyKey) || {
      key: source.providerFamilyKey,
      basis: source.providerFamilyBasis,
      feedHostname: source.feedHostname,
      sourceIds: [],
      sourceNames: [],
      sourceCount: 0,
      reviewedProviderSourceCount: 0,
      unmappedProviderSourceCount: 0,
      googleAggregatorSourceCount: 0,
      ratedSourceCount: 0,
    };
    family.sourceIds.push(source.id);
    family.sourceNames.push(source.name);
    family.sourceCount += 1;
    if (source.structuredMetadataStatus === 'reviewed-provider') family.reviewedProviderSourceCount += 1;
    else family.unmappedProviderSourceCount += 1;
    if (source.isGoogleAggregator) family.googleAggregatorSourceCount += 1;
    if (source.sourceRatingStatus === 'rated') family.ratedSourceCount += 1;
    familiesByKey.set(source.providerFamilyKey, family);
  }
  const providerFamilies = [...familiesByKey.values()]
    .map((family) => ({
      ...family,
      sourceIds: [...family.sourceIds].sort(),
      sourceNames: [...family.sourceNames].sort(),
    }))
    .sort((left, right) => left.key.localeCompare(right.key));
  const unmappedProviderFamilyCount = providerFamilies.filter((family) => family.unmappedProviderSourceCount > 0).length;
  const candidateContract = STRUCTURED_FIELDS.map((field) => ({
    field,
    defaultRelation: defaultArticleTopicRelation({ sourceField: field }),
    providerTrust: 'exact-reviewed-provider-and-compatible-vocabulary-when-supplied' as const,
    malformedBehavior: 'bounded-normalize-and-drop-invalid' as const,
  }));
  return {
    classifierVersion: ARTICLE_TOPIC_CLASSIFIER_VERSION,
    taxonomyVersion: ARTICLE_TOPIC_TAXONOMY_VERSION,
    providerMappingVersion: ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION,
    topicAuthority: 'src/features/global-feed/runtime/canonical-news/canonicalArticleTopics.ts',
    rssCandidateAuthority: 'src/features/global-feed/runtime/canonical-news/canonicalArticleTopicRssAdapter.ts',
    candidateConsumer: 'src/features/global-feed/server/ingestion/unifiedNewsService.ts',
    canonicalAdmissionConsumer: 'src/features/global-feed/server/canonical/canonicalNewsBridge.ts',
    sourceRatingAuthority: 'src/features/global-feed/runtime/sources-review/newsSourceCatalog.ts',
    registeredConceptCount: ARTICLE_TOPIC_REGISTRY.length,
    registeredSourceCount: results.length,
    reviewedProviderSourceCount: results.length - unmappedSourceIds.length,
    unmappedProviderSourceCount: unmappedSourceIds.length,
    googleAggregatorSourceCount: googleAggregatorSourceIds.length,
    ratedSourceCount,
    unratedSourceCount: results.length - ratedSourceCount,
    providerFamilyCount: providerFamilies.length,
    unmappedProviderFamilyCount,
    unmappedSourceIds,
    googleAggregatorSourceIds,
    sources: results,
    providerFamilies,
    producerLedger: [{
      id: 'rss-feed-runtime',
      runtimePath: 'src/features/global-feed/server/ingestion/unifiedNewsService.ts#normalizeRssItem',
      adapterPath: 'src/features/global-feed/runtime/canonical-news/canonicalArticleTopicRssAdapter.ts#extractRssArticleTopicCandidates',
      rawPayload: 'rss-parser-item',
      providerIdentity: 'registered-source-id',
      publisherIdentity: 'resolved-separately-from-item-source-label',
      aggregatorPolicy: 'google-source-id-remains-aggregator-until-publisher-resolution',
      authority: 'candidate-production-only-classifier-remains-canonical',
      fields: ['categories', 'category', 'dc:subject', 'keywords', 'keyword'],
      bounds: { candidates: 24, malformed: 'drop', delimitedValues: 'split-and-normalize' },
      fixtureIds: ['nyt-glocations-and-keywords', 'guardian-keyword-array', 'ap-dc-subject', 'iptc-term-node'],
    }],
    unavailableProducerBoundaries: [{
      kind: 'json-ld',
      status: 'no-production-parser',
      policy: 'normalized-fixtures-do-not-authorize-a-runtime-producer',
    }],
    candidateContract,
    sourceRatingContract: {
      scope: 'source',
      aggregatorPolicy: 'google-news-is-unrated-unless-the-article-publisher-is-resolved',
      unknownPolicy: 'preserve-unknown-and-do-not-invent-values',
    },
    revisionContract: {
      sourceTextDigest: 'articleTopicSourceTextDigest',
      fullInputDigest: 'articleTopicInputDigest',
      candidateTransportFieldsIncluded: true,
    },
    warnings: [
      `${unmappedSourceIds.length} configured source IDs have no reviewed provider mapping; their structured candidates remain untrusted until provider-specific evidence is reviewed.`,
      `${unmappedProviderFamilyCount} provider families require review; families are deterministic feed-host groups for triage only and do not grant metadata trust.`,
      'Source quality and political skew are source-level metadata and must not be inferred from article topic candidates.',
      'Provider mappings require exact provider identity plus a reviewed vocabulary when one is present; malformed candidates are bounded and discarded.',
    ],
  };
}

/**
 * Produce a bounded human-review queue without changing the complete audit
 * artifact or granting trust to a provider family. Families are ordered by
 * the number of unmapped configured sources, then deterministically by key.
 */
export function summarizeCanonicalNewsV5ProviderAudit(
  audit: CanonicalNewsV5ProviderAudit,
  familyLimit = 20,
): CanonicalNewsV5ProviderAuditSummary {
  if (!Number.isInteger(familyLimit) || familyLimit < 1 || familyLimit > 100) {
    throw new Error('Provider audit summary family limit must be an integer from 1 through 100.');
  }
  const unmappedFamilies = audit.providerFamilies
    .filter((family) => family.unmappedProviderSourceCount > 0)
    .sort((left, right) => (
      right.unmappedProviderSourceCount - left.unmappedProviderSourceCount
      || right.sourceCount - left.sourceCount
      || left.key.localeCompare(right.key)
    ));
  return {
    auditMode: 'static-provider-boundary-summary',
    classifierVersion: audit.classifierVersion,
    taxonomyVersion: audit.taxonomyVersion,
    providerMappingVersion: audit.providerMappingVersion,
    registeredConceptCount: audit.registeredConceptCount,
    registeredSourceCount: audit.registeredSourceCount,
    reviewedProviderSourceCount: audit.reviewedProviderSourceCount,
    unmappedProviderSourceCount: audit.unmappedProviderSourceCount,
    googleAggregatorSourceCount: audit.googleAggregatorSourceCount,
    ratedSourceCount: audit.ratedSourceCount,
    unratedSourceCount: audit.unratedSourceCount,
    providerFamilyCount: audit.providerFamilyCount,
    unmappedProviderFamilyCount: audit.unmappedProviderFamilyCount,
    prioritizedUnmappedFamilies: unmappedFamilies.slice(0, familyLimit).map((family) => ({
      key: family.key,
      basis: family.basis,
      feedHostname: family.feedHostname,
      sourceCount: family.sourceCount,
      reviewedProviderSourceCount: family.reviewedProviderSourceCount,
      unmappedProviderSourceCount: family.unmappedProviderSourceCount,
      googleAggregatorSourceCount: family.googleAggregatorSourceCount,
      ratedSourceCount: family.ratedSourceCount,
      sampleSourceIds: family.sourceIds.slice(0, 5),
      omittedSourceCount: Math.max(0, family.sourceIds.length - 5),
    })),
    omittedUnmappedFamilyCount: Math.max(0, unmappedFamilies.length - familyLimit),
    warnings: audit.warnings,
  };
}

export function auditCanonicalNewsV5Candidate(candidate: ArticleTopicCandidate) {
  const mapping = resolveArticleTopicProviderMapping(candidate);
  return {
    provider: candidate.provider || 'unknown-provider',
    sourceField: candidate.sourceField,
    mappingId: mapping?.id || null,
    trusted: Boolean(mapping) || candidate.sourceField === 'dateline',
    defaultRelation: defaultArticleTopicRelation(candidate),
  } as const;
}
