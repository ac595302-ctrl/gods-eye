import type {
  ArticleConceptFacet,
  ArticleConceptRelation,
  ArticleTopicEvidenceField,
  ArticleTopicInput,
} from '../../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import type { CanonicalNewsV5CorpusCase } from '../../src/features/global-feed/runtime/canonical-news/canonicalNewsV5Evaluation';
import type { CanonicalNewsV5EvidenceBand } from '../../src/features/global-feed/runtime/canonical-news/canonicalNewsV5Evaluation';
import { createSingleReviewerAnnotationRecord } from '../../src/features/global-feed/runtime/canonical-news/canonicalNewsV5AnnotationProtocol';
import { CANONICAL_NEWS_V5_EXPANSION } from './canonicalNewsV5Expansion';

const article = (
  title: string,
  snippet = '',
  options: Omit<Partial<ArticleTopicInput>, 'title' | 'snippet'> = {},
): ArticleTopicInput => ({ title, snippet, ...options });

const assignment = (
  slug: string,
  facet: ArticleConceptFacet,
  relation: ArticleConceptRelation = 'about',
) => ({ slug, facet, relation });

const reviewedEvidenceFields = (item: CanonicalNewsV5CorpusCase): ArticleTopicEvidenceField[] => {
  const sourceFields: Array<[ArticleTopicEvidenceField, string | undefined]> = [
    ['title', item.input.title],
    ['snippet', item.input.snippet],
    ['body', item.input.body],
    ['dateline', item.input.dateline],
  ];
  const structured = (item.input.candidates || []).map((candidate) => candidate.sourceField);
  return [...new Set([
    ...sourceFields.filter(([, value]) => Boolean(value?.trim())).map(([field]) => field),
    ...structured,
  ])];
};

/**
 * Complete the authored baseline's frozen annotation envelope without calling
 * the classifier or resolving aliases. This is review provenance, not a
 * prediction: all non-empty source fields available to the author are cited.
 */
const annotateGoldAssignment = (
  item: CanonicalNewsV5CorpusCase,
  gold: CanonicalNewsV5CorpusCase['gold']['assignments'][number],
): CanonicalNewsV5CorpusCase['gold']['assignments'][number] => {
  const evidenceFields = reviewedEvidenceFields(item);
  const centralityBand: CanonicalNewsV5EvidenceBand = gold.relation === 'mentions'
    ? 'low'
    : gold.relation === 'located-at' || gold.relation === 'originated-from'
      ? 'medium'
      : 'high';
  const relevanceBand: CanonicalNewsV5EvidenceBand = gold.relation === 'mentions' ? 'low' : 'high';
  return {
    ...gold,
    conceptUri: `https://gods-eye.local/article-concept/${gold.slug}`,
    centralityBand,
    relevanceBand,
    evidenceMethods: ['manual-review'],
    evidenceFields,
  };
};

/**
 * Repository-safe, compact gold corpus for the V5 qualification harness.
 * These are authored excerpts, not a copy of the user's live database or
 * private publisher bodies.  Gold display order is the reviewed product
 * expectation; gold assignments include important non-display evidence.
 */
export const CANONICAL_NEWS_V5_CORPUS_VERSION = '2026-09-14-r5';

const CANONICAL_NEWS_V5_BASE_CORPUS: readonly CanonicalNewsV5CorpusCase[] = [
  {
    id: 'screenshot-yemen-houthis-red-sea',
    sourceFamily: 'screenshot-adversarial',
    input: article(
      'Houthis seize a key Red Sea island, threatening another global oil route',
      'The Iran-backed militia has reached Bab al-Mandab, a Red Sea strait affecting Yemen shipping.',
      { provider: 'wire-article-text', language: 'en' },
    ),
    gold: {
      assignments: [
        assignment('houthis', 'organization'),
        assignment('yemen', 'place'),
        assignment('red-sea', 'place'),
        assignment('bab-al-mandab', 'place'),
        assignment('maritime-security', 'subject'),
        assignment('iran', 'place', 'mentions'),
      ],
      display: ['houthis', 'yemen', 'red-sea'],
    },
  },
  {
    id: 'screenshot-cisa-cyber-storm',
    sourceFamily: 'screenshot-adversarial',
    input: article(
      'CISA Cyber Storm exercise offers blueprint for enterprise CISOs',
      'The cybersecurity exercise helps critical infrastructure defenders.',
      { provider: 'wire-article-text', language: 'en' },
    ),
    gold: {
      assignments: [
        assignment('cisa', 'organization'),
        assignment('cyber-storm-exercise', 'event'),
        assignment('cybersecurity', 'subject'),
        assignment('critical-infrastructure', 'subject'),
      ],
      display: ['cyber-storm-exercise', 'critical-infrastructure', 'cisa'],
    },
  },
  {
    id: 'screenshot-nine-eleven-remembrance',
    sourceFamily: 'screenshot-adversarial',
    input: article(
      '9/11 25th anniversary live updates: Families gather for emotional ceremonies',
      'Friday marks 25 years since the Sept. 11, 2001, terror attacks at the World Trade Center.',
      { provider: 'wire-article-text', language: 'en' },
    ),
    gold: {
      assignments: [
        assignment('nine-eleven', 'event'),
        assignment('memorials', 'subject'),
        assignment('terrorism', 'subject'),
      ],
      display: ['nine-eleven', 'memorials', 'terrorism'],
    },
  },
  {
    id: 'screenshot-south-africa-corruption',
    sourceFamily: 'screenshot-adversarial',
    input: article(
      'South Africa corruption probe targets organized crime network',
      'Officials discuss elections and climate.',
      { provider: 'wire-article-text', language: 'en' },
    ),
    gold: {
      assignments: [
        assignment('south-africa', 'place'),
        assignment('corruption', 'subject'),
        assignment('organized-crime', 'subject'),
        assignment('elections', 'subject'),
        assignment('climate', 'subject'),
      ],
      display: ['south-africa', 'organized-crime', 'corruption'],
    },
  },
  {
    id: 'screenshot-lenovo-consumer-tech',
    sourceFamily: 'screenshot-adversarial',
    input: article(
      "Lenovo's Googlebook 15 seems premium based on a new leak",
      'The laptop has a high refresh display.',
      { provider: 'tech-article-text', language: 'en' },
    ),
    gold: {
      assignments: [assignment('lenovo', 'company'), assignment('consumer-technology', 'subject')],
      display: ['lenovo', 'consumer-technology'],
    },
  },
  {
    id: 'screenshot-laundry-fitness',
    sourceFamily: 'screenshot-adversarial',
    input: article(
      'Should you be hand washing your workout clothes? Laundry pros explain',
      'Cleaning experts explain when it is worthwhile.',
      { provider: 'lifestyle-article-text', language: 'en' },
    ),
    gold: {
      assignments: [assignment('clothing-care', 'subject'), assignment('fitness', 'subject')],
      display: ['clothing-care', 'fitness'],
    },
  },
  {
    id: 'screenshot-girl-scouts-pet-food',
    sourceFamily: 'screenshot-adversarial',
    input: article(
      'Girl Scouts announce an allergy-safe pet food drive',
      'The organization discusses food allergies and pet food.',
      { provider: 'lifestyle-article-text', language: 'en' },
    ),
    gold: {
      assignments: [
        assignment('girl-scouts', 'organization'),
        assignment('pet-food', 'subject'),
        assignment('food-allergies', 'subject'),
      ],
      display: ['girl-scouts', 'pet-food', 'food-allergies'],
    },
  },
  {
    id: 'proper-name-world-trade-center',
    sourceFamily: 'adversarial-near-match',
    input: article('World Trade Center renovation plan moves forward', 'Officials announced a construction schedule.', { provider: 'wire-article-text', language: 'en' }),
    gold: { assignments: [], display: [] },
  },
  {
    id: 'national-adjective-israeli',
    sourceFamily: 'adversarial-near-match',
    input: article('Democrats debate the current Israeli regime', 'Lawmakers discussed the conflict.', { provider: 'wire-article-text', language: 'en' }),
    gold: {
      assignments: [assignment('politics', 'subject'), assignment('conflict', 'subject', 'mentions')],
      display: ['politics'],
    },
  },
  {
    id: 'nyt-glocations-provider-mapping',
    sourceFamily: 'provider-structured',
    input: article('A wire update', 'A short briefing.', {
      provider: 'nyt-world',
      language: 'en',
      candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'nyt-world', vocabularyCode: 'glocations', facetHint: 'place' }],
    }),
    gold: { assignments: [assignment('iran', 'place')], display: ['iran'] },
    providerChecks: [{ provider: 'nyt-world', sourceField: 'rss-category', raw: 'Iran', expectedSlug: 'iran' }],
  },
  {
    id: 'schema-content-location-relation',
    sourceFamily: 'provider-structured',
    input: article('A wire update', 'A short briefing.', {
      provider: 'reader-schema',
      language: 'en',
      candidates: [{ raw: 'Yemen', sourceField: 'jsonld-content-location', provider: 'reader-schema', vocabularyUri: 'https://schema.org/contentLocation', facetHint: 'place' }],
    }),
    gold: { assignments: [assignment('yemen', 'place', 'located-at')], display: [] },
    providerChecks: [{ provider: 'reader-schema', sourceField: 'jsonld-content-location', raw: 'Yemen', expectedSlug: 'yemen' }],
  },
  {
    id: 'iptc-climate-provider-mapping',
    sourceFamily: 'provider-structured',
    input: article('A policy update', 'A short briefing.', {
      provider: 'iptc-feed',
      language: 'en',
      candidates: [{ raw: 'Climate', sourceField: 'rss-category', provider: 'iptc-feed', vocabularyUri: 'https://iptc.org/std/NewsCodes/subjectcode/', facetHint: 'subject' }],
    }),
    gold: { assignments: [assignment('climate', 'subject')], display: ['climate'] },
    providerChecks: [{ provider: 'iptc-feed', sourceField: 'rss-category', raw: 'Climate', expectedSlug: 'climate' }],
  },
  {
    id: 'guardian-cyber-provider-mapping',
    sourceFamily: 'provider-structured',
    input: article('A security update', 'A short briefing.', {
      provider: 'guardian-open-platform',
      language: 'en',
      candidates: [{ raw: 'Cybersecurity', sourceField: 'publisher-keyword', provider: 'guardian-open-platform', vocabularyCode: 'keyword', facetHint: 'subject' }],
    }),
    gold: { assignments: [assignment('cybersecurity', 'subject')], display: ['cybersecurity'] },
    providerChecks: [{ provider: 'guardian-open-platform', sourceField: 'publisher-keyword', raw: 'Cybersecurity', expectedSlug: 'cybersecurity' }],
  },
  {
    id: 'ap-yemen-provider-mapping',
    sourceFamily: 'provider-structured',
    input: article('A wire update', 'A short briefing.', {
      provider: 'ap-news',
      language: 'en',
      candidates: [{ raw: 'Yemen', sourceField: 'rss-category', provider: 'ap-news', vocabularyUri: 'https://www.ap.org/topics/geography', facetHint: 'place' }],
    }),
    gold: { assignments: [assignment('yemen', 'place')], display: ['yemen'] },
    providerChecks: [{ provider: 'ap-news', sourceField: 'rss-category', raw: 'Yemen', expectedSlug: 'yemen' }],
  },
  {
    id: 'unknown-vocabulary-location-rejected',
    sourceFamily: 'provider-rejection',
    input: article('A wire update', 'A short briefing.', {
      provider: 'unknown-feed',
      language: 'en',
      candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'unknown-feed', vocabularyCode: 'glocations', facetHint: 'place' }],
    }),
    gold: { assignments: [], display: [] },
  },
  {
    id: 'sports-trade-near-match',
    sourceFamily: 'adversarial-near-match',
    input: article('Trump jokes about trying to redo a huge Luka Dončić trade', 'The NBA trade sent the superstar guard from the Mavericks.', { provider: 'sports-wire', language: 'en' }),
    gold: { assignments: [assignment('luka-doncic', 'person'), assignment('basketball', 'subject')], display: ['luka-doncic', 'basketball'] },
  },
  {
    id: 'ai-short-canonical-label',
    sourceFamily: 'subject-baseline',
    input: article('AI safety research expands into new safeguards', 'Researchers described an artificial intelligence evaluation.', { provider: 'tech-wire', language: 'en' }),
    gold: { assignments: [assignment('ai', 'subject')], display: ['ai'] },
  },
  {
    id: 'finance-banking-markets',
    sourceFamily: 'subject-baseline',
    input: article('Banking markets rise after financial policy update', 'Analysts track stocks and the economy.', { provider: 'finance-wire', language: 'en' }),
    gold: {
      assignments: [assignment('banking', 'subject'), assignment('markets', 'subject'), assignment('finance', 'subject'), assignment('economy', 'subject')],
      display: ['banking', 'markets', 'economy'],
    },
  },
  {
    id: 'french-locale-variance',
    sourceFamily: 'language-variance',
    input: article('La France annonce une nouvelle politique climatique', 'Le gouvernement présente la réforme.', { provider: 'fr-wire', language: 'fr' }),
    gold: {
      assignments: [assignment('france', 'place'), assignment('climate', 'subject'), assignment('government', 'subject')],
      display: ['france', 'climate', 'government'],
    },
  },
  {
    id: 'spanish-locale-variance',
    sourceFamily: 'language-variance',
    input: article('Elecciones en Francia anuncian una nueva ley', 'El gobierno presentó la reforma.', { provider: 'es-wire', language: 'es' }),
    gold: {
      assignments: [assignment('elections', 'subject'), assignment('france', 'place'), assignment('government', 'subject')],
      display: ['elections', 'france', 'government'],
    },
  },
  {
    id: 'arabic-locale-variance',
    sourceFamily: 'language-variance',
    input: article('خبر عاجل عن اليمن', 'الحكومة أعلنت التطورات', { provider: 'ar-wire', language: 'ar' }),
    gold: { assignments: [assignment('yemen', 'place'), assignment('government', 'subject')], display: ['yemen', 'government'] },
  },
  {
    id: 'dateline-origin-relation',
    sourceFamily: 'relation-semantics',
    input: article('Port seizure reported', 'Officials described the operation.', { provider: 'wire-article-text', language: 'en', dateline: 'Yemen — 13 September 2026' }),
    gold: { assignments: [assignment('yemen', 'place', 'originated-from')], display: [] },
  },
  {
    id: 'mentions-only-provider-candidate',
    sourceFamily: 'relation-semantics',
    input: article('A general update', 'A short briefing.', {
      provider: 'nyt-world',
      language: 'en',
      candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'nyt-world', vocabularyCode: 'glocations', facetHint: 'place', relationHint: 'mentions' }],
    }),
    gold: { assignments: [assignment('iran', 'place', 'mentions')], display: [] },
  },
  {
    id: 'generic-direct-subject-is-not-filler',
    sourceFamily: 'generic-boundary',
    input: article('Technology policy update', 'Technology companies outlined the change.', { provider: 'tech-wire', language: 'en' }),
    gold: { assignments: [assignment('technology', 'subject')], display: ['technology'] },
  },
  {
    id: 'feed-scope-must-not-leak',
    sourceFamily: 'leakage-adversarial',
    input: article('A plain wire update', 'A short briefing.', { provider: 'google-news', language: 'en' }),
    gold: { assignments: [], display: [] },
  },
  {
    id: 'unsupported-sparse-abstention',
    sourceFamily: 'sparse-abstention',
    input: article('A new development', 'No supported vocabulary here.', { provider: 'unknown-wire', language: 'en' }),
    gold: { assignments: [], display: [] },
  },
];

const CANONICAL_NEWS_V5_RAW_CORPUS: readonly CanonicalNewsV5CorpusCase[] = [
  ...CANONICAL_NEWS_V5_BASE_CORPUS,
  ...CANONICAL_NEWS_V5_EXPANSION,
];

/**
 * Every checked-in case has been visible to repository authors and is therefore
 * regression material, never release holdout evidence. A future coordinator
 * must populate the required held-out and composition matrix without exposing
 * descriptive IDs or expected labels to reviewers.
 */
export const CANONICAL_NEWS_V5_CORPUS_PROTOCOL = {
  version: '2026-09-14-r5',
  thresholdsFrozen: false,
  minimumCases: 100,
  minimumHeldOutCases: 50,
  targetCases: 600,
  targetHeldOutCases: 300,
  annotationStatus: 'single-reviewer-baseline',
  independentReviewRequired: true,
  checkedInProvenance: 'required-and-sensitive-content-forbidden',
  duplicatePolicy: 'case ids and normalized article inputs must be unique across splits',
  splitPolicy: 'checked-in/exposed cases are regression-only; fresh story groups are required for release holdout',
  samplingMatrix: [
    { dimension: 'language', value: 'en', minimumCases: 240 },
    { dimension: 'language', value: 'es', minimumCases: 30 },
    { dimension: 'language', value: 'fr', minimumCases: 30 },
    { dimension: 'language', value: 'ar', minimumCases: 30 },
    { dimension: 'provider', value: 'nyt-world', minimumCases: 20 },
    { dimension: 'provider', value: 'ap-news', minimumCases: 20 },
    { dimension: 'provider', value: 'guardian-world', minimumCases: 20 },
    { dimension: 'provider', value: 'google-news', minimumCases: 20 },
    { dimension: 'facet', value: 'subject', minimumCases: 150 },
    { dimension: 'facet', value: 'place', minimumCases: 100 },
    { dimension: 'facet', value: 'person', minimumCases: 30 },
    { dimension: 'facet', value: 'organization', minimumCases: 30 },
    { dimension: 'facet', value: 'company', minimumCases: 30 },
    { dimension: 'facet', value: 'event', minimumCases: 30 },
    { dimension: 'relation', value: 'about', minimumCases: 300 },
    { dimension: 'relation', value: 'mentions', minimumCases: 60 },
    { dimension: 'relation', value: 'located-at', minimumCases: 40 },
    { dimension: 'relation', value: 'originated-from', minimumCases: 40 },
    { dimension: 'provenance', value: 'sanitized-published', minimumCases: 300 },
  ],
} as const;

export const CANONICAL_NEWS_V5_CORPUS: readonly CanonicalNewsV5CorpusCase[] = CANONICAL_NEWS_V5_RAW_CORPUS.map((item) => {
  const assignments = item.gold.assignments.map((gold) => annotateGoldAssignment(item, gold));
  const validAbstention = item.gold.validAbstention ?? assignments.length === 0;
  const annotationRecord = item.annotationRecord || createSingleReviewerAnnotationRecord({
    reviewerId: 'repository-baseline-author',
    reviewContext: {
      method: 'repository-authored',
      independent: false,
      predictionExposure: 'known',
    },
    assignments,
    display: item.gold.display,
    validAbstention,
    notes: 'Repository-safe authored baseline; independent second annotation is pending.',
  });
  return {
    ...item,
    storyGroupId: item.storyGroupId || `story:${item.id}`,
    split: 'regression',
    provenance: item.provenance || {
    kind: item.sourceFamily === 'screenshot-adversarial' ? 'screenshot-derived' as const : 'authored-synthetic' as const,
    reference: `corpus:${item.id}`,
    rightsBasis: 'repository-authored' as const,
    sensitive: false,
    notes: 'Short repository-authored or sanitized scenario; no publisher article body or live user data is checked in.',
    },
    gold: {
      ...item.gold,
      assignments,
      validAbstention,
    },
    annotationRecord,
    annotation: item.annotation || {
    status: 'single-reviewer' as const,
    reviewerCount: 1,
    disagreement: 'not-assessed' as const,
    notes: 'Repository-safe authored baseline; independent second annotation is pending.',
    },
  };
});
