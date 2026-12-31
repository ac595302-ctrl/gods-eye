import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  articleTopicDisplayAssignments,
  articleTopicEvidenceForAssignment,
  articleTopicSlugs,
  classifyArticleTopics,
  isGenericSuperHubTopic,
  normalizeTopicAlias,
  resolveArticleTopic,
  type ArticleTopicCandidate,
  type ArticleTopicEvidenceField,
  type ArticleTopicResult,
} from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

const MAX_FILE_BYTES = 2_000_000;

const METADATA_FIELDS: readonly ArticleTopicEvidenceField[] = [
  'dateline',
  'rss-category',
  'publisher-keyword',
  'jsonld-about',
  'jsonld-content-location',
  'jsonld-keywords',
];

const DIRECT_FIELDS = new Set<ArticleTopicEvidenceField>(['title', 'snippet', 'body', 'dateline']);
const VALID_FACETS = new Set(['subject', 'place', 'person', 'organization', 'company', 'event']);
const VALID_RELATIONS = new Set(['about', 'mentions', 'located-at', 'originated-from']);

type JsonRecord = Record<string, unknown>;
type CountMap = Map<string, number>;

const isRecord = (value: unknown): value is JsonRecord => Boolean(value && typeof value === 'object' && !Array.isArray(value));

const text = (value: unknown, fallback = '') => String(value ?? fallback).normalize('NFKC').trim();

const increment = (counts: CountMap, value: unknown) => {
  const key = text(value);
  if (key) counts.set(key, (counts.get(key) || 0) + 1);
};

const countValues = (values: readonly unknown[]) => {
  const counts: CountMap = new Map();
  values.forEach((value) => increment(counts, value));
  return counts;
};

const sortedCounts = (counts: CountMap) => Object.fromEntries(
  Array.from(counts.entries()).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])),
);

const arrayValues = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
};

const candidateFromValue = (
  value: unknown,
  fallbackProvider: string,
  fallbackOrder: number,
): ArticleTopicCandidate | undefined => {
  const candidate = isRecord(value) ? value : undefined;
  const raw = text(candidate?.raw ?? candidate?.value ?? candidate?.name ?? candidate?.label ?? candidate?.text ?? value);
  if (!raw) return undefined;

  const requestedField = text(candidate?.sourceField ?? candidate?.field);
  if (requestedField && !METADATA_FIELDS.includes(requestedField as ArticleTopicEvidenceField)) return undefined;
  const sourceField = METADATA_FIELDS.includes(requestedField as ArticleTopicEvidenceField)
    ? requestedField as ArticleTopicCandidate['sourceField']
    : 'publisher-keyword';
  const provider = text(candidate?.provider, fallbackProvider) || fallbackProvider;
  const facetHint = text(candidate?.facetHint ?? candidate?.facet ?? candidate?.type);
  const relationHint = text(candidate?.relationHint ?? candidate?.relation);
  const relevance = Number(candidate?.relevance);
  const confidence = Number(candidate?.confidence);

  return {
    raw,
    sourceField,
    provider,
    normalized: text(candidate?.normalized) || normalizeTopicAlias(raw),
    ...(text(candidate?.vocabularyUri ?? candidate?.vocabulary ?? candidate?.scheme) ? { vocabularyUri: text(candidate?.vocabularyUri ?? candidate?.vocabulary ?? candidate?.scheme) } : {}),
    ...(text(candidate?.vocabularyCode ?? candidate?.code ?? candidate?.qcode) ? { vocabularyCode: text(candidate?.vocabularyCode ?? candidate?.code ?? candidate?.qcode) } : {}),
    ...(text(candidate?.language) ? { language: text(candidate?.language) } : {}),
    ...(VALID_FACETS.has(facetHint) ? { facetHint: facetHint as ArticleTopicCandidate['facetHint'] } : {}),
    ...(VALID_RELATIONS.has(relationHint) ? { relationHint: relationHint as ArticleTopicCandidate['relationHint'] } : {}),
    ...(Number.isFinite(relevance) ? { relevance } : {}),
    ...(Number.isFinite(confidence) ? { confidence } : {}),
    order: Number.isInteger(candidate?.order) ? Math.max(0, Number(candidate?.order)) : fallbackOrder,
  };
};

/**
 * Only explicitly structured candidate fields are admitted here. `tags` and
 * `feedScopeTags` are retained for legacy comparison/reporting, never treated
 * as article-concept evidence. This keeps the preview read-only and prevents
 * a diagnostic export from becoming a second semantic authority.
 */
const readTopicCandidates = (article: JsonRecord): ArticleTopicCandidate[] => {
  const metadata = isRecord(article.metadata) ? article.metadata : undefined;
  const sources = [
    article.topicCandidates,
    article.articleTopicCandidates,
    metadata?.topicCandidates,
    metadata?.articleTopicCandidates,
  ];
  const fallbackProvider = text(article.provider, 'preview-input') || 'preview-input';
  const candidates: ArticleTopicCandidate[] = [];
  sources.forEach((source) => {
    arrayValues(source).forEach((value) => {
      if (candidates.length >= 24) return;
      const candidate = candidateFromValue(value, fallbackProvider, candidates.length);
      if (candidate) candidates.push(candidate);
    });
  });
  return candidates;
};

const legacyTopics = (article: JsonRecord) => {
  const source = Array.isArray(article.rawTopics) ? article.rawTopics : article.tags;
  return Array.isArray(source) ? source.map((value) => text(value)).filter(Boolean) : [];
};

const droppedTopicReason = (topic: string) => {
  if (isGenericSuperHubTopic(topic)) return 'retired-generic-topic';
  if (!resolveArticleTopic(topic)) return 'unsupported-or-unmapped-legacy-topic';
  return 'not-selected-by-v5-evidence-or-specificity';
};

const articleBody = (article: JsonRecord) => text(article.body ?? article.content);

const classifyExportedArticle = (article: JsonRecord, index: number) => {
  const title = text(article.title);
  const snippet = text(article.contentSnippet ?? article.snippet ?? article.description);
  const body = articleBody(article);
  const dateline = text(article.dateline);
  const candidates = readTopicCandidates(article);
  const result = classifyArticleTopics({
    title,
    snippet,
    ...(body ? { body } : {}),
    ...(dateline ? { dateline } : {}),
    candidates,
    language: text(article.language ?? (isRecord(article.translation) ? article.translation.sourceLanguage : undefined), 'und') || 'und',
    provider: text(article.provider, 'preview-input') || 'preview-input',
  });
  const oldTopics = legacyTopics(article);
  const newTopics = articleTopicSlugs(result);
  const oldSet = new Set(oldTopics);
  const newSet = new Set(newTopics);
  const droppedTopics = oldTopics.filter((topic) => !newSet.has(topic));
  const addedTopics = newTopics.filter((topic) => !oldSet.has(topic));
  const evidenceById = new Map(result.evidence.map((item) => [item.id, item]));
  const selected = articleTopicDisplayAssignments(result);
  const directEvidence = result.assignments.some((assignment) => assignment.evidenceIds.some((id) => {
    const evidence = evidenceById.get(id);
    return Boolean(evidence && DIRECT_FIELDS.has(evidence.field));
  }));
  const genericAssignments = result.assignments.filter((assignment) => isGenericSuperHubTopic(assignment.slug));
  const methodCounts: CountMap = new Map();
  const facetCounts: CountMap = new Map();
  const evidenceFieldCounts: CountMap = new Map();
  const evidenceProviderCounts: CountMap = new Map();
  result.assignments.forEach((assignment) => {
    increment(methodCounts, assignment.method);
    increment(facetCounts, assignment.facet);
    articleTopicEvidenceForAssignment(result, assignment).forEach((evidence) => {
      increment(evidenceFieldCounts, evidence.field);
      increment(evidenceProviderCounts, evidence.provider);
    });
  });
  return {
    articleId: text(article.id, `article-${index + 1}`),
    oldTopics,
    newTopics,
    addedTopics,
    droppedTopics,
    droppedTopicReasons: Object.fromEntries(droppedTopics.map((topic) => [topic, droppedTopicReason(topic)])),
    changed: JSON.stringify(oldTopics) !== JSON.stringify(newTopics),
    status: result.classificationStatus,
    diagnostics: {
      candidateCount: candidates.length,
      candidateProvenance: candidates,
      candidateSourceFieldCounts: sortedCounts(countValues(candidates.map((candidate) => candidate.sourceField))),
      candidateProviderCounts: sortedCounts(countValues(candidates.map((candidate) => candidate.provider || 'unknown-provider'))),
      assignmentCount: result.assignments.length,
      displayCoverage: result.displayCoverage,
      displayTopics: selected.map((assignment) => assignment.slug),
      methodCounts: sortedCounts(methodCounts),
      facetCounts: sortedCounts(facetCounts),
      evidenceFieldCounts: sortedCounts(evidenceFieldCounts),
      evidenceProviderCounts: sortedCounts(evidenceProviderCounts),
      hasDirectEvidence: directEvidence,
      noDirectEvidence: !directEvidence,
      genericAssignmentCount: genericAssignments.length,
      genericDisplayCount: selected.filter((assignment) => isGenericSuperHubTopic(assignment.slug)).length,
      reasonCodes: result.reasonCodes,
    },
    result,
  };
};

const aggregateClassifications = (classifications: ReturnType<typeof classifyExportedArticle>[]) => {
  const statusCounts: CountMap = new Map();
  const methodCounts: CountMap = new Map();
  const facetCounts: CountMap = new Map();
  const evidenceFieldCounts: CountMap = new Map();
  const evidenceProviderCounts: CountMap = new Map();
  const languageCounts: CountMap = new Map();
  const reasonCodeCounts: CountMap = new Map();
  const droppedReasonCounts: CountMap = new Map();
  const candidateSourceFieldCounts: CountMap = new Map();
  const candidateProviderCounts: CountMap = new Map();
  classifications.forEach((classification) => {
    increment(statusCounts, classification.status);
    increment(languageCounts, classification.result.language);
    classification.result.assignments.forEach((assignment) => {
      increment(methodCounts, assignment.method);
      increment(facetCounts, assignment.facet);
      articleTopicEvidenceForAssignment(classification.result, assignment).forEach((evidence) => {
        increment(evidenceFieldCounts, evidence.field);
        increment(evidenceProviderCounts, evidence.provider);
      });
    });
    classification.result.reasonCodes.forEach((reason) => increment(reasonCodeCounts, reason));
    Object.values(classification.droppedTopicReasons).forEach((reason) => increment(droppedReasonCounts, reason));
    classification.diagnostics.candidateProvenance.forEach((candidate) => {
      increment(candidateSourceFieldCounts, candidate.sourceField);
      increment(candidateProviderCounts, candidate.provider);
    });
  });
  const count = classifications.length;
  const noDirectEvidenceCount = classifications.filter((classification) => classification.diagnostics.noDirectEvidence).length;
  const genericAssignmentCount = classifications.reduce((sum, classification) => sum + classification.diagnostics.genericAssignmentCount, 0);
  const assignmentCount = classifications.reduce((sum, classification) => sum + classification.result.assignments.length, 0);
  return {
    statusCounts: sortedCounts(statusCounts),
    assignmentMethodCounts: sortedCounts(methodCounts),
    assignmentFacetCounts: sortedCounts(facetCounts),
    evidenceFieldCounts: sortedCounts(evidenceFieldCounts),
    evidenceProviderCounts: sortedCounts(evidenceProviderCounts),
    candidateSourceFieldCounts: sortedCounts(candidateSourceFieldCounts),
    candidateProviderCounts: sortedCounts(candidateProviderCounts),
    languageCounts: sortedCounts(languageCounts),
    reasonCodeCounts: sortedCounts(reasonCodeCounts),
    droppedTopicReasonCounts: sortedCounts(droppedReasonCounts),
    rates: {
      changed: count ? classifications.filter((classification) => classification.changed).length / count : 0,
      noDirectEvidence: count ? noDirectEvidenceCount / count : 0,
      genericAssignment: assignmentCount ? genericAssignmentCount / assignmentCount : 0,
      genericArticle: count ? classifications.filter((classification) => classification.diagnostics.genericAssignmentCount > 0).length / count : 0,
      zeroDisplayCoverage: count ? classifications.filter((classification) => classification.result.displayCoverage === 0).length / count : 0,
    },
  };
};

const main = () => {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: node --import tsx scripts/previewNewsArticleTopics.ts <exported-article-json>');
  const stat = fs.statSync(file);
  if (stat.size > MAX_FILE_BYTES) throw new Error(`Input exceeds ${MAX_FILE_BYTES} bytes.`);
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  const articles = (Array.isArray(parsed) ? parsed : [parsed]).map((value) => isRecord(value) ? value : {});
  if (articles.length > 1_000) throw new Error('Input contains more than 1000 articles.');
  const classifications = articles.map(classifyExportedArticle);
  const proposedSemanticTags = [...new Set(classifications.flatMap((classification) => classification.newTopics))];
  const rawTopics = [...new Set(classifications.flatMap((classification) => classification.oldTopics))];
  console.log(JSON.stringify({
    diagnosticsVersion: 1,
    count: articles.length,
    proposedSemanticTags,
    rawTopics,
    aggregate: aggregateClassifications(classifications),
    classifications,
  }, null, 2));
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
