import { stableHash } from '../../../../utils/stableHash';
import {
  articleTopicInputDigest,
  ARTICLE_TOPIC_CLASSIFIER_VERSION,
  ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION,
  ARTICLE_TOPIC_TAXONOMY_VERSION,
  normalizeArticleTopicCandidates,
  resolveArticleTopic,
  type ArticleConceptFacet,
  type ArticleConceptMethod,
  type ArticleConceptRelation,
  type ArticleTopicEvidenceField,
  type ArticleTopicInput,
} from './canonicalArticleTopics';
import type {
  CanonicalNewsV5Adjudication,
  CanonicalNewsV5AnnotationRecord,
  CanonicalNewsV5CorpusCase,
  CanonicalNewsV5CorpusProvenance,
  CanonicalNewsV5CorpusSplit,
  CanonicalNewsV5GoldAssignment,
  CanonicalNewsV5ReviewerDecision,
} from './canonicalNewsV5Evaluation';

export const CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION = 'gods-eye-news-v5-annotation/2.0.0' as const;
export const CANONICAL_NEWS_V5_REVIEWER_SUBMISSION_PACKET_TYPE = 'canonical-news-v5-reviewer-submissions' as const;
export const CANONICAL_NEWS_V5_ACCEPTED_ANNOTATION_PACKET_TYPE = 'canonical-news-v5-accepted-annotation-records' as const;
export const CANONICAL_NEWS_V5_ADJUDICATION_PACKET_TYPE = 'canonical-news-v5-adjudications' as const;

const PROVENANCE_KINDS = new Set<CanonicalNewsV5CorpusProvenance['kind']>([
  'fixture-derived',
  'screenshot-derived',
  'authored-synthetic',
  'sanitized-published',
]);
const RIGHTS_BASES = new Set<CanonicalNewsV5CorpusProvenance['rightsBasis']>([
  'repository-authored',
  'sanitized-no-republish',
  'public-domain',
  'licensed',
]);
const FACETS = new Set<ArticleConceptFacet>(['subject', 'place', 'person', 'organization', 'company', 'event']);
const RELATIONS = new Set<ArticleConceptRelation>(['about', 'mentions', 'located-at', 'originated-from']);
const METHODS = new Set<ArticleConceptMethod>([
  'manual-review',
  'publisher-controlled',
  'deterministic-text',
  'deterministic-rule',
  'model-assisted',
]);
const EVIDENCE_FIELDS = new Set<ArticleTopicEvidenceField>([
  'title',
  'snippet',
  'body',
  'dateline',
  'rss-category',
  'publisher-keyword',
  'jsonld-about',
  'jsonld-content-location',
  'jsonld-keywords',
]);
const EVIDENCE_BANDS = new Set(['low', 'medium', 'high']);
const SPLITS = new Set<Exclude<CanonicalNewsV5CorpusSplit, 'unassigned'>>(['development', 'validation', 'regression', 'held-out']);
const REVIEW_METHODS = new Set(['human', 'model-assisted', 'repository-authored']);
const EXPOSURE_STATES = new Set(['none', 'possible', 'known']);
const MAX_REVIEWER_SUBMISSIONS = 1_000;

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const hasOnlyKeys = (value: Record<string, unknown>, allowed: readonly string[], label: string) => {
  const allowedKeys = new Set(allowed);
  const unexpected = Object.keys(value).filter((key) => !allowedKeys.has(key));
  if (unexpected.length) throw new Error(`${label} contains unsupported field(s): ${unexpected.join(', ')}.`);
};

const text = (value: unknown, label: string, limit: number) => {
  if (typeof value !== 'string') throw new Error(`${label} must be a string.`);
  const normalized = value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (!normalized) throw new Error(`${label} must not be empty.`);
  if (normalized.length > limit) throw new Error(`${label} exceeds the ${limit}-character bound.`);
  return normalized;
};


const validNumber = (value: unknown, label: string) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${label} must be a finite number between 0 and 1.`);
  }
  return value;
};

const assignmentKey = (assignment: Pick<CanonicalNewsV5GoldAssignment, 'conceptUri' | 'facet' | 'relation'>) => (
  `${assignment.conceptUri}|${assignment.facet}|${assignment.relation}`
);

const sortedUnique = <T extends string>(values: readonly T[]) => [...new Set(values)].sort();

const semanticAssignment = (assignment: CanonicalNewsV5GoldAssignment) => ({
  slug: assignment.slug,
  conceptUri: assignment.conceptUri,
  facet: assignment.facet,
  relation: assignment.relation,
  centralityBand: assignment.centralityBand,
  relevanceBand: assignment.relevanceBand,
  centrality: assignment.centrality ?? null,
  relevance: assignment.relevance ?? null,
  evidenceMethods: sortedUnique(assignment.evidenceMethods || []),
  evidenceFields: sortedUnique(assignment.evidenceFields || []),
});

const annotationInputText = (value: unknown, label: string, limit: number) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error(`${label} must be a string.`);
  const normalized = value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (normalized.length > limit) throw new Error(`${label} exceeds the ${limit}-character bound.`);
  return normalized;
};

const normalizeAnnotationInput = (input: ArticleTopicInput): ArticleTopicInput => {
  const title = annotationInputText(input.title, 'article title', 320);
  const snippet = annotationInputText(input.snippet, 'article snippet', 1_200);
  const body = annotationInputText(input.body, 'article body', 2_000);
  const dateline = annotationInputText(input.dateline, 'article dateline', 240);
  const candidates = normalizeArticleTopicCandidates(input.candidates);
  if (!title && !snippet && !body && !dateline && candidates.length === 0) {
    throw new Error('Annotation input must contain article text or at least one bounded structured candidate.');
  }
  return {
    title,
    ...(snippet ? { snippet } : {}),
    ...(body ? { body } : {}),
    ...(dateline ? { dateline } : {}),
    ...(input.language === undefined ? {} : { language: text(input.language, 'article language', 32) }),
    ...(input.provider === undefined ? {} : { provider: text(input.provider, 'article provider', 120) }),
    ...(candidates.length ? { candidates } : {}),
  };
};

export function validateCanonicalNewsV5CorpusProvenance(value: unknown): CanonicalNewsV5CorpusProvenance {
  if (!isRecord(value)) throw new Error('Canonical News V5 case provenance must be an object.');
  hasOnlyKeys(value, ['kind', 'reference', 'rightsBasis', 'sensitive', 'notes'], 'case provenance');
  if (typeof value.kind !== 'string' || !PROVENANCE_KINDS.has(value.kind as CanonicalNewsV5CorpusProvenance['kind'])) {
    throw new Error(`Unsupported case provenance kind: ${String(value.kind)}.`);
  }
  if (typeof value.rightsBasis !== 'string' || !RIGHTS_BASES.has(value.rightsBasis as CanonicalNewsV5CorpusProvenance['rightsBasis'])) {
    throw new Error(`Unsupported case rights basis: ${String(value.rightsBasis)}.`);
  }
  if (value.sensitive !== false) {
    throw new Error('Checked-in Canonical News V5 cases must not contain sensitive provenance.');
  }
  return {
    kind: value.kind as CanonicalNewsV5CorpusProvenance['kind'],
    reference: text(value.reference, 'case provenance reference', 240),
    rightsBasis: value.rightsBasis as CanonicalNewsV5CorpusProvenance['rightsBasis'],
    sensitive: false,
    ...(value.notes === undefined ? {} : { notes: text(value.notes, 'case provenance notes', 500) }),
  };
}

const validateAssignment = (value: unknown, label: string): CanonicalNewsV5GoldAssignment => {
  if (!isRecord(value)) throw new Error(`${label} must be an object.`);
  hasOnlyKeys(value, [
    'slug', 'facet', 'relation', 'conceptUri', 'centralityBand', 'relevanceBand',
    'centrality', 'relevance', 'evidenceMethods', 'evidenceFields',
  ], label);
  const slug = text(value.slug, `${label}.slug`, 120);
  const facet = text(value.facet, `${label}.facet`, 40);
  const relation = text(value.relation, `${label}.relation`, 40);
  if (!FACETS.has(facet as ArticleConceptFacet)) throw new Error(`${label} has an unsupported facet.`);
  if (!RELATIONS.has(relation as ArticleConceptRelation)) throw new Error(`${label} has an unsupported relation.`);
  const entry = resolveArticleTopic(slug);
  if (!entry || entry.facet !== facet) throw new Error(`${label} does not resolve to a registry concept with the declared facet.`);
  const conceptUri = text(value.conceptUri, `${label}.conceptUri`, 240);
  if (conceptUri !== entry.conceptUri) throw new Error(`${label}.conceptUri does not match the reviewed registry.`);
  if (typeof value.centralityBand !== 'string' || !EVIDENCE_BANDS.has(value.centralityBand)) {
    throw new Error(`${label}.centralityBand is required and must be low, medium, or high.`);
  }
  if (typeof value.relevanceBand !== 'string' || !EVIDENCE_BANDS.has(value.relevanceBand)) {
    throw new Error(`${label}.relevanceBand is required and must be low, medium, or high.`);
  }
  const result: CanonicalNewsV5GoldAssignment = {
    slug: entry.slug,
    facet: facet as ArticleConceptFacet,
    relation: relation as ArticleConceptRelation,
    conceptUri,
    centralityBand: value.centralityBand as 'low' | 'medium' | 'high',
    relevanceBand: value.relevanceBand as 'low' | 'medium' | 'high',
  };
  if (value.centrality !== undefined) result.centrality = validNumber(value.centrality, `${label}.centrality`);
  if (value.relevance !== undefined) result.relevance = validNumber(value.relevance, `${label}.relevance`);
  if (value.evidenceMethods !== undefined) {
    if (!Array.isArray(value.evidenceMethods) || value.evidenceMethods.length === 0 || value.evidenceMethods.length > 8) throw new Error(`${label}.evidenceMethods must contain one to eight entries.`);
    const methods = value.evidenceMethods.map((method, index) => text(method, `${label}.evidenceMethods[${index}]`, 40));
    if (methods.some((method) => !METHODS.has(method as ArticleConceptMethod))) throw new Error(`${label}.evidenceMethods contains an unsupported method.`);
    result.evidenceMethods = [...new Set(methods)] as ArticleConceptMethod[];
  }
  if (value.evidenceFields !== undefined) {
    if (!Array.isArray(value.evidenceFields) || value.evidenceFields.length === 0 || value.evidenceFields.length > 9) throw new Error(`${label}.evidenceFields must contain one to nine entries.`);
    const fields = value.evidenceFields.map((field, index) => text(field, `${label}.evidenceFields[${index}]`, 80));
    if (fields.some((field) => !EVIDENCE_FIELDS.has(field as ArticleTopicEvidenceField))) throw new Error(`${label}.evidenceFields contains an unsupported field.`);
    result.evidenceFields = [...new Set(fields)] as ArticleTopicEvidenceField[];
  }
  return result;
};

export function validateCanonicalNewsV5ReviewerDecision(value: unknown): CanonicalNewsV5ReviewerDecision {
  if (!isRecord(value)) throw new Error('Reviewer decision must be an object.');
  hasOnlyKeys(value, ['reviewerId', 'reviewContext', 'assignments', 'display', 'validAbstention', 'notes'], 'reviewer decision');
  const reviewerId = text(value.reviewerId, 'reviewerId', 120);
  if (!/^[a-z0-9][a-z0-9._:-]*$/iu.test(reviewerId)) throw new Error('reviewerId must be an opaque stable identifier, not a display name or free-form text.');
  if (!isRecord(value.reviewContext)) throw new Error('Reviewer reviewContext must be an object.');
  hasOnlyKeys(value.reviewContext, ['method', 'independent', 'predictionExposure'], 'review context');
  if (typeof value.reviewContext.method !== 'string' || !REVIEW_METHODS.has(value.reviewContext.method)) {
    throw new Error('Reviewer reviewContext.method is unsupported.');
  }
  if (typeof value.reviewContext.independent !== 'boolean') throw new Error('Reviewer reviewContext.independent must be explicit.');
  if (typeof value.reviewContext.predictionExposure !== 'string' || !EXPOSURE_STATES.has(value.reviewContext.predictionExposure)) {
    throw new Error('Reviewer reviewContext.predictionExposure is unsupported.');
  }
  if (value.reviewContext.independent && value.reviewContext.predictionExposure !== 'none') {
    throw new Error('An independent review must attest to no prediction exposure.');
  }
  if (!Array.isArray(value.assignments) || value.assignments.length > 24) throw new Error('Reviewer assignments must be an array with at most 24 entries.');
  if (!Array.isArray(value.display) || value.display.length > 3) throw new Error('Reviewer display must be an array with at most three entries.');
  if (typeof value.validAbstention !== 'boolean') throw new Error('Reviewer validAbstention must be explicit.');
  const assignments = value.assignments.map((assignment, index) => validateAssignment(assignment, `reviewer assignments[${index}]`));
  const assignmentKeys = new Set<string>();
  for (const assignment of assignments) {
    const key = assignmentKey(assignment);
    if (assignmentKeys.has(key)) throw new Error(`Reviewer decision contains duplicate assignment ${key}.`);
    assignmentKeys.add(key);
    if (!assignment.evidenceFields?.length || !assignment.evidenceMethods?.length) {
      throw new Error(`Reviewer assignment ${key} must cite evidence fields and annotation methods.`);
    }
  }
  const display = value.display.map((slug, index) => text(slug, `reviewer display[${index}]`, 120));
  if (new Set(display).size !== display.length) throw new Error('Reviewer display contains duplicate concepts.');
  for (const slug of display) {
    const entry = resolveArticleTopic(slug);
    const matching = assignments.find((assignment) => assignment.slug === entry?.slug && assignment.facet === entry.facet);
    if (!entry || !matching || matching.relation !== 'about' || !entry.displayEligible) {
      throw new Error(`Reviewer display concept ${slug} is not an eligible about assignment.`);
    }
  }
  if (value.validAbstention && (assignments.length > 0 || display.length > 0)) {
    throw new Error('Reviewer validAbstention cannot be true when assignments or display concepts are present.');
  }
  if (!value.validAbstention && assignments.length === 0) {
    throw new Error('Reviewer validAbstention must be true when no assignments are supported.');
  }
  return {
    reviewerId,
    reviewContext: {
      method: value.reviewContext.method as CanonicalNewsV5ReviewerDecision['reviewContext']['method'],
      independent: value.reviewContext.independent,
      predictionExposure: value.reviewContext.predictionExposure as CanonicalNewsV5ReviewerDecision['reviewContext']['predictionExposure'],
    },
    assignments,
    display,
    validAbstention: value.validAbstention,
    ...(value.notes === undefined ? {} : { notes: text(value.notes, 'reviewer notes', 1_000) }),
  };
}

export function compareCanonicalNewsV5ReviewerDecisions(
  left: CanonicalNewsV5ReviewerDecision,
  right: CanonicalNewsV5ReviewerDecision,
) {
  const leftAssignments = new Map(left.assignments.map((assignment) => [assignmentKey(assignment), semanticAssignment(assignment)]));
  const rightAssignments = new Map(right.assignments.map((assignment) => [assignmentKey(assignment), semanticAssignment(assignment)]));
  const assignmentDisagreements = [...new Set([
    ...[...leftAssignments.keys()].filter((key) => !rightAssignments.has(key)),
    ...[...rightAssignments.keys()].filter((key) => !leftAssignments.has(key)),
  ])].sort();
  const annotationDisagreements = [...new Set([...leftAssignments.keys(), ...rightAssignments.keys()])]
    .filter((key) => {
      const leftAssignment = leftAssignments.get(key);
      const rightAssignment = rightAssignments.get(key);
      if (!leftAssignment || !rightAssignment) return false;
      return JSON.stringify(leftAssignment) !== JSON.stringify(rightAssignment);
    })
    .sort();
  const evidenceDisagreements = annotationDisagreements.filter((key) => {
    const leftAssignment = leftAssignments.get(key)!;
    const rightAssignment = rightAssignments.get(key)!;
    return JSON.stringify([leftAssignment.evidenceMethods, leftAssignment.evidenceFields])
      !== JSON.stringify([rightAssignment.evidenceMethods, rightAssignment.evidenceFields]);
  });
  const displayDisagreement = left.display.join('|') !== right.display.join('|');
  const abstentionDisagreement = left.validAbstention !== right.validAbstention;
  return {
    leftReviewerId: left.reviewerId,
    rightReviewerId: right.reviewerId,
    assignmentDisagreements,
    annotationDisagreements,
    evidenceDisagreements,
    displayDisagreement,
    abstentionDisagreement,
    agreement: assignmentDisagreements.length === 0 && annotationDisagreements.length === 0
      && !displayDisagreement && !abstentionDisagreement,
  } as const;
}

export function reviewerDecisionDigest(decision: CanonicalNewsV5ReviewerDecision) {
  return stableHash({
    reviewContext: decision.reviewContext,
    assignments: [...decision.assignments].map(semanticAssignment)
      .sort((left, right) => assignmentKey(left).localeCompare(assignmentKey(right))),
    display: [...decision.display],
    validAbstention: decision.validAbstention,
  });
}

export function createSingleReviewerAnnotationRecord(input: CanonicalNewsV5ReviewerDecision): CanonicalNewsV5AnnotationRecord {
  const decision = validateCanonicalNewsV5ReviewerDecision(input);
  return {
    protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
    originalDecisions: [decision],
  };
}

export function validateCanonicalNewsV5AnnotationRecord(value: unknown): CanonicalNewsV5AnnotationRecord {
  if (!isRecord(value)) throw new Error('Annotation record must be an object.');
  hasOnlyKeys(value, ['protocolVersion', 'originalDecisions', 'adjudication'], 'annotation record');
  if (value.protocolVersion !== CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION) {
    throw new Error(`Unsupported annotation protocol version: ${String(value.protocolVersion)}.`);
  }
  if (!Array.isArray(value.originalDecisions) || value.originalDecisions.length < 1 || value.originalDecisions.length > 4) {
    throw new Error('Annotation record must preserve one to four original reviewer decisions.');
  }
  const originalDecisions = value.originalDecisions.map(validateCanonicalNewsV5ReviewerDecision);
  if (new Set(originalDecisions.map((decision) => decision.reviewerId)).size !== originalDecisions.length) {
    throw new Error('Annotation record contains duplicate reviewer identities.');
  }
  let adjudication: CanonicalNewsV5Adjudication | undefined;
  if (value.adjudication !== undefined) {
    if (!isRecord(value.adjudication)) throw new Error('Annotation adjudication must be an object.');
    hasOnlyKeys(value.adjudication, ['adjudicatorId', 'decision', 'rationale'], 'annotation adjudication');
    const adjudicatorId = text(value.adjudication.adjudicatorId, 'adjudicatorId', 120);
    if (!/^[a-z0-9][a-z0-9._:-]*$/iu.test(adjudicatorId)) throw new Error('adjudicatorId must be an opaque stable identifier.');
    if (originalDecisions.length < 2) throw new Error('Adjudication requires at least two original reviewer decisions.');
    if (originalDecisions.some((decision) => decision.reviewerId === adjudicatorId)) throw new Error('Adjudicator must be distinct from original reviewers.');
    const decision = validateCanonicalNewsV5ReviewerDecision(value.adjudication.decision);
    if (decision.reviewerId !== adjudicatorId) throw new Error('Adjudication decision reviewerId must equal adjudicatorId.');
    adjudication = {
      adjudicatorId,
      decision,
      rationale: text(value.adjudication.rationale, 'adjudication rationale', 2_000),
    };
  }
  return {
    protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
    originalDecisions,
    ...(adjudication ? { adjudication } : {}),
  };
}

export function effectiveCanonicalNewsV5AnnotationDecision(record: CanonicalNewsV5AnnotationRecord) {
  const validated = validateCanonicalNewsV5AnnotationRecord(record);
  if (summarizeCanonicalNewsV5Annotation(validated).unresolved) {
    throw new Error('Unresolved reviewer disagreement cannot provide effective release gold.');
  }
  return validated.adjudication?.decision || validated.originalDecisions[0]!;
}

export function summarizeCanonicalNewsV5Annotation(record: CanonicalNewsV5AnnotationRecord) {
  const validated = validateCanonicalNewsV5AnnotationRecord(record);
  const uniqueReviewers = new Set(validated.originalDecisions.map((decision) => decision.reviewerId));
  const first = validated.originalDecisions[0]!;
  const comparisons = validated.originalDecisions.slice(1).map((decision) => (
    compareCanonicalNewsV5ReviewerDecisions(first, decision)
  ));
  const disagreement = comparisons.some((comparison) => !comparison.agreement);
  const qualifyingIndependentReviewers = validated.originalDecisions.filter((decision) => (
    decision.reviewContext.method === 'human'
    && decision.reviewContext.independent
    && decision.reviewContext.predictionExposure === 'none'
  )).length;
  return {
    status: validated.adjudication ? 'adjudicated' as const : uniqueReviewers.size > 1 ? 'double-reviewed' as const : 'single-reviewer' as const,
    reviewerCount: uniqueReviewers.size,
    disagreement: validated.adjudication ? 'resolved' as const : uniqueReviewers.size === 1 ? 'not-assessed' as const : disagreement ? 'present' as const : 'none' as const,
    independent: qualifyingIndependentReviewers >= 2,
    qualifyingIndependentReviewers,
    unresolved: uniqueReviewers.size > 1 && disagreement && !validated.adjudication,
    comparisons,
  } as const;
}

export type CanonicalNewsV5BlindAnnotationPacket = {
  protocolVersion: typeof CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION;
  packetId: string;
  inputIdentity: string;
  input: ArticleTopicInput;
};

export type CanonicalNewsV5CoordinatorManifestEntry = {
  packetId: string;
  caseId: string;
  storyGroupId: string;
  sourceFamily: string;
  inputIdentity: string;
};

export type CanonicalNewsV5CoordinatorManifest = {
  protocolVersion: typeof CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION;
  corpusVersion: string;
  entries: CanonicalNewsV5CoordinatorManifestEntry[];
};

const packetIdFor = (corpusVersion: string, caseId: string, inputIdentity: string) => (
  `v5p-${stableHash({ protocol: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION, corpusVersion, caseId, inputIdentity }).slice(0, 24)}`
);

export function createBlindCanonicalNewsV5AnnotationPacket(
  caseCase: CanonicalNewsV5CorpusCase,
  corpusVersion = 'unversioned-corpus',
): CanonicalNewsV5BlindAnnotationPacket {
  const caseId = text(caseCase.id, 'case id', 160);
  const input = normalizeAnnotationInput(caseCase.input);
  const inputIdentity = articleTopicInputDigest(input);
  return {
    protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
    packetId: packetIdFor(text(corpusVersion, 'corpus version', 120), caseId, inputIdentity),
    inputIdentity,
    input,
  };
}

export function createCanonicalNewsV5AnnotationExport(
  corpusVersion: string,
  corpus: readonly CanonicalNewsV5CorpusCase[],
  options: { offset?: number; limit?: number } = {},
) {
  const normalizedVersion = text(corpusVersion, 'corpus version', 120);
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 100;
  if (!Number.isInteger(offset) || offset < 0) throw new Error('Annotation export offset must be a non-negative integer.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Annotation export limit must be between 1 and 100.');
  const selected = corpus.slice(offset, offset + limit);
  const packets = selected.map((caseCase) => createBlindCanonicalNewsV5AnnotationPacket(caseCase, normalizedVersion));
  const entries = selected.map((caseCase, index): CanonicalNewsV5CoordinatorManifestEntry => ({
    packetId: packets[index]!.packetId,
    caseId: text(caseCase.id, 'case id', 160),
    storyGroupId: text(caseCase.storyGroupId || caseCase.id, 'story group id', 160),
    sourceFamily: text(caseCase.sourceFamily, 'source family', 120),
    inputIdentity: packets[index]!.inputIdentity,
  }));
  return {
    blindDocument: {
      packetType: 'canonical-news-v5-blind-annotation' as const,
      protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
      corpusVersion: normalizedVersion,
      offset,
      count: packets.length,
      hasMore: offset + packets.length < corpus.length,
      packets,
    },
    coordinatorManifest: {
      protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
      corpusVersion: normalizedVersion,
      entries,
    } satisfies CanonicalNewsV5CoordinatorManifest,
  } as const;
}

export function validateBlindCanonicalNewsV5AnnotationPacket(value: unknown): CanonicalNewsV5BlindAnnotationPacket {
  if (!isRecord(value)) throw new Error('Blind annotation packet must be an object.');
  hasOnlyKeys(value, ['protocolVersion', 'packetId', 'inputIdentity', 'input'], 'blind annotation packet');
  if (value.protocolVersion !== CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION) throw new Error('Blind packet protocol version is unsupported.');
  if (!isRecord(value.input)) throw new Error('Blind packet input must be an object.');
  hasOnlyKeys(value.input, ['title', 'snippet', 'body', 'dateline', 'candidates', 'language', 'provider'], 'blind packet input');
  const input = normalizeAnnotationInput(value.input as ArticleTopicInput);
  const identity = text(value.inputIdentity, 'blind packet inputIdentity', 32);
  if (identity !== articleTopicInputDigest(input)) throw new Error('Blind packet inputIdentity does not match the normalized input.');
  const packet: CanonicalNewsV5BlindAnnotationPacket = {
    protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
    packetId: text(value.packetId, 'blind packet packetId', 64),
    inputIdentity: identity,
    input,
  };
  return packet;
}

export type CanonicalNewsV5ReviewerSubmission = {
  packetId: string;
  inputIdentity: string;
  decision: unknown;
};

export type CanonicalNewsV5AcceptedSubmission = {
  packetId: string;
  caseId: string;
  inputIdentity: string;
  decision: CanonicalNewsV5ReviewerDecision;
  status: 'created' | 'reused';
  annotationRecord: CanonicalNewsV5AnnotationRecord;
};

export type CanonicalNewsV5RejectedSubmission = {
  index: number;
  packetId: string | null;
  reason: string;
};

export type CanonicalNewsV5AdjudicationQueueItem = {
  caseId: string;
  sourceFamily: string;
  decisions: readonly CanonicalNewsV5ReviewerDecision[];
  comparisons: ReturnType<typeof compareCanonicalNewsV5ReviewerDecisions>[];
};

const validateCoordinatorManifest = (
  corpus: readonly CanonicalNewsV5CorpusCase[],
  manifest: CanonicalNewsV5CoordinatorManifest,
) => {
  if (!isRecord(manifest)) throw new Error('Coordinator manifest must be an object.');
  hasOnlyKeys(manifest, ['protocolVersion', 'corpusVersion', 'entries'], 'coordinator manifest');
  if (manifest.protocolVersion !== CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION) throw new Error('Coordinator manifest protocol version is unsupported.');
  const manifestCorpusVersion = text(manifest.corpusVersion, 'coordinator manifest corpusVersion', 120);
  if (!Array.isArray(manifest.entries) || manifest.entries.length > 1_000) throw new Error('Coordinator manifest entries must be an array with at most 1000 entries.');
  const cases = new Map(corpus.map((caseCase) => [caseCase.id, caseCase]));
  const entries = new Map<string, CanonicalNewsV5CoordinatorManifestEntry>();
  for (const rawEntry of manifest.entries) {
    if (!isRecord(rawEntry)) throw new Error('Coordinator manifest entry must be an object.');
    hasOnlyKeys(rawEntry, ['packetId', 'caseId', 'storyGroupId', 'sourceFamily', 'inputIdentity'], 'coordinator manifest entry');
    const entry: CanonicalNewsV5CoordinatorManifestEntry = {
      packetId: text(rawEntry.packetId, 'coordinator packetId', 64),
      caseId: text(rawEntry.caseId, 'coordinator caseId', 160),
      storyGroupId: text(rawEntry.storyGroupId, 'coordinator storyGroupId', 160),
      sourceFamily: text(rawEntry.sourceFamily, 'coordinator sourceFamily', 120),
      inputIdentity: text(rawEntry.inputIdentity, 'coordinator inputIdentity', 32),
    };
    if (entries.has(entry.packetId)) throw new Error(`Coordinator manifest contains duplicate packet ${entry.packetId}.`);
    const caseCase = cases.get(entry.caseId);
    if (!caseCase) throw new Error(`Coordinator manifest case ${entry.caseId} is not in the frozen corpus.`);
    const inputIdentity = articleTopicInputDigest(normalizeAnnotationInput(caseCase.input));
    if (entry.inputIdentity !== inputIdentity || entry.packetId !== packetIdFor(manifestCorpusVersion, entry.caseId, inputIdentity)) {
      throw new Error(`Coordinator manifest entry ${entry.packetId} does not match the frozen corpus.`);
    }
    entries.set(entry.packetId, entry);
  }
  return { cases, entries } as const;
};

export function importCanonicalNewsV5ReviewerSubmissions(
  corpus: readonly CanonicalNewsV5CorpusCase[],
  manifest: CanonicalNewsV5CoordinatorManifest,
  submissions: readonly unknown[],
) {
  if (submissions.length > MAX_REVIEWER_SUBMISSIONS) {
    throw new Error(`Reviewer import exceeds the ${MAX_REVIEWER_SUBMISSIONS}-submission bound.`);
  }
  const { cases, entries } = validateCoordinatorManifest(corpus, manifest);
  const records = new Map(corpus.map((caseCase) => [
    caseCase.id,
    validateCanonicalNewsV5AnnotationRecord(caseCase.annotationRecord),
  ]));
  const accepted: CanonicalNewsV5AcceptedSubmission[] = [];
  const rejected: CanonicalNewsV5RejectedSubmission[] = [];
  submissions.forEach((raw, index) => {
    let packetId: string | null = null;
    try {
      if (!isRecord(raw)) throw new Error('submission must be an object');
      hasOnlyKeys(raw, ['packetId', 'inputIdentity', 'decision'], 'reviewer submission');
      packetId = text(raw.packetId, 'submission packetId', 64);
      const entry = entries.get(packetId);
      if (!entry) throw new Error(`packet ${packetId} is not in the coordinator manifest`);
      const caseId = entry.caseId;
      const inputIdentity = text(raw.inputIdentity, 'submission inputIdentity', 32);
      if (inputIdentity !== entry.inputIdentity) throw new Error('submission inputIdentity does not match the frozen case input');
      const decision = validateCanonicalNewsV5ReviewerDecision(raw.decision);
      const current = records.get(caseId)!;
      const existing = current.originalDecisions.find((item) => item.reviewerId === decision.reviewerId);
      if (existing && reviewerDecisionDigest(existing) !== reviewerDecisionDigest(decision)) {
        throw new Error(`conflicting resubmission for reviewer ${decision.reviewerId}`);
      }
      const annotationRecord = existing ? current : validateCanonicalNewsV5AnnotationRecord({
        ...current,
        originalDecisions: [...current.originalDecisions, decision],
      });
      records.set(caseId, annotationRecord);
      accepted.push({ packetId, caseId, inputIdentity, decision, status: existing ? 'reused' : 'created', annotationRecord });
    } catch (error) {
      rejected.push({ index, packetId, reason: error instanceof Error ? error.message : String(error) });
    }
  });
  const adjudicationQueue: CanonicalNewsV5AdjudicationQueueItem[] = [];
  for (const [caseId, record] of records) {
    const decisions = record.originalDecisions;
    if (decisions.length < 2) continue;
    const first = decisions[0]!;
    const comparisons = decisions.slice(1).map((decision) => compareCanonicalNewsV5ReviewerDecisions(first, decision));
    if (!record.adjudication && comparisons.some((comparison) => !comparison.agreement)) {
      adjudicationQueue.push({ caseId, sourceFamily: cases.get(caseId)!.sourceFamily, decisions, comparisons });
    }
  }
  return { accepted, rejected, adjudicationQueue, records } as const;
}

export function materializeReviewedCanonicalNewsV5Corpus(
  corpus: readonly CanonicalNewsV5CorpusCase[],
  records: ReadonlyMap<string, CanonicalNewsV5AnnotationRecord>,
) {
  return corpus.map((caseCase): CanonicalNewsV5CorpusCase => {
    const record = records.get(caseCase.id) || validateCanonicalNewsV5AnnotationRecord(caseCase.annotationRecord);
    const annotation = summarizeCanonicalNewsV5Annotation(record);
    if (annotation.unresolved) throw new Error(`Corpus case ${caseCase.id} requires adjudication before it can become reviewed gold.`);
    const effective = effectiveCanonicalNewsV5AnnotationDecision(record);
    return {
      ...caseCase,
      gold: {
        assignments: effective.assignments,
        display: effective.display,
        validAbstention: effective.validAbstention,
      },
      annotationRecord: record,
      annotation: {
        status: annotation.status,
        reviewerCount: annotation.reviewerCount,
        disagreement: annotation.disagreement,
      },
    };
  });
}

export type CanonicalNewsV5AcceptedAnnotationArtifact = {
  packetType: typeof CANONICAL_NEWS_V5_ACCEPTED_ANNOTATION_PACKET_TYPE;
  protocolVersion: typeof CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION;
  corpusVersion: string;
  corpusFreezeDigest: string;
  records: Array<[string, CanonicalNewsV5AnnotationRecord]>;
  recordsDigest: string;
};

const acceptedAnnotationArtifactBody = (
  corpusVersion: string,
  corpusFreezeDigest: string,
  records: Array<[string, CanonicalNewsV5AnnotationRecord]>,
) => ({
  packetType: CANONICAL_NEWS_V5_ACCEPTED_ANNOTATION_PACKET_TYPE,
  protocolVersion: CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION,
  corpusVersion,
  corpusFreezeDigest,
  records,
});

/**
 * Create the complete, restartable annotation snapshot used by the CLI. The
 * repository corpus remains the input/provenance authority; this artifact may
 * add reviewed decisions but may not remove or rewrite decisions already
 * frozen into that corpus.
 */
export function createCanonicalNewsV5AcceptedAnnotationArtifact(
  corpusVersion: string,
  corpus: readonly CanonicalNewsV5CorpusCase[],
  records: ReadonlyMap<string, CanonicalNewsV5AnnotationRecord>,
): CanonicalNewsV5AcceptedAnnotationArtifact {
  const normalizedVersion = text(corpusVersion, 'accepted artifact corpusVersion', 120);
  const freeze = createCanonicalNewsV5CorpusFreezeManifest(normalizedVersion, corpus);
  const entries = corpus.map((caseCase): [string, CanonicalNewsV5AnnotationRecord] => {
    const record = records.get(caseCase.id);
    if (!record) throw new Error(`Accepted annotation artifact is missing corpus case ${caseCase.id}.`);
    return [caseCase.id, validateCanonicalNewsV5AnnotationRecord(record)];
  }).sort(([left], [right]) => left.localeCompare(right));
  if (records.size !== entries.length) throw new Error('Accepted annotation artifact contains records outside the frozen corpus.');
  const body = acceptedAnnotationArtifactBody(normalizedVersion, freeze.digest, entries);
  return { ...body, recordsDigest: stableHash(body) };
}

/** Validate and restore a complete accepted-record snapshot after restart. */
export function parseCanonicalNewsV5AcceptedAnnotationArtifact(
  value: unknown,
  corpusVersion: string,
  corpus: readonly CanonicalNewsV5CorpusCase[],
): Map<string, CanonicalNewsV5AnnotationRecord> {
  if (!isRecord(value)) throw new Error('Accepted annotation artifact must be an object.');
  hasOnlyKeys(value, [
    'packetType', 'protocolVersion', 'corpusVersion', 'corpusFreezeDigest', 'records', 'recordsDigest',
  ], 'accepted annotation artifact');
  if (value.packetType !== CANONICAL_NEWS_V5_ACCEPTED_ANNOTATION_PACKET_TYPE) {
    throw new Error('Accepted annotation artifact packet type is unsupported.');
  }
  if (value.protocolVersion !== CANONICAL_NEWS_V5_ANNOTATION_PROTOCOL_VERSION) {
    throw new Error('Accepted annotation artifact protocol version is unsupported.');
  }
  const normalizedVersion = text(corpusVersion, 'accepted artifact expected corpusVersion', 120);
  if (value.corpusVersion !== normalizedVersion) throw new Error('Accepted annotation artifact corpus version does not match the frozen corpus.');
  const freeze = createCanonicalNewsV5CorpusFreezeManifest(normalizedVersion, corpus);
  const corpusFreezeDigest = text(value.corpusFreezeDigest, 'accepted artifact corpusFreezeDigest', 64);
  if (corpusFreezeDigest !== freeze.digest) throw new Error('Accepted annotation artifact does not match the frozen corpus manifest.');
  if (!Array.isArray(value.records) || value.records.length !== corpus.length || value.records.length > 1_000) {
    throw new Error('Accepted annotation artifact must contain exactly one record for every frozen corpus case.');
  }
  const baselineById = new Map(corpus.map((caseCase) => [caseCase.id, validateCanonicalNewsV5AnnotationRecord(caseCase.annotationRecord)]));
  const records = new Map<string, CanonicalNewsV5AnnotationRecord>();
  const normalizedEntries: Array<[string, CanonicalNewsV5AnnotationRecord]> = [];
  for (const rawEntry of value.records) {
    if (!Array.isArray(rawEntry) || rawEntry.length !== 2) throw new Error('Accepted annotation artifact records must be [caseId, record] pairs.');
    const caseId = text(rawEntry[0], 'accepted artifact caseId', 160);
    if (records.has(caseId)) throw new Error(`Accepted annotation artifact contains duplicate case ${caseId}.`);
    const baseline = baselineById.get(caseId);
    if (!baseline) throw new Error(`Accepted annotation artifact case ${caseId} is outside the frozen corpus.`);
    const record = validateCanonicalNewsV5AnnotationRecord(rawEntry[1]);
    if (record.originalDecisions.length < baseline.originalDecisions.length) {
      throw new Error(`Accepted annotation artifact removed a frozen reviewer decision for ${caseId}.`);
    }
    baseline.originalDecisions.forEach((decision, index) => {
      const restored = record.originalDecisions[index];
      if (!restored || restored.reviewerId !== decision.reviewerId || reviewerDecisionDigest(restored) !== reviewerDecisionDigest(decision)) {
        throw new Error(`Accepted annotation artifact rewrote a frozen reviewer decision for ${caseId}.`);
      }
    });
    if (baseline.adjudication && stableHash(record.adjudication) !== stableHash(baseline.adjudication)) {
      throw new Error(`Accepted annotation artifact rewrote a frozen adjudication for ${caseId}.`);
    }
    records.set(caseId, record);
    normalizedEntries.push([caseId, record]);
  }
  normalizedEntries.sort(([left], [right]) => left.localeCompare(right));
  const body = acceptedAnnotationArtifactBody(normalizedVersion, corpusFreezeDigest, normalizedEntries);
  const recordsDigest = text(value.recordsDigest, 'accepted artifact recordsDigest', 64);
  if (recordsDigest !== stableHash(body)) throw new Error('Accepted annotation artifact record digest is invalid.');
  return records;
}

export function applyCanonicalNewsV5Adjudication(
  record: CanonicalNewsV5AnnotationRecord,
  adjudicatorId: string,
  decision: CanonicalNewsV5ReviewerDecision,
  rationale: string,
) {
  const validated = validateCanonicalNewsV5AnnotationRecord(record);
  if (validated.originalDecisions.length < 2) throw new Error('Adjudication requires at least two original decisions.');
  const normalizedAdjudicatorId = text(adjudicatorId, 'adjudicatorId', 120);
  if (validated.originalDecisions.some((original) => original.reviewerId === normalizedAdjudicatorId)) {
    throw new Error('Adjudicator must be distinct from original reviewers.');
  }
  const finalDecision = validateCanonicalNewsV5ReviewerDecision({ ...decision, reviewerId: normalizedAdjudicatorId });
  return validateCanonicalNewsV5AnnotationRecord({
    ...validated,
    adjudication: {
      adjudicatorId: normalizedAdjudicatorId,
      decision: finalDecision,
      rationale,
    },
  });
}

export type CanonicalNewsV5AdjudicationSubmission = {
  packetId: string;
  inputIdentity: string;
  adjudicatorId: string;
  decision: unknown;
  rationale: string;
};

export function applyCanonicalNewsV5AdjudicationSubmissions(
  corpus: readonly CanonicalNewsV5CorpusCase[],
  manifest: CanonicalNewsV5CoordinatorManifest,
  existingRecords: ReadonlyMap<string, CanonicalNewsV5AnnotationRecord>,
  submissions: readonly unknown[],
) {
  if (submissions.length > MAX_REVIEWER_SUBMISSIONS) {
    throw new Error(`Adjudication import exceeds the ${MAX_REVIEWER_SUBMISSIONS}-submission bound.`);
  }
  const { entries } = validateCoordinatorManifest(corpus, manifest);
  const records = new Map<string, CanonicalNewsV5AnnotationRecord>();
  for (const caseCase of corpus) {
    const record = existingRecords.get(caseCase.id);
    if (!record) throw new Error(`Adjudication input is missing accepted record ${caseCase.id}.`);
    records.set(caseCase.id, validateCanonicalNewsV5AnnotationRecord(record));
  }
  if (records.size !== existingRecords.size) throw new Error('Adjudication input contains records outside the frozen corpus.');
  const accepted: Array<{ packetId: string; caseId: string; status: 'created' | 'reused'; annotationRecord: CanonicalNewsV5AnnotationRecord }> = [];
  const rejected: CanonicalNewsV5RejectedSubmission[] = [];
  submissions.forEach((raw, index) => {
    let packetId: string | null = null;
    try {
      if (!isRecord(raw)) throw new Error('adjudication submission must be an object');
      hasOnlyKeys(raw, ['packetId', 'inputIdentity', 'adjudicatorId', 'decision', 'rationale'], 'adjudication submission');
      packetId = text(raw.packetId, 'adjudication packetId', 64);
      const entry = entries.get(packetId);
      if (!entry) throw new Error(`packet ${packetId} is not in the coordinator manifest`);
      const inputIdentity = text(raw.inputIdentity, 'adjudication inputIdentity', 32);
      if (inputIdentity !== entry.inputIdentity) throw new Error('adjudication inputIdentity does not match the frozen case input');
      const current = records.get(entry.caseId)!;
      const adjudicatorId = text(raw.adjudicatorId, 'adjudication adjudicatorId', 120);
      const decision = validateCanonicalNewsV5ReviewerDecision(raw.decision);
      const rationale = text(raw.rationale, 'adjudication rationale', 2_000);
      if (current.adjudication) {
        const requested = applyCanonicalNewsV5Adjudication({
          ...current,
          adjudication: undefined,
        }, adjudicatorId, decision, rationale);
        if (stableHash(requested.adjudication) !== stableHash(current.adjudication)) {
          throw new Error(`conflicting adjudication for case ${entry.caseId}`);
        }
        accepted.push({ packetId, caseId: entry.caseId, status: 'reused', annotationRecord: current });
        return;
      }
      if (!summarizeCanonicalNewsV5Annotation(current).unresolved) {
        throw new Error(`case ${entry.caseId} does not have an unresolved reviewer disagreement`);
      }
      const annotationRecord = applyCanonicalNewsV5Adjudication(current, adjudicatorId, decision, rationale);
      records.set(entry.caseId, annotationRecord);
      accepted.push({ packetId, caseId: entry.caseId, status: 'created', annotationRecord });
    } catch (error) {
      rejected.push({ index, packetId, reason: error instanceof Error ? error.message : String(error) });
    }
  });
  return { accepted, rejected, records } as const;
}

export type CanonicalNewsV5CorpusProtocolRequirements = {
  targetCases: number;
  targetHeldOutCases: number;
  samplingMatrix?: readonly CanonicalNewsV5SamplingRequirement[];
};

export type CanonicalNewsV5SamplingRequirement = {
  dimension: 'sourceFamily' | 'provider' | 'language' | 'facet' | 'relation' | 'provenance';
  value: string;
  minimumCases: number;
};

export type CanonicalNewsV5AgreementSummary = {
  comparisons: number;
  agreements: number;
  rate: number | null;
};

export type CanonicalNewsV5CorpusProtocolSummary = {
  cases: number;
  heldOutCases: number;
  targetCases: number;
  targetHeldOutCases: number;
  targetReached: boolean;
  compositionComplete: boolean;
  missingSamplingRequirements: CanonicalNewsV5SamplingRequirement[];
  independentAnnotationComplete: boolean;
  unresolvedAnnotationCases: string[];
  provenanceByKind: Record<CanonicalNewsV5CorpusProvenance['kind'], number>;
  reviewerCountDistribution: Record<string, number>;
  annotationStatus: Record<'single-reviewer' | 'double-reviewed' | 'adjudicated', number>;
  sourceFamilies: Record<string, number>;
  providers: Record<string, number>;
  languages: Record<string, number>;
  relations: Record<string, number>;
  facets: Record<string, number>;
  agreement: {
    overall: CanonicalNewsV5AgreementSummary;
    byFacet: Record<string, CanonicalNewsV5AgreementSummary>;
    byRelation: Record<string, CanonicalNewsV5AgreementSummary>;
    byDisplayPosition: Record<string, CanonicalNewsV5AgreementSummary>;
  };
};

const agreementSummary = (agreements: readonly boolean[]): CanonicalNewsV5AgreementSummary => ({
  comparisons: agreements.length,
  agreements: agreements.filter(Boolean).length,
  rate: agreements.length ? agreements.filter(Boolean).length / agreements.length : null,
});

const assignmentSubsetSignature = (
  decision: CanonicalNewsV5ReviewerDecision,
  predicate: (assignment: CanonicalNewsV5GoldAssignment) => boolean,
) => JSON.stringify(decision.assignments.filter(predicate).map(semanticAssignment)
  .sort((left, right) => assignmentKey(left).localeCompare(assignmentKey(right))));

export type CanonicalNewsV5CorpusFreezeManifest = {
  manifestVersion: 1;
  corpusVersion: string;
  classifierVersion: string;
  taxonomyVersion: string;
  providerMappingVersion: string;
  entries: Array<{
    caseId: string;
    storyGroupId: string;
    split: Exclude<CanonicalNewsV5CorpusSplit, 'unassigned'>;
    inputIdentity: string;
    annotationIdentity: string;
  }>;
  digest: string;
};

export function createCanonicalNewsV5CorpusFreezeManifest(
  corpusVersion: string,
  corpus: readonly CanonicalNewsV5CorpusCase[],
): CanonicalNewsV5CorpusFreezeManifest {
  const entries = corpus.map((caseCase) => {
    if (!caseCase.split || !SPLITS.has(caseCase.split)) throw new Error(`Corpus case ${caseCase.id} has no valid frozen split.`);
    const record = validateCanonicalNewsV5AnnotationRecord(caseCase.annotationRecord);
    return {
      caseId: text(caseCase.id, 'case id', 160),
      storyGroupId: text(caseCase.storyGroupId || caseCase.id, 'story group id', 160),
      split: caseCase.split,
      inputIdentity: articleTopicInputDigest(normalizeAnnotationInput(caseCase.input)),
      annotationIdentity: stableHash(record),
    };
  }).sort((left, right) => left.caseId.localeCompare(right.caseId));
  const body = {
    manifestVersion: 1 as const,
    corpusVersion: text(corpusVersion, 'corpus version', 120),
    classifierVersion: ARTICLE_TOPIC_CLASSIFIER_VERSION,
    taxonomyVersion: ARTICLE_TOPIC_TAXONOMY_VERSION,
    providerMappingVersion: ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION,
    entries,
  };
  return { ...body, digest: stableHash(body) };
}

export function validateCanonicalNewsV5CorpusProtocol(
  corpus: readonly CanonicalNewsV5CorpusCase[],
  requirements: CanonicalNewsV5CorpusProtocolRequirements,
): CanonicalNewsV5CorpusProtocolSummary {
  if (!Number.isInteger(requirements.targetCases) || requirements.targetCases < 1) throw new Error('Corpus targetCases must be a positive integer.');
  if (!Number.isInteger(requirements.targetHeldOutCases) || requirements.targetHeldOutCases < 1) throw new Error('Corpus targetHeldOutCases must be a positive integer.');
  const ids = new Set<string>();
  const inputs = new Map<string, string>();
  const provenanceByKind: Record<CanonicalNewsV5CorpusProvenance['kind'], number> = {
    'fixture-derived': 0,
    'screenshot-derived': 0,
    'authored-synthetic': 0,
    'sanitized-published': 0,
  };
  const reviewerCountDistribution: Record<string, number> = {};
  const annotationStatus: Record<'single-reviewer' | 'double-reviewed' | 'adjudicated', number> = {
    'single-reviewer': 0,
    'double-reviewed': 0,
    adjudicated: 0,
  };
  const sourceFamilies: Record<string, number> = {};
  const providers: Record<string, number> = {};
  const languages: Record<string, number> = {};
  const relations: Record<string, number> = {};
  const facets: Record<string, number> = {};
  const unresolvedAnnotationCases: string[] = [];
  const storyGroupSplits = new Map<string, Exclude<CanonicalNewsV5CorpusSplit, 'unassigned'>>();
  const overallAgreement: boolean[] = [];
  const facetAgreement = new Map<string, boolean[]>();
  const relationAgreement = new Map<string, boolean[]>();
  const displayAgreement = new Map<string, boolean[]>();
  let heldOutCases = 0;
  for (const caseCase of corpus) {
    if (!caseCase.id || ids.has(caseCase.id)) throw new Error(`Corpus has duplicate/empty case id: ${caseCase.id}`);
    ids.add(caseCase.id);
    const input = normalizeAnnotationInput(caseCase.input);
    const inputIdentity = articleTopicInputDigest(input);
    if (inputs.has(inputIdentity)) throw new Error(`Corpus cases ${inputs.get(inputIdentity)} and ${caseCase.id} duplicate normalized input.`);
    inputs.set(inputIdentity, caseCase.id);
    const split = caseCase.split;
    if (!split || !SPLITS.has(split)) throw new Error(`Corpus case ${caseCase.id} must have an explicit development, validation, regression, or held-out split.`);
    const storyGroupId = text(caseCase.storyGroupId || caseCase.id, 'story group id', 160);
    const existingStorySplit = storyGroupSplits.get(storyGroupId);
    if (existingStorySplit && existingStorySplit !== split) throw new Error(`Story group ${storyGroupId} crosses corpus splits.`);
    storyGroupSplits.set(storyGroupId, split);
    if (split === 'held-out') heldOutCases += 1;
    const provenance = validateCanonicalNewsV5CorpusProvenance(caseCase.provenance);
    provenanceByKind[provenance.kind] += 1;
    if (caseCase.gold.validAbstention === undefined) throw new Error(`Corpus case ${caseCase.id} must explicitly declare validAbstention.`);
    const record = validateCanonicalNewsV5AnnotationRecord(caseCase.annotationRecord);
    const annotation = summarizeCanonicalNewsV5Annotation(record);
    reviewerCountDistribution[String(annotation.reviewerCount)] = (reviewerCountDistribution[String(annotation.reviewerCount)] || 0) + 1;
    annotationStatus[annotation.status] += 1;
    if (annotation.unresolved) unresolvedAnnotationCases.push(caseCase.id);
    const firstDecision = record.originalDecisions[0]!;
    for (const decision of record.originalDecisions.slice(1)) {
      const comparison = compareCanonicalNewsV5ReviewerDecisions(firstDecision, decision);
      overallAgreement.push(comparison.agreement);
      for (const facet of FACETS) {
        const left = assignmentSubsetSignature(firstDecision, (assignment) => assignment.facet === facet);
        const right = assignmentSubsetSignature(decision, (assignment) => assignment.facet === facet);
        if (left !== '[]' || right !== '[]') facetAgreement.set(facet, [...(facetAgreement.get(facet) || []), left === right]);
      }
      for (const relation of RELATIONS) {
        const left = assignmentSubsetSignature(firstDecision, (assignment) => assignment.relation === relation);
        const right = assignmentSubsetSignature(decision, (assignment) => assignment.relation === relation);
        if (left !== '[]' || right !== '[]') relationAgreement.set(relation, [...(relationAgreement.get(relation) || []), left === right]);
      }
      for (let position = 0; position < 3; position += 1) {
        if (firstDecision.display[position] !== undefined || decision.display[position] !== undefined) {
          const key = String(position + 1);
          displayAgreement.set(key, [...(displayAgreement.get(key) || []), firstDecision.display[position] === decision.display[position]]);
        }
      }
    }
    if (!annotation.unresolved) {
      const effective = effectiveCanonicalNewsV5AnnotationDecision(record);
      const goldDecision = validateCanonicalNewsV5ReviewerDecision({
        reviewerId: 'effective-gold',
        reviewContext: effective.reviewContext,
        assignments: caseCase.gold.assignments,
        display: caseCase.gold.display,
        validAbstention: caseCase.gold.validAbstention,
      });
      const goldComparison = compareCanonicalNewsV5ReviewerDecisions(effective, goldDecision);
      if (!goldComparison.agreement) throw new Error(`Corpus case ${caseCase.id} gold does not equal its effective annotation decision.`);
    }
    if (caseCase.annotation) {
      if (caseCase.annotation.status !== annotation.status || caseCase.annotation.reviewerCount !== annotation.reviewerCount || caseCase.annotation.disagreement !== annotation.disagreement) {
        throw new Error(`Corpus case ${caseCase.id} has a stale annotation summary.`);
      }
    }
    sourceFamilies[caseCase.sourceFamily] = (sourceFamilies[caseCase.sourceFamily] || 0) + 1;
    const provider = (input.provider || 'article-text').toLocaleLowerCase('en-US');
    providers[provider] = (providers[provider] || 0) + 1;
    const language = (input.language || 'und').toLocaleLowerCase('en-US');
    languages[language] = (languages[language] || 0) + 1;
    for (const relation of new Set(caseCase.gold.assignments.map((assignment) => assignment.relation))) {
      relations[relation] = (relations[relation] || 0) + 1;
    }
    for (const facet of new Set(caseCase.gold.assignments.map((assignment) => assignment.facet))) {
      facets[facet] = (facets[facet] || 0) + 1;
    }
  }
  const independentAnnotationComplete = corpus.length > 0 && corpus.every((caseCase) => {
    const summary = summarizeCanonicalNewsV5Annotation(caseCase.annotationRecord!);
    return summary.independent && !summary.unresolved;
  });
  const samplingCounts: Record<CanonicalNewsV5SamplingRequirement['dimension'], Record<string, number>> = {
    sourceFamily: sourceFamilies,
    provider: providers,
    language: languages,
    facet: facets,
    relation: relations,
    provenance: provenanceByKind,
  };
  const missingSamplingRequirements = (requirements.samplingMatrix || []).filter((requirement) => {
    if (!Number.isInteger(requirement.minimumCases) || requirement.minimumCases < 1) throw new Error('Sampling requirements must use positive integer minimums.');
    return (samplingCounts[requirement.dimension][requirement.value] || 0) < requirement.minimumCases;
  });
  const compositionComplete = missingSamplingRequirements.length === 0;
  return {
    cases: corpus.length,
    heldOutCases,
    targetCases: requirements.targetCases,
    targetHeldOutCases: requirements.targetHeldOutCases,
    targetReached: corpus.length >= requirements.targetCases && heldOutCases >= requirements.targetHeldOutCases && compositionComplete,
    compositionComplete,
    missingSamplingRequirements,
    independentAnnotationComplete,
    unresolvedAnnotationCases,
    provenanceByKind,
    reviewerCountDistribution,
    annotationStatus,
    sourceFamilies,
    providers,
    languages,
    relations,
    facets,
    agreement: {
      overall: agreementSummary(overallAgreement),
      byFacet: Object.fromEntries([...facetAgreement].map(([key, values]) => [key, agreementSummary(values)])),
      byRelation: Object.fromEntries([...relationAgreement].map(([key, values]) => [key, agreementSummary(values)])),
      byDisplayPosition: Object.fromEntries([...displayAgreement].map(([key, values]) => [key, agreementSummary(values)])),
    },
  };
}
