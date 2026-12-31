import {
  ARTICLE_TOPIC_REGISTRY,
  articleTopicDisplayAssignments,
  articleTopicEvidenceForAssignment,
  classifyArticleTopics,
  isGenericSuperHubTopic,
  resolveArticleTopic,
  type ArticleConceptFacet,
  type ArticleConceptMethod,
  type ArticleConceptRelation,
  type ArticleTopicCandidate,
  type ArticleTopicEvidenceField,
  type ArticleTopicInput,
  type ArticleTopicResult,
} from './canonicalArticleTopics';

export type CanonicalNewsV5GoldAssignment = {
  slug: string;
  facet: ArticleConceptFacet;
  relation: ArticleConceptRelation;
  /** Stable registry identity recorded so gold is comparable to runtime output. */
  conceptUri?: string;
  /** Coarse annotation bands, not classifier confidence or probabilities. */
  centralityBand?: CanonicalNewsV5EvidenceBand;
  relevanceBand?: CanonicalNewsV5EvidenceBand;
  centrality?: number;
  relevance?: number;
  evidenceMethods?: readonly ArticleConceptMethod[];
  evidenceFields?: readonly ArticleTopicEvidenceField[];
};

export type CanonicalNewsV5EvidenceBand = 'low' | 'medium' | 'high';

export type CanonicalNewsV5CorpusSplit = 'development' | 'validation' | 'regression' | 'held-out' | 'unassigned';

export type CanonicalNewsV5CorpusAnnotation = {
  status: 'single-reviewer' | 'double-reviewed' | 'adjudicated';
  reviewerCount: number;
  disagreement: 'not-assessed' | 'none' | 'present' | 'resolved';
  notes?: string;
};

export type CanonicalNewsV5ProvenanceKind =
  | 'fixture-derived'
  | 'screenshot-derived'
  | 'authored-synthetic'
  | 'sanitized-published';

export type CanonicalNewsV5RightsBasis =
  | 'repository-authored'
  | 'sanitized-no-republish'
  | 'public-domain'
  | 'licensed';

/**
 * Provenance for a checked-in qualification case.  This is intentionally
 * separate from the article's publisher/provider fields: a fixture can model
 * a publisher without reproducing that publisher's protected article body.
 */
export type CanonicalNewsV5CorpusProvenance = {
  kind: CanonicalNewsV5ProvenanceKind;
  reference: string;
  rightsBasis: CanonicalNewsV5RightsBasis;
  sensitive: boolean;
  notes?: string;
};

export type CanonicalNewsV5ReviewerDecision = {
  reviewerId: string;
  reviewContext: {
    method: 'human' | 'model-assisted' | 'repository-authored';
    independent: boolean;
    predictionExposure: 'none' | 'possible' | 'known';
  };
  assignments: readonly CanonicalNewsV5GoldAssignment[];
  display: readonly string[];
  validAbstention: boolean;
  notes?: string;
};

export type CanonicalNewsV5Adjudication = {
  adjudicatorId: string;
  decision: CanonicalNewsV5ReviewerDecision;
  rationale: string;
};

/**
 * Original reviewer decisions are immutable evidence.  `gold` is the
 * effective decision used by the evaluator; it must equal the first decision
 * for a single-reviewer case or the explicit adjudication for a reviewed one.
 */
export type CanonicalNewsV5AnnotationRecord = {
  protocolVersion: string;
  originalDecisions: readonly CanonicalNewsV5ReviewerDecision[];
  adjudication?: CanonicalNewsV5Adjudication;
};

export type CanonicalNewsV5ProviderCheck = {
  provider: string;
  sourceField: ArticleTopicCandidate['sourceField'];
  raw: string;
  expectedSlug: string;
};

export type CanonicalNewsV5CorpusCase = {
  id: string;
  storyGroupId?: string;
  sourceFamily: string;
  input: ArticleTopicInput;
  gold: {
    assignments: readonly CanonicalNewsV5GoldAssignment[];
    display: readonly string[];
    validAbstention?: boolean;
  };
  providerChecks?: readonly CanonicalNewsV5ProviderCheck[];
  split?: Exclude<CanonicalNewsV5CorpusSplit, 'unassigned'>;
  annotation?: CanonicalNewsV5CorpusAnnotation;
  provenance?: CanonicalNewsV5CorpusProvenance;
  annotationRecord?: CanonicalNewsV5AnnotationRecord;
};

export type CanonicalNewsV5MetricSummary = {
  cases: number;
  predictedAssignments: number;
  goldAssignments: number;
  exactAssignmentMatches: number;
  assignmentPrecision: number;
  assignmentRecall: number;
  assignmentF1: number;
  relationChecks: number;
  relationCorrect: number;
  relationAccuracy: number;
  predictedDisplayAssignments: number;
  goldDisplayAssignments: number;
  displayMatches: number;
  displayPrecisionAt3: number;
  displayRecallAt3: number;
  displayNdcgAt3: number;
  exactDisplayMatchRate: number;
  partialDisplayCoverage: number;
  zeroDisplayCoverageRate: number;
  displayEligibleCases: number;
  abstentionCases: number;
  correctAbstentions: number;
  falsePositiveAbstentions: number;
  correctAbstentionRate: number;
  falsePositiveOnAbstentionRate: number;
  directEvidenceCases: number;
  noDirectEvidenceRate: number;
  genericAssignments: number;
  genericDisplayAssignments: number;
  genericAssignmentRate: number;
  genericDisplayRate: number;
  genericDirectAssignments: number;
  unsupportedGenericAssignments: number;
  unsupportedGenericRate: number;
  predictedPlaceAssignments: number;
  unsupportedPlaceAssignments: number;
  unsupportedLocationRate: number;
  ancestorPlaceAssignments: number;
  ancestorLocationRedundancyRate: number;
  providerChecks: number;
  providerChecksPassed: number;
  providerMappingAccuracy: number;
  provenanceCompleteCases: number;
  provenanceCompletenessRate: number;
  invalidProvenanceAssignments: number;
};

export type CanonicalNewsV5CaseEvaluation = {
  id: string;
  sourceFamily: string;
  provenanceKind: CanonicalNewsV5ProvenanceKind | 'unrecorded';
  provider: string;
  language: string;
  result: ArticleTopicResult;
  goldAssignments: CanonicalNewsV5GoldAssignment[];
  goldDisplay: string[];
  predictedAssignments: CanonicalNewsV5GoldAssignment[];
  predictedDisplay: string[];
  assignmentMatches: string[];
  relationChecks: number;
  relationCorrect: number;
  relationMismatches: string[];
  displayMatches: string[];
  exactDisplayMatch: boolean;
  displayNdcgAt3: number;
  hasDirectEvidence: boolean;
  genericAssignments: number;
  genericDisplayAssignments: number;
  unsupportedPlaceAssignments: number;
  ancestorPlaceAssignments: number;
  genericDirectAssignments: number;
  unsupportedGenericAssignments: number;
  providerChecks: Array<CanonicalNewsV5ProviderCheck & { passed: boolean }>;
  split: CanonicalNewsV5CorpusSplit;
  annotation: CanonicalNewsV5CorpusAnnotation | null;
  validAbstention: boolean;
  evidenceMethods: ArticleConceptMethod[];
  primaryEvidenceMethod: ArticleConceptMethod | 'mixed' | 'none';
  provenanceComplete: boolean;
  invalidProvenanceAssignments: number;
  metrics: CanonicalNewsV5MetricSummary;
};

export type CanonicalNewsV5Evaluation = {
  evaluatorVersion: 5;
  corpusVersion: string;
  count: number;
  overall: CanonicalNewsV5MetricSummary;
  bySourceFamily: Record<string, CanonicalNewsV5MetricSummary>;
  byProvider: Record<string, CanonicalNewsV5MetricSummary>;
  byLanguage: Record<string, CanonicalNewsV5MetricSummary>;
  byFacet: Record<string, CanonicalNewsV5MetricSummary>;
  byRelation: Record<string, CanonicalNewsV5MetricSummary>;
  byProvenanceKind: Record<string, CanonicalNewsV5MetricSummary>;
  bySplit: Record<string, CanonicalNewsV5MetricSummary>;
  byEvidenceMethod: Record<string, CanonicalNewsV5MetricSummary>;
  cases: CanonicalNewsV5CaseEvaluation[];
};

export const CANONICAL_NEWS_V5_THRESHOLDS = {
  geographicPrecision: 0.95,
  subjectPrecision: 0.90,
  unsupportedGenericRate: 0,
  leakageRate: 0,
  provenanceCompleteness: 1,
  acceptedSliceMinimum: 0.80,
  acceptedSliceMinimumCases: 5,
  assignmentRecall: 0.85,
  displayRecallAt3: 0.85,
  correctAbstentionRate: 0.95,
  maximumZeroDisplayCoverageRate: 0.05,
} as const;

export type CanonicalNewsV5QualificationCheck = {
  name: string;
  actual: number | null;
  threshold: number;
  passed: boolean;
  eligible: boolean;
};

export type CanonicalNewsV5QualificationAssessment = {
  thresholdsFrozen: boolean;
  corpusSufficient: boolean;
  heldOutCases: number;
  targetCases: number;
  targetHeldOutCases: number;
  independentAnnotationComplete: boolean;
  compositionComplete: boolean;
  acceptedSliceMinimum: number | null;
  checks: CanonicalNewsV5QualificationCheck[];
  passed: boolean;
  blockingReasons: string[];
};

const ZERO_SUMMARY = (): CanonicalNewsV5MetricSummary => ({
  cases: 0,
  predictedAssignments: 0,
  goldAssignments: 0,
  exactAssignmentMatches: 0,
  assignmentPrecision: 0,
  assignmentRecall: 0,
  assignmentF1: 0,
  relationChecks: 0,
  relationCorrect: 0,
  relationAccuracy: 0,
  predictedDisplayAssignments: 0,
  goldDisplayAssignments: 0,
  displayMatches: 0,
  displayPrecisionAt3: 0,
  displayRecallAt3: 0,
  displayNdcgAt3: 0,
  exactDisplayMatchRate: 0,
  partialDisplayCoverage: 0,
  zeroDisplayCoverageRate: 0,
  displayEligibleCases: 0,
  abstentionCases: 0,
  correctAbstentions: 0,
  falsePositiveAbstentions: 0,
  correctAbstentionRate: 0,
  falsePositiveOnAbstentionRate: 0,
  directEvidenceCases: 0,
  noDirectEvidenceRate: 0,
  genericAssignments: 0,
  genericDisplayAssignments: 0,
  genericAssignmentRate: 0,
  genericDisplayRate: 0,
  genericDirectAssignments: 0,
  unsupportedGenericAssignments: 0,
  unsupportedGenericRate: 0,
  predictedPlaceAssignments: 0,
  unsupportedPlaceAssignments: 0,
  unsupportedLocationRate: 0,
  ancestorPlaceAssignments: 0,
  ancestorLocationRedundancyRate: 0,
  providerChecks: 0,
  providerChecksPassed: 0,
  providerMappingAccuracy: 0,
  provenanceCompleteCases: 0,
  provenanceCompletenessRate: 0,
  invalidProvenanceAssignments: 0,
});

const ratio = (numerator: number, denominator: number) => denominator > 0 ? numerator / denominator : 0;

const f1 = (precision: number, recall: number) => precision + recall > 0
  ? (2 * precision * recall) / (precision + recall)
  : 0;

const assignmentKey = (assignment: CanonicalNewsV5GoldAssignment) => `${assignment.slug}|${assignment.facet}|${assignment.relation}`;
const conceptKey = (assignment: CanonicalNewsV5GoldAssignment) => `${assignment.slug}|${assignment.facet}`;

const ndcgAt3 = (predicted: readonly string[], gold: readonly string[]) => {
  if (gold.length === 0) return predicted.length === 0 ? 1 : 0;
  const goldSet = new Set(gold);
  const dcg = predicted.slice(0, 3).reduce((sum, slug, index) => (
    sum + (goldSet.has(slug) ? 1 / Math.log2(index + 2) : 0)
  ), 0);
  const ideal = Math.min(3, gold.length);
  const idcg = Array.from({ length: ideal }, (_, index) => 1 / Math.log2(index + 2))
    .reduce((sum, value) => sum + value, 0);
  return ratio(dcg, idcg);
};

const assignmentHasDirectEvidence = (result: ArticleTopicResult, assignment: CanonicalNewsV5GoldAssignment) => (
  result.assignments
    .filter((item) => conceptKey(item) === conceptKey(assignment))
    .some((item) => articleTopicEvidenceForAssignment(result, item).some((evidence) => (
      evidence.field === 'title' || evidence.field === 'snippet' || evidence.field === 'body' || evidence.field === 'dateline'
    )))
);

const ancestorIdsFor = (slug: string) => {
  const entry = resolveArticleTopic(slug);
  const ancestors = new Set<string>();
  const pending = [...(entry?.parentIds || [])];
  while (pending.length) {
    const id = pending.shift()!;
    if (ancestors.has(id)) continue;
    ancestors.add(id);
    const parent = ARTICLE_TOPIC_REGISTRY.find((candidate) => candidate.id === id);
    if (parent) pending.push(...parent.parentIds);
  }
  return ancestors;
};

const placeErrorCounts = (
  predictedAssignments: readonly CanonicalNewsV5GoldAssignment[],
  goldAssignments: readonly CanonicalNewsV5GoldAssignment[],
) => {
  const goldPlaceKeys = new Set(goldAssignments.filter((assignment) => assignment.facet === 'place').map(conceptKey));
  const goldPlaceAncestorIds = new Set(goldAssignments
    .filter((assignment) => assignment.facet === 'place')
    .flatMap((assignment) => [...ancestorIdsFor(assignment.slug)]));
  const extraPlaces = predictedAssignments.filter((assignment) => assignment.facet === 'place' && !goldPlaceKeys.has(conceptKey(assignment)));
  const ancestor = extraPlaces.filter((assignment) => {
    const entry = resolveArticleTopic(assignment.slug);
    return Boolean(entry && goldPlaceAncestorIds.has(entry.id));
  }).length;
  return { unsupported: extraPlaces.length - ancestor, ancestor };
};

const unsupportedGenericCount = (
  predictedAssignments: readonly CanonicalNewsV5GoldAssignment[],
  goldAssignments: readonly CanonicalNewsV5GoldAssignment[],
) => {
  const goldKeys = new Set(goldAssignments.map(conceptKey));
  const goldPlaceAncestorIds = new Set(goldAssignments
    .filter((assignment) => assignment.facet === 'place')
    .flatMap((assignment) => [...ancestorIdsFor(assignment.slug)]));
  return predictedAssignments.filter((assignment) => {
    if (!isGenericSuperHubTopic(assignment.slug) || goldKeys.has(conceptKey(assignment))) return false;
    const entry = assignment.facet === 'place' ? resolveArticleTopic(assignment.slug) : undefined;
    return !entry || !goldPlaceAncestorIds.has(entry.id);
  }).length;
};

const directEvidenceFor = (result: ArticleTopicResult, assignments: readonly CanonicalNewsV5GoldAssignment[]) => {
  const assignmentKeys = new Set(assignments.map(conceptKey));
  return result.assignments
    .filter((assignment) => assignmentKeys.has(conceptKey(assignment)))
    .some((assignment) => articleTopicEvidenceForAssignment(result, assignment).some((evidence) => (
      evidence.field === 'title' || evidence.field === 'snippet' || evidence.field === 'body' || evidence.field === 'dateline'
    )));
};

const normalizedCorpusText = (value: string | undefined) => (value || '')
  .normalize('NFKC')
  .replace(/\s+/g, ' ')
  .trim()
  .toLocaleLowerCase('en-US');

const validEvidenceBand = (value: unknown): value is CanonicalNewsV5EvidenceBand => (
  value === 'low' || value === 'medium' || value === 'high'
);

const corpusInputIdentity = (input: ArticleTopicInput) => JSON.stringify({
  title: normalizedCorpusText(input.title),
  snippet: normalizedCorpusText(input.snippet),
  body: normalizedCorpusText(input.body),
  dateline: normalizedCorpusText(input.dateline),
  language: normalizedCorpusText(input.language),
  provider: normalizedCorpusText(input.provider),
  candidates: [...(input.candidates || [])]
    .map((candidate) => ({
      raw: normalizedCorpusText(candidate.raw),
      normalized: normalizedCorpusText(candidate.normalized),
      provider: normalizedCorpusText(candidate.provider),
      sourceField: candidate.sourceField,
      vocabularyUri: normalizedCorpusText(candidate.vocabularyUri),
      vocabularyCode: normalizedCorpusText(candidate.vocabularyCode),
      language: normalizedCorpusText(candidate.language),
      order: candidate.order,
      facetHint: candidate.facetHint,
      relationHint: candidate.relationHint,
      relevance: candidate.relevance,
      confidence: candidate.confidence,
    }))
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
});

const validateCorpus = (corpus: readonly CanonicalNewsV5CorpusCase[]) => {
  const ids = new Set<string>();
  const inputIds = new Map<string, string>();
  for (const item of corpus) {
    if (!item.id || ids.has(item.id)) throw new Error(`Canonical News V5 corpus has duplicate/empty case id: ${item.id}`);
    ids.add(item.id);
    const inputId = corpusInputIdentity(item.input);
    const duplicateInputId = inputIds.get(inputId);
    if (duplicateInputId) {
      throw new Error(`Canonical News V5 corpus cases ${duplicateInputId} and ${item.id} duplicate normalized article input.`);
    }
    inputIds.set(inputId, item.id);
    if (!item.sourceFamily.trim()) throw new Error(`Canonical News V5 corpus case ${item.id} has no source family.`);
    if (item.split && !['development', 'validation', 'regression', 'held-out'].includes(item.split)) {
      throw new Error(`Canonical News V5 corpus case ${item.id} has an invalid split.`);
    }
    if (item.annotation) {
      if (!Number.isInteger(item.annotation.reviewerCount) || item.annotation.reviewerCount < 1) {
        throw new Error(`Canonical News V5 corpus case ${item.id} has an invalid reviewer count.`);
      }
      if (item.annotation.status === 'single-reviewer' && item.annotation.reviewerCount !== 1) {
        throw new Error(`Canonical News V5 corpus case ${item.id} has a single-reviewer annotation with multiple reviewers.`);
      }
    }
    const hasInputEvidence = [item.input.title, item.input.snippet, item.input.body, item.input.dateline]
      .some((value) => typeof value === 'string' && value.trim().length > 0)
      || (item.input.candidates?.length || 0) > 0;
    if (!hasInputEvidence) throw new Error(`Canonical News V5 corpus case ${item.id} has no article evidence.`);
    if (item.gold.display.length > 3) throw new Error(`Canonical News V5 corpus case ${item.id} has more than three gold display concepts.`);
    if (new Set(item.gold.display).size !== item.gold.display.length) throw new Error(`Canonical News V5 corpus case ${item.id} has duplicate gold display concepts.`);
    if (new Set(item.gold.assignments.map(assignmentKey)).size !== item.gold.assignments.length) {
      throw new Error(`Canonical News V5 corpus case ${item.id} has duplicate gold assignments.`);
    }
    for (const assignment of item.gold.assignments) {
      const registryEntry = resolveArticleTopic(assignment.slug);
      if (!registryEntry || registryEntry.facet !== assignment.facet) {
        throw new Error(`Canonical News V5 corpus case ${item.id} has an invalid gold assignment: ${assignment.slug}/${assignment.facet}.`);
      }
      if (assignment.conceptUri && assignment.conceptUri !== registryEntry.conceptUri) {
        throw new Error(`Canonical News V5 corpus case ${item.id} has a gold URI mismatch for ${assignment.slug}.`);
      }
      if ((assignment.centralityBand !== undefined && !validEvidenceBand(assignment.centralityBand))
        || (assignment.relevanceBand !== undefined && !validEvidenceBand(assignment.relevanceBand))) {
        throw new Error(`Canonical News V5 corpus case ${item.id} has an invalid annotation band for ${assignment.slug}.`);
      }
      if (assignment.relevance !== undefined && (!Number.isFinite(assignment.relevance) || assignment.relevance < 0 || assignment.relevance > 1)) {
        throw new Error(`Canonical News V5 corpus case ${item.id} has an invalid gold relevance for ${assignment.slug}.`);
      }
      if (assignment.centrality !== undefined && (!Number.isFinite(assignment.centrality) || assignment.centrality < 0 || assignment.centrality > 1)) {
        throw new Error(`Canonical News V5 corpus case ${item.id} has an invalid gold centrality for ${assignment.slug}.`);
      }
    }
    const goldSlugs = new Set(item.gold.assignments.map((assignment) => assignment.slug));
    if (item.gold.display.some((slug) => !goldSlugs.has(slug))) {
      throw new Error(`Canonical News V5 corpus case ${item.id} displays a concept missing from gold assignments.`);
    }
  }
};

const EVIDENCE_METHOD_PRIORITY: ArticleConceptMethod[] = [
  'manual-review',
  'publisher-controlled',
  'model-assisted',
  'deterministic-rule',
  'deterministic-text',
];

const evidenceMethodSummary = (result: ArticleTopicResult): {
  methods: ArticleConceptMethod[];
  primary: ArticleConceptMethod | 'mixed' | 'none';
} => {
  const methods = [...new Set(result.assignments.map((assignment) => assignment.method))]
    .sort((left, right) => EVIDENCE_METHOD_PRIORITY.indexOf(left) - EVIDENCE_METHOD_PRIORITY.indexOf(right));
  return {
    methods,
    primary: methods.length === 0 ? 'none' : methods.length === 1 ? methods[0]! : 'mixed',
  };
};

const provenanceCompleteness = (result: ArticleTopicResult) => {
  const evidenceIds = new Set(result.evidence.map((evidence) => evidence.id));
  const invalidAssignments = result.assignments.filter((assignment) => (
    assignment.evidenceIds.length === 0
    || assignment.evidenceIds.some((evidenceId) => !evidenceIds.has(evidenceId))
  )).length;
  return {
    complete: invalidAssignments === 0,
    invalidAssignments,
  };
};

const evaluateCase = (item: CanonicalNewsV5CorpusCase): CanonicalNewsV5CaseEvaluation => {
  const result = classifyArticleTopics(item.input);
  const predictedAssignments: CanonicalNewsV5GoldAssignment[] = result.assignments.map((assignment) => ({
    slug: assignment.slug,
    facet: assignment.facet,
    relation: assignment.relation,
  }));
  const goldAssignments = [...item.gold.assignments];
  const goldRelationsByConcept = new Map<string, Set<ArticleConceptRelation>>();
  for (const assignment of goldAssignments) {
    const key = conceptKey(assignment);
    goldRelationsByConcept.set(key, new Set([...(goldRelationsByConcept.get(key) || []), assignment.relation]));
  }
  const predictedByConcept = new Map(predictedAssignments.map((assignment) => [conceptKey(assignment), assignment]));
  const goldKeys = new Set(goldAssignments.map(assignmentKey));
  const assignmentMatches = predictedAssignments
    .filter((assignment) => goldKeys.has(assignmentKey(assignment)))
    .map(assignmentKey);
  const relationChecks = predictedAssignments.filter((assignment) => goldRelationsByConcept.has(conceptKey(assignment))).length;
  const relationCorrect = predictedAssignments.filter((assignment) => goldKeys.has(assignmentKey(assignment))).length;
  const relationMismatches = predictedAssignments
    .filter((assignment) => {
      const gold = goldRelationsByConcept.get(conceptKey(assignment));
      return Boolean(gold && !gold.has(assignment.relation));
    })
    .map((assignment) => `${assignment.slug}:${assignment.relation}->${[...(goldRelationsByConcept.get(conceptKey(assignment)) || [])].sort().join(',')}`);
  const predictedDisplay = articleTopicDisplayAssignments(result).map((assignment) => assignment.slug);
  const goldDisplay = [...item.gold.display];
  const goldDisplaySet = new Set(goldDisplay);
  const displayMatches = predictedDisplay.filter((slug) => goldDisplaySet.has(slug));
  const genericAssignments = predictedAssignments.filter((assignment) => isGenericSuperHubTopic(assignment.slug)).length;
  const genericDisplayAssignments = predictedDisplay.filter((slug) => isGenericSuperHubTopic(slug)).length;
  const genericDirectAssignments = predictedAssignments.filter((assignment) => (
    isGenericSuperHubTopic(assignment.slug) && assignmentHasDirectEvidence(result, assignment)
  )).length;
  const unsupportedGenericAssignments = unsupportedGenericCount(predictedAssignments, goldAssignments);
  const placeErrors = placeErrorCounts(predictedAssignments, goldAssignments);
  const ancestorPlaceAssignments = placeErrors.ancestor;
  const unsupportedPlaceAssignments = placeErrors.unsupported;
  const providerChecks = (item.providerChecks || []).map((check) => {
    const matchedAssignment = result.assignments.find((assignment) => assignment.slug === check.expectedSlug);
    const evidence = matchedAssignment ? articleTopicEvidenceForAssignment(result, matchedAssignment) : [];
    return {
      ...check,
      passed: Boolean(predictedByConcept.get(`${check.expectedSlug}|place`)
        || predictedByConcept.get(`${check.expectedSlug}|subject`)
        || predictedByConcept.get(`${check.expectedSlug}|person`)
        || predictedByConcept.get(`${check.expectedSlug}|organization`)
        || predictedByConcept.get(`${check.expectedSlug}|company`)
        || predictedByConcept.get(`${check.expectedSlug}|event`))
        && evidence.some((itemEvidence) => (
          itemEvidence.provider === check.provider
          && itemEvidence.field === check.sourceField
          && itemEvidence.text.normalize('NFKC').toLocaleLowerCase('en-US') === check.raw.normalize('NFKC').toLocaleLowerCase('en-US')
        )),
    };
  });
  const evidenceMethod = evidenceMethodSummary(result);
  const provenance = provenanceCompleteness(result);
  const validAbstention = item.gold.validAbstention ?? goldAssignments.length === 0;
  const exactDisplayMatch = predictedDisplay.length === goldDisplay.length
    && predictedDisplay.every((slug, index) => slug === goldDisplay[index]);
  const record: Omit<CanonicalNewsV5CaseEvaluation, 'metrics'> = {
    id: item.id,
    sourceFamily: item.sourceFamily,
    provenanceKind: item.provenance?.kind || 'unrecorded',
    provider: item.input.provider || 'article-text',
    language: item.input.language || 'und',
    result,
    goldAssignments,
    goldDisplay,
    predictedAssignments,
    predictedDisplay,
    assignmentMatches,
    relationChecks,
    relationCorrect,
    relationMismatches,
    displayMatches,
    exactDisplayMatch,
    displayNdcgAt3: ndcgAt3(predictedDisplay, goldDisplay),
    hasDirectEvidence: directEvidenceFor(result, predictedAssignments),
    genericAssignments,
    genericDisplayAssignments,
    genericDirectAssignments,
    unsupportedGenericAssignments,
    unsupportedPlaceAssignments,
    ancestorPlaceAssignments,
    providerChecks,
    split: item.split || 'unassigned',
    annotation: item.annotation || null,
    validAbstention,
    evidenceMethods: evidenceMethod.methods,
    primaryEvidenceMethod: evidenceMethod.primary,
    provenanceComplete: provenance.complete,
    invalidProvenanceAssignments: provenance.invalidAssignments,
  };
  return { ...record, metrics: summarize([record]) };
};

const summarize = (evaluations: readonly Omit<CanonicalNewsV5CaseEvaluation, 'metrics'>[]) => {
  const summary = ZERO_SUMMARY();
  let exactDisplayMatches = 0;
  let partialCoverage = 0;
  let zeroCoverage = 0;
  let ndcg = 0;
  for (const evaluation of evaluations) {
    summary.cases += 1;
    summary.predictedAssignments += evaluation.predictedAssignments.length;
    summary.goldAssignments += evaluation.goldAssignments.length;
    summary.exactAssignmentMatches += evaluation.assignmentMatches.length;
    summary.relationChecks += evaluation.relationChecks;
    summary.relationCorrect += evaluation.relationCorrect;
    summary.predictedDisplayAssignments += evaluation.predictedDisplay.length;
    summary.goldDisplayAssignments += evaluation.goldDisplay.length;
    summary.displayMatches += evaluation.displayMatches.length;
    if (!evaluation.validAbstention && evaluation.goldDisplay.length > 0) {
      summary.displayEligibleCases += 1;
      exactDisplayMatches += evaluation.exactDisplayMatch ? 1 : 0;
      zeroCoverage += evaluation.displayMatches.length === 0 ? 1 : 0;
      partialCoverage += evaluation.displayMatches.length / evaluation.goldDisplay.length;
      ndcg += evaluation.displayNdcgAt3;
    } else if (evaluation.validAbstention) {
      summary.abstentionCases += 1;
      if (evaluation.predictedDisplay.length === 0) summary.correctAbstentions += 1;
      else summary.falsePositiveAbstentions += 1;
    }
    summary.directEvidenceCases += evaluation.hasDirectEvidence ? 1 : 0;
    summary.genericAssignments += evaluation.genericAssignments;
    summary.genericDisplayAssignments += evaluation.genericDisplayAssignments;
    summary.genericDirectAssignments += evaluation.genericDirectAssignments;
    summary.unsupportedGenericAssignments += evaluation.unsupportedGenericAssignments;
    summary.predictedPlaceAssignments += evaluation.predictedAssignments.filter((assignment) => assignment.facet === 'place').length;
    summary.unsupportedPlaceAssignments += evaluation.unsupportedPlaceAssignments;
    summary.ancestorPlaceAssignments += evaluation.ancestorPlaceAssignments;
    summary.providerChecks += evaluation.providerChecks.length;
    summary.providerChecksPassed += evaluation.providerChecks.filter((check) => check.passed).length;
    summary.provenanceCompleteCases += evaluation.provenanceComplete ? 1 : 0;
    summary.invalidProvenanceAssignments += evaluation.invalidProvenanceAssignments;
  }
  summary.assignmentPrecision = ratio(summary.exactAssignmentMatches, summary.predictedAssignments);
  summary.assignmentRecall = ratio(summary.exactAssignmentMatches, summary.goldAssignments);
  summary.assignmentF1 = f1(summary.assignmentPrecision, summary.assignmentRecall);
  summary.relationAccuracy = ratio(summary.relationCorrect, summary.relationChecks);
  summary.displayPrecisionAt3 = ratio(summary.displayMatches, summary.predictedDisplayAssignments);
  summary.displayRecallAt3 = ratio(summary.displayMatches, summary.goldDisplayAssignments);
  summary.displayNdcgAt3 = ratio(ndcg, summary.displayEligibleCases);
  summary.exactDisplayMatchRate = ratio(exactDisplayMatches, summary.displayEligibleCases);
  summary.partialDisplayCoverage = ratio(partialCoverage, summary.displayEligibleCases);
  summary.zeroDisplayCoverageRate = ratio(zeroCoverage, summary.displayEligibleCases);
  summary.correctAbstentionRate = ratio(summary.correctAbstentions, summary.abstentionCases);
  summary.falsePositiveOnAbstentionRate = ratio(summary.falsePositiveAbstentions, summary.abstentionCases);
  summary.noDirectEvidenceRate = ratio(summary.cases - summary.directEvidenceCases, summary.cases);
  summary.genericAssignmentRate = ratio(summary.genericAssignments, summary.predictedAssignments);
  summary.genericDisplayRate = ratio(summary.genericDisplayAssignments, summary.predictedDisplayAssignments);
  summary.unsupportedGenericRate = ratio(summary.unsupportedGenericAssignments, summary.genericAssignments);
  summary.unsupportedLocationRate = ratio(summary.unsupportedPlaceAssignments, summary.predictedPlaceAssignments);
  summary.ancestorLocationRedundancyRate = ratio(summary.ancestorPlaceAssignments, summary.predictedPlaceAssignments);
  summary.providerMappingAccuracy = ratio(summary.providerChecksPassed, summary.providerChecks);
  summary.provenanceCompletenessRate = ratio(summary.provenanceCompleteCases, summary.cases);
  return summary;
};

const groupBy = (
  evaluations: readonly CanonicalNewsV5CaseEvaluation[],
  selector: (evaluation: CanonicalNewsV5CaseEvaluation) => string,
) => Object.fromEntries([...evaluations.reduce((groups, evaluation) => {
  const key = selector(evaluation);
  const group = groups.get(key) || [];
  group.push(evaluation);
  groups.set(key, group);
  return groups;
}, new Map<string, CanonicalNewsV5CaseEvaluation[]>()).entries()]
  .sort(([left], [right]) => left.localeCompare(right))
  .map(([key, group]) => [key, summarize(group)]));

const assignmentSlice = (
  evaluation: CanonicalNewsV5CaseEvaluation,
  predicate: (assignment: CanonicalNewsV5GoldAssignment) => boolean,
): Omit<CanonicalNewsV5CaseEvaluation, 'metrics'> => {
  const predictedAssignments = evaluation.predictedAssignments.filter(predicate);
  const goldAssignments = evaluation.goldAssignments.filter(predicate);
  const predictedConcepts = new Set(predictedAssignments.map((assignment) => assignment.slug));
  const goldConcepts = new Set(goldAssignments.map((assignment) => assignment.slug));
  const predictedDisplay = evaluation.predictedDisplay.filter((slug) => predictedConcepts.has(slug));
  const goldDisplay = evaluation.goldDisplay.filter((slug) => goldConcepts.has(slug));
  const goldKeys = new Set(goldAssignments.map(assignmentKey));
  const goldRelationsByConcept = new Map<string, Set<ArticleConceptRelation>>();
  for (const assignment of goldAssignments) {
    const key = conceptKey(assignment);
    goldRelationsByConcept.set(key, new Set([...(goldRelationsByConcept.get(key) || []), assignment.relation]));
  }
  const assignmentMatches = predictedAssignments.filter((assignment) => goldKeys.has(assignmentKey(assignment))).map(assignmentKey);
  const relationChecks = predictedAssignments.filter((assignment) => goldRelationsByConcept.has(conceptKey(assignment))).length;
  const relationCorrect = predictedAssignments.filter((assignment) => goldKeys.has(assignmentKey(assignment))).length;
  const relationMismatches = predictedAssignments
    .filter((assignment) => goldRelationsByConcept.has(conceptKey(assignment)) && !goldRelationsByConcept.get(conceptKey(assignment))?.has(assignment.relation))
    .map((assignment) => `${assignment.slug}:${assignment.relation}->${[...(goldRelationsByConcept.get(conceptKey(assignment)) || [])].sort().join(',')}`);
  const displayGoldSet = new Set(goldDisplay);
  const displayMatches = predictedDisplay.filter((slug) => displayGoldSet.has(slug));
  const providerChecks = evaluation.providerChecks.filter((check) => predictedConcepts.has(check.expectedSlug));
  const placeErrors = placeErrorCounts(predictedAssignments, goldAssignments);
  const genericDirectAssignments = predictedAssignments.filter((assignment) => (
    isGenericSuperHubTopic(assignment.slug) && assignmentHasDirectEvidence(evaluation.result, assignment)
  )).length;
  const genericAssignments = predictedAssignments.filter((assignment) => isGenericSuperHubTopic(assignment.slug)).length;
  const record: Omit<CanonicalNewsV5CaseEvaluation, 'metrics'> = {
    ...evaluation,
    goldAssignments,
    goldDisplay,
    predictedAssignments,
    predictedDisplay,
    assignmentMatches,
    relationChecks,
    relationCorrect,
    relationMismatches,
    displayMatches,
    exactDisplayMatch: predictedDisplay.length === goldDisplay.length && predictedDisplay.every((slug, index) => slug === goldDisplay[index]),
    displayNdcgAt3: ndcgAt3(predictedDisplay, goldDisplay),
    hasDirectEvidence: directEvidenceFor(evaluation.result, predictedAssignments),
    genericAssignments,
    genericDisplayAssignments: predictedDisplay.filter((slug) => isGenericSuperHubTopic(slug)).length,
    genericDirectAssignments,
    unsupportedGenericAssignments: unsupportedGenericCount(predictedAssignments, goldAssignments),
    unsupportedPlaceAssignments: placeErrors.unsupported,
    ancestorPlaceAssignments: placeErrors.ancestor,
    providerChecks,
  };
  return record;
};

const facetSlice = (evaluation: CanonicalNewsV5CaseEvaluation, facet: ArticleConceptFacet) => (
  assignmentSlice(evaluation, (assignment) => assignment.facet === facet)
);

const relationSlice = (evaluation: CanonicalNewsV5CaseEvaluation, relation: ArticleConceptRelation) => (
  assignmentSlice(evaluation, (assignment) => assignment.relation === relation)
);

export function evaluateCanonicalNewsV5Corpus(
  corpusVersion: string,
  corpus: readonly CanonicalNewsV5CorpusCase[],
): CanonicalNewsV5Evaluation {
  validateCorpus(corpus);
  const evaluations = corpus.map(evaluateCase);
  const facets = new Set<ArticleConceptFacet>([
    ...corpus.flatMap((item) => item.gold.assignments.map((assignment) => assignment.facet)),
    ...evaluations.flatMap((item) => item.predictedAssignments.map((assignment) => assignment.facet)),
  ]);
  const byFacet = Object.fromEntries([...facets].sort().map((facet) => [
    facet,
    summarize(evaluations
      .filter((evaluation) => evaluation.goldAssignments.some((assignment) => assignment.facet === facet)
        || evaluation.predictedAssignments.some((assignment) => assignment.facet === facet))
      .map((evaluation) => facetSlice(evaluation, facet))),
  ]));
  const relations = new Set<ArticleConceptRelation>([
    ...corpus.flatMap((item) => item.gold.assignments.map((assignment) => assignment.relation)),
    ...evaluations.flatMap((item) => item.predictedAssignments.map((assignment) => assignment.relation)),
  ]);
  const byRelation = Object.fromEntries([...relations].sort().map((relation) => [
    relation,
    summarize(evaluations
      .filter((evaluation) => evaluation.goldAssignments.some((assignment) => assignment.relation === relation)
        || evaluation.predictedAssignments.some((assignment) => assignment.relation === relation))
      .map((evaluation) => relationSlice(evaluation, relation))),
  ]));
  return {
    evaluatorVersion: 5,
    corpusVersion,
    count: corpus.length,
    overall: summarize(evaluations),
    bySourceFamily: groupBy(evaluations, (evaluation) => evaluation.sourceFamily),
    byProvider: groupBy(evaluations, (evaluation) => evaluation.provider),
    byLanguage: groupBy(evaluations, (evaluation) => evaluation.language),
    byFacet,
    byRelation,
    byProvenanceKind: groupBy(evaluations, (evaluation) => evaluation.provenanceKind),
    bySplit: groupBy(evaluations, (evaluation) => evaluation.split),
    byEvidenceMethod: groupBy(evaluations, (evaluation) => evaluation.primaryEvidenceMethod),
    cases: evaluations,
  };
}

const metricCheck = (
  name: string,
  actual: number | null,
  threshold: number,
  predicate: (value: number) => boolean,
  eligible = actual !== null,
): CanonicalNewsV5QualificationCheck => ({
  name,
  actual,
  threshold,
  passed: eligible && actual !== null ? predicate(actual) : false,
  eligible,
});

export function assessCanonicalNewsV5Qualification(
  evaluation: CanonicalNewsV5Evaluation,
  options: {
    thresholdsFrozen?: boolean;
    minimumCases?: number;
    minimumHeldOutCases?: number;
    targetCases?: number;
    targetHeldOutCases?: number;
    independentAnnotationComplete?: boolean;
    compositionComplete?: boolean;
  } = {},
): CanonicalNewsV5QualificationAssessment {
  const thresholdsFrozen = options.thresholdsFrozen === true;
  const minimumCases = Math.max(1, Math.floor(options.minimumCases || 100));
  const minimumHeldOutCases = Math.max(1, Math.floor(options.minimumHeldOutCases || 50));
  const targetCases = Math.max(minimumCases, Math.floor(options.targetCases || minimumCases));
  const targetHeldOutCases = Math.max(minimumHeldOutCases, Math.floor(options.targetHeldOutCases || minimumHeldOutCases));
  const independentAnnotationComplete = options.independentAnnotationComplete === true;
  const compositionComplete = options.compositionComplete === true;
  const heldOutCases = evaluation.bySplit['held-out']?.cases || 0;
  const corpusSufficient = evaluation.count >= targetCases && heldOutCases >= targetHeldOutCases;
  const geographicPrecision = evaluation.overall.predictedPlaceAssignments > 0
    ? 1 - evaluation.overall.unsupportedLocationRate
    : null;
  const subjectPrecision = evaluation.byFacet.subject?.predictedAssignments
    ? evaluation.byFacet.subject.assignmentPrecision
    : null;
  const leakageCases = evaluation.cases.filter((item) => /leakage/i.test(item.sourceFamily));
  const leakageRate = leakageCases.length
    ? leakageCases.reduce((count, item) => count + item.predictedAssignments.length, 0) / leakageCases.length
    : null;
  const slices = [
    ...Object.values(evaluation.bySourceFamily),
    ...Object.values(evaluation.byProvider),
    ...Object.values(evaluation.byLanguage),
    ...Object.values(evaluation.byFacet),
    ...Object.values(evaluation.byRelation),
    ...Object.values(evaluation.byProvenanceKind),
  ].filter((slice) => slice.cases >= CANONICAL_NEWS_V5_THRESHOLDS.acceptedSliceMinimumCases
    && slice.predictedAssignments + slice.goldAssignments > 0);
  const acceptedSliceMinimum = slices.length
    ? Math.min(...slices.map((slice) => Math.min(
      slice.assignmentPrecision,
      slice.assignmentRecall,
      slice.relationChecks > 0 ? slice.relationAccuracy : 1,
      slice.goldDisplayAssignments > 0 ? slice.displayRecallAt3 : 1,
    )))
    : null;
  const checks = [
    metricCheck('geographic precision', geographicPrecision, CANONICAL_NEWS_V5_THRESHOLDS.geographicPrecision, (value) => value >= CANONICAL_NEWS_V5_THRESHOLDS.geographicPrecision),
    metricCheck('subject assignment precision', subjectPrecision, CANONICAL_NEWS_V5_THRESHOLDS.subjectPrecision, (value) => value >= CANONICAL_NEWS_V5_THRESHOLDS.subjectPrecision),
    metricCheck('unsupported generic/filler rate', evaluation.overall.unsupportedGenericRate, CANONICAL_NEWS_V5_THRESHOLDS.unsupportedGenericRate, (value) => value <= CANONICAL_NEWS_V5_THRESHOLDS.unsupportedGenericRate),
    metricCheck('leakage rate', leakageRate, CANONICAL_NEWS_V5_THRESHOLDS.leakageRate, (value) => value <= CANONICAL_NEWS_V5_THRESHOLDS.leakageRate),
    metricCheck('provenance completeness', evaluation.overall.provenanceCompletenessRate, CANONICAL_NEWS_V5_THRESHOLDS.provenanceCompleteness, (value) => value >= CANONICAL_NEWS_V5_THRESHOLDS.provenanceCompleteness),
    metricCheck('accepted slice minimum', acceptedSliceMinimum, CANONICAL_NEWS_V5_THRESHOLDS.acceptedSliceMinimum, (value) => value >= CANONICAL_NEWS_V5_THRESHOLDS.acceptedSliceMinimum),
    metricCheck('assignment recall', evaluation.overall.goldAssignments > 0 ? evaluation.overall.assignmentRecall : null, CANONICAL_NEWS_V5_THRESHOLDS.assignmentRecall, (value) => value >= CANONICAL_NEWS_V5_THRESHOLDS.assignmentRecall),
    metricCheck('display recall at 3', evaluation.overall.goldDisplayAssignments > 0 ? evaluation.overall.displayRecallAt3 : null, CANONICAL_NEWS_V5_THRESHOLDS.displayRecallAt3, (value) => value >= CANONICAL_NEWS_V5_THRESHOLDS.displayRecallAt3),
    metricCheck('correct abstention rate', evaluation.overall.abstentionCases > 0 ? evaluation.overall.correctAbstentionRate : null, CANONICAL_NEWS_V5_THRESHOLDS.correctAbstentionRate, (value) => value >= CANONICAL_NEWS_V5_THRESHOLDS.correctAbstentionRate),
    metricCheck('zero display coverage rate', evaluation.overall.displayEligibleCases > 0 ? evaluation.overall.zeroDisplayCoverageRate : null, CANONICAL_NEWS_V5_THRESHOLDS.maximumZeroDisplayCoverageRate, (value) => value <= CANONICAL_NEWS_V5_THRESHOLDS.maximumZeroDisplayCoverageRate),
  ];
  const blockingReasons = checks.filter((check) => !check.eligible || !check.passed).map((check) => (
    check.eligible ? `${check.name} is below its declared threshold.` : `${check.name} has no eligible cases.`
  ));
  if (!thresholdsFrozen) blockingReasons.push('Release thresholds are not marked frozen in the corpus protocol.');
  if (!corpusSufficient) blockingReasons.push(`Corpus target is not met: ${evaluation.count} total / ${heldOutCases} held-out cases; target is ${targetCases} / ${targetHeldOutCases}.`);
  if (!independentAnnotationComplete) blockingReasons.push('Independent annotation is incomplete; release evidence requires at least two distinct reviewers or explicit adjudication for every case.');
  if (!compositionComplete) blockingReasons.push('The required corpus sampling matrix is incomplete.');
  return {
    thresholdsFrozen,
    corpusSufficient,
    heldOutCases,
    targetCases,
    targetHeldOutCases,
    independentAnnotationComplete,
    compositionComplete,
    acceptedSliceMinimum,
    checks,
    passed: thresholdsFrozen && corpusSufficient && independentAnnotationComplete && compositionComplete
      && checks.every((check) => check.eligible && check.passed),
    blockingReasons,
  };
}
