import type { DataPlaneJsonValue } from '../../../types/featureData';
import { dataPlaneDigest, immutableDataPlaneValue } from '../../../types/featureData';

export interface DataFilterFieldRule {
  readonly path: string;
  readonly required?: boolean;
  readonly exactAllow?: readonly DataPlaneJsonValue[];
  readonly exactDeny?: readonly DataPlaneJsonValue[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly after?: string;
  readonly before?: string;
  readonly freshnessMs?: number;
  readonly containsAny?: readonly string[];
}

export interface DataFilterAliasRule {
  readonly canonical: string;
  readonly aliases: readonly string[];
}

export interface DataFilterDefinition {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly status: 'draft' | 'published' | 'retired';
  readonly query: string;
  readonly textPaths: readonly string[];
  readonly fields: readonly DataFilterFieldRule[];
  readonly aliases: readonly DataFilterAliasRule[];
  readonly language?: {
    readonly allowed: readonly string[];
    readonly textPaths?: readonly string[];
  };
  readonly lexical: {
    readonly requiredAll: readonly string[];
    readonly requiredAny: readonly string[];
    readonly excluded: readonly string[];
    readonly minimumScore: number;
    readonly weight: number;
  };
  readonly semantic?: {
    readonly enabled: boolean;
    readonly minimumScore: number;
    readonly weight: number;
    readonly embeddingModelVersion?: string;
  };
  readonly classifier?: {
    readonly enabled: boolean;
    readonly ambiguityFloor: number;
    readonly ambiguityCeiling: number;
    readonly minimumConfidence: number;
    readonly classifierVersionId?: string;
    readonly maximumItemsPerRun?: number;
  };
  readonly contentHash: string;
}

export interface DataFilterDefinitionInput extends Omit<DataFilterDefinition, 'contentHash'> {
  readonly contentHash?: string;
}

export interface CompiledDataFilter {
  readonly schema: 'gods-eye.compiled-data-filter';
  readonly schemaVersion: 1;
  readonly id: string;
  readonly version: number;
  readonly definitionHash: string;
  readonly normalizedQuery: string;
  readonly queryTerms: readonly string[];
  readonly aliasTerms: Readonly<Record<string, readonly string[]>>;
  readonly definition: DataFilterDefinition;
  readonly contentHash: string;
}

export type FilterExplanationStage = 'normalize' | 'prefilter' | 'alias' | 'lexical' | 'semantic' | 'classifier' | 'decision';

export interface DataFilterExplanation {
  readonly stage: FilterExplanationStage;
  readonly code: string;
  readonly outcome: 'pass' | 'match' | 'reject' | 'skip' | 'error';
  readonly message: string;
  readonly field?: string;
  readonly evidence?: readonly string[];
  readonly score?: number;
}

export interface DataFilterClassifierResult {
  readonly accepted: boolean;
  readonly confidence: number;
  readonly label?: string;
  readonly reason?: string;
}

export interface DataFilterHooks {
  /** A frozen clock makes freshness decisions reproducible in previews and replays. */
  readonly nowMs?: number;
  readonly semanticScore?: (input: { readonly query: string; readonly text: string; readonly record: Readonly<Record<string, unknown>> }) => number | Promise<number>;
  readonly classify?: (input: {
    readonly query: string;
    readonly text: string;
    readonly record: Readonly<Record<string, unknown>>;
    readonly lexicalScore: number;
    readonly semanticScore?: number;
  }) => DataFilterClassifierResult | Promise<DataFilterClassifierResult>;
}

export interface DataFilterDecision {
  readonly disposition: 'matched' | 'rejected' | 'quarantined';
  readonly filterId: string;
  readonly filterVersion: number;
  readonly filterHash: string;
  readonly recordId?: string;
  readonly score: number;
  readonly lexicalScore: number;
  readonly semanticScore?: number;
  readonly classifier?: DataFilterClassifierResult;
  readonly detectedLanguage?: string;
  readonly explanations: readonly DataFilterExplanation[];
}

const hasText = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());

export function normalizeFilterText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('en-US')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Small deterministic language gate for ingestion/filtering. It deliberately
 * returns `und` when script/stop-word evidence is insufficient; callers may
 * then quarantine or invoke a separately versioned language service.
 */
export function detectFilterLanguage(value: unknown): string {
  const original = String(value ?? '').normalize('NFKC').trim();
  if (!original) return 'und';
  if (/\p{Script=Arabic}/u.test(original)) return 'ar';
  if (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(original)) return 'cjk';
  if (/\p{Script=Cyrillic}/u.test(original)) return 'ru';
  const text = ` ${normalizeFilterText(original)} `;
  const scores: Record<string, number> = {
    en: [' the ', ' and ', ' of ', ' to ', ' in ', ' for ', ' with '].filter((term) => text.includes(term)).length,
    es: [' el ', ' la ', ' los ', ' las ', ' de ', ' del ', ' que ', ' para ', ' con '].filter((term) => text.includes(term)).length,
    fr: [' le ', ' la ', ' les ', ' des ', ' une ', ' et ', ' pour ', ' avec ', ' dans '].filter((term) => text.includes(term)).length,
    pt: [' o ', ' a ', ' os ', ' as ', ' de ', ' uma ', ' para ', ' com ', ' em '].filter((term) => text.includes(term)).length,
  };
  const [language, score] = Object.entries(scores).sort((left, right) => right[1] - left[1])[0] || ['und', 0];
  return score > 0 ? language : 'und';
}

function tokenize(value: string): string[] {
  return Array.from(new Set(normalizeFilterText(value).split(' ').filter(Boolean)));
}

function clampScore(value: number) {
  if (!Number.isFinite(value)) return NaN;
  return Math.max(0, Math.min(1, value));
}

function getPath(record: Readonly<Record<string, unknown>>, path: string): unknown {
  return path.split('.').filter(Boolean).reduce<unknown>((current, segment) => {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[segment];
  }, record);
}

function comparable(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
  return JSON.stringify(value) || '';
}

function recordText(record: Readonly<Record<string, unknown>>, paths: readonly string[]) {
  return paths.flatMap((path) => {
    const value = getPath(record, path);
    if (Array.isArray(value)) return value.map((item) => String(item ?? ''));
    return typeof value === 'undefined' || value === null ? [] : [String(value)];
  }).join(' ');
}

function exactPhrase(text: string, phrase: string) {
  const normalized = normalizeFilterText(phrase);
  return Boolean(normalized) && (` ${text} `).includes(` ${normalized} `);
}

function validateScore(value: number, path: string) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new TypeError(`${path} must be between 0 and 1.`);
}

export function createDataFilterDefinition(input: DataFilterDefinitionInput): DataFilterDefinition {
  if (!hasText(input.id) || !hasText(input.label)) throw new TypeError('Filter id and label are required.');
  if (!Number.isInteger(input.version) || input.version < 1) throw new TypeError('Filter version must be a positive integer.');
  if (!input.textPaths.length || input.textPaths.some((path) => !hasText(path))) throw new TypeError('At least one valid text path is required.');
  validateScore(input.lexical.minimumScore, 'lexical.minimumScore');
  validateScore(input.lexical.weight, 'lexical.weight');
  if (input.semantic) {
    validateScore(input.semantic.minimumScore, 'semantic.minimumScore');
    validateScore(input.semantic.weight, 'semantic.weight');
  }
  if (input.lexical.weight + (input.semantic?.enabled ? input.semantic.weight : 0) <= 0) throw new TypeError('At least one enabled scoring layer must have weight.');
  if (input.classifier) {
    validateScore(input.classifier.ambiguityFloor, 'classifier.ambiguityFloor');
    validateScore(input.classifier.ambiguityCeiling, 'classifier.ambiguityCeiling');
    validateScore(input.classifier.minimumConfidence, 'classifier.minimumConfidence');
    if (input.classifier.ambiguityFloor > input.classifier.ambiguityCeiling) throw new TypeError('Classifier ambiguity floor cannot exceed its ceiling.');
    if (input.classifier.maximumItemsPerRun !== undefined && (!Number.isInteger(input.classifier.maximumItemsPerRun) || input.classifier.maximumItemsPerRun < 0)) throw new TypeError('classifier.maximumItemsPerRun must be a non-negative integer.');
  }
  for (const field of input.fields) {
    if (!hasText(field.path)) throw new TypeError('Filter field paths must not be empty.');
    if (field.minimum !== undefined && !Number.isFinite(field.minimum)) throw new TypeError(`${field.path}.minimum must be finite.`);
    if (field.maximum !== undefined && !Number.isFinite(field.maximum)) throw new TypeError(`${field.path}.maximum must be finite.`);
    if (field.minimum !== undefined && field.maximum !== undefined && field.minimum > field.maximum) throw new TypeError(`${field.path}.minimum cannot exceed maximum.`);
    for (const [name, timestamp] of [['after', field.after], ['before', field.before]] as const) {
      if (timestamp !== undefined && !Number.isFinite(Date.parse(timestamp))) throw new TypeError(`${field.path}.${name} must be an ISO-compatible timestamp.`);
    }
    if (field.freshnessMs !== undefined && (!Number.isFinite(field.freshnessMs) || field.freshnessMs < 0)) throw new TypeError(`${field.path}.freshnessMs must be non-negative.`);
  }
  if (input.language?.allowed.some((language) => !hasText(language))) throw new TypeError('Allowed languages must not be empty.');
  const aliases = input.aliases.flatMap((entry) => [entry.canonical, ...entry.aliases].map(normalizeFilterText));
  if (aliases.some((value) => !value)) throw new TypeError('Alias terms must not be empty.');
  const draft = { ...input } as DataFilterDefinitionInput & { contentHash?: string };
  delete draft.contentHash;
  return immutableDataPlaneValue({ ...draft, contentHash: input.contentHash || `filter:${dataPlaneDigest(draft)}` }) as DataFilterDefinition;
}

export function compileDataFilter(definition: DataFilterDefinition): CompiledDataFilter {
  const normalizedQuery = normalizeFilterText(definition.query);
  const baseTerms = tokenize(normalizedQuery);
  const aliasTerms: Record<string, readonly string[]> = {};
  definition.aliases.forEach((entry) => {
    const family = Array.from(new Set([entry.canonical, ...entry.aliases].map(normalizeFilterText)));
    family.forEach((term) => { aliasTerms[term] = family; });
  });
  const draft = {
    schema: 'gods-eye.compiled-data-filter' as const,
    schemaVersion: 1 as const,
    id: definition.id,
    version: definition.version,
    definitionHash: definition.contentHash,
    normalizedQuery,
    queryTerms: baseTerms.sort(),
    aliasTerms,
    definition,
  };
  return immutableDataPlaneValue({ ...draft, contentHash: `compiled-filter:${dataPlaneDigest(draft)}` }) as CompiledDataFilter;
}

function lexicalMatchScore(terms: readonly string[], text: string) {
  if (!terms.length) return 1;
  const textTerms = new Set(tokenize(text));
  let matched = 0;
  terms.forEach((term) => { if (textTerms.has(term)) matched += 1; });
  return matched / terms.length;
}

function rejectedDecision(compiled: CompiledDataFilter, explanations: DataFilterExplanation[], score = 0, recordId?: string): DataFilterDecision {
  return immutableDataPlaneValue({
    disposition: 'rejected', filterId: compiled.id, filterVersion: compiled.version, filterHash: compiled.contentHash,
    ...(recordId ? { recordId } : {}), score, lexicalScore: 0, explanations: [...explanations, { stage: 'decision', code: 'rejected', outcome: 'reject', message: 'Record was rejected by a deterministic filter rule.' }],
  }) as DataFilterDecision;
}

export async function evaluateDataFilter(
  compiled: CompiledDataFilter,
  record: Readonly<Record<string, unknown>>,
  hooks: DataFilterHooks = {},
): Promise<DataFilterDecision> {
  const explanations: DataFilterExplanation[] = [];
  const recordId = hasText(record.id) ? record.id : undefined;
  const rawText = recordText(record, compiled.definition.textPaths);
  const text = normalizeFilterText(rawText);
  const detectedLanguage = detectFilterLanguage(recordText(record, compiled.definition.language?.textPaths || compiled.definition.textPaths));
  explanations.push({ stage: 'normalize', code: 'normalized_record_text', outcome: 'pass', message: `Normalized ${compiled.definition.textPaths.length} configured text field(s).`, evidence: text ? [text.slice(0, 240)] : [] });
  explanations.push({ stage: 'normalize', code: 'language_detected', outcome: 'pass', message: `Detected language: ${detectedLanguage}.`, evidence: [detectedLanguage] });

  if (compiled.definition.language?.allowed.length && !compiled.definition.language.allowed.includes(detectedLanguage)) {
    explanations.push({ stage: 'prefilter', code: 'language_not_allowed', outcome: 'reject', message: `Detected language ${detectedLanguage} is not permitted by this filter.`, evidence: compiled.definition.language.allowed });
    return { ...rejectedDecision(compiled, explanations, 0, recordId), detectedLanguage };
  }

  for (const field of compiled.definition.fields) {
    const value = getPath(record, field.path);
    if (field.required && (typeof value === 'undefined' || value === null || value === '')) {
      explanations.push({ stage: 'prefilter', code: 'required_field_missing', outcome: 'reject', message: `Required field ${field.path} is missing.`, field: field.path });
      return rejectedDecision(compiled, explanations, 0, recordId);
    }
    if (field.exactDeny?.some((denied) => comparable(denied) === comparable(value))) {
      explanations.push({ stage: 'prefilter', code: 'exact_value_denied', outcome: 'reject', message: `Field ${field.path} matched an exact deny value.`, field: field.path });
      return rejectedDecision(compiled, explanations, 0, recordId);
    }
    if (field.exactAllow?.length && !field.exactAllow.some((allowed) => comparable(allowed) === comparable(value))) {
      explanations.push({ stage: 'prefilter', code: 'exact_value_not_allowed', outcome: 'reject', message: `Field ${field.path} did not match an exact allow value.`, field: field.path });
      return rejectedDecision(compiled, explanations, 0, recordId);
    }
    if (field.minimum !== undefined && (typeof value !== 'number' || value < field.minimum)) {
      explanations.push({ stage: 'prefilter', code: 'numeric_minimum_not_met', outcome: 'reject', message: `Field ${field.path} is below its required minimum.`, field: field.path });
      return { ...rejectedDecision(compiled, explanations, 0, recordId), detectedLanguage };
    }
    if (field.maximum !== undefined && (typeof value !== 'number' || value > field.maximum)) {
      explanations.push({ stage: 'prefilter', code: 'numeric_maximum_exceeded', outcome: 'reject', message: `Field ${field.path} exceeds its allowed maximum.`, field: field.path });
      return { ...rejectedDecision(compiled, explanations, 0, recordId), detectedLanguage };
    }
    if (field.after !== undefined || field.before !== undefined || field.freshnessMs !== undefined) {
      const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
      const nowMs = Number.isFinite(hooks.nowMs) ? Number(hooks.nowMs) : Date.now();
      const outside = !Number.isFinite(timestamp)
        || (field.after !== undefined && timestamp < Date.parse(field.after))
        || (field.before !== undefined && timestamp > Date.parse(field.before))
        || (field.freshnessMs !== undefined && (timestamp > nowMs || nowMs - timestamp > field.freshnessMs));
      if (outside) {
        explanations.push({ stage: 'prefilter', code: 'time_window_rejected', outcome: 'reject', message: `Field ${field.path} is invalid, stale, or outside the configured time window.`, field: field.path });
        return { ...rejectedDecision(compiled, explanations, 0, recordId), detectedLanguage };
      }
    }
    if (field.containsAny?.length) {
      const values = Array.isArray(value) ? value.map(normalizeFilterText) : [normalizeFilterText(value)];
      if (!field.containsAny.some((candidate) => values.some((entry) => exactPhrase(entry, candidate)))) {
        explanations.push({ stage: 'prefilter', code: 'contains_any_missing', outcome: 'reject', message: `Field ${field.path} contains none of the required values.`, field: field.path, evidence: field.containsAny });
        return { ...rejectedDecision(compiled, explanations, 0, recordId), detectedLanguage };
      }
    }
  }
  const excluded = compiled.definition.lexical.excluded.find((phrase) => exactPhrase(text, phrase));
  if (excluded) {
    explanations.push({ stage: 'prefilter', code: 'excluded_phrase', outcome: 'reject', message: `Excluded phrase matched: ${excluded}.`, evidence: [excluded] });
    return rejectedDecision(compiled, explanations, 0, recordId);
  }
  const missingAll = compiled.definition.lexical.requiredAll.filter((phrase) => !exactPhrase(text, phrase));
  if (missingAll.length) {
    explanations.push({ stage: 'prefilter', code: 'required_phrase_missing', outcome: 'reject', message: 'One or more required phrases are missing.', evidence: missingAll });
    return rejectedDecision(compiled, explanations, 0, recordId);
  }
  if (compiled.definition.lexical.requiredAny.length && !compiled.definition.lexical.requiredAny.some((phrase) => exactPhrase(text, phrase))) {
    explanations.push({ stage: 'prefilter', code: 'required_any_missing', outcome: 'reject', message: 'None of the required-any phrases matched.', evidence: compiled.definition.lexical.requiredAny });
    return rejectedDecision(compiled, explanations, 0, recordId);
  }
  explanations.push({ stage: 'prefilter', code: 'deterministic_rules_passed', outcome: 'pass', message: 'Deterministic field and phrase rules passed.' });

  const aliasMatches = Object.keys(compiled.aliasTerms).filter((term) => exactPhrase(text, term));
  explanations.push(aliasMatches.length
    ? { stage: 'alias', code: 'aliases_matched', outcome: 'match', message: 'Alias families contributed to lexical recall.', evidence: aliasMatches }
    : { stage: 'alias', code: 'no_alias_match', outcome: 'skip', message: 'No configured alias was present.' });

  const aliasExpandedText = `${text} ${aliasMatches.flatMap((term) => compiled.aliasTerms[term] || []).join(' ')}`;
  const lexicalScore = lexicalMatchScore(compiled.queryTerms, aliasExpandedText);
  explanations.push({ stage: 'lexical', code: 'lexical_score', outcome: lexicalScore >= compiled.definition.lexical.minimumScore ? 'match' : 'pass', message: `Lexical overlap score was ${lexicalScore.toFixed(3)}.`, score: lexicalScore });
  let semanticScore: number | undefined;
  if (compiled.definition.semantic?.enabled) {
    if (!hooks.semanticScore) {
      explanations.push({ stage: 'semantic', code: 'semantic_hook_unavailable', outcome: 'error', message: 'Semantic scoring is configured but no semantic hook was provided.' });
      return immutableDataPlaneValue({ disposition: 'quarantined', filterId: compiled.id, filterVersion: compiled.version, filterHash: compiled.contentHash, ...(recordId ? { recordId } : {}), score: 0, lexicalScore, detectedLanguage, explanations }) as DataFilterDecision;
    } else {
      try {
        semanticScore = clampScore(await hooks.semanticScore({ query: compiled.normalizedQuery, text, record }));
        if (!Number.isFinite(semanticScore)) throw new TypeError('Semantic hook returned a non-finite score.');
        explanations.push({ stage: 'semantic', code: 'semantic_score', outcome: semanticScore >= compiled.definition.semantic.minimumScore ? 'match' : 'pass', message: `Semantic score was ${semanticScore.toFixed(3)}.`, score: semanticScore });
      } catch (error) {
        explanations.push({ stage: 'semantic', code: 'semantic_hook_failed', outcome: 'error', message: error instanceof Error ? error.message : String(error) });
        return immutableDataPlaneValue({ disposition: 'quarantined', filterId: compiled.id, filterVersion: compiled.version, filterHash: compiled.contentHash, ...(recordId ? { recordId } : {}), score: 0, lexicalScore, detectedLanguage, explanations }) as DataFilterDecision;
      }
    }
  } else explanations.push({ stage: 'semantic', code: 'semantic_disabled', outcome: 'skip', message: 'Semantic scoring is disabled.' });

  const lexicalWeight = compiled.definition.lexical.weight;
  const semanticWeight = semanticScore === undefined ? 0 : (compiled.definition.semantic?.weight || 0);
  const totalWeight = lexicalWeight + semanticWeight;
  const score = totalWeight ? ((lexicalScore * lexicalWeight) + ((semanticScore || 0) * semanticWeight)) / totalWeight : 0;
  let classifier: DataFilterClassifierResult | undefined;
  const classifierConfig = compiled.definition.classifier;
  const ambiguous = Boolean(classifierConfig?.enabled && score >= classifierConfig.ambiguityFloor && score <= classifierConfig.ambiguityCeiling);
  if (ambiguous) {
    if (!hooks.classify) {
      explanations.push({ stage: 'classifier', code: 'classifier_hook_unavailable', outcome: 'skip', message: 'Classifier escalation was required but no hook was provided.' });
      return immutableDataPlaneValue({ disposition: 'quarantined', filterId: compiled.id, filterVersion: compiled.version, filterHash: compiled.contentHash, ...(recordId ? { recordId } : {}), score, lexicalScore, detectedLanguage, ...(semanticScore === undefined ? {} : { semanticScore }), explanations }) as DataFilterDecision;
    }
    try {
      classifier = await hooks.classify({ query: compiled.normalizedQuery, text, record, lexicalScore, ...(semanticScore === undefined ? {} : { semanticScore }) });
      validateScore(classifier.confidence, 'classifier.confidence');
      explanations.push({ stage: 'classifier', code: 'classifier_decision', outcome: classifier.accepted && classifier.confidence >= classifierConfig!.minimumConfidence ? 'match' : 'reject', message: classifier.reason || `Classifier returned ${classifier.accepted ? 'accept' : 'reject'} at ${classifier.confidence.toFixed(3)} confidence.`, score: classifier.confidence, evidence: classifier.label ? [classifier.label] : [] });
    } catch (error) {
      explanations.push({ stage: 'classifier', code: 'classifier_hook_failed', outcome: 'error', message: error instanceof Error ? error.message : String(error) });
      return immutableDataPlaneValue({ disposition: 'quarantined', filterId: compiled.id, filterVersion: compiled.version, filterHash: compiled.contentHash, ...(recordId ? { recordId } : {}), score, lexicalScore, detectedLanguage, ...(semanticScore === undefined ? {} : { semanticScore }), explanations }) as DataFilterDecision;
    }
  } else explanations.push({ stage: 'classifier', code: classifierConfig?.enabled ? 'outside_ambiguity_band' : 'classifier_disabled', outcome: 'skip', message: classifierConfig?.enabled ? 'Classifier was not invoked because the score is decisive.' : 'Classifier escalation is disabled.' });

  const layerPass = lexicalScore >= compiled.definition.lexical.minimumScore
    && (semanticScore === undefined || semanticScore >= (compiled.definition.semantic?.minimumScore || 0));
  const classifierPass = !classifier || (classifier.accepted && classifier.confidence >= classifierConfig!.minimumConfidence);
  const disposition = layerPass && classifierPass ? 'matched' : 'rejected';
  explanations.push({ stage: 'decision', code: disposition, outcome: disposition === 'matched' ? 'match' : 'reject', message: disposition === 'matched' ? 'All active filter layers accepted the record.' : 'At least one active filter layer rejected the record.', score });
  return immutableDataPlaneValue({
    disposition, filterId: compiled.id, filterVersion: compiled.version, filterHash: compiled.contentHash,
    ...(recordId ? { recordId } : {}), score, lexicalScore, detectedLanguage,
    ...(semanticScore === undefined ? {} : { semanticScore }), ...(classifier ? { classifier } : {}), explanations,
  }) as DataFilterDecision;
}

export async function evaluateDataFilterBatch(
  compiled: CompiledDataFilter,
  records: readonly Readonly<Record<string, unknown>>[],
  hooks: DataFilterHooks = {},
): Promise<readonly DataFilterDecision[]> {
  const classifierLimit = compiled.definition.classifier?.maximumItemsPerRun ?? Number.POSITIVE_INFINITY;
  let classifierCalls = 0;
  const boundedHooks: DataFilterHooks = hooks.classify ? {
    ...hooks,
    classify: async (input) => {
      if (classifierCalls >= classifierLimit) throw new Error(`Classifier item budget of ${classifierLimit} was exhausted.`);
      classifierCalls += 1;
      return hooks.classify!(input);
    },
  } : hooks;
  const decisions: DataFilterDecision[] = [];
  for (const record of records) decisions.push(await evaluateDataFilter(compiled, record, boundedHooks));
  return immutableDataPlaneValue(decisions) as readonly DataFilterDecision[];
}
