import {selectArticleTopicDisplay} from '../src/features/global-feed/runtime/canonical-news/articleTopicDisplaySelection';
import assert from 'node:assert/strict';
import {
  ARTICLE_TOPIC_DISPLAY_LIMIT,
  ARTICLE_TOPIC_REGISTRY,
  ARTICLE_TOPIC_VERSION,
  articleTopicDisplayAssignments,
  articleTopicEvidenceForAssignment,
  articleTopicEvidenceText,
  articleTopicKnowledgeAssignments,
  articleTopicSlugs,
  classifyArticleTopics,
  cleanArticleCaption,
  formatArticleTopicTag,
  isCurrentArticleTopicResult,
  isGenericSuperHubTopic,
  normalizeArticleTopicResult,
  normalizeTopicAlias,
  resolveArticleTopic,
} from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

assert.equal(ARTICLE_TOPIC_VERSION, 5);
assert.equal(ARTICLE_TOPIC_DISPLAY_LIMIT, 3);
assert.equal(normalizeTopicAlias('  MENA / North—Africa  '), 'mena-north-africa');
assert.equal(resolveArticleTopic('captive insurance')?.slug, 'captive-insurance');
assert.equal(resolveArticleTopic('apac')?.slug, 'asia-pacific');
assert.equal(resolveArticleTopic('middle east')?.slug, 'middle-east');
assert.equal(resolveArticleTopic('middleeast')?.slug, 'middle-east');
assert.equal(resolveArticleTopic('world'), undefined, 'route scope must not be an article concept');
assert.equal(resolveArticleTopic('news'), undefined, 'route scope must not be an article concept');
assert.equal(resolveArticleTopic('trade'), undefined, 'sports transactions must not become international trade');
assert.equal(resolveArticleTopic('bank'), undefined, 'a bare bank token is too ambiguous');
assert.equal(resolveArticleTopic('israeli'), undefined, 'nationality adjectives must not become a place claim');
assert.equal(resolveArticleTopic('israel')?.slug, 'israel');
assert.equal(resolveArticleTopic('ai')?.slug, 'ai');
assert.equal(resolveArticleTopic('artificial intelligence')?.slug, 'ai');
assert.equal(resolveArticleTopic('artificial-intelligence')?.slug, 'ai');
assert.equal(normalizeTopicAlias('İsrail'), 'israil', 'Turkish dotted-I normalization must not erase the leading character');
assert.equal(normalizeTopicAlias('I\u0307srail'), 'israil', 'decomposed Turkish dotted-I must match its composed form');
assert.equal(normalizeTopicAlias('élections'), normalizeTopicAlias('e\u0301lections'), 'canonical Latin compositions must normalize identically');
assert.notEqual(normalizeTopicAlias('café'), normalizeTopicAlias('cafe'), 'lexical Latin accents must not be stripped globally');
assert.equal(normalizeTopicAlias('الْيَمَن'), 'اليمن', 'Arabic reading marks must not change a reviewed place alias');
assert.equal(new Set(ARTICLE_TOPIC_REGISTRY.map((entry) => entry.id)).size, ARTICLE_TOPIC_REGISTRY.length);
assert.equal(new Set(ARTICLE_TOPIC_REGISTRY.map((entry) => entry.slug)).size, ARTICLE_TOPIC_REGISTRY.length);
assert.equal(new Set(ARTICLE_TOPIC_REGISTRY.map((entry) => entry.conceptUri)).size, ARTICLE_TOPIC_REGISTRY.length);
assert.ok(ARTICLE_TOPIC_REGISTRY.every((entry) => entry.parentIds.every((parentId) => ARTICLE_TOPIC_REGISTRY.some((candidate) => candidate.id === parentId))));
assert.ok(ARTICLE_TOPIC_REGISTRY.every((entry) => !['news', 'world', 'current-events'].includes(entry.id)));
assert.equal(isGenericSuperHubTopic('technology'), true);
assert.equal(isGenericSuperHubTopic('sports'), true);
assert.equal(isGenericSuperHubTopic('basketball'), false);
assert.equal(formatArticleTopicTag('artificial-intelligence'), '#AI');
assert.equal(formatArticleTopicTag('ai'), '#AI');
assert.equal(formatArticleTopicTag('#Café Política'), '#Café-Política');
assert.equal(formatArticleTopicTag('東京市場'), '#東京市場');

const expectCurrent = (result: ReturnType<typeof classifyArticleTopics>) => {
  assert.ok(result.displayCoverage >= 0 && result.displayCoverage <= 3);
  assert.equal(result.displayCoverage, result.displayConceptUris.length);
  assert.equal(result.status, result.classificationStatus);
  assert.ok(result.assignments.length <= 12);
  assert.ok(result.displayConceptUris.length <= ARTICLE_TOPIC_DISPLAY_LIMIT);
  assert.equal(isCurrentArticleTopicResult(result), true);
  assert.ok(result.assignments.every((assignment) => assignment.evidenceIds.length > 0));
  assert.ok(result.assignments.every((assignment) => ['about', 'mentions', 'located-at', 'originated-from'].includes(assignment.relation)));
  assert.ok(result.assignments.every((assignment) => assignment.facet));
  assert.ok(result.evidence.every((item) => item.text && item.provider));
};

const classified = classifyArticleTopics({
  title: 'South Africa corruption probe targets organized crime network',
  snippet: 'Officials discuss insurance and AI. feedcategory=finance rawtags=climate',
});
expectCurrent(classified);
assert.deepEqual(new Set(articleTopicSlugs(classified)), new Set(['south-africa', 'corruption', 'organized-crime']));
assert.ok(classified.evidence.every((evidence) => !evidence.text.includes('feedcategory')));
assert.ok(articleTopicEvidenceText(classified, articleTopicDisplayAssignments(classified)[0]!).length > 0);
assert.equal(articleTopicDisplayAssignments(classified).some((assignment) => assignment.slug === 'africa'), false, 'specific place suppresses its ancestor');

const noEvidence = classifyArticleTopics({ title: 'A plain wire update', snippet: 'No supported vocabulary here.' });
expectCurrent(noEvidence);
assert.equal(noEvidence.displayCoverage, 0);
assert.equal(noEvidence.status, 'unavailable');
assert.equal(noEvidence.assignments.length, 0);
assert.deepEqual(noEvidence.displayConceptUris, []);

const oneEvidence = classifyArticleTopics({ title: 'Climate briefing' });
expectCurrent(oneEvidence);
assert.deepEqual(articleTopicSlugs(oneEvidence), ['climate']);
assert.equal(oneEvidence.status, 'ready');

const explicitFinancialPolicy = classifyArticleTopics({
  title: 'Banking markets rise after financial policy update',
  snippet: 'Analysts track stocks and the economy.',
});
expectCurrent(explicitFinancialPolicy);
assert.ok(
  explicitFinancialPolicy.assignments.some((assignment) => assignment.slug === 'finance'),
  'an explicit financial-policy phrase must retain the Finance assignment even when a more specific child is displayed',
);
assert.equal(
  articleTopicDisplayAssignments(explicitFinancialPolicy).some((assignment) => assignment.slug === 'finance'),
  false,
  'the broad Finance ancestor must remain suppressed from display when Banking or Markets is present',
);

const localeLimited = classifyArticleTopics({ title: 'Climate briefing', language: 'fr' });
expectCurrent(localeLimited);
assert.equal(localeLimited.displayCoverage, 1);
assert.equal(localeLimited.status, 'needs-review');
assert.ok(localeLimited.reasonCodes.includes('locale-limited-first-pass'));

const french = classifyArticleTopics({
  title: 'La France annonce une nouvelle politique climatique',
  snippet: 'Le gouvernement présente la réforme.',
  language: 'fr',
});
expectCurrent(french);
assert.deepEqual(articleTopicSlugs(french), ['france', 'climate', 'government']);

const spanish = classifyArticleTopics({
  title: 'Elecciones en Francia anuncian una nueva ley',
  snippet: 'El gobierno presentó la reforma.',
  language: 'es',
});
expectCurrent(spanish);
assert.deepEqual(articleTopicSlugs(spanish), ['france', 'elections', 'government']);

const arabic = classifyArticleTopics({
  title: 'خبر عاجل عن اليمن',
  snippet: 'الحكومة أعلنت التطورات.',
  language: 'ar',
});
expectCurrent(arabic);
assert.deepEqual(articleTopicSlugs(arabic), ['yemen', 'government']);

const vocalizedArabicTitle = 'خبر عن الْيَمَن اليوم';
const vocalizedArabic = classifyArticleTopics({ title: vocalizedArabicTitle, language: 'ar' });
expectCurrent(vocalizedArabic);
assert.deepEqual(articleTopicSlugs(vocalizedArabic), ['yemen']);
const vocalizedAssignment = vocalizedArabic.assignments.find((assignment) => assignment.slug === 'yemen')!;
const vocalizedEvidence = articleTopicEvidenceForAssignment(vocalizedArabic, vocalizedAssignment)[0]!;
assert.equal(vocalizedEvidence.text, 'الْيَمَن');
assert.equal(vocalizedArabicTitle.slice(vocalizedEvidence.start, vocalizedEvidence.end), 'الْيَمَن', 'evidence offsets must preserve the original vocalized source span');

const german = classifyArticleTopics({
  title: 'Frankreich kündigt neue Klimapolitik an',
  snippet: 'Die Regierung stellt die Reform vor.',
  language: 'de',
});
expectCurrent(german);
assert.deepEqual(articleTopicSlugs(german), ['france', 'climate', 'government']);

const portuguese = classifyArticleTopics({
  title: 'Novos relatos sobre o Iêmen',
  language: 'pt',
});
expectCurrent(portuguese);
assert.deepEqual(articleTopicSlugs(portuguese), ['yemen']);

const turkish = classifyArticleTopics({
  title: 'İsrail hakkında yeni gelişmeler',
  snippet: 'Hükümet açıklama yaptı.',
  language: 'tr',
});
expectCurrent(turkish);
assert.deepEqual(articleTopicSlugs(turkish), ['israel', 'government']);

const arabicHumanRights = classifyArticleTopics({ title: 'تقارير عن حقوق الإنسان', language: 'ar' });
expectCurrent(arabicHumanRights);
assert.deepEqual(articleTopicSlugs(arabicHumanRights), ['human-rights']);

const candidateEnriched = classifyArticleTopics({
  title: 'Systems update',
  snippet: 'A short briefing.',
  candidates: [
    { raw: 'Data Privacy', sourceField: 'rss-category', provider: 'nyt', vocabularyUri: 'https://data.nytimes.com/subjects', facetHint: 'subject', order: 0 },
    { raw: 'Iran', sourceField: 'rss-category', provider: 'unknown-feed', order: 1 },
  ],
});
expectCurrent(candidateEnriched);
assert.ok(articleTopicSlugs(candidateEnriched).includes('data-privacy'));
assert.equal(articleTopicSlugs(candidateEnriched).includes('iran'), false, 'unqualified metadata cannot create a geographic claim');
const candidateEvidence = candidateEnriched.evidence.find((item) => item.text === 'Data Privacy');
assert.equal(candidateEvidence?.field, 'rss-category');
assert.equal(candidateEvidence?.provider, 'nyt');

const hintedButUnknown = classifyArticleTopics({
  title: 'Systems update',
  candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'unknown-feed', facetHint: 'place' }],
});
expectCurrent(hintedButUnknown);
assert.equal(articleTopicSlugs(hintedButUnknown).includes('iran'), false, 'a facet hint cannot elevate an unknown vocabulary');

const mentionedOnly = classifyArticleTopics({
  title: 'Systems update',
  candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'nyt', vocabularyCode: 'glocations', facetHint: 'place', relationHint: 'mentions' }],
});
expectCurrent(mentionedOnly);
assert.equal(mentionedOnly.assignments[0]?.relation, 'mentions');
assert.equal(mentionedOnly.displayCoverage, 0, 'mentioned concepts cannot become primary display topics');
assert.ok(mentionedOnly.reasonCodes.includes('no-displayable-about-evidence'));
assert.deepEqual(articleTopicDisplayAssignments(mentionedOnly), []);

const providerEnriched = classifyArticleTopics({
  title: 'Systems update',
  snippet: 'A short briefing.',
  language: 'en',
  provider: 'nyt',
  candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'nyt', vocabularyCode: 'glocations', facetHint: 'place' }],
});
assert.equal(
  normalizeArticleTopicResult(providerEnriched, { title: 'Systems update', snippet: 'A short briefing.' }),
  providerEnriched,
  'text-only consumers must retain a valid provider-enriched envelope',
);

const trustedPlace = classifyArticleTopics({
  title: 'A plain wire update',
  candidates: [{ raw: 'Iran', sourceField: 'rss-category', provider: 'nyt', vocabularyCode: 'glocations', facetHint: 'place', order: 0 }],
});
expectCurrent(trustedPlace);
assert.deepEqual(articleTopicSlugs(trustedPlace), ['iran']);

const yemen = classifyArticleTopics({
  title: 'Houthis seize a key Red Sea island, threatening another global oil route',
  snippet: 'The conflict affects Yemen and a major maritime chokepoint.',
});
expectCurrent(yemen);
assert.deepEqual(new Set(articleTopicSlugs(yemen)), new Set(['houthis', 'red-sea', 'maritime-security']));
assert.equal(articleTopicSlugs(yemen).includes('israel'), false);

const cisa = classifyArticleTopics({ title: 'CISA Cyber Storm exercise offers blueprint for enterprise CISOs' });
expectCurrent(cisa);
assert.ok(articleTopicSlugs(cisa).includes('cyber-storm-exercise'));
assert.ok(articleTopicSlugs(cisa).some((slug) => ['cybersecurity', 'critical-infrastructure', 'cisa'].includes(slug)));

const consumer = classifyArticleTopics({ title: "Lenovo's Googlebook 15 seems premium based on a new leak" });
expectCurrent(consumer);
assert.ok(articleTopicSlugs(consumer).includes('consumer-technology'));
assert.ok(articleTopicSlugs(consumer).includes('lenovo'));

const clothing = classifyArticleTopics({ title: 'Should you be hand washing your workout clothes? Laundry pros explain' });
expectCurrent(clothing);
assert.ok(articleTopicSlugs(clothing).includes('clothing-care'));
assert.ok(articleTopicSlugs(clothing).includes('fitness'));

const remembrance = classifyArticleTopics({
  title: '9/11 25th anniversary live updates: Families gather for emotional ceremonies',
  snippet: 'Friday marks 25 years since the Sept. 11, 2001, terror attacks at the World Trade Center.',
});
expectCurrent(remembrance);
assert.ok(articleTopicSlugs(remembrance).includes('nine-eleven'));
assert.ok(articleTopicSlugs(remembrance).includes('memorials'));
assert.equal(articleTopicSlugs(remembrance).includes('world'), false, 'World Trade Center must not create a world topic');

const sportsTrade = classifyArticleTopics({
  title: 'Trump jokes about trying to redo a huge Luka Dončić trade',
  snippet: 'The NBA trade sent the superstar guard from the Mavericks.',
});
expectCurrent(sportsTrade);
assert.equal(articleTopicSlugs(sportsTrade).includes('international-trade'), false);
assert.ok(sportsTrade.assignments.some((entry) => entry.slug === 'basketball'), 'the story counts as basketball');
assert.ok(articleTopicSlugs(sportsTrade).includes('nba'), 'and its card names the league');

const hierarchicalSports = classifyArticleTopics({
  title: 'Chiefs win NFL playoff game',
  snippet: 'The American football postseason continues.',
  candidates: [
    { raw: 'sports', sourceField: 'publisher-keyword', provider: 'cbs-sports-nfl', vocabularyUri: 'https://gods-eye.local/vocabulary/configured-feed-section' },
    { raw: 'american-football', sourceField: 'publisher-keyword', provider: 'cbs-sports-nfl', vocabularyUri: 'https://gods-eye.local/vocabulary/configured-feed-section' },
  ],
});
assert.ok(articleTopicKnowledgeAssignments(hierarchicalSports).some((assignment) => assignment.slug === 'american-football'));
assert.equal(articleTopicKnowledgeAssignments(hierarchicalSports).some((assignment) => assignment.slug === 'sports'), false,
  'knowledge projection must retain the specific concept without duplicating its broad ancestor');

const collegeName = classifyArticleTopics({
  title: 'Texas Tech beats Houston in Friday college football game',
  snippet: 'The NCAA matchup ended after a fourth-quarter touchdown.',
});
assert.equal(collegeName.assignments.some((assignment) => assignment.slug === 'technology'), false,
  'a university name ending in Tech must not create a technology topic');
assert.ok(collegeName.assignments.some((assignment) => assignment.slug === 'college-football'));

for (const [label, title, snippet, expected] of [
  ['NFL', 'Chiefs quarterback throws four touchdowns in NFL playoff win', 'Kansas City advances after a dramatic football game.', 'american-football'],
  ['soccer', 'Liverpool wins Premier League clash after late goal', 'The soccer club moved to the top of the table.', 'premier-league'],
  ['baseball', 'Yankees slugger hits two home runs in MLB victory', 'The baseball game went to extra innings.', 'baseball'],
  ['hockey', 'Oilers win Stanley Cup Final game in overtime', 'The NHL playoff series continues.', 'ice-hockey'],
  ['motorsport', 'Ferrari wins Formula 1 Grand Prix', 'The motorsport championship race ended under safety car.', 'formula-one'],
  ['tennis', 'Wimbledon champion advances after five-set match', 'The tennis tournament continues.', 'tennis'],
] as const) {
  const result = classifyArticleTopics({ title, snippet, provider: 'sports-test' });
  expectCurrent(result);
  assert.ok(result.assignments.some((assignment) => assignment.slug === expected), `${label} must resolve to ${expected}`);
  assert.ok(result.displayCoverage >= 1, `${label} must have an evidence-backed card topic`);
}

const adjectiveOnly = classifyArticleTopics({ title: 'Democrats debate the current Israeli regime' });
expectCurrent(adjectiveOnly);
assert.equal(articleTopicSlugs(adjectiveOnly).includes('israel'), false);

const unicode = classifyArticleTopics({ title: '𐐀 climate' });
expectCurrent(unicode);
assert.equal(articleTopicEvidenceText(unicode, articleTopicDisplayAssignments(unicode)[0]!), 'climate');

const sameText = normalizeArticleTopicResult(yemen, {
  title: 'Houthis seize a key Red Sea island, threatening another global oil route',
  snippet: 'The conflict affects Yemen and a major maritime chokepoint.',
});
assert.equal(sameText, yemen, 'same bounded source text may retain provider-enriched evidence');
// The browser may re-check the same record on every feed save. Reuse only the
// digest, and only while the exact text is still current.
{
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    if (!previous) Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
    const copy = structuredClone(yemen);
    const input = {
      title: 'Houthis seize a key Red Sea island, threatening another global oil route',
      snippet: 'The conflict affects Yemen and a major maritime chokepoint.',
    };
    assert.equal(normalizeArticleTopicResult(copy, input), copy);
    assert.equal(normalizeArticleTopicResult(copy, { ...input }), copy);
    for (const change of [{ title: 'An update' }, { snippet: '' }, { body: 'Further details' },
      { dateline: 'Aden' }, { candidates: [], provider: 'changed' }]) {
      const next = { ...input, ...change };
      assert.deepEqual(normalizeArticleTopicResult(copy, next), classifyArticleTopics(next));
      assert.equal(normalizeArticleTopicResult(copy, input), copy);
    }
    copy.sourceTextRevisionDigest = '0'.repeat(16);
    assert.notEqual(normalizeArticleTopicResult(copy, input), copy, 'a changed digest still invalidates the record');
    copy.sourceTextRevisionDigest = yemen.sourceTextRevisionDigest;
    copy.displayConceptUris = ['invalid'];
    assert.notEqual(normalizeArticleTopicResult(copy, input), copy, 'invalid evidence must still be rejected');
  } finally {
    if (!previous) Reflect.deleteProperty(globalThis, 'window');
  }
}
const changedText = normalizeArticleTopicResult(yemen, { title: 'A plain climate briefing', snippet: 'Climate change update.' });
expectCurrent(changedText);
assert.deepEqual(articleTopicSlugs(changedText), ['climate']);

const forged = normalizeArticleTopicResult({ assignments: [{ slug: 'climate' }], status: 'ready' }, { title: 'Girl Scouts announce pet food drive' });
expectCurrent(forged);
assert.ok(articleTopicSlugs(forged).includes('girl-scouts'));
assert.ok(articleTopicSlugs(forged).includes('pet-food'));

const forgedScore = structuredClone(oneEvidence);
forgedScore.assignments[0]!.relevance = 90;
assert.equal(isCurrentArticleTopicResult(forgedScore), false, 'a score must declare its origin');

const supersededV5 = structuredClone(oneEvidence) as any;
supersededV5.classifierVersion = 'gods-eye-article-concepts/5.0.0';
supersededV5.providerMappingVersion = 'gods-eye-provider-mappings/2026-09-13';
supersededV5.assignments.forEach((assignment: any) => { assignment.classifierVersion = 'gods-eye-article-concepts/5.0.0'; });
assert.equal(isCurrentArticleTopicResult(supersededV5), false, 'semantic V5 predecessors must not survive the hardening version bump');

// Ordinary-English homographs observed on live feeds. Each case pins both the
// misfire that must stay absent and the evidence that must still be found.
for (const [title, snippet, absent, present] of [
  ['Israeli strike destroys family home in southern Lebanon', '', ['labor', 'israel'], ['lebanon']],
  ['US air strike kills militants in Somalia', '', ['labor'], ['united-states', 'somalia']],
  ['Drone strike hits oil depot near Moscow', '', ['labor'], ['moscow']],
  ['Missile strike on Kyiv apartment block', '', ['labor'], ['kyiv']],
  ['Lightning strike sparks wildfire in California', '', ['labor'], ['extreme-weather']],
  ['Leaders strike deal on border security', '', ['labor'], []],
  ['Pundit hails midfielder strike in derby win', 'The Premier League goal settled the match.', ['labor'], ['premier-league']],
  ['Construction workers cut cable, delaying flights at airports', '', ['labor'], []],
  ['Teachers strike over pay in Chicago', '', [], ['labor']],
  ['Auto workers extend strike at three plants', '', [], ['labor']],
  ['Delivery app admits underpaying city workers', 'The company settled a probe into wage violations.', [], ['labor']],
  ['Why the party must do more within the digital space', '', ['space'], []],
  ['Chancellor promises breathing space before rate rises', '', ['space'], []],
  ['Warning of space arms race as weapons confirmed in Earth’s orbit', '', [], ['space']],
  ['Scientists explain when black holes burp', '', [], ['space']],
  ['Minister told reporters he was surprised by the vote', '', ['press-freedom'], []],
  ['Former BBC journalist selected as party candidate', '', ['press-freedom'], []],
  ['Networks sue after reporters were barred from the White House', '', [], ['press-freedom']],
  ['Networks sue Trump after being barred from White House', '', [], ['press-freedom', 'donald-trump']],
  ['Journalist held in Iran for two years', '', [], ['press-freedom', 'iran']],
  ['Royal memoir prompts war of words with the palace', '', ['conflict'], []],
  ['Climate body accused of conflict of interest', '', ['conflict'], ['climate']],
  ['Party war chest swells after record donation', '', ['conflict'], []],
  ['Canada trade war deepens as tariffs rise', '', ['conflict'], ['international-trade', 'canada']],
  ['Civil war fears grow as armed groups unite', '', [], ['conflict']],
  ['In China, the War on Mosquitoes Has Entered the A.I. Era', '', ['conflict'], ['china', 'ai']],
  ['Streaming wars heat up as studios cut prices', '', ['conflict'], []],
  ['Israel widens its war on Gaza as talks stall', '', [], ['conflict', 'israel']],
  ['Russia presses its war on Ukraine', '', [], ['conflict', 'ukraine']],
  ['Poorer nations benefit last under the Paris agreement', '', ['paris'], []],
  ['Stanley Cup odds: Hurricanes and Panthers top favorites', 'The NHL season opens next month.', ['extreme-weather'], ['ice-hockey']],
  ['Hurricane Polo grows into Category 5 storm off Mexico', '', [], ['extreme-weather', 'mexico']],
  ['Aaron Judge expected to miss wild-card series', 'The Yankees slugger has a calf injury in MLB play.', ['law-justice'], ['baseball']],
  ['Federal judge orders state to cool its prisons', '', [], ['courts', 'prisons']],
  ['Rams star returns to anchor the defense in NFL win', '', ['defense'], ['american-football']],
  ['Rams poke fun at rivals with postgame energy after NFL win', '', ['energy'], ['american-football']],
  ['Leader mounts bellicose defence of his foreign policy', '', ['defense'], []],
  ['Defence spending rises as Nato allies meet', '', [], ['defense', 'nato']],
  ['Fifa president seeks to cling on after World Cup row', 'The soccer body faces pressure.', ['politics'], ['soccer']],
  ['Senator seeks probe of Donald Trump Jr. business deals', '', ['donald-trump'], []],
  ['Trump says US will form new AI force', '', [], ['donald-trump', 'united-states', 'ai']],
  ['Why weapons in space could impact us all', '', ['united-states'], []],
  ['TELL US WHAT YOU THINK', '', ['united-states'], []],
  ['Trump heads to the UN General Assembly', '', [], ['united-nations', 'donald-trump']],
  ['Un projet de loi en France', '', ['united-nations'], ['france']],
  ['UK could rejoin EU single market, report says', '', [], ['united-kingdom', 'european-union']],
  ['Senator from New Mexico backs border bill', '', ['mexico'], []],
  ['US threatens South Sudan with sanctions', '', ['sudan'], ['south-sudan', 'united-states']],
  ['Party wins by a landslide in regional vote', '', ['natural-disasters'], []],
  ['Heavy rain triggers landslides across the island', '', [], ['natural-disasters']],
  ['Remembering the console as it marks its 25th anniversary', '', ['memorials'], []],
  ['Council to vote on September 11, 2026 on housing plan', '', ['nine-eleven'], ['housing']],
  ['Families mark the anniversary of the September 11 attacks', '', [], ['nine-eleven', 'memorials']],
  ['Specter of rogue A.I. looms over talks', '', [], ['ai']],
] as const) {
  const result = classifyArticleTopics({ title, snippet, language: 'en' });
  expectCurrent(result);
  const slugs = articleTopicSlugs(result);
  for (const slug of absent) assert.equal(slugs.includes(slug), false, `${title}: must not assign ${slug} (got ${slugs.join(', ')})`);
  for (const slug of present) assert.ok(slugs.includes(slug), `${title}: must assign ${slug} (got ${slugs.join(', ')})`);
}

const spaceSection = classifyArticleTopics({
  title: 'A new mission briefing',
  candidates: [{ raw: 'space', sourceField: 'publisher-keyword', provider: 'bbc-science', vocabularyUri: 'https://gods-eye.local/vocabulary/configured-feed-section' }],
});
assert.ok(articleTopicSlugs(spaceSection).includes('space'), 'a structured section may still name a concept by its slug');
assert.equal(resolveArticleTopic('space')?.slug, 'space');
assert.equal(resolveArticleTopic('us'), resolveArticleTopic('united states'));

assert.equal(cleanArticleCaption({ title: 'Market update', snippet: 'Market update — Reuters', publisher: 'Reuters' }), '');
assert.equal(cleanArticleCaption({ title: 'Market update', snippet: 'Reuters says Market update is improving', publisher: 'Reuters' }), 'Reuters says Market update is improving');
assert.equal(cleanArticleCaption({ title: 'Market update', snippet: 'Market update', publisher: 'Reuters' }), '');
assert.equal(cleanArticleCaption({ title: 'Market update', snippet: 'Reuters', publisher: 'Reuters' }), '');
assert.equal(cleanArticleCaption({ title: 'Market update', snippet: 'Market Update' }), '', 'A caption that repeats the headline is dropped with or without a publisher.');

console.log('Canonical article topic v5 API tests passed.');

// Coverage fills supported independent slots instead of greedily choosing a
// broad parent that blocks two evidenced children. No unsupported padding.
const ranked=[{assignment:{id:'parent',facet:'subject'},score:100},{assignment:{id:'child-a',facet:'subject'},score:90},{assignment:{id:'child-b',facet:'subject'},score:85},{assignment:{id:'place',facet:'place'},score:80}];
assert.deepEqual(selectArticleTopicDisplay(ranked,(a,b)=>a==='parent'&&b.startsWith('child')).map(row=>row.assignment.id),['child-a','child-b','place']);
assert.equal(formatArticleTopicTag('U.S.'),'#United-States');
assert.equal(formatArticleTopicTag('United States'),'#United-States');
assert.equal(formatArticleTopicTag('#USA'),'#United-States');

const priorCompatible=structuredClone(classified) as any;
priorCompatible.classifierVersion='gods-eye-article-concepts/5.5.0';
priorCompatible.assignments.forEach((row:any)=>row.classifierVersion=priorCompatible.classifierVersion);
assert.ok(isCurrentArticleTopicResult(priorCompatible),'supported old envelopes retain their original evidence and attribution');
// 5.7 narrowed the conflict text rules: an older envelope holding that text match
// ("War on Mosquitoes") is reclassified, while other old envelopes stay as recorded.
const mosquitoInput={title:'In China, the War on Mosquitoes Has Entered the A.I. Era',snippet:''};
const priorMisfire=structuredClone(classifyArticleTopics({title:'Civil war fears grow as armed groups unite',snippet:''})) as any;
assert.ok(priorMisfire.assignments.some((row:any)=>row.id==='conflict'&&row.method==='deterministic-text'));
priorMisfire.classifierVersion='gods-eye-article-concepts/5.6.0';
priorMisfire.assignments.forEach((row:any)=>row.classifierVersion=priorMisfire.classifierVersion);
assert.equal(isCurrentArticleTopicResult(priorMisfire),false,'an older text match for a narrowed concept is superseded');
assert.ok(!articleTopicSlugs(normalizeArticleTopicResult(priorMisfire,mosquitoInput)).includes('conflict'));
assert.equal(normalizeArticleTopicResult(priorCompatible,{title:'South Africa corruption probe targets organized crime network',snippet:'Officials discuss insurance and AI. feedcategory=finance rawtags=climate'}),priorCompatible);
