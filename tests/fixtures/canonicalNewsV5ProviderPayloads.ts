import type { ArticleTopicCandidate, ArticleTopicEvidenceField } from '../../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

export type CanonicalNewsV5RawRssProviderFixture = {
  id: string;
  provider: string;
  payload: Record<string, unknown>;
  expected: ReadonlyArray<{
    raw: string;
    sourceField: ArticleTopicEvidenceField;
    expectedSlug: string;
  }>;
};

/**
 * Compact raw feed shapes observed at the RSS normalization boundary. The
 * adapter must preserve the provider and field provenance while tolerating
 * parser variants (`_`, `term`, arrays and delimited keyword strings).
 */
export const CANONICAL_NEWS_V5_RAW_RSS_PROVIDER_FIXTURES: readonly CanonicalNewsV5RawRssProviderFixture[] = [
  {
    id: 'nyt-glocations-and-keywords',
    provider: 'nyt-world',
    payload: {
      category: [{ _: 'Iran', $: { scheme: 'https://data.nytimes.com/glocations', type: 'place' } }],
      keywords: 'Climate; cybersecurity',
    },
    expected: [
      { raw: 'Iran', sourceField: 'rss-category', expectedSlug: 'iran' },
      { raw: 'Climate', sourceField: 'publisher-keyword', expectedSlug: 'climate' },
      { raw: 'cybersecurity', sourceField: 'publisher-keyword', expectedSlug: 'cybersecurity' },
    ],
  },
  {
    id: 'guardian-keyword-array',
    provider: 'guardian-world',
    payload: {
      category: { _: 'AI', $: { scheme: 'https://www.theguardian.com/keyword' } },
      keyword: [{ term: 'Data privacy', vocabularyCode: 'keyword' }],
    },
    expected: [
      { raw: 'AI', sourceField: 'rss-category', expectedSlug: 'ai' },
      { raw: 'Data privacy', sourceField: 'publisher-keyword', expectedSlug: 'data-privacy' },
    ],
  },
  {
    id: 'ap-dc-subject',
    provider: 'ap-news',
    payload: {
      'dc:subject': [{ _: 'Yemen', $: { scheme: 'https://ap.org/topics/geography', type: 'place' } }],
    },
    expected: [{ raw: 'Yemen', sourceField: 'rss-category', expectedSlug: 'yemen' }],
  },
  {
    id: 'iptc-term-node',
    provider: 'iptc-feed',
    payload: {
      category: [{ term: 'Elections', $: { scheme: 'https://iptc.org/std/NewsCodes/subjectcode/' } }],
    },
    expected: [{ raw: 'Elections', sourceField: 'rss-category', expectedSlug: 'elections' }],
  },
];

/**
 * JSON-LD is intentionally represented at the normalized candidate boundary.
 * The current feed runtime has no production JSON-LD topic parser; treating a
 * raw page object as RSS would mislabel its fields. This fixture therefore
 * proves both sides of that boundary without adding an unowned parser.
 */
export const CANONICAL_NEWS_V5_JSONLD_PROVIDER_FIXTURES: ReadonlyArray<{
  id: string;
  provider: string;
  rawPayload: Record<string, unknown>;
  normalizedCandidates: readonly ArticleTopicCandidate[];
}> = [
  {
    id: 'schema-org-location-and-about',
    provider: 'reader-schema',
    rawPayload: {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      about: [{ '@type': 'Thing', name: 'Climate' }],
      contentLocation: { '@type': 'Place', name: 'Yemen' },
    },
    normalizedCandidates: [
      {
        raw: 'Climate',
        sourceField: 'jsonld-about',
        provider: 'reader-schema',
        vocabularyUri: 'https://schema.org/about',
        facetHint: 'subject',
      },
      {
        raw: 'Yemen',
        sourceField: 'jsonld-content-location',
        provider: 'reader-schema',
        vocabularyUri: 'https://schema.org/contentLocation',
        facetHint: 'place',
      },
    ],
  },
];
