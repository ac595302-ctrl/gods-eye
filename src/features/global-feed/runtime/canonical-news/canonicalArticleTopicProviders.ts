import type {
  ArticleConceptRelation,
  ArticleTopicCandidate,
  ArticleTopicEvidenceField,
} from './canonicalArticleTopics';

/**
 * Reviewed structured-metadata authorities for the canonical article-topic
 * classifier.  Provider identity and vocabulary identity are deliberately
 * separate fields: a provider must match a reviewed adapter identity, and any
 * declared vocabulary must also be compatible with that adapter. A vocabulary
 * string alone can never grant trust to an unknown producer.
 *
 * This table is a qualification boundary, not a second classifier.  It only
 * answers whether a candidate's provenance is strong enough to participate in
 * the existing canonical selector.
 */
export type ArticleTopicProviderMapping = {
  id: string;
  providerAliases: readonly string[];
  vocabularyAliases: readonly string[];
  sourceFields: readonly ArticleTopicEvidenceField[];
};

const STRUCTURED_METADATA_FIELDS: readonly ArticleTopicEvidenceField[] = [
  'rss-category',
  'publisher-keyword',
  'jsonld-about',
  'jsonld-content-location',
  'jsonld-keywords',
];

export const ARTICLE_TOPIC_PROVIDER_MAPPINGS: readonly ArticleTopicProviderMapping[] = [
  {
    id: 'configured-feed-section',
    providerAliases: [
      'techcrunch', 'verge', 'wired', 'ars', 'engadget', 'gizmodo', 'cnet', 'mashable', 'venturebeat', 'zdnet', 'techradar', 'tnw', 'digitaltrends',
      'cnbc-markets', 'wsj-markets', 'marketwatch', 'ft', 'economist-finance', 'cointelegraph', 'coindesk',
      'krebs', 'hackernews-sec', 'darkreading', 'bleepingcomputer', 'threatpost', 'csoonline', 'securityweek', 'infosecurity', 'cybernews', 'schneier', 'sophos', 'helpnetsecurity',
      'espn-top', 'bbc-sport', 'sky-sports', 'cbs-sports', 'cbs-sports-nfl', 'cbs-sports-nba', 'cbs-sports-mlb', 'cbs-sports-nhl', 'cbs-sports-wnba', 'cbs-sports-college-football', 'cbs-sports-soccer', 'sky-sports-f1', 'marca-la-liga',
      'variety', 'deadline', 'rolling-stone-music', 'pitchfork-news',
      'nasa-news', 'physorg', 'science-daily', 'stat-news', 'medical-xpress', 'who-news', 'noaa-news', 'nasa-earth', 'inside-climate-news',
    ],
    vocabularyAliases: ['gods-eye.local'],
    sourceFields: ['publisher-keyword'],
  },
  {
    id: 'iptc-newscodes',
    providerAliases: ['iptc', 'iptc-feed', 'newscodes', 'news-codes'],
    vocabularyAliases: ['iptc.org', 'iptc', 'newscodes', 'news-codes'],
    sourceFields: STRUCTURED_METADATA_FIELDS,
  },
  {
    id: 'nyt-article-search',
    providerAliases: ['nyt', 'nyt-world', 'nytimes', 'new-york-times'],
    vocabularyAliases: ['nytimes', 'nyt', 'glocations', 'subjects', 'data.nytimes.com'],
    sourceFields: STRUCTURED_METADATA_FIELDS,
  },
  {
    id: 'guardian-open-platform',
    providerAliases: ['guardian', 'guardian-world', 'the-guardian', 'guardian-open-platform'],
    vocabularyAliases: ['theguardian.com', 'guardian', 'keyword'],
    sourceFields: STRUCTURED_METADATA_FIELDS,
  },
  {
    id: 'associated-press-metadata',
    providerAliases: ['ap', 'ap-news', 'associated-press'],
    vocabularyAliases: ['associatedpress.com', 'associated-press', 'ap.org'],
    sourceFields: STRUCTURED_METADATA_FIELDS,
  },
  {
    id: 'schema-org-article',
    providerAliases: ['schema.org', 'schema-org', 'reader-schema'],
    vocabularyAliases: ['schema.org', 'schema-org'],
    sourceFields: ['jsonld-about', 'jsonld-content-location', 'jsonld-keywords'],
  },
];

const normalizeIdentifier = (value: unknown) => String(value ?? '')
  .normalize('NFKC')
  .toLocaleLowerCase('en-US')
  .trim();

const normalizeProviderIdentifier = (value: unknown) => normalizeIdentifier(value)
  .replace(/\s+/g, '-');

const normalizedHostname = (value: string) => value.replace(/^www\./u, '');

const vocabularyHostname = (value: string) => {
  const normalized = normalizeIdentifier(value);
  if (!normalized) return '';
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(normalized) ? normalized : `https://${normalized}`);
    return normalizedHostname(parsed.hostname.toLocaleLowerCase('en-US'));
  } catch {
    return '';
  }
};

type ReviewedMapping = {
  mapping: ArticleTopicProviderMapping;
  vocabularyNames: ReadonlySet<string>;
  vocabularyHosts: ReadonlySet<string>;
};

// Compile only the fixed, reviewed authority table. The previous hot path
// normalized the candidate AND every alias for every metadata field/article.
// Untrusted provider/vocabulary strings are never retained in a lookup cache.
const mappingsByProvider = new Map<string, ReviewedMapping[]>();
for (const mapping of ARTICLE_TOPIC_PROVIDER_MAPPINGS) {
  const vocabularyNames = new Set<string>();
  const vocabularyHosts = new Set<string>();
  for (const alias of mapping.vocabularyAliases) {
    const normalized = normalizeIdentifier(alias);
    if (!normalized) continue;
    if (normalized.includes('.')) vocabularyHosts.add(normalizedHostname(normalized));
    else vocabularyNames.add(normalized);
  }
  const reviewed = { mapping, vocabularyNames, vocabularyHosts };
  for (const provider of new Set(mapping.providerAliases.map(normalizeProviderIdentifier).filter(Boolean))) {
    const matches = mappingsByProvider.get(provider) || [];
    matches.push(reviewed); // Preserve the original table's first-match order.
    mappingsByProvider.set(provider, matches);
  }
}

const reviewedVocabularyMatches = (vocabulary: string, reviewed: ReviewedMapping) => {
  const normalized = normalizeIdentifier(vocabulary);
  if (!normalized) return false;
  return reviewed.vocabularyNames.has(normalized)
    || (reviewed.vocabularyHosts.size > 0 && reviewed.vocabularyHosts.has(vocabularyHostname(normalized)));
};

/** Return the one reviewed provenance mapping, if this candidate qualifies. */
export function resolveArticleTopicProviderMapping(
  candidate: Pick<ArticleTopicCandidate, 'provider' | 'vocabularyUri' | 'vocabularyCode' | 'sourceField'>,
): ArticleTopicProviderMapping | undefined {
  // Retain the original candidate normalization sequence, including Unicode
  // compatibility normalization before provider whitespace canonicalization.
  const provider = normalizeProviderIdentifier(normalizeIdentifier(candidate.provider));
  return mappingsByProvider.get(provider)?.find((reviewed) => (
    reviewed.mapping.sourceFields.includes(candidate.sourceField)
    && (!(candidate.vocabularyUri || candidate.vocabularyCode)
      || reviewedVocabularyMatches(candidate.vocabularyUri || '', reviewed)
      || reviewedVocabularyMatches(candidate.vocabularyCode || '', reviewed))
  ))?.mapping;
}

export function isQualifiedArticleTopicMetadata(candidate: ArticleTopicCandidate): boolean {
  return candidate.sourceField === 'dateline' || Boolean(resolveArticleTopicProviderMapping(candidate));
}

/**
 * Map a structured field to its semantic relation when the producer did not
 * provide an explicit relation. This is intentionally limited to field
 * semantics; it does not infer a relationship from the candidate text.
 */
export function defaultArticleTopicRelation(
  candidate: Pick<ArticleTopicCandidate, 'sourceField' | 'relationHint'>,
): ArticleConceptRelation {
  if (candidate.relationHint) return candidate.relationHint;
  if (candidate.sourceField === 'dateline') return 'originated-from';
  if (candidate.sourceField === 'jsonld-content-location') return 'located-at';
  return 'about';
}
