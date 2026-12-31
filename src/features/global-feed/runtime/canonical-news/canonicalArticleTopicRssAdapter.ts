import {
  normalizeArticleTopicCandidates,
  normalizeTopicAlias,
  type ArticleTopicCandidate,
} from './canonicalArticleTopics';
import { isQualifiedArticleTopicMetadata } from './canonicalArticleTopicProviders';

const text = (value: unknown) => String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim();

const CONFIGURED_SECTION_TERMS = new Set([
  'technology', 'finance', 'markets', 'crypto', 'cybersecurity',
  'sports', 'nfl', 'american-football', 'nba', 'wnba', 'basketball',
  'mlb', 'baseball', 'nhl', 'ice-hockey', 'college-football', 'soccer',
  'premier-league', 'la-liga', 'formula-1', 'motorsport', 'combat-sports',
  'entertainment', 'music', 'science', 'health', 'climate',
]);

const nodeText = (value: unknown) => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (!value || typeof value !== 'object') return '';
  const node = value as Record<string, unknown>;
  return text(node._ ?? node['#text'] ?? node.text ?? node.value ?? node.name ?? node.label ?? node.term);
};

const facetHint = (value: unknown): ArticleTopicCandidate['facetHint'] => (
  value === 'subject' || value === 'place' || value === 'person'
    || value === 'organization' || value === 'company' || value === 'event'
    ? value
    : undefined
);

/** Pure, bounded adapter for the RSS metadata shapes accepted by V5. */
export function extractRssArticleTopicCandidates(item: unknown, provider: string): ArticleTopicCandidate[] {
  const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
  const candidates: ArticleTopicCandidate[] = [];
  const append = (value: unknown, sourceField: ArticleTopicCandidate['sourceField'], order: number): void => {
    if (candidates.length >= 24) return;
    if (Array.isArray(value)) {
      value.forEach((entry, index) => append(entry, sourceField, order + index));
      return;
    }
    if (typeof value === 'string' && /[,;|]/u.test(value)) {
      value.split(/[,;|]/u).forEach((entry, index) => append(entry, sourceField, order + index));
      return;
    }
    const node = value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
    const attributes = node?.$ && typeof node.$ === 'object' ? node.$ as Record<string, unknown> : {};
    const raw = text(nodeText(value));
    if (!raw) return;
    const relevance = Number(node?.relevance ?? attributes.relevance);
    const confidence = Number(node?.confidence ?? attributes.confidence);
    const vocabularyUri = text(node?.vocabularyUri ?? node?.vocabulary ?? node?.scheme ?? attributes.vocabularyUri ?? attributes.vocabulary ?? attributes.scheme);
    const vocabularyCode = text(node?.vocabularyCode ?? node?.code ?? node?.qcode ?? attributes.vocabularyCode ?? attributes.code ?? attributes.qcode);
    candidates.push({
      raw,
      normalized: normalizeTopicAlias(raw),
      provider,
      sourceField,
      ...(vocabularyUri ? { vocabularyUri } : {}),
      ...(vocabularyCode ? { vocabularyCode } : {}),
      ...(facetHint(node?.facet ?? node?.type ?? attributes.facet ?? attributes.type)
        ? { facetHint: facetHint(node?.facet ?? node?.type ?? attributes.facet ?? attributes.type) }
        : {}),
      ...(Number.isFinite(relevance) ? { relevance } : {}),
      ...(Number.isFinite(confidence) ? { confidence } : {}),
      order,
    });
  };
  [record.categories, record.category, record['dc:subject']]
    .forEach((value, index) => append(value, 'rss-category', index * 8));
  [record.keywords, record.keyword]
    .forEach((value, index) => append(value, 'publisher-keyword', 24 + index * 8));
  return normalizeArticleTopicCandidates(candidates);
}

/**
 * Convert a reviewed, section-specific feed registration into structured
 * publisher taxonomy evidence. Unknown and broad regional/search feeds fail
 * closed at the provider mapping boundary and remain feed-scope metadata.
 */
export function extractConfiguredFeedTopicCandidates(provider: string, tags: readonly string[] = []): ArticleTopicCandidate[] {
  const vocabularyUri = 'https://gods-eye.local/vocabulary/configured-feed-section';
  return normalizeArticleTopicCandidates(tags.filter((raw) => CONFIGURED_SECTION_TERMS.has(normalizeTopicAlias(raw))).map((raw, order) => ({
    raw,
    normalized: normalizeTopicAlias(raw),
    provider,
    sourceField: 'publisher-keyword' as const,
    vocabularyUri,
    facetHint: 'subject' as const,
    relationHint: 'about' as const,
    order,
  }))).filter(isQualifiedArticleTopicMetadata);
}
