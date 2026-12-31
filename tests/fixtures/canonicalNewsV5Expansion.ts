import type {
  ArticleConceptFacet,
  ArticleConceptRelation,
  ArticleTopicInput,
} from '../../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import type {
  CanonicalNewsV5CorpusCase,
  CanonicalNewsV5GoldAssignment,
} from '../../src/features/global-feed/runtime/canonical-news/canonicalNewsV5Evaluation';

type GoldSeed = {
  slug: string;
  facet: ArticleConceptFacet;
  relation?: ArticleConceptRelation;
};

type Seed = {
  id: string;
  sourceFamily: string;
  input: ArticleTopicInput;
  gold: readonly GoldSeed[];
};

const assignment = ({ slug, facet, relation = 'about' }: GoldSeed): CanonicalNewsV5GoldAssignment => ({
  slug,
  facet,
  relation,
});

const textInput = (title: string, snippet: string, provider: string, language = 'en'): ArticleTopicInput => ({
  title,
  snippet,
  provider,
  language,
});

/**
 * A deliberately separate, repository-safe expansion set.  The cases are
 * authored short dispatches rather than copied publisher bodies.  They are
 * kept data-driven so adding a case requires a title, source slice, split and
 * gold annotation in one place; no runtime classifier logic is hidden here.
 */
const ENGLISH_SUBJECTS: Array<{ slug: string; facet: ArticleConceptFacet; labels: [string, string] }> = [
  { slug: 'ai', facet: 'subject', labels: ['AI safety review', 'Artificial intelligence safeguards briefing'] },
  { slug: 'cybersecurity', facet: 'subject', labels: ['Cybersecurity response update', 'Cybersecurity defenders publish guidance'] },
  { slug: 'technology', facet: 'subject', labels: ['Technology standards briefing', 'Technology sector policy update'] },
  { slug: 'data-privacy', facet: 'subject', labels: ['Data privacy rule takes effect', 'Data privacy watchdog issues review'] },
  { slug: 'climate', facet: 'subject', labels: ['Climate assessment released', 'Climate adaptation plan advances'] },
  { slug: 'health', facet: 'subject', labels: ['Health services report', 'Health officials publish findings'] },
  { slug: 'finance', facet: 'subject', labels: ['Finance ministry briefing', 'Finance markets close higher'] },
  { slug: 'banking', facet: 'subject', labels: ['Banking oversight update', 'Banking regulators publish report'] },
  { slug: 'markets', facet: 'subject', labels: ['Markets digest policy news', 'Markets close after earnings'] },
  { slug: 'economy', facet: 'subject', labels: ['Economy outlook revised', 'Economy data prompts debate'] },
  { slug: 'insurance', facet: 'subject', labels: ['Insurance regulator proposes change', 'Insurance market briefing'] },
  { slug: 'business', facet: 'subject', labels: ['Business confidence report', 'Business leaders discuss costs'] },
  { slug: 'education', facet: 'subject', labels: ['Education funding report', 'Education officials announce program'] },
  { slug: 'religion', facet: 'subject', labels: ['Religion and community forum', 'Religion leaders issue statement'] },
  { slug: 'culture', facet: 'subject', labels: ['Culture institutions reopen', 'Culture funding announcement'] },
  { slug: 'fitness', facet: 'subject', labels: ['Fitness research briefing', 'Fitness coaches share guidance'] },
  { slug: 'labor', facet: 'subject', labels: ['Labor negotiations continue', 'Labor report tracks wages'] },
  { slug: 'transportation', facet: 'subject', labels: ['Transportation safety review', 'Transportation agency publishes plan'] },
  { slug: 'sports', facet: 'subject', labels: ['Sports federation update', 'Sports officials publish schedule'] },
  { slug: 'basketball', facet: 'subject', labels: ['Basketball league briefing', 'Basketball trade report'] },
];

const englishCases: Seed[] = ENGLISH_SUBJECTS.flatMap((spec, index) => spec.labels.map((title, variant) => ({
  id: `stratified-english-${spec.slug}-${variant + 1}`,
  sourceFamily: 'stratified-english-text',
  input: textInput(title, `A source dispatch describes the ${spec.slug} issue without additional named concepts.`, `english-source-${(index % 5) + 1}`),
  gold: [
    assignment(spec),
    ...(spec.slug === 'finance' && variant === 1 ? [assignment({ slug: 'markets', facet: 'subject' })] : []),
  ],
})));

const PROVIDER_CASES: Seed[] = [
  { id: 'stratified-nyt-iran', sourceFamily: 'stratified-provider-metadata', input: { title: 'A wire dispatch', snippet: 'A short provider-controlled briefing.', provider: 'nyt-world', language: 'en', candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'nyt-world', vocabularyCode: 'glocations', facetHint: 'place' }] }, gold: [assignment({ slug: 'iran', facet: 'place' })] },
  { id: 'stratified-nyt-yemen', sourceFamily: 'stratified-provider-metadata', input: { title: 'A second wire dispatch', snippet: 'A short provider-controlled briefing.', provider: 'nyt-world', language: 'en', candidates: [{ raw: 'Yemen', sourceField: 'rss-category', provider: 'nyt-world', vocabularyCode: 'glocations', facetHint: 'place' }] }, gold: [assignment({ slug: 'yemen', facet: 'place' })] },
  { id: 'stratified-nyt-france', sourceFamily: 'stratified-provider-metadata', input: { title: 'A third wire dispatch', snippet: 'A short provider-controlled briefing.', provider: 'nyt-world', language: 'en', candidates: [{ raw: 'France', sourceField: 'rss-category', provider: 'nyt-world', vocabularyCode: 'glocations', facetHint: 'place' }] }, gold: [assignment({ slug: 'france', facet: 'place' })] },
  { id: 'stratified-nyt-gaza', sourceFamily: 'stratified-provider-metadata', input: { title: 'A fourth wire dispatch', snippet: 'A short provider-controlled briefing.', provider: 'nyt-world', language: 'en', candidates: [{ raw: 'Gaza', sourceField: 'rss-category', provider: 'nyt-world', vocabularyCode: 'glocations', facetHint: 'place' }] }, gold: [assignment({ slug: 'gaza', facet: 'place' })] },
  { id: 'stratified-schema-climate', sourceFamily: 'stratified-provider-metadata', input: { title: 'A structured article', snippet: 'A short provider-controlled briefing.', provider: 'schema.org', language: 'en', candidates: [{ raw: 'climate', sourceField: 'jsonld-keywords', provider: 'schema.org', vocabularyUri: 'https://schema.org/keywords', facetHint: 'subject' }] }, gold: [assignment({ slug: 'climate', facet: 'subject' })] },
  { id: 'stratified-schema-ai', sourceFamily: 'stratified-provider-metadata', input: { title: 'A second structured article', snippet: 'A short provider-controlled briefing.', provider: 'schema.org', language: 'en', candidates: [{ raw: 'AI', sourceField: 'jsonld-keywords', provider: 'schema.org', vocabularyUri: 'https://schema.org/keywords', facetHint: 'subject' }] }, gold: [assignment({ slug: 'ai', facet: 'subject' })] },
  { id: 'stratified-schema-technology', sourceFamily: 'stratified-provider-metadata', input: { title: 'A third structured article', snippet: 'A short provider-controlled briefing.', provider: 'schema.org', language: 'en', candidates: [{ raw: 'technology', sourceField: 'jsonld-about', provider: 'schema.org', vocabularyUri: 'https://schema.org/about', facetHint: 'subject' }] }, gold: [assignment({ slug: 'technology', facet: 'subject' })] },
  { id: 'stratified-iptc-elections', sourceFamily: 'stratified-provider-metadata', input: { title: 'An IPTC dispatch', snippet: 'A short provider-controlled briefing.', provider: 'iptc-feed', language: 'en', candidates: [{ raw: 'elections', sourceField: 'publisher-keyword', provider: 'iptc-feed', vocabularyUri: 'https://iptc.org/newscodes', facetHint: 'subject' }] }, gold: [assignment({ slug: 'elections', facet: 'subject' })] },
  { id: 'stratified-iptc-human-rights', sourceFamily: 'stratified-provider-metadata', input: { title: 'A second IPTC dispatch', snippet: 'A short provider-controlled briefing.', provider: 'iptc-feed', language: 'en', candidates: [{ raw: 'human rights', sourceField: 'publisher-keyword', provider: 'iptc-feed', vocabularyUri: 'https://iptc.org/newscodes', facetHint: 'subject' }] }, gold: [assignment({ slug: 'human-rights', facet: 'subject' })] },
  { id: 'stratified-guardian-climate', sourceFamily: 'stratified-provider-metadata', input: { title: 'A Guardian dispatch', snippet: 'A short provider-controlled briefing.', provider: 'guardian-world', language: 'en', candidates: [{ raw: 'climate', sourceField: 'jsonld-keywords', provider: 'guardian-world', vocabularyUri: 'https://www.theguardian.com/keyword', facetHint: 'subject' }] }, gold: [assignment({ slug: 'climate', facet: 'subject' })] },
  { id: 'stratified-ap-israel', sourceFamily: 'stratified-provider-metadata', input: { title: 'An AP dispatch', snippet: 'A short provider-controlled briefing.', provider: 'ap-news', language: 'en', candidates: [{ raw: 'Israel', sourceField: 'rss-category', provider: 'ap-news', vocabularyUri: 'https://ap.org/topics/geography', facetHint: 'place' }] }, gold: [assignment({ slug: 'israel', facet: 'place' })] },
  { id: 'stratified-ap-nigeria', sourceFamily: 'stratified-provider-metadata', input: { title: 'A second AP dispatch', snippet: 'A short provider-controlled briefing.', provider: 'ap-news', language: 'en', candidates: [{ raw: 'Nigeria', sourceField: 'rss-category', provider: 'ap-news', vocabularyUri: 'https://ap.org/topics/geography', facetHint: 'place' }] }, gold: [assignment({ slug: 'nigeria', facet: 'place' })] },
];

const MULTILINGUAL_CASES: Seed[] = [
  { id: 'stratified-france-french-climate', sourceFamily: 'stratified-language-variance', input: textInput('La France renforce sa politique climatique', 'Le gouvernement annonce une réforme.', 'fr-wire-expanded', 'fr'), gold: [assignment({ slug: 'france', facet: 'place' }), assignment({ slug: 'climate', facet: 'subject' }), assignment({ slug: 'government', facet: 'subject' })] },
  { id: 'stratified-france-french-elections', sourceFamily: 'stratified-language-variance', input: textInput('Le gouvernement français prépare une réforme des élections', 'La France présente le nouveau plan.', 'fr-wire-expanded', 'fr'), gold: [assignment({ slug: 'government', facet: 'subject' }), assignment({ slug: 'elections', facet: 'subject' }), assignment({ slug: 'france', facet: 'place' })] },
  { id: 'stratified-spanish-france-election', sourceFamily: 'stratified-language-variance', input: textInput('Elecciones en Francia anuncian una nueva ley', 'El gobierno presentó la reforma.', 'es-wire-expanded', 'es'), gold: [assignment({ slug: 'elections', facet: 'subject' }), assignment({ slug: 'france', facet: 'place' }), assignment({ slug: 'government', facet: 'subject' })] },
  { id: 'stratified-spanish-climate', sourceFamily: 'stratified-language-variance', input: textInput('Francia debate una nueva política climática', 'El gobierno explicó el plan.', 'es-wire-expanded', 'es'), gold: [assignment({ slug: 'france', facet: 'place' }), assignment({ slug: 'climate', facet: 'subject' }), assignment({ slug: 'government', facet: 'subject' })] },
  { id: 'stratified-arabic-yemen', sourceFamily: 'stratified-language-variance', input: textInput('خبر عاجل عن اليمن', 'الحكومة أعلنت التطورات.', 'ar-wire-expanded', 'ar'), gold: [assignment({ slug: 'yemen', facet: 'place' }), assignment({ slug: 'government', facet: 'subject' })] },
  // “Humanitarian situation” is not specific enough to assert the separate
  // Human Rights concept; keep this held-out case evidence-honest.
  { id: 'stratified-arabic-gaza', sourceFamily: 'stratified-language-variance', input: textInput('تطورات جديدة في غزة', 'تقارير عن الوضع الإنساني.', 'ar-wire-expanded', 'ar'), gold: [assignment({ slug: 'gaza', facet: 'place' })] },
  { id: 'stratified-german-france', sourceFamily: 'stratified-language-variance', input: textInput('Frankreich kündigt neue Klimapolitik an', 'Die Regierung stellt die Reform vor.', 'de-wire-expanded', 'de'), gold: [assignment({ slug: 'france', facet: 'place' }), assignment({ slug: 'climate', facet: 'subject' }), assignment({ slug: 'government', facet: 'subject' })] },
  { id: 'stratified-portuguese-yemen', sourceFamily: 'stratified-language-variance', input: textInput('Novos relatos sobre o Iêmen', 'Autoridades discutem a crise.', 'pt-wire-expanded', 'pt'), gold: [assignment({ slug: 'yemen', facet: 'place' })] },
  { id: 'stratified-turkish-israel', sourceFamily: 'stratified-language-variance', input: textInput('İsrail hakkında yeni gelişmeler', 'Hükümet açıklama yaptı.', 'tr-wire-expanded', 'tr'), gold: [assignment({ slug: 'israel', facet: 'place' }), assignment({ slug: 'government', facet: 'subject' })] },
  { id: 'stratified-english-locale-override', sourceFamily: 'stratified-language-variance', input: textInput('Yemen shipping report', 'A provider reports a new route.', 'locale-control', 'en'), gold: [assignment({ slug: 'yemen', facet: 'place' })] },
];

const ABSTENTION_CASES: Seed[] = [
  { id: 'stratified-abstain-nottingham', sourceFamily: 'stratified-abstention-adversarial', input: textInput('Nottingham council publishes routine notice', 'The local administration shared a schedule.', 'unknown-wire-1'), gold: [] },
  { id: 'stratified-abstain-israelite', sourceFamily: 'stratified-abstention-adversarial', input: textInput('Israelite heritage exhibit opens downtown', 'A museum described the exhibit.', 'unknown-wire-2'), gold: [] },
  { id: 'stratified-abstain-trade-winds', sourceFamily: 'stratified-abstention-adversarial', input: textInput('Trade winds shift near the coast', 'Meteorologists described a weather pattern.', 'unknown-wire-3'), gold: [] },
  { id: 'stratified-abstain-researcher', sourceFamily: 'stratified-abstention-adversarial', input: textInput('Researcher joins a local archive', 'The institution announced a staffing change.', 'unknown-wire-4'), gold: [] },
  { id: 'stratified-abstain-world-headlines', sourceFamily: 'stratified-abstention-adversarial', input: textInput('World headlines digest', 'A short index without a supported topic.', 'unknown-wire-5'), gold: [] },
  { id: 'stratified-abstain-google-feed', sourceFamily: 'stratified-abstention-adversarial', input: textInput('A plain Google News update', 'A short briefing with no supported vocabulary.', 'google-news'), gold: [] },
  { id: 'stratified-abstain-unknown-iran', sourceFamily: 'stratified-abstention-adversarial', input: { title: 'A generic provider update', snippet: 'The provider supplied an untrusted location field.', provider: 'unknown-feed', language: 'en', candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'unknown-feed', vocabularyCode: 'glocations', facetHint: 'place' }] }, gold: [] },
  { id: 'stratified-abstain-unknown-yemen', sourceFamily: 'stratified-abstention-adversarial', input: { title: 'Another generic provider update', snippet: 'The provider supplied an untrusted location field.', provider: 'unknown-feed', language: 'en', candidates: [{ raw: 'Yemen', sourceField: 'rss-category', provider: 'unknown-feed', vocabularyCode: 'glocations', facetHint: 'place' }] }, gold: [] },
  { id: 'stratified-abstain-policy-label', sourceFamily: 'stratified-abstention-adversarial', input: textInput('Policy desk routine index', 'A generic desk label is not article evidence.', 'unknown-wire-6'), gold: [] },
  { id: 'stratified-abstain-center-label', sourceFamily: 'stratified-abstention-adversarial', input: textInput('Center section routine index', 'A layout label is not article evidence.', 'unknown-wire-7'), gold: [] },
  { id: 'stratified-abstain-source-name', sourceFamily: 'stratified-abstention-adversarial', input: textInput('Publisher source-name only', 'A source label without article content.', 'unknown-wire-8'), gold: [] },
  { id: 'stratified-abstain-empty-context', sourceFamily: 'stratified-abstention-adversarial', input: textInput('Routine bulletin', 'No supported vocabulary is present.', 'unknown-wire-9'), gold: [] },
];

const toCorpusCase = (seed: Seed): CanonicalNewsV5CorpusCase => ({
  id: seed.id,
  sourceFamily: seed.sourceFamily,
  split: 'regression',
  input: seed.input,
  gold: {
    assignments: seed.gold.map(assignment),
    display: seed.gold.filter((item) => item.relation === undefined || item.relation === 'about').slice(0, 3).map((item) => item.slug),
  },
});

export const CANONICAL_NEWS_V5_EXPANSION: readonly CanonicalNewsV5CorpusCase[] = [
  ...englishCases,
  ...PROVIDER_CASES,
  ...MULTILINGUAL_CASES,
  ...ABSTENTION_CASES,
].map(toCorpusCase);
