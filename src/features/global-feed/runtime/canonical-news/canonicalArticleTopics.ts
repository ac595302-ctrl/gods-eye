import {selectArticleTopicDisplay} from './articleTopicDisplaySelection';
import {CANONICAL_NEWS_MAX_TOPIC_ASSIGNMENTS} from '../../../../types/canonicalNews';
import { ARTICLE_CONCEPT_EXTENSION, EXTENSION_CASE_RULES, EXTENSION_EXCLUSIONS, EXTENSION_SPORTS_HOMOGRAPHS } from './articleConceptExtension';
import { stableHash } from '../../../../utils/stableHash';
import {
  defaultArticleTopicRelation,
  isQualifiedArticleTopicMetadata,
} from './canonicalArticleTopicProviders';

/**
 * Canonical News concept classification is deliberately a synchronous,
 * evidence-first pass. It is the only live article-concept authority: feed
 * scope labels, publisher identity, and map coordinates are not article
 * concepts and never enter this API as plain strings.
 */
export const ARTICLE_TOPIC_VERSION = 5 as const;
export const ARTICLE_TOPIC_SCHEMA_VERSION = 5 as const;
export const ARTICLE_TOPIC_CLASSIFIER_VERSION = 'gods-eye-article-concepts/5.8.0' as const;
// Envelopes from these classifiers stay readable with their original evidence (5.6 changed
// display selection only). 5.7 narrowed the text rules of the concepts below, so an older
// text match for one of them may be a known misfire and is reclassified instead.
// 5.8 only added concepts (articleConceptExtension.ts): a card with fewer than three tags is read again.
const COMPATIBLE_CLASSIFIER_VERSIONS: readonly string[] = ['gods-eye-article-concepts/5.7.0', 'gods-eye-article-concepts/5.6.0', 'gods-eye-article-concepts/5.5.0'];
const TEXT_RULES_NARROWED_IN_CURRENT = new Set(['conflict']);
export const ARTICLE_TOPIC_TAXONOMY_VERSION = 'gods-eye-curated/2026-09-22' as const;
export const ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION = 'gods-eye-provider-mappings/2026-09-18-r3' as const;
export const ARTICLE_TOPIC_DISPLAY_LIMIT = 3 as const;

const MAX_TITLE = 320;
const MAX_SNIPPET = 1_200;
const MAX_BODY = 2_000;
const MAX_DATALINE = 240;
const MAX_CANDIDATES = 24;
const MAX_CANDIDATE_TEXT = 240;
const MAX_ASSIGNMENTS = CANONICAL_NEWS_MAX_TOPIC_ASSIGNMENTS;
const MAX_EVIDENCE = 32;
const MAX_EVIDENCE_TEXT = 320;
const EVIDENCE_FIELD_LIMITS: Record<ArticleTopicEvidenceField, number> = {
  title: MAX_TITLE,
  snippet: MAX_SNIPPET,
  body: MAX_BODY,
  dateline: MAX_DATALINE,
  'rss-category': MAX_CANDIDATE_TEXT,
  'publisher-keyword': MAX_CANDIDATE_TEXT,
  'jsonld-about': MAX_CANDIDATE_TEXT,
  'jsonld-content-location': MAX_CANDIDATE_TEXT,
  'jsonld-keywords': MAX_CANDIDATE_TEXT,
};

export type ArticleConceptFacet = 'subject' | 'place' | 'person' | 'organization' | 'company' | 'event';
export type ArticleConceptRelation = 'about' | 'mentions' | 'located-at' | 'originated-from';
export type ArticleConceptMethod = 'manual-review' | 'publisher-controlled' | 'deterministic-text' | 'deterministic-rule' | 'model-assisted';
export type ArticleTopicClassificationStatus = 'ready' | 'needs-review' | 'unavailable';
export type ArticleTopicEvidenceStrength = 'very-high' | 'high' | 'medium' | 'low';

export type ArticleTopicEvidenceField =
  | 'title'
  | 'snippet'
  | 'body'
  | 'dateline'
  | 'rss-category'
  | 'publisher-keyword'
  | 'jsonld-about'
  | 'jsonld-content-location'
  | 'jsonld-keywords';

// Descriptive alias retained for Reader classifier compatibility. The current
// envelope intentionally has no policy-generated evidence field.
export type ArticleTopicField = ArticleTopicEvidenceField;

export type ArticleTopicCandidate = {
  raw: string;
  normalized?: string;
  provider?: string;
  sourceField: Exclude<ArticleTopicEvidenceField, 'title' | 'snippet' | 'body'>;
  vocabularyUri?: string;
  vocabularyCode?: string;
  language?: string;
  order?: number;
  facetHint?: ArticleConceptFacet;
  relationHint?: ArticleConceptRelation;
  relevance?: number;
  confidence?: number;
};

export type ArticleTopicInput = {
  title: string;
  snippet?: string;
  body?: string;
  dateline?: string;
  candidates?: readonly ArticleTopicCandidate[];
  language?: string;
  provider?: string;
};

export type ArticleTopicRegistryEntry = {
  id: string;
  slug: string;
  label: string;
  conceptUri: string;
  facet: ArticleConceptFacet;
  aliases: string[];
  parentIds: string[];
  specificity: number;
  displayEligible: boolean;
  generic?: boolean;
};

export type ArticleTopicEvidence = {
  id: string;
  field: ArticleTopicEvidenceField;
  text: string;
  provider: string;
  vocabularyUri?: string;
  vocabularyCode?: string;
  language?: string;
  start?: number;
  end?: number;
  order?: number;
};

export type ArticleTopicAssignment = {
  // Stable local identifier retained for existing persistence/diagnostic APIs.
  id: string;
  slug: string;
  label: string;
  conceptUri: string;
  canonicalId: string;
  facet: ArticleConceptFacet;
  relation: ArticleConceptRelation;
  displayLabelHint?: string;
  method: ArticleConceptMethod;
  creator: string;
  why: string;
  evidenceIds: string[];
  parentUris: string[];
  derivedFromUris: string[];
  // Only present when a provider supplied a score; deterministic scores are
  // not probabilities.
  relevance?: number;
  confidence?: number;
  scoreOrigin?: 'provider' | 'calibrated-v5';
  evidenceStrength: ArticleTopicEvidenceStrength;
  taxonomyVersion: string;
  classifierVersion: string;
};

export type ArticleTopicResult = {
  schemaVersion: typeof ARTICLE_TOPIC_SCHEMA_VERSION;
  // Numeric alias retained as the current schema marker for existing callers.
  version: typeof ARTICLE_TOPIC_VERSION;
  classifierVersion: string;
  taxonomyVersion: string;
  providerMappingVersion: string;
  inputRevisionDigest: string;
  sourceTextRevisionDigest: string;
  language: string;
  evidence: ArticleTopicEvidence[];
  assignments: ArticleTopicAssignment[];
  displayConceptUris: string[];
  classificationStatus: ArticleTopicClassificationStatus;
  // String alias retained so existing review surfaces can read the current status.
  status: ArticleTopicClassificationStatus;
  displayCoverage: 0 | 1 | 2 | 3;
  reasonCodes: string[];
};

type ConceptSpec = readonly [
  id: string,
  slug: string,
  label: string,
  facet: ArticleConceptFacet,
  aliases: readonly string[],
  parentIds?: readonly string[],
  specificity?: number,
  displayEligible?: boolean,
  generic?: boolean,
];

const concept = (
  id: string,
  slug: string,
  label: string,
  facet: ArticleConceptFacet,
  aliases: readonly string[],
  parentIds: readonly string[] = [],
  specificity = 60,
  displayEligible = true,
  generic = false,
): ConceptSpec => [id, slug, label, facet, aliases, parentIds, specificity, displayEligible, generic];

/**
 * A deliberately small, reviewed extension authority. It uses stable
 * project-owned URIs now; a pinned IPTC/ISO generator can extend this table in
 * a later release without changing article identity or consumer semantics.
 */
const ARTICLE_CONCEPT_SPECS: readonly ConceptSpec[] = [
  // Places. Nationality adjectives are intentionally absent from aliases.
  concept('middle-east', 'middle-east', 'Middle East', 'place', ['middle east', 'middleeast', 'middle-eastern'], [], 48, true, true),
  concept('africa', 'africa', 'Africa', 'place', ['africa'], [], 32, true, true),
  concept('north-africa', 'north-africa', 'North Africa', 'place', ['north africa'], ['africa'], 52),
  concept('europe', 'europe', 'Europe', 'place', ['europe'], [], 32, true, true),
  concept('asia-pacific', 'asia-pacific', 'Asia-Pacific', 'place', ['asia-pacific', 'asia pacific', 'apac'], [], 42),
  concept('indo-pacific', 'indo-pacific', 'Indo-Pacific', 'place', ['indo-pacific', 'indo pacific'], [], 45),
  concept('united-states', 'united-states', 'United States', 'place', ['united states', 'u.s.', 'us', 'usa', 'u.s.a.'], [], 68),
  concept('latin-america', 'latin-america', 'Latin America', 'place', ['latin america', 'latam'], [], 45),
  concept('south-africa', 'south-africa', 'South Africa', 'place', ['south africa'], ['africa'], 86),
  concept('niger', 'niger', 'Niger', 'place', ['niger'], ['africa'], 86),
  concept('nigeria', 'nigeria', 'Nigeria', 'place', ['nigeria'], ['africa'], 86),
  concept('kenya', 'kenya', 'Kenya', 'place', ['kenya'], ['africa'], 86),
  concept('egypt', 'egypt', 'Egypt', 'place', ['egypt'], ['north-africa'], 88),
  concept('sudan', 'sudan', 'Sudan', 'place', ['sudan'], ['africa'], 86),
  concept('south-sudan', 'south-sudan', 'South Sudan', 'place', ['south sudan'], ['africa'], 88),
  concept('ethiopia', 'ethiopia', 'Ethiopia', 'place', ['ethiopia'], ['africa'], 86),
  concept('somalia', 'somalia', 'Somalia', 'place', ['somalia'], ['africa'], 86),
  concept('china', 'china', 'China', 'place', ['china'], [], 82),
  concept('beijing', 'beijing', 'Beijing', 'place', ['beijing'], ['china'], 90),
  concept('taiwan', 'taiwan', 'Taiwan', 'place', ['taiwan'], [], 86),
  concept('japan', 'japan', 'Japan', 'place', ['japan'], [], 84),
  concept('south-korea', 'south-korea', 'South Korea', 'place', ['south korea', 'republic of korea'], [], 86),
  concept('north-korea', 'north-korea', 'North Korea', 'place', ['north korea', 'dprk'], [], 86),
  concept('india', 'india', 'India', 'place', ['india'], [], 84),
  concept('pakistan', 'pakistan', 'Pakistan', 'place', ['pakistan'], [], 86),
  concept('afghanistan', 'afghanistan', 'Afghanistan', 'place', ['afghanistan'], [], 86),
  concept('australia', 'australia', 'Australia', 'place', ['australia'], [], 84),
  concept('canada', 'canada', 'Canada', 'place', ['canada'], [], 84),
  concept('greenland', 'greenland', 'Greenland', 'place', ['greenland'], [], 88),
  concept('mexico', 'mexico', 'Mexico', 'place', ['mexico', 'méxico'], ['latin-america'], 84),
  concept('brazil', 'brazil', 'Brazil', 'place', ['brazil', 'brasil'], ['latin-america'], 84),
  concept('venezuela', 'venezuela', 'Venezuela', 'place', ['venezuela'], ['latin-america'], 86),
  concept('cuba', 'cuba', 'Cuba', 'place', ['cuba'], ['latin-america'], 86),
  concept('colombia', 'colombia', 'Colombia', 'place', ['colombia'], ['latin-america'], 86),
  concept('russia', 'russia', 'Russia', 'place', ['russia'], [], 82),
  concept('moscow', 'moscow', 'Moscow', 'place', ['moscow'], ['russia'], 90),
  concept('ukraine', 'ukraine', 'Ukraine', 'place', ['ukraine'], ['europe'], 84),
  concept('kyiv', 'kyiv', 'Kyiv', 'place', ['kyiv', 'kiev'], ['ukraine'], 92),
  concept('united-kingdom', 'united-kingdom', 'United Kingdom', 'place', ['united kingdom', 'uk', 'u.k.', 'britain', 'great britain'], ['europe'], 84),
  concept('london', 'london', 'London', 'place', ['london'], ['united-kingdom'], 90),
  concept('france', 'france', 'France', 'place', ['france', 'francia', 'frankreich'], ['europe'], 84),
  concept('germany', 'germany', 'Germany', 'place', ['germany', 'deutschland'], ['europe'], 84),
  concept('italy', 'italy', 'Italy', 'place', ['italy', 'italia'], ['europe'], 84),
  concept('spain', 'spain', 'Spain', 'place', ['spain', 'españa'], ['europe'], 84),
  concept('poland', 'poland', 'Poland', 'place', ['poland'], ['europe'], 84),
  concept('iran', 'iran', 'Iran', 'place', ['iran'], ['middle-east'], 88),
  concept('tehran', 'tehran', 'Tehran', 'place', ['tehran'], ['iran'], 92),
  concept('israel', 'israel', 'Israel', 'place', ['israel', 'israil'], ['middle-east'], 88),
  concept('tel-aviv', 'tel-aviv', 'Tel Aviv', 'place', ['tel aviv'], ['israel'], 92),
  concept('palestine', 'palestine', 'Palestine', 'place', ['palestine'], ['middle-east'], 84),
  concept('gaza', 'gaza', 'Gaza', 'place', ['gaza', 'غزة'], ['palestine'], 94),
  concept('west-bank', 'west-bank', 'West Bank', 'place', ['west bank'], ['palestine'], 92),
  concept('lebanon', 'lebanon', 'Lebanon', 'place', ['lebanon'], ['middle-east'], 88),
  concept('beirut', 'beirut', 'Beirut', 'place', ['beirut'], ['lebanon'], 92),
  concept('syria', 'syria', 'Syria', 'place', ['syria'], ['middle-east'], 88),
  concept('damascus', 'damascus', 'Damascus', 'place', ['damascus'], ['syria'], 92),
  concept('iraq', 'iraq', 'Iraq', 'place', ['iraq'], ['middle-east'], 88),
  concept('baghdad', 'baghdad', 'Baghdad', 'place', ['baghdad'], ['iraq'], 92),
  concept('yemen', 'yemen', 'Yemen', 'place', ['yemen', 'اليمن', 'iêmen', 'iemen'], ['middle-east'], 90),
  concept('sanaa', 'sanaa', 'Sanaa', 'place', ['sanaa'], ['yemen'], 92),
  concept('red-sea', 'red-sea', 'Red Sea', 'place', ['red sea'], ['middle-east'], 88),
  concept('bab-al-mandab', 'bab-al-mandab', 'Bab al-Mandab', 'place', ['bab al-mandab', 'bab-al-mandab', 'bab al-mandab strait'], ['red-sea'], 96),
  concept('saudi-arabia', 'saudi-arabia', 'Saudi Arabia', 'place', ['saudi arabia'], ['middle-east'], 88),
  concept('qatar', 'qatar', 'Qatar', 'place', ['qatar'], ['middle-east'], 88),
  concept('doha', 'doha', 'Doha', 'place', ['doha'], ['qatar'], 90),
  concept('paris', 'paris', 'Paris', 'place', ['paris'], ['france'], 90),

  // Subjects. Broad concepts remain useful only when directly evidenced;
  // they are never manufactured to fill a visual slot.
  concept('conflict', 'conflict', 'Conflict', 'subject', ['conflict', 'war', 'armed conflict', 'ceasefire'], [], 48, true, true),
  concept('diplomacy', 'diplomacy', 'Diplomacy', 'subject', ['diplomacy', 'diplomatic'], [], 58),
  concept('elections', 'elections', 'Elections', 'subject', ['election', 'elections', 'ballot', 'voting', 'élections', 'elecciones', 'eleições', 'wahlen', 'seçimler', 'الانتخابات'], [], 66),
  concept('government', 'government', 'Government', 'subject', ['government', 'legislature', 'parliament', 'congress', 'gouvernement', 'gobierno', 'governo', 'regierung', 'hükümet', 'الحكومة'], [], 40, true, true),
  concept('politics', 'politics', 'Politics', 'subject', ['politics', 'political', 'democrat', 'democrats', 'republican', 'republicans', 'president', 'presidential'], [], 46, true, true),
  concept('law-justice', 'law-justice', 'Law & Justice', 'subject', ['justice', 'court', 'courts', 'lawsuit', 'legal system', 'judge', 'judges'], [], 62),
  concept('corruption', 'corruption', 'Corruption', 'subject', ['corruption', 'bribery'], [], 78),
  concept('organized-crime', 'organized-crime', 'Organized Crime', 'subject', ['organized crime', 'organised crime', 'cartel'], [], 86),
  concept('public-safety', 'public-safety', 'Public Safety', 'subject', ['public safety', 'emergency response', 'missing person'], [], 64),
  // A journalist being quoted or "telling reporters" is not a press-freedom
  // story; only restrictions on, or harm to, the press are.
  concept('press-freedom', 'press-freedom', 'Press Freedom', 'subject', [
    'press freedom', 'freedom of the press', 'media freedom', 'committee to protect journalists', 'reporters without borders',
    'media ban', 'press ban', 'press access', 'press pool', 'attacks on journalists', 'attacks on the press', 'killing of journalists',
    'jailed journalist', 'jailed journalists', 'detained journalist', 'detained journalists', 'imprisoned journalist', 'imprisoned journalists',
    'journalist detained', 'journalists detained', 'journalist jailed', 'journalists jailed', 'journalist arrested', 'journalists arrested',
    'journalist held', 'journalists held', 'journalist killed', 'journalists killed', 'banned journalists', 'journalists banned',
    'banned reporters', 'reporters banned', 'barred from the white house', 'banned from the white house',
    'blocked from the white house', 'barred from white house', 'banned from white house', 'blocked from white house',
    'press credentials',
  ], ['human-rights'], 72),
  concept('human-rights', 'human-rights', 'Human Rights', 'subject', ['human rights', 'civil rights', 'حقوق الإنسان'], [], 60),
  concept('health', 'health', 'Health', 'subject', ['health', 'public health'], [], 42, true, true),
  concept('food-allergies', 'food-allergies', 'Food Allergies', 'subject', ['food allergies', 'food allergy'], ['health'], 80),
  concept('food-safety', 'food-safety', 'Food Safety', 'subject', ['food safety', 'foodborne'], ['health'], 76),
  concept('pet-food', 'pet-food', 'Pet Food', 'subject', ['pet food', 'animal feed'], [], 82),
  concept('climate', 'climate', 'Climate', 'subject', ['climate', 'climate change', 'climatique', 'climática', 'climático', 'klima', 'klimapolitik'], [], 64),
  concept('energy', 'energy', 'Energy', 'subject', ['energy', 'renewables', 'oil and gas'], [], 60),
  concept('environment', 'environment', 'Environment', 'subject', ['environment', 'conservation'], [], 58, true, true),
  concept('technology', 'technology', 'Technology', 'subject', ['technology'], [], 38, true, true),
  concept('consumer-technology', 'consumer-technology', 'Consumer Technology', 'subject', ['consumer technology', 'consumer electronics', 'laptop', 'laptops', 'chromebook', 'chromebooks', 'googlebook', 'computer hardware', 'personal computer', 'display technology'], ['technology'], 82),
  concept('ai', 'ai', 'AI', 'subject', ['ai', 'a.i.', 'artificial intelligence', 'artificial-intelligence'], ['technology'], 78),
  concept('cybersecurity', 'cybersecurity', 'Cybersecurity', 'subject', ['cybersecurity', 'cyber security', 'cyberattack', 'cyber attack', 'hacking', 'hacker', 'hackers', 'ransomware'], ['technology'], 82),
  concept('critical-infrastructure', 'critical-infrastructure', 'Critical Infrastructure', 'subject', ['critical infrastructure', 'enterprise security'], ['cybersecurity'], 86),
  concept('data-privacy', 'data-privacy', 'Data Privacy', 'subject', ['data privacy', 'privacy breach'], ['technology'], 78),
  concept('science', 'science', 'Science', 'subject', ['science', 'scientific', 'scientist', 'scientists', 'scientific study', 'research study'], [], 42, true, true),
  // Bare "space" is ordinary English ("breathing space", "digital space").
  concept('space', 'space', 'Space', 'subject', [
    'spaceflight', 'space exploration', 'nasa', 'outer space', 'space station', 'international space station', 'space agency',
    'space race', 'space arms race', 'space weapons', 'weapons in space', 'into space', 'spacecraft', 'astronaut', 'astronauts',
    'space mission', 'space program', 'space programme', 'space force', 'space launch', 'rocket launch', 'moon landing',
    'moon mission', 'lunar mission', 'mars mission', 'earth orbit', 'earth’s orbit', 'low earth orbit',
    'black hole', 'black holes', 'astronomy', 'astronomer', 'astronomers', 'telescope', 'galaxies', 'exoplanet',
    'exoplanets', 'solar system',
  ], ['science'], 66),
  concept('fitness', 'fitness', 'Fitness', 'subject', ['fitness', 'workout', 'gym'], ['health'], 65),
  concept('clothing-care', 'clothing-care', 'Clothing Care', 'subject', ['laundry', 'workout clothes', 'gym clothes', 'hand washing clothes'], [], 84),
  concept('maritime-security', 'maritime-security', 'Maritime Security', 'subject', ['maritime security', 'shipping lane', 'shipping lanes', 'sea route', 'chokepoint', 'oil route'], ['conflict'], 86),
  concept('terrorism', 'terrorism', 'Terrorism', 'subject', ['terrorism', 'terror attacks', 'terror attack'], ['conflict'], 78),
  // A bare anniversary is only commemorative next to a commemorated event;
  // see COMMEMORATION_RULE.
  concept('memorials', 'memorials', 'Memorials & Remembrance', 'subject', ['memorial', 'memorials', 'remembrance', 'anniversary ceremony', 'anniversary ceremonies'], [], 82),
  concept('finance', 'finance', 'Finance', 'subject', ['finance', 'financial markets', 'financial policy'], [], 40, true, true),
  concept('banking', 'banking', 'Banking', 'subject', ['banking'], ['finance'], 70),
  concept('markets', 'markets', 'Markets', 'subject', ['markets', 'stocks', 'stock market', 'financial trading'], ['finance'], 68),
  concept('economy', 'economy', 'Economy', 'subject', ['economy', 'economic'], ['finance'], 52),
  concept('inflation', 'inflation', 'Inflation', 'subject', ['inflation', 'consumer prices', 'cost of living'], ['economy'], 78),
  concept('monetary-policy', 'monetary-policy', 'Monetary Policy', 'subject', ['monetary policy', 'interest rates', 'rate cut', 'rate cuts', 'rate hike', 'rate hikes'], ['economy'], 80),
  concept('central-banking', 'central-banking', 'Central Banking', 'subject', ['central bank', 'central banks', 'central banking', 'federal reserve', 'bank of england', 'european central bank'], ['finance'], 82),
  concept('international-trade', 'international-trade', 'International Trade', 'subject', ['international trade', 'trade policy', 'trade war', 'tariffs', 'import duties', 'export controls'], ['finance'], 76),
  concept('insurance', 'insurance', 'Insurance', 'subject', ['insurance', 'insurer'], ['finance'], 64),
  concept('captive-insurance', 'captive-insurance', 'Captive Insurance', 'subject', ['captive insurance', 'captive insurer'], ['insurance'], 88),
  concept('business', 'business', 'Business', 'subject', ['business', 'corporate'], [], 38, true, true),
  // Bare "strike" is overwhelmingly military, a goal, lightning, or a deal,
  // and bare "workers" appears in any story that involves employees. Only
  // phrases that name a labor relation are evidence.
  concept('labor', 'labor', 'Labor', 'subject', [
    'labor', 'labor union', 'labor unions', 'trade union', 'trade unions', 'union workers', 'union members', 'union leaders',
    'unionize', 'unionise', 'unionized', 'unionised', 'unionization', 'unionisation', 'collective bargaining',
    'labor dispute', 'labour dispute', 'labor rights', 'labour rights', 'workers rights', 'workers’ rights', 'worker rights',
    'labor strike', 'labour strike', 'workers strike', 'worker strike', 'general strike', 'strike action', 'industrial action',
    'on strike', 'go on strike', 'went on strike', 'strike vote', 'strike ballot', 'strike over pay', 'strikes over pay',
    'teachers strike', 'nurses strike', 'doctors strike', 'rail strike', 'port strike', 'dock strike', 'transit strike',
    'walkout', 'walkouts', 'picket line', 'picket lines', 'work stoppage', 'labor stoppage', 'labour stoppage', 'lockout',
    'minimum wage', 'wage theft', 'wage violations', 'back pay', 'backpay', 'underpaying', 'underpaid workers', 'gig workers',
    'ceo pay', 'ceo compensation', 'executive pay', 'pay ratio',
    'farmworkers', 'farm workers', 'auto workers', 'autoworkers', 'teamsters', 'labor market', 'labour market',
    'labor shortage', 'labour shortage', 'workforce', 'workplace',
  ], [], 64),
  concept('employment', 'employment', 'Employment', 'subject', ['employment', 'unemployment', 'jobs report', 'job growth', 'layoffs'], ['labor'], 72),
  concept('housing', 'housing', 'Housing', 'subject', ['housing', 'home prices', 'mortgage rates', 'real estate'], ['economy'], 70),
  concept('migration', 'migration', 'Migration', 'subject', ['migration', 'immigration', 'migrants', 'refugees', 'asylum seekers'], [], 72),
  concept('defense', 'defense', 'Defense', 'subject', ['defense', 'military', 'armed forces', 'defence'], [], 66),
  concept('natural-disasters', 'natural-disasters', 'Natural Disasters', 'subject', ['natural disaster', 'natural disasters', 'earthquake', 'earthquakes', 'tsunami', 'volcanic eruption', 'landslide', 'landslides'], [], 76),
  concept('extreme-weather', 'extreme-weather', 'Extreme Weather', 'subject', ['extreme weather', 'hurricane', 'hurricanes', 'typhoon', 'tornado', 'tornadoes', 'wildfire', 'wildfires', 'flood', 'floods', 'flooding', 'heat wave', 'heatwave'], ['climate'], 76),
  concept('education', 'education', 'Education', 'subject', ['education', 'schools', 'university'], [], 56),
  concept('religion', 'religion', 'Religion', 'subject', ['religion', 'religious', 'hindu', 'temple', 'church', 'mosque', 'synagogue'], [], 66),
  concept('culture', 'culture', 'Culture', 'subject', ['culture', 'arts and culture'], [], 50),
  concept('sports', 'sports', 'Sports', 'subject', ['sports', 'athletics'], [], 38, true, true),
  concept('basketball', 'basketball', 'Basketball', 'subject', ['basketball', 'nba', 'wnba', 'national basketball association', 'women’s national basketball association', "women's national basketball association"], ['sports'], 78),
  concept('american-football', 'american-football', 'American Football', 'subject', ['american football', 'nfl', 'national football league', 'quarterback', 'touchdown', 'touchdowns', 'super bowl'], ['sports'], 80),
  concept('college-football', 'college-football', 'College Football', 'subject', ['college football', 'cfp', 'college football playoff'], ['american-football'], 88),
  concept('soccer', 'soccer', 'Soccer', 'subject', ['soccer', 'association football', 'fifa'], ['sports'], 80),
  concept('premier-league', 'premier-league', 'Premier League', 'subject', ['premier league', 'english premier league', 'epl'], ['soccer'], 92),
  concept('la-liga', 'la-liga', 'La Liga', 'subject', ['la liga'], ['soccer'], 92),
  concept('champions-league', 'champions-league', 'Champions League', 'subject', ['champions league', 'uefa champions league'], ['soccer'], 92),
  concept('baseball', 'baseball', 'Baseball', 'subject', ['baseball', 'mlb', 'major league baseball', 'home run', 'home runs'], ['sports'], 80),
  concept('ice-hockey', 'ice-hockey', 'Ice Hockey', 'subject', ['ice hockey', 'hockey', 'nhl', 'national hockey league', 'stanley cup'], ['sports'], 80),
  concept('motorsport', 'motorsport', 'Motorsport', 'subject', ['motorsport', 'motor racing', 'auto racing'], ['sports'], 80),
  concept('formula-one', 'formula-one', 'Formula 1', 'subject', ['formula 1', 'formula one', 'f1', 'grand prix'], ['motorsport'], 92),
  concept('nascar', 'nascar', 'NASCAR', 'subject', ['nascar'], ['motorsport'], 92),
  concept('tennis', 'tennis', 'Tennis', 'subject', ['tennis', 'wimbledon', 'atp tour', 'wta tour', 'us open tennis', 'french open tennis'], ['sports'], 82),
  concept('golf', 'golf', 'Golf', 'subject', ['golf', 'pga tour', 'lpga tour', 'ryder cup'], ['sports'], 82),
  concept('combat-sports', 'combat-sports', 'Combat Sports', 'subject', ['combat sports', 'mixed martial arts', 'mma', 'ufc', 'boxing'], ['sports'], 82),
  concept('cricket', 'cricket', 'Cricket', 'subject', ['cricket', 'test cricket', 't20', 'indian premier league'], ['sports'], 82),
  concept('rugby', 'rugby', 'Rugby', 'subject', ['rugby', 'six nations rugby', 'rugby world cup'], ['sports'], 82),
  concept('olympics', 'olympics', 'Olympics', 'event', ['olympics', 'olympic games', 'summer olympics', 'winter olympics'], ['sports'], 92),
  concept('sports-injuries', 'sports-injuries', 'Sports Injuries', 'subject', ['sports injury', 'sports injuries', 'injury report', 'injured reserve', 'return from injury', 'knee injury', 'hip injury', 'ankle injury'], ['sports'], 76),
  concept('playoffs', 'playoffs', 'Playoffs', 'subject', ['playoff', 'playoffs', 'postseason'], ['sports'], 74),
  concept('sports-betting', 'sports-betting', 'Sports Betting', 'subject', ['sports betting', 'betting odds', 'point spread', 'point spreads'], ['sports'], 78),
  concept('fantasy-sports', 'fantasy-sports', 'Fantasy Sports', 'subject', ['fantasy football', 'fantasy baseball', 'fantasy basketball', 'fantasy hockey', 'fantasy sports'], ['sports'], 80),
  concept('sports-transactions', 'sports-transactions', 'Sports Transactions', 'subject', ['player trade', 'player trades', 'trade deadline', 'free agency', 'contract extension'], ['sports'], 76),
  concept('transportation', 'transportation', 'Transportation', 'subject', ['transportation', 'aviation', 'railway'], [], 58),

  // Typed actors. These stable concepts are not Entity Catalog identities;
  // they can be promoted only through the existing reviewed entity path.
  concept('united-nations', 'united-nations', 'United Nations', 'organization', ['united nations', 'u.n.', 'un', 'un general assembly', 'un security council'], [], 90),
  concept('european-union', 'european-union', 'European Union', 'organization', ['european union', 'eu'], [], 88),
  concept('nato', 'nato', 'NATO', 'organization', ['nato', 'north atlantic treaty organization'], [], 90),
  concept('houthis', 'houthis', 'Houthis', 'organization', ['houthi', 'houthis', 'houthi movement'], [], 94),
  concept('cisa', 'cisa', 'CISA', 'organization', ['cisa'], [], 94),
  concept('anthropic', 'anthropic', 'Anthropic', 'company', ['anthropic'], [], 92),
  concept('lenovo', 'lenovo', 'Lenovo', 'company', ['lenovo'], [], 92),
  concept('girl-scouts', 'girl-scouts', 'Girl Scouts', 'organization', ['girl scouts', 'girl scout'], [], 90),
  concept('donald-trump', 'donald-trump', 'Donald Trump', 'person', ['donald trump', 'trump'], [], 92),
  concept('gavin-newsom', 'gavin-newsom', 'Gavin Newsom', 'person', ['gavin newsom'], [], 94),
  concept('luka-doncic', 'luka-doncic', 'Luka Dončić', 'person', ['luka doncic', 'luka dončić'], [], 94),

  // Named events are not generic topics and never imply an Entity Catalog row.
  concept('nine-eleven', 'nine-eleven', 'September 11 attacks', 'event', ['9/11', 'september 11', 'september 11th', 'september 11 attacks', '9-11'], [], 98),
  concept('cyber-storm-exercise', 'cyber-storm-exercise', 'Cyber Storm exercise', 'event', ['cyber storm', 'cyber storm exercise'], [], 96),
];

const conceptUriFor = (slug: string) => `https://gods-eye.local/article-concept/${slug}`;

const ALL_CONCEPT_SPECS: readonly ConceptSpec[] = [...ARTICLE_CONCEPT_SPECS,
  ...ARTICLE_CONCEPT_EXTENSION.map((line) => concept(line.id, line.id, line.label, line.facet, line.aliases, line.parents, line.specificity))];

export const ARTICLE_TOPIC_REGISTRY: readonly ArticleTopicRegistryEntry[] = ALL_CONCEPT_SPECS.map(([
  id, slug, label, facet, aliases, parentIds = [], specificity = 60, displayEligible = true, generic = false,
]) => ({
  id,
  slug,
  label,
  conceptUri: conceptUriFor(slug),
  facet,
  aliases: [...aliases],
  parentIds: [...parentIds],
  specificity,
  displayEligible,
  ...(generic ? { generic: true } : {}),
}));

/**
 * Phrases in which an alias does not denote its concept. A hit is discarded
 * when an exclusion phrase covers it, so "war of words" is not Conflict and
 * "New Mexico" is not Mexico.
 */
const ALIAS_EXCLUSIONS: Readonly<Record<string, readonly string[]>> = {
  ...EXTENSION_EXCLUSIONS,
  conflict: [
    'conflict of interest', 'conflicts of interest', 'war of words', 'war chest', 'price war', 'price wars', 'trade war',
    'trade wars', 'tariff war', 'culture war', 'culture wars', 'bidding war', 'turf war', 'talent war', 'star wars',
    // A declared "war on" a pest, disease or social ill is a campaign, not armed conflict.
    // Only named targets are excluded: "war on Gaza" or "war on Ukraine" stays conflict.
    'war on mosquitoes', 'war on mosquitos', 'war on pests', 'war on drugs', 'war on cancer', 'war on poverty',
    'war on inflation', 'war on obesity', 'war on waste', 'war on plastic', 'war on christmas', 'war on woke',
    'bidding wars', 'turf wars', 'talent wars', 'console war', 'console wars', 'streaming war',
    'streaming wars', 'format war', 'flame war',
  ],
  'law-justice': [
    'aaron judge', 'food court', 'tennis court', 'basketball court', 'centre court', 'center court', 'full-court press',
    'court of public opinion',
  ],
  defense: [
    'defense of', 'defence of', 'self-defense', 'self-defence', 'defense attorney', 'defense attorneys', 'defense lawyer',
    'defense lawyers', 'defence lawyer', 'defence lawyers', 'defense team', 'defence team', 'defense counsel', 'defence counsel',
    'title defense', 'title defence', 'pass defense', 'run defense', 'defense coordinator',
  ],
  politics: [
    'fifa president', 'uefa president', 'ioc president', 'club president', 'team president', 'university president',
    'college president', 'company president', 'president of fifa', 'president of uefa', 'president and ceo',
    'president and chief executive',
  ],
  climate: ['political climate', 'business climate', 'economic climate', 'investment climate', 'financial climate'],
  environment: [
    'work environment', 'working environment', 'security environment', 'operating environment', 'learning environment',
    'rate environment', 'business environment', 'political environment', 'threat environment',
  ],
  energy: ['energy drink', 'energy drinks', 'positive energy', 'high energy', 'high-energy', 'nervous energy', 'postgame energy'],
  markets: ['farmers markets', 'christmas markets', 'night markets'],
  banking: ['central banking'],
  'extreme-weather': ['flood of', 'floods of', 'carolina hurricanes', 'miami hurricanes'],
  'natural-disasters': [
    'landslide victory', 'landslide win', 'landslide election', 'landslide majority', 'landslide defeat', 'by a landslide',
    'in a landslide', 'tsunami of', 'political earthquake', 'san jose earthquakes',
  ],
  memorials: [
    'memorial hospital', 'memorial stadium', 'memorial sloan kettering', 'memorial tournament', 'memorial cup',
  ],
  paris: ['paris agreement', 'paris climate agreement', 'paris accord', 'paris accords', 'paris climate accord', 'paris hilton'],
  london: ['london ontario', 'jack london', 'london breed'],
  mexico: ['new mexico', 'gulf of mexico'],
  sudan: ['south sudan'],
  niger: ['niger delta'],
  'donald-trump': [
    'donald trump jr', 'trump jr', 'melania trump', 'ivanka trump', 'eric trump', 'lara trump', 'barron trump',
    'tiffany trump', 'fred trump', 'trump card', 'trump cards',
  ],
};

/**
 * Aliases that collide with ordinary words once lower-cased ("us", "un",
 * "eu", "trump") are accepted only in their proper-noun spelling.
 */
const ALIAS_CASE_RULES: ReadonlyMap<string, 'all-caps' | 'capitalized'> = new Map([
  ['us', 'all-caps'],
  ['un', 'all-caps'],
  ['eu', 'all-caps'],
  ['trump', 'capitalized'],
  ...EXTENSION_CASE_RULES,
]);

/**
 * Inside a sports story these spellings are team names or figurative uses
 * ("Hurricanes top Stanley Cup odds", "the Rams defense", "postgame energy").
 */
const SPORTS_CONTEXT_HOMOGRAPHS: Readonly<Record<string, RegExp>> = {
  'extreme-weather': /^Hurricanes$/u,
  'natural-disasters': /^Earthquakes$/u,
  defense: /^defen[cs]e$/u,
  energy: /^energy$/u,
  culture: /^culture$/u,
};

/** Names in a story's running text count when they are there at least twice: one passing mention is not what it is about. */
const EXTENSION_IDS: ReadonlySet<string> = new Set(ARTICLE_CONCEPT_EXTENSION.map((line) => line.id));

const REGISTRY = ARTICLE_TOPIC_REGISTRY;
const REGISTRY_BY_ID = new Map(REGISTRY.map((entry) => [entry.id, entry]));
const ARABIC_READING_MARKS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/gu;
const byLengthDescending = (left: string, right: string) => right.length - left.length;
// Structured candidates may name a concept by its id or slug ("space" as a
// publisher section); free text only matches the reviewed aliases.
const NORMALIZED_ALIASES = REGISTRY.map((entry) => ({
  entry,
  aliases: [...new Set([entry.id, entry.slug, ...entry.aliases].map(normalizeTopicAlias).filter(Boolean))].sort(byLengthDescending),
}));
const TEXT_ALIASES = REGISTRY.map((entry) => ({
  entry,
  aliases: [...new Set(entry.aliases.map(normalizeTopicAlias).filter(Boolean))].sort(byLengthDescending),
}));
const NORMALIZED_EXCLUSIONS = new Map(Object.entries(ALIAS_EXCLUSIONS).map(([id, phrases]) => [
  id,
  [...new Set(phrases.map(normalizeTopicAlias).filter(Boolean))],
]));
const GENERIC_CONCEPT_IDS = new Set(REGISTRY.filter((entry) => entry.generic).map((entry) => entry.id));

/**
 * Normalize only compatibility forms that the reviewed vocabulary explicitly
 * treats as equivalent. Arabic reading marks and the combining dot emitted by
 * lower-casing Turkish capital İ are non-lexical here; other diacritics remain
 * significant so unrelated words are not collapsed into one alias.
 */
function normalizeTopicText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US')
    .replace(/i\u0307/gu, 'i')
    .replace(ARABIC_READING_MARKS, '');
}

export function normalizeTopicAlias(value: unknown): string {
  return normalizeTopicText(String(value ?? ''))
    .replace(/[^\p{L}\p{N}:]+/gu, '-').replace(/^-+|-+$/g, '');
}

export function resolveArticleTopic(value: unknown): ArticleTopicRegistryEntry | undefined {
  const raw = String(value ?? '').trim();
  const exact = REGISTRY.find((entry) => entry.id === raw || entry.slug === raw || entry.conceptUri === raw);
  if (exact) return exact;
  const normalized = normalizeTopicAlias(raw);
  return NORMALIZED_ALIASES.find(({ aliases }) => aliases.includes(normalized))?.entry;
}

export function isGenericSuperHubTopic(value: unknown): boolean {
  const entry = resolveArticleTopic(value);
  return Boolean(entry && GENERIC_CONCEPT_IDS.has(entry.id));
}

type NormalizedText = { value: string; starts: number[]; ends: number[] };

function normalizedWithSource(raw: string): NormalizedText {
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let pendingSeparator = false;
  let separatorStart = 0;
  for (let offset = 0; offset < raw.length;) {
    // A plain ASCII character that no combining mark follows (they start at U+0300) is its own normalized form. Most news
    // text is that, and the Unicode path below cost a fifth of a second of each feed opening (19 Dec 2026).
    const code = raw.charCodeAt(offset);
    if (code < 128 && !(raw.charCodeAt(offset + 1) >= 0x300)) {
      const letter = code >= 97 && code <= 122, capital = code >= 65 && code <= 90;
      if (letter || capital || (code >= 48 && code <= 57)) {
        if (pendingSeparator && chars.length) { chars.push('-'); starts.push(separatorStart); ends.push(offset); }
        pendingSeparator = false;
        chars.push(capital ? String.fromCharCode(code + 32) : raw[offset]!); starts.push(offset); ends.push(offset + 1);
      } else if (chars.length) { pendingSeparator = true; separatorStart = offset; }
      offset += 1;
      continue;
    }
    const original = String.fromCodePoint(raw.codePointAt(offset)!);
    let next = offset + original.length;
    // Keep a base code point and its combining marks in one source span. This
    // makes composed and decomposed text normalize identically while evidence
    // offsets still point to the exact original substring.
    while (next < raw.length) {
      const candidate = String.fromCodePoint(raw.codePointAt(next)!);
      if (!/^\p{M}$/u.test(candidate)) break;
      next += candidate.length;
    }
    const normalized = normalizeTopicText(raw.slice(offset, next));
    const normalizedChars = Array.from(normalized);
    if (normalizedChars.length > 0 && normalizedChars.every((char) => /^[\p{L}\p{N}]$/u.test(char))) {
      if (pendingSeparator && chars.length) {
        chars.push('-');
        starts.push(separatorStart);
        ends.push(offset);
      }
      pendingSeparator = false;
      for (const normalizedChar of normalizedChars) {
        // The normalized string is indexed in UTF-16 units by indexOf/slice.
        for (let unit = 0; unit < normalizedChar.length; unit += 1) {
          chars.push(normalizedChar[unit]!);
          starts.push(offset);
          ends.push(next);
        }
      }
    } else if (chars.length) {
      pendingSeparator = true;
      separatorStart = offset;
    }
    offset = next;
  }
  return { value: chars.join(''), starts, ends };
}

type TextHit = { index: number; endIndex: number; text: string; length: number; start?: number; end?: number };

/** Nearly every concept is absent from nearly every text: those share one empty list (22 Dec 2026). */
const NO_HITS: readonly TextHit[] = Object.freeze([]);
function findMatches(raw: string, aliases: readonly string[], bounded: NormalizedText): readonly TextHit[] {
  let hits: TextHit[] | undefined;
  for (const alias of aliases) {
    if (!alias) continue;
    for (let index = bounded.value.indexOf(alias); index >= 0; index = bounded.value.indexOf(alias, index + 1)) {
      const before = bounded.value[index - 1];
      const after = bounded.value[index + alias.length];
      if ((before && /[\p{L}\p{N}]/u.test(before)) || (after && /[\p{L}\p{N}]/u.test(after))) continue;
      const start = bounded.starts[index] ?? 0;
      const end = bounded.ends[index + alias.length - 1] ?? start;
      (hits ??= []).push({ index, endIndex: index + alias.length, text: raw.slice(start, end), length: alias.length, start, end });
    }
  }
  return hits?.sort((left, right) => left.index - right.index || right.length - left.length) ?? NO_HITS;
}

/** The concepts that a text can name at all: a match starts at a word, so its first word stands in the text (23 Dec 2026:
 * with 900 concepts, looking for every name in every text took four times as long). The order of the registry is kept. */
const WORD = /[\p{L}\p{N}]+/gu;
function byFirstWord<T extends { aliases: readonly string[] }>(entries: readonly T[]) {
  const index = new Map<string, number[]>(), always: number[] = [];
  entries.forEach((entry, position) => {
    for (const word of new Set(entry.aliases.map((alias) => alias.match(WORD)?.[0] ?? ''))) {
      if (!word) always.push(position); else (index.get(word) ?? index.set(word, []).get(word)!).push(position);
    }
  });
  return (text: string): T[] => {
    const found = new Set(always);
    for (const word of new Set(text.match(WORD))) for (const position of index.get(word) ?? []) found.add(position);
    return [...found].sort((left, right) => left - right).map((position) => entries[position]);
  };
}
const textConcepts = byFirstWord(TEXT_ALIASES), normalizedConcepts = byFirstWord(NORMALIZED_ALIASES);

function bestMatch(raw: string, aliases: readonly string[], bounded: NormalizedText): TextHit | undefined {
  return findMatches(raw, aliases, bounded)[0];
}

function boundedText(value: unknown, limit: number) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function boundedScore(value: unknown) {
  const score = Number(value);
  return Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : undefined;
}

function validFacet(value: unknown): value is ArticleConceptFacet {
  return value === 'subject' || value === 'place' || value === 'person'
    || value === 'organization' || value === 'company' || value === 'event';
}

function validRelation(value: unknown): value is ArticleConceptRelation {
  return value === 'about' || value === 'mentions' || value === 'located-at' || value === 'originated-from';
}

function validEvidenceField(value: unknown): value is ArticleTopicEvidenceField {
  return value === 'title' || value === 'snippet' || value === 'body' || value === 'dateline'
    || value === 'rss-category' || value === 'publisher-keyword' || value === 'jsonld-about'
    || value === 'jsonld-content-location' || value === 'jsonld-keywords';
}

function validEvidenceStrength(value: unknown): value is ArticleTopicEvidenceStrength {
  return value === 'very-high' || value === 'high' || value === 'medium' || value === 'low';
}

function isStructuredMetadataQualified(candidate: ArticleTopicCandidate): boolean {
  return isQualifiedArticleTopicMetadata(candidate);
}

function fieldPriority(field: ArticleTopicEvidenceField, qualifiedMetadata: boolean) {
  if (field === 'title') return 100;
  if (field === 'dateline') return 94;
  if (field === 'snippet') return 82;
  if (field === 'body') return 76;
  if (field === 'jsonld-content-location') return qualifiedMetadata ? 78 : 42;
  if (field === 'jsonld-about') return qualifiedMetadata ? 74 : 42;
  if (field === 'rss-category') return qualifiedMetadata ? 70 : 44;
  if (field === 'publisher-keyword') return qualifiedMetadata ? 66 : 40;
  return qualifiedMetadata ? 62 : 38;
}

function evidenceStrength(field: ArticleTopicEvidenceField, qualifiedMetadata: boolean, method: ArticleConceptMethod): ArticleTopicEvidenceStrength {
  if (method === 'deterministic-rule') return 'high';
  if (field === 'title' || field === 'dateline') return 'very-high';
  if (field === 'snippet' || field === 'body') return 'high';
  if (qualifiedMetadata) return 'medium';
  return 'low';
}

function evidenceNumericStrength(value: ArticleTopicEvidenceStrength) {
  return value === 'very-high' ? 0.94 : value === 'high' ? 0.84 : value === 'medium' ? 0.68 : 0.42;
}

type TopicHit = {
  entry: ArticleTopicRegistryEntry;
  field: ArticleTopicEvidenceField;
  evidenceId: string;
  method: ArticleConceptMethod;
  qualifiedMetadata: boolean;
  score: number;
  strength: ArticleTopicEvidenceStrength;
  relation?: ArticleConceptRelation;
  relevance?: number;
  confidence?: number;
  provider?: string;
  order?: number;
};

function fieldInputs(input: ArticleTopicInput) {
  const fields: Array<{ field: Extract<ArticleTopicEvidenceField, 'title' | 'snippet' | 'body' | 'dateline'>; raw: string; bounded: NormalizedText }> = [];
  const title = boundedText(input.title, MAX_TITLE);
  const snippet = boundedText(input.snippet, MAX_SNIPPET);
  const body = boundedText(input.body, MAX_BODY);
  const dateline = boundedText(input.dateline, MAX_DATALINE);
  if (title) fields.push({ field: 'title', raw: title, bounded: normalizedWithSource(title) });
  if (snippet) fields.push({ field: 'snippet', raw: snippet, bounded: normalizedWithSource(snippet) });
  if (body) fields.push({ field: 'body', raw: body, bounded: normalizedWithSource(body) });
  if (dateline) fields.push({ field: 'dateline', raw: dateline, bounded: normalizedWithSource(dateline) });
  return fields;
}

function normalizedCandidate(candidate: ArticleTopicCandidate): ArticleTopicCandidate | undefined {
  if (!candidate || typeof candidate !== 'object') return undefined;
  const raw = boundedText(candidate.raw, MAX_CANDIDATE_TEXT);
  if (!raw || !validEvidenceField(candidate.sourceField) || ['title', 'snippet', 'body'].includes(candidate.sourceField)) return undefined;
  const relevance = boundedScore(candidate.relevance);
  const confidence = boundedScore(candidate.confidence);
  return {
    raw,
    normalized: boundedText(candidate.normalized || normalizeTopicAlias(raw), MAX_CANDIDATE_TEXT),
    provider: boundedText(candidate.provider || 'unknown-provider', 120) || 'unknown-provider',
    sourceField: candidate.sourceField,
    ...(candidate.vocabularyUri ? { vocabularyUri: boundedText(candidate.vocabularyUri, 240) } : {}),
    ...(candidate.vocabularyCode ? { vocabularyCode: boundedText(candidate.vocabularyCode, 120) } : {}),
    ...(candidate.language ? { language: boundedText(candidate.language, 32) } : {}),
    ...(Number.isFinite(candidate.order) ? { order: Math.max(0, Math.floor(candidate.order!)) } : {}),
    ...(validFacet(candidate.facetHint) ? { facetHint: candidate.facetHint } : {}),
    ...(validRelation(candidate.relationHint) ? { relationHint: candidate.relationHint } : {}),
    ...(relevance === undefined ? {} : { relevance }),
    ...(confidence === undefined ? {} : { confidence }),
  };
}

/**
 * Bounded canonical representation of structured topic provenance. This is
 * shared by classification and persistence so a correction preview consumes
 * exactly the candidate shape that the live classifier accepted.
 */
export function normalizeArticleTopicCandidates(value: unknown): ArticleTopicCandidate[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_CANDIDATES).flatMap((candidate) => {
    const next = normalizedCandidate(candidate as ArticleTopicCandidate);
    return next ? [next] : [];
  });
}

function articleTopicSourceParts(input: ArticleTopicInput) {
  const title = boundedText(input.title, MAX_TITLE);
  const snippet = boundedText(input.snippet, MAX_SNIPPET);
  const body = boundedText(input.body, MAX_BODY);
  const dateline = boundedText(input.dateline, MAX_DATALINE);
  return { title, snippet, body, dateline };
}

function articleTopicInputParts(input: ArticleTopicInput) {
  return {
    ...articleTopicSourceParts(input),
    candidates: normalizeArticleTopicCandidates(input.candidates || []),
    language: boundedText(input.language || 'und', 32).toLocaleLowerCase('en-US') || 'und',
    provider: boundedText(input.provider || 'article-text', 120) || 'article-text',
  };
}

export function articleTopicSourceTextDigest(input: ArticleTopicInput) {
  // Language/provider metadata belongs to the full input digest. The source
  // revision digest is deliberately content-only so a consumer that has only
  // the article text cannot discard a valid provider-enriched envelope merely
  // because it does not carry the original locale/adaptor context.
  return stableHash(articleTopicSourceParts(input));
}

export function articleTopicInputDigest(input: ArticleTopicInput) {
  const parts = articleTopicInputParts(input);
  return stableHash(parts);
}

function isExcludedHit(entry: ArticleTopicRegistryEntry, raw: string, bounded: NormalizedText, hit: TextHit) {
  const phrases = NORMALIZED_EXCLUSIONS.get(entry.id);
  if (!phrases) return false;
  return findMatches(raw, phrases, bounded).some((excluded) => excluded.index <= hit.index && excluded.endIndex >= hit.endIndex);
}

function violatesAliasCase(field: ArticleTopicEvidenceField, raw: string, hit: TextHit) {
  const rule = ALIAS_CASE_RULES.get(normalizeTopicAlias(hit.text));
  if (!rule) return false;
  const text = hit.text.trim();
  // An all-caps sentence ("TELL US MORE") cannot distinguish a proper noun;
  // a short structured label such as a "US" category can.
  const freeText = field === 'title' || field === 'snippet' || field === 'body' || field === 'dateline';
  if (freeText && !/\p{Ll}/u.test(raw)) return true;
  if (rule === 'all-caps') return text !== text.toLocaleUpperCase('en-US');
  return !/^\p{Lu}/u.test(text);
}

function isNonAttackSeptemberEleventh(entry: ArticleTopicRegistryEntry, bounded: NormalizedText, hit: TextHit) {
  if (entry.id !== 'nine-eleven' || !/^september-11(?:th)?$/u.test(bounded.value.slice(hit.index, hit.endIndex))) return false;
  const year = /^-(\d{4})(?!\d)/u.exec(bounded.value.slice(hit.endIndex))?.[1];
  return Boolean(year && year !== '2001');
}

function shouldAcceptTextHit(entry: ArticleTopicRegistryEntry, field: ArticleTopicEvidenceField, raw: string, hit: TextHit, bounded: NormalizedText) {
  // The registry intentionally excludes ambiguous generic tokens. Keeping
  // these checks explicit prevents accidental substring drift when it grows.
  if (entry.id === 'international-trade' && !/international trade|trade policy|trade war|tariffs|import duties|export controls/iu.test(hit.text)) return false;
  if (entry.id === 'banking' && !/banking/iu.test(hit.text)) return false;
  if (entry.id === 'science' && /^(?:research|researcher|researchers)$/iu.test(hit.text.trim())) return false;
  if (entry.id === 'israel' && /israel/iu.test(hit.text) && !/^israel$/iu.test(normalizeTopicAlias(hit.text))) return false;
  if (violatesAliasCase(field, raw, hit)) return false;
  if (isExcludedHit(entry, raw, bounded, hit)) return false;
  if (isNonAttackSeptemberEleventh(entry, bounded, hit)) return false;
  if (field === 'dateline' && entry.facet !== 'place') return false;
  // A bare place in a dateline is admissible as content origin/location; it is
  // still represented as a typed place and not converted into a map point.
  return Boolean(raw);
}

function registerEvidence(
  evidence: ArticleTopicEvidence[],
  evidenceByKey: Map<string, ArticleTopicEvidence>,
  input: { field: ArticleTopicEvidenceField; text: string; provider: string; vocabularyUri?: string; vocabularyCode?: string; language?: string; start?: number; end?: number; order?: number },
) {
  const text = boundedText(input.text, MAX_EVIDENCE_TEXT);
  if (!text) return undefined;
  const key = [input.field, text.normalize('NFKC').toLocaleLowerCase('en-US'), input.provider, input.vocabularyUri || '', input.vocabularyCode || '', input.start ?? '', input.end ?? ''].join('|');
  const existing = evidenceByKey.get(key);
  if (existing) return existing.id;
  if (evidence.length >= MAX_EVIDENCE) return undefined;
  const next: ArticleTopicEvidence = {
    id: `article-evidence:${stableHash(key).slice(0, 16)}`,
    field: input.field,
    text,
    provider: boundedText(input.provider || 'unknown-provider', 120) || 'unknown-provider',
    ...(input.vocabularyUri ? { vocabularyUri: boundedText(input.vocabularyUri, 240) } : {}),
    ...(input.vocabularyCode ? { vocabularyCode: boundedText(input.vocabularyCode, 120) } : {}),
    ...(input.language ? { language: boundedText(input.language, 32) } : {}),
    ...(Number.isFinite(input.start) && Number.isFinite(input.end) ? { start: input.start, end: input.end } : {}),
    ...(Number.isFinite(input.order) ? { order: input.order } : {}),
  };
  evidence.push(next);
  evidenceByKey.set(key, next);
  return next.id;
}

function addHit(
  hitsByConcept: Map<string, TopicHit[]>,
  evidence: ArticleTopicEvidence[],
  evidenceByKey: Map<string, ArticleTopicEvidence>,
  entry: ArticleTopicRegistryEntry,
  details: {
    field: ArticleTopicEvidenceField;
    text: string;
    provider: string;
    method: ArticleConceptMethod;
    qualifiedMetadata?: boolean;
    relation?: ArticleConceptRelation;
    start?: number;
    end?: number;
    vocabularyUri?: string;
    vocabularyCode?: string;
    language?: string;
    order?: number;
    relevance?: number;
    confidence?: number;
  },
) {
  const qualifiedMetadata = Boolean(details.qualifiedMetadata);
  const strength = evidenceStrength(details.field, qualifiedMetadata, details.method);
  const evidenceId = registerEvidence(evidence, evidenceByKey, details);
  if (!evidenceId) return;
  const score = fieldPriority(details.field, qualifiedMetadata)
    + entry.specificity * 0.22
    + (details.method === 'deterministic-rule' ? 8 : 0)
    + (details.relevance === undefined ? 0 : details.relevance * 0.08);
  const next: TopicHit = {
    entry,
    field: details.field,
    evidenceId,
    method: details.method,
    qualifiedMetadata,
    score,
    strength,
    ...(details.relation ? { relation: details.relation } : {}),
    ...(details.relevance === undefined ? {} : { relevance: details.relevance }),
    ...(details.confidence === undefined ? {} : { confidence: details.confidence }),
    provider: details.provider,
    ...(details.order === undefined ? {} : { order: details.order }),
  };
  const existing = hitsByConcept.get(entry.id) || [];
  if (!existing.some((hit) => hit.evidenceId === evidenceId)) existing.push(next);
  hitsByConcept.set(entry.id, existing);
}

// "25th anniversary" of a console launch is not remembrance; an anniversary of
// an attack, disaster, or war is.
const COMMEMORATION_RULE = {
  phrase: 'anniversary',
  ids: ['memorials'],
  requiresAnyOf: ['nine-eleven', 'terrorism', 'natural-disasters', 'conflict'],
} as const;

function addRuleHits(
  sourceFields: ReturnType<typeof fieldInputs>,
  byId: Map<string, ArticleTopicRegistryEntry>,
  hitsByConcept: Map<string, TopicHit[]>,
  evidence: ArticleTopicEvidence[],
  evidenceByKey: Map<string, ArticleTopicEvidence>,
) {
  const rules: Array<{ phrase: string; ids: readonly string[]; requiresAnyOf?: readonly string[] }> = [
    { phrase: 'cyber storm', ids: ['cybersecurity', 'critical-infrastructure', 'cyber-storm-exercise'] },
    COMMEMORATION_RULE,
  ];
  for (const rule of rules) {
    if (rule.requiresAnyOf && !rule.requiresAnyOf.some((id) => hitsByConcept.get(id)?.length)) continue;
    for (const source of sourceFields) {
      const match = bestMatch(source.raw, [normalizeTopicAlias(rule.phrase)], source.bounded);
      if (!match) continue;
      for (const id of rule.ids) {
        const entry = byId.get(id);
        if (!entry) continue;
        addHit(hitsByConcept, evidence, evidenceByKey, entry, {
          field: source.field,
          text: match.text,
          provider: 'gods-eye-rulebook',
          method: 'deterministic-rule',
          start: match.start,
          end: match.end,
        });
      }
    }
  }
}

function hasAncestor(entry: ArticleTopicRegistryEntry, possibleAncestorId: string): boolean {
  const pending = [...entry.parentIds];
  const visited = new Set<string>();
  while (pending.length) {
    const current = pending.shift()!;
    if (current === possibleAncestorId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const parent = REGISTRY_BY_ID.get(current);
    if (parent) pending.push(...parent.parentIds);
  }
  return false;
}

function isSportsConcept(entry: ArticleTopicRegistryEntry) {
  return entry.id === 'sports' || hasAncestor(entry, 'sports');
}

function assignmentFromHits(entry: ArticleTopicRegistryEntry, hits: TopicHit[]): { assignment: ArticleTopicAssignment; score: number } {
  const ordered = [...hits].sort((left, right) => right.score - left.score || (left.order ?? 0) - (right.order ?? 0) || left.evidenceId.localeCompare(right.evidenceId));
  const representative = ordered[0]!;
  const providerScore = ordered.find((hit) => hit.relevance !== undefined || hit.confidence !== undefined);
  const method: ArticleConceptMethod = ordered.some((hit) => hit.method === 'publisher-controlled')
    ? 'publisher-controlled'
    : ordered.some((hit) => hit.method === 'deterministic-rule')
      ? 'deterministic-rule'
      : 'deterministic-text';
  const relation = ordered.find((hit) => hit.relation)?.relation || 'about';
  const parentUris = entry.parentIds.flatMap((id) => {
    const parent = REGISTRY_BY_ID.get(id);
    return parent ? [parent.conceptUri] : [];
  });
  const assignment: ArticleTopicAssignment = {
    id: entry.id,
    slug: entry.slug,
    label: entry.label,
    conceptUri: entry.conceptUri,
    canonicalId: entry.id,
    facet: entry.facet,
    relation,
    displayLabelHint: entry.label,
    method,
    creator: method === 'publisher-controlled'
      ? `provider:${representative.provider || 'unknown-provider'}`
      : 'gods-eye:canonical-article-topics',
    why: method === 'deterministic-rule'
      ? `A reviewed article rule associated ${entry.label} with the cited evidence.`
      : `The canonical ${entry.facet} ${entry.label} is explicitly evidenced by the cited article field.`,
    evidenceIds: Array.from(new Set(ordered.map((hit) => hit.evidenceId))).slice(0, 8),
    parentUris,
    derivedFromUris: [],
    evidenceStrength: representative.strength,
    taxonomyVersion: ARTICLE_TOPIC_TAXONOMY_VERSION,
    classifierVersion: ARTICLE_TOPIC_CLASSIFIER_VERSION,
    ...(providerScore?.relevance === undefined ? {} : { relevance: providerScore.relevance, scoreOrigin: 'provider' as const }),
    ...(providerScore?.confidence === undefined ? {} : { confidence: providerScore.confidence, scoreOrigin: 'provider' as const }),
  };
  return { assignment, score: representative.score };
}

export function classifyArticleTopics(input: ArticleTopicInput): ArticleTopicResult {
  const parts = articleTopicInputParts(input);
  const sourceFields = fieldInputs(parts);
  const evidence: ArticleTopicEvidence[] = [];
  const evidenceByKey = new Map<string, ArticleTopicEvidence>();
  const hitsByConcept = new Map<string, TopicHit[]>();

  const textHits: Array<{ source: (typeof sourceFields)[number]; entry: ArticleTopicRegistryEntry; match: TextHit }> = [];
  for (const source of sourceFields) {
    for (const { entry, aliases } of textConcepts(source.bounded.value)) {
      const found = findMatches(source.raw, aliases, source.bounded);
      if (!found.length) continue;
      const matches = found
        .filter((match) => shouldAcceptTextHit(entry, source.field, source.raw, match, source.bounded))
        .slice(0, 3);
      if (source.field === 'body' && matches.length < 2 && EXTENSION_IDS.has(entry.id)) continue;
      for (const match of matches) textHits.push({ source, entry, match });
    }
  }
  const sportsContext = textHits.some(({ entry }) => isSportsConcept(entry))
    || parts.candidates.some((candidate) => {
      const entry = resolveArticleTopic(candidate.raw);
      return Boolean(entry && isSportsConcept(entry));
    });

  for (const { source, entry, match } of textHits) {
    if (sportsContext && (SPORTS_CONTEXT_HOMOGRAPHS[entry.id]?.test(match.text.trim()) || EXTENSION_SPORTS_HOMOGRAPHS.has(entry.id))) continue;
    addHit(hitsByConcept, evidence, evidenceByKey, entry, {
      field: source.field,
      text: match.text,
      provider: parts.provider,
      method: 'deterministic-text',
      start: match.start,
      end: match.end,
      language: parts.language,
      ...(source.field === 'dateline'
        ? { relation: defaultArticleTopicRelation({ sourceField: source.field }) }
        : {}),
    });
  }

  for (const candidate of parts.candidates) {
    const normalized = normalizedWithSource(candidate.raw);
    const datelineCandidate = candidate.sourceField === 'dateline';
    const metadataQualified = isStructuredMetadataQualified(candidate);
    const admissibleStructuredEvidence = metadataQualified || datelineCandidate;
    for (const { entry, aliases } of normalizedConcepts(normalized.value)) {
      if (candidate.facetHint && candidate.facetHint !== entry.facet) continue;
      if (['place', 'person', 'organization', 'company', 'event'].includes(entry.facet) && !admissibleStructuredEvidence) continue;
      const match = bestMatch(candidate.raw, aliases, normalized);
      if (!match) continue;
      if (!shouldAcceptTextHit(entry, candidate.sourceField, candidate.raw, match, normalized)) continue;
      // Datelines establish origin semantics, but they are article content,
      // not publisher-controlled taxonomy.  Keep the existing admission
      // boundary while preventing provenance from overstating the source.
      const qualifiedMetadata = metadataQualified && !datelineCandidate;
      const method: ArticleConceptMethod = datelineCandidate
        ? 'deterministic-rule'
        : qualifiedMetadata
          ? 'publisher-controlled'
          : 'deterministic-text';
      addHit(hitsByConcept, evidence, evidenceByKey, entry, {
        field: candidate.sourceField,
        text: match.text,
        provider: candidate.provider || parts.provider,
        method,
        qualifiedMetadata,
        vocabularyUri: candidate.vocabularyUri,
        vocabularyCode: candidate.vocabularyCode,
        language: candidate.language || parts.language,
        order: candidate.order,
        relation: defaultArticleTopicRelation(candidate),
        relevance: candidate.relevance,
        confidence: candidate.confidence,
      });
    }
  }

  addRuleHits(sourceFields, REGISTRY_BY_ID, hitsByConcept, evidence, evidenceByKey);

  const ranked = Array.from(hitsByConcept.entries()).flatMap(([id, hits]) => {
    const entry = REGISTRY_BY_ID.get(id);
    if (!entry || !hits.length) return [];
    return [assignmentFromHits(entry, hits)];
  }).sort((left, right) => right.score - left.score || right.assignment.evidenceStrength.localeCompare(left.assignment.evidenceStrength) || left.assignment.conceptUri.localeCompare(right.assignment.conceptUri));

  const selectedDisplay=selectArticleTopicDisplay(ranked.filter(({assignment})=>{
    const entry=REGISTRY_BY_ID.get(assignment.id);
    return entry?.displayEligible&&assignment.relation==='about'&&assignment.evidenceIds.length>0;
  }),(ancestor,descendant)=>hasAncestor(REGISTRY_BY_ID.get(descendant)!,ancestor));

  const selectedAssignmentIds = new Set(selectedDisplay.map(({ assignment }) => assignment.id));
  const assignments = ranked
    .filter(({ assignment }) => assignment.evidenceIds.length)
    .sort((left, right) => {
      const leftSelected = selectedAssignmentIds.has(left.assignment.id) ? 1 : 0;
      const rightSelected = selectedAssignmentIds.has(right.assignment.id) ? 1 : 0;
      return rightSelected - leftSelected || right.score - left.score || left.assignment.conceptUri.localeCompare(right.assignment.conceptUri);
    })
    .slice(0, MAX_ASSIGNMENTS)
    .map(({ assignment }) => assignment);

  const displayConceptUris = selectedDisplay.map(({ assignment }) => assignment.conceptUri);
  const displayCoverage = displayConceptUris.length as 0 | 1 | 2 | 3;
  const reasonCodes: string[] = [];
  if (!assignments.length) reasonCodes.push('no-supported-evidence');
  if (displayCoverage < ARTICLE_TOPIC_DISPLAY_LIMIT) reasonCodes.push('partial-display-coverage');
  if (assignments.length > 0 && !assignments.some((assignment) => assignment.relation === 'about')) reasonCodes.push('no-displayable-about-evidence');
  if (assignments.length > 0 && assignments.every((assignment) => assignment.evidenceStrength === 'low')) reasonCodes.push('low-authority-evidence');
  if (parts.language !== 'und' && !/^en(?:[-_]|$)/iu.test(parts.language)) reasonCodes.push('locale-limited-first-pass');
  const classificationStatus: ArticleTopicClassificationStatus = displayCoverage === 0
    ? 'unavailable'
    : reasonCodes.includes('low-authority-evidence') || reasonCodes.includes('locale-limited-first-pass')
      ? 'needs-review'
      : 'ready';

  return {
    schemaVersion: ARTICLE_TOPIC_SCHEMA_VERSION,
    version: ARTICLE_TOPIC_VERSION,
    classifierVersion: ARTICLE_TOPIC_CLASSIFIER_VERSION,
    taxonomyVersion: ARTICLE_TOPIC_TAXONOMY_VERSION,
    providerMappingVersion: ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION,
    inputRevisionDigest: articleTopicInputDigest(parts),
    sourceTextRevisionDigest: articleTopicSourceTextDigest(parts),
    language: parts.language,
    evidence,
    assignments,
    displayConceptUris,
    classificationStatus,
    status: classificationStatus,
    displayCoverage,
    reasonCodes,
  };
}

function isFiniteScore(value: unknown) {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100);
}

export function isCurrentArticleTopicResult(value: unknown): value is ArticleTopicResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<ArticleTopicResult>;
  if (result.schemaVersion !== ARTICLE_TOPIC_SCHEMA_VERSION || result.version !== ARTICLE_TOPIC_VERSION
    // A consumer missing provider metadata must not rewrite compatible historical
    // assignments merely to refresh the card layout.
    || typeof result.classifierVersion !== 'string'
    || (result.classifierVersion !== ARTICLE_TOPIC_CLASSIFIER_VERSION && !COMPATIBLE_CLASSIFIER_VERSIONS.includes(result.classifierVersion))
    || typeof result.taxonomyVersion !== 'string' || result.taxonomyVersion !== ARTICLE_TOPIC_TAXONOMY_VERSION
    || typeof result.providerMappingVersion !== 'string' || result.providerMappingVersion !== ARTICLE_TOPIC_PROVIDER_MAPPING_VERSION
    || typeof result.inputRevisionDigest !== 'string' || !result.inputRevisionDigest
    || typeof result.sourceTextRevisionDigest !== 'string' || !result.sourceTextRevisionDigest
    || typeof result.language !== 'string' || !result.language
    || !Array.isArray(result.evidence) || result.evidence.length > MAX_EVIDENCE
    || !Array.isArray(result.assignments) || result.assignments.length > MAX_ASSIGNMENTS
    || !Array.isArray(result.displayConceptUris) || result.displayConceptUris.length > ARTICLE_TOPIC_DISPLAY_LIMIT
    || !Array.isArray(result.reasonCodes)) return false;
  if (result.status !== result.classificationStatus
    || !['ready', 'needs-review', 'unavailable'].includes(result.status || '')
    || result.displayCoverage !== result.displayConceptUris.length) return false;
  if (new Set(result.displayConceptUris).size !== result.displayConceptUris.length) return false;

  const evidenceById = new Map<string, ArticleTopicEvidence>();
  for (const item of result.evidence) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id
      || evidenceById.has(item.id) || !validEvidenceField(item.field)
      || typeof item.text !== 'string' || !item.text.trim()
      || typeof item.provider !== 'string' || !item.provider.trim()
      || item.text.length > MAX_EVIDENCE_TEXT
      || (item.vocabularyUri !== undefined && (typeof item.vocabularyUri !== 'string' || item.vocabularyUri.length > 240))
      || (item.vocabularyCode !== undefined && (typeof item.vocabularyCode !== 'string' || item.vocabularyCode.length > 120))
      || (item.language !== undefined && (typeof item.language !== 'string' || item.language.length > 32))
      || (item.order !== undefined && (!Number.isInteger(item.order) || item.order < 0 || item.order >= MAX_CANDIDATES))) return false;
    const hasStart = item.start !== undefined;
    const hasEnd = item.end !== undefined;
    if (hasStart !== hasEnd
      || (hasStart && (!Number.isInteger(item.start) || item.start! < 0))
      || (hasEnd && (!Number.isInteger(item.end) || item.end! < 0 || item.end! < (item.start ?? 0)
        || item.end! > EVIDENCE_FIELD_LIMITS[item.field]))) return false;
    evidenceById.set(item.id, item);
  }

  const assignmentByUri = new Map<string, ArticleTopicAssignment>();
  for (const assignment of result.assignments) {
    const entry = resolveArticleTopic(assignment?.conceptUri);
    if (!entry || assignmentByUri.has(assignment.conceptUri)
      || assignment.id !== entry.id || assignment.slug !== entry.slug || assignment.label !== entry.label
      || assignment.canonicalId !== entry.id || assignment.conceptUri !== entry.conceptUri
      || !validFacet(assignment.facet) || assignment.facet !== entry.facet
      || !validRelation(assignment.relation) || typeof assignment.creator !== 'string' || !assignment.creator
      || typeof assignment.why !== 'string' || !assignment.why
      || (assignment.displayLabelHint !== undefined && (typeof assignment.displayLabelHint !== 'string' || assignment.displayLabelHint.length > 120))
      || !['manual-review', 'publisher-controlled', 'deterministic-text', 'deterministic-rule', 'model-assisted'].includes(assignment.method)
      || !Array.isArray(assignment.evidenceIds) || !assignment.evidenceIds.length
      || new Set(assignment.evidenceIds).size !== assignment.evidenceIds.length
      || !assignment.evidenceIds.every((id) => evidenceById.has(id))
      || !Array.isArray(assignment.parentUris) || !assignment.parentUris.every((uri) => typeof uri === 'string')
      || !Array.isArray(assignment.derivedFromUris) || !assignment.derivedFromUris.every((uri) => typeof uri === 'string')
      || !validEvidenceStrength(assignment.evidenceStrength)
      || assignment.taxonomyVersion !== ARTICLE_TOPIC_TAXONOMY_VERSION
      || assignment.classifierVersion !== result.classifierVersion
      || !isFiniteScore(assignment.relevance) || !isFiniteScore(assignment.confidence)
      || (assignment.scoreOrigin !== undefined && assignment.scoreOrigin !== 'provider' && assignment.scoreOrigin !== 'calibrated-v5')
      || (assignment.scoreOrigin === undefined && (assignment.relevance !== undefined || assignment.confidence !== undefined))
      || (assignment.scoreOrigin !== undefined && assignment.relevance === undefined && assignment.confidence === undefined)) return false;
    const expectedParents = entry.parentIds.flatMap((id) => {
      const parent = REGISTRY_BY_ID.get(id);
      return parent ? [parent.conceptUri] : [];
    });
    if (JSON.stringify(assignment.parentUris) !== JSON.stringify(expectedParents)) return false;
    if (result.classifierVersion !== ARTICLE_TOPIC_CLASSIFIER_VERSION && assignment.method === 'deterministic-text'
      && result.classifierVersion !== 'gods-eye-article-concepts/5.7.0' && TEXT_RULES_NARROWED_IN_CURRENT.has(entry.id)) return false;
    assignmentByUri.set(assignment.conceptUri, assignment);
  }

  return result.displayConceptUris.every((uri) => {
    const assignment = assignmentByUri.get(uri);
    return Boolean(assignment && assignment.relation === 'about' && assignment.evidenceIds.length);
  }) && (result.status !== 'unavailable' || result.displayCoverage === 0);
}

/** The browser persists several overlapping pages while a feed is arriving. Remember only a
 * short, exact text pair for as long as its topic record is alive. Never cache a decision about
 * the record itself. Its assignments, evidence and provider digest still need validation on every read. */
const feedTextChecks = new WeakMap<ArticleTopicResult, { title: string; snippet?: string; digest: string }>();

function digestForCheck(value: ArticleTopicResult, input: ArticleTopicInput) {
  const { title, snippet } = input;
  if (typeof window === 'undefined' || input.body !== undefined || input.dateline !== undefined
    || typeof title !== 'string' || title.length > MAX_TITLE
    || (snippet !== undefined && (typeof snippet !== 'string' || snippet.length > MAX_SNIPPET))) {
    return articleTopicSourceTextDigest(input);
  }
  const last = feedTextChecks.get(value);
  if (last && last.title === title && last.snippet === snippet) return last.digest;
  const digest = articleTopicSourceTextDigest(input);
  feedTextChecks.set(value, { title, snippet, digest });
  return digest;
}

export function normalizeArticleTopicResult(value: unknown, input: ArticleTopicInput): ArticleTopicResult {
  if (isCurrentArticleTopicResult(value)) {
    const sourceDigest = digestForCheck(value, input);
    const candidateDigest = input.candidates === undefined ? value.inputRevisionDigest : articleTopicInputDigest(input);
    // A valid envelope from the same article text remains authoritative even
    // when a consumer does not carry the original provider candidate table.
    // Changed content, however, must never reuse its old assignments.
    if (value.sourceTextRevisionDigest === sourceDigest && value.inputRevisionDigest === candidateDigest) {
      if (value.classifierVersion === ARTICLE_TOPIC_CLASSIFIER_VERSION || value.displayCoverage === ARTICLE_TOPIC_DISPLAY_LIMIT) return value;
      const again = classifyArticleTopics(input);
      return again.displayCoverage > value.displayCoverage ? again : value;
    }
  }
  return classifyArticleTopics(input);
}

export function articleTopicDisplayAssignments(result: ArticleTopicResult | undefined): ArticleTopicAssignment[] {
  if (!isCurrentArticleTopicResult(result)) return [];
  const assignmentsByUri = new Map(result.assignments.map((assignment) => [assignment.conceptUri, assignment]));
  return result.displayConceptUris.flatMap((uri) => {
    const assignment = assignmentsByUri.get(uri);
    return assignment ? [assignment] : [];
  });
}

/**
 * The complete nonredundant, evidence-backed knowledge projection.
 * Cards deliberately use articleTopicDisplayAssignments (zero to three),
 * while memory/search projections use every independent semantic assignment.
 * Ancestors remain in the immutable envelope but are not duplicated as graph
 * concepts when a more specific descendant is already evidenced.
 */
export function articleTopicKnowledgeAssignments(result: ArticleTopicResult | undefined): ArticleTopicAssignment[] {
  if (!isCurrentArticleTopicResult(result)) return [];
  const evidenced = result.assignments.filter((assignment) => assignment.evidenceIds.length > 0);
  return evidenced.filter((assignment) => {
    const entry = REGISTRY_BY_ID.get(assignment.id);
    if (!entry) return false;
    return !evidenced.some((candidate) => {
      if (candidate.id === assignment.id) return false;
      const candidateEntry = REGISTRY_BY_ID.get(candidate.id);
      return candidateEntry ? hasAncestor(candidateEntry, assignment.id) : false;
    });
  });
}

export function articleTopicEvidenceForAssignment(result: ArticleTopicResult, assignment: ArticleTopicAssignment): ArticleTopicEvidence[] {
  if (!isCurrentArticleTopicResult(result)) return [];
  const evidenceById = new Map(result.evidence.map((item) => [item.id, item]));
  return assignment.evidenceIds.flatMap((id) => {
    const evidence = evidenceById.get(id);
    return evidence ? [evidence] : [];
  });
}

export function articleTopicEvidenceText(result: ArticleTopicResult, assignment: ArticleTopicAssignment): string {
  return articleTopicEvidenceForAssignment(result, assignment).map((item) => item.text).join(' · ');
}

export function articleTopicSlugs(result: ArticleTopicResult | undefined): string[] {
  return articleTopicDisplayAssignments(result).map((assignment) => assignment.slug);
}

export function articleTopicKnowledgeSlugs(result: ArticleTopicResult | undefined): string[] {
  return articleTopicKnowledgeAssignments(result).map((assignment) => assignment.slug);
}

export function formatArticleTopicTag(value: string): string {
  const normalized = value.trim();
  const canonical=resolveArticleTopic(normalized.replace(/^#+/,''));
  const displayValue=canonical?.label||normalized;
  const compact = displayValue
    .trim()
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  // Names keep their own capitals (#Iran, #NATO, #United-States); a word that is not in the registry starts with one.
  return compact ? `#${compact.replace(/(^|-)(\p{Ll})/gu, (_match, gap: string, letter: string) => gap + letter.toUpperCase())}` : '';
}

export function cleanArticleCaption(input: { title: string; snippet?: string; publisher?: string }): string {
  const title = String(input.title ?? '').normalize('NFKC').trim();
  const publisher = String(input.publisher ?? '').normalize('NFKC').trim();
  const caption = String(input.snippet ?? '').normalize('NFKC').trim();
  if (caption.toLocaleLowerCase() === title.toLocaleLowerCase()) return '';
  if (!caption || !publisher) return caption;
  // The feed can write the name in another form than the app does: "BBC News" for BBC, "Washington Post" for The Washington Post.
  const escaped = '(?:the )?' + publisher.replace(/^the /i, '').replace(/ news$/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?: news)?';
  const exact = new RegExp(`^${escaped}$`, 'iu');
  const titleWithPublisher = new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:[-–—|•·:]|\\(|\\[)\\s*${escaped}\\s*[\\)\\]]?$`, 'iu');
  if (exact.test(caption)) return '';
  if (input.snippet && titleWithPublisher.test(caption)) return '';
  const suffix = new RegExp(`\\s*(?:[-–—|•·:]|\\(|\\[)\\s*${escaped}\\s*[\\)\\]]?$`, 'iu');
  return suffix.test(caption) ? caption.replace(suffix, '').trim() : caption;
}

/** Reader/temporary projections can use this bounded epistemic strength as a
 * classifier score without misrepresenting it as a calibrated probability. */
export function articleTopicEvidenceConfidence(assignment: ArticleTopicAssignment): number {
  return evidenceNumericStrength(assignment.evidenceStrength);
}
