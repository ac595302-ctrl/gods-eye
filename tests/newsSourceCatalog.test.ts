import assert from 'node:assert/strict';
import { enrichArticleForCoverage, inferArticleSourceProfile } from '../src/features/global-feed/runtime/sources-review/newsCoverageLens';
import {
  lookupNewsSourceProfile,
  resolveArticleSourceRatings,
  sourceRatingTitle,
} from '../src/features/global-feed/runtime/sources-review/newsSourceCatalog';
import { UNIFIED_NEWS_SOURCES, normalizeRssItem, selectSourcesForFetch, type UnifiedNewsTopic } from '../src/features/global-feed/server/ingestion/unifiedNewsService';

const kun = UNIFIED_NEWS_SOURCES.filter(source => source.id === 'global-asia-pacific-uzbekistan-kun-uz');
assert.equal(kun.length, 1);
assert.equal(kun[0].url, 'https://kun.uz/news/rss?lang=en');
assert.ok(kun[0].tags.includes('english'));
const sophos = UNIFIED_NEWS_SOURCES.filter(source => source.id === 'sophos');
assert.equal(sophos.length, 1);
assert.equal(sophos[0].url, 'https://www.sophos.com/en-us/blog/feed?id=blt6f15f4f7deaf4242');
assert.deepEqual(sophos[0].topics, ['CYBERSECURITY']);
assert.deepEqual(sophos[0].tags, ['cybersecurity']);

assert.equal(lookupNewsSourceProfile(['reuters'])?.factuality, 'high');
assert.equal(lookupNewsSourceProfile(['AP News'])?.bias, 'center');
assert.equal(lookupNewsSourceProfile(['TechRadar'])?.factuality, 'mostly-factual');
assert.equal(lookupNewsSourceProfile(['google-africa', 'Google News Africa']), undefined);

const reuters = resolveArticleSourceRatings({
  sourceId: 'google-world',
  source: 'Google News',
  provider: 'google-news',
  publisherDisplayName: 'Reuters',
  publisherResolution: 'verified-domain',
});
assert.equal(reuters.basis, 'resolved-publisher');
assert.equal(reuters.scope, 'source');
assert.equal(reuters.profile.factuality, 'high');
assert.equal(reuters.profile.bias, 'center');
assert.equal(reuters.status, 'rated');
assert.equal(reuters.confidence > 0, true);
// The hint uses the card's own words and says that the rating is the publisher's.
assert.match(sourceRatingTitle('factuality', reuters), /factuality in the app's source catalogue: High\. It describes the publisher/);

const gothamist = resolveArticleSourceRatings({
  sourceId: 'gothamist',
  source: 'Gothamist',
});
assert.equal(gothamist.status, 'unrated');
assert.equal(gothamist.basis, 'registered-source');
assert.equal(gothamist.profile.bias, 'unknown');
assert.equal(gothamist.profile.factuality, 'unknown');
assert.equal(gothamist.confidence, 0);
assert.match(gothamist.profile.notes || '', /unrated/);
assert.equal(lookupNewsSourceProfile(['Gothamist'])?.owner, 'New York Public Radio / Gothamist');

const kqed = resolveArticleSourceRatings({ sourceId: 'kqed', source: 'KQED' });
// 17 Dec 2026: KQED now has published assessments (AllSides Center, low confidence; MBFC Left-Center, factual High).
assert.equal(kqed.status, 'rated');
assert.equal(kqed.profile.bias, 'center');
assert.equal(kqed.profile.factuality, 'high');
assert.match(kqed.profile.notes || '', /AllSides.*Media Bias\/Fact Check.*disagree/);
assert.equal(kqed.basis, 'registered-source');
assert.equal(kqed.profile.owner, 'KQED Inc.');

const hpr = resolveArticleSourceRatings({ sourceId: 'hpr', source: 'Hawaii Public Radio' });
assert.equal(hpr.status, 'rated');
assert.equal(hpr.profile.bias,'center');
assert.equal(hpr.profile.factuality,'unknown');
assert.equal(hpr.basis, 'registered-source');
assert.equal(hpr.profile.owner, 'Hawaii Public Radio');

const unrated = resolveArticleSourceRatings({
  sourceId: 'google-africa',
  source: 'Google News Africa',
  provider: 'google-news',
  publisherDisplayName: 'Unknown publisher',
  publisherResolution: 'unresolved',
});
assert.equal(unrated.basis, 'unavailable');
assert.equal(unrated.profile.bias, 'unknown');
assert.equal(unrated.profile.factuality, 'unknown');

const officialSounding = inferArticleSourceProfile({
  id: 'local-1',
  title: 'Officials open a new police station',
  link: 'https://example.invalid/agency-report',
  pubDate: '2026-09-10T00:00:00.000Z',
  source: 'County Agency Desk',
  contentSnippet: 'The federal agency issued an official statement.',
  image: '',
});
assert.equal(officialSounding.bias, 'unknown');
assert.equal(officialSounding.factuality, 'unknown');

const enrichedOfficial = enrichArticleForCoverage({
  id: 'local-1',
  title: 'Officials open a new police station',
  link: 'https://example.invalid/agency-report',
  pubDate: '2026-09-10T00:00:00.000Z',
  source: 'County Agency Desk',
  contentSnippet: 'The federal agency issued an official statement.',
  image: '',
});
assert.equal(enrichedOfficial.biasRating, 'unknown');
assert.equal(enrichedOfficial.factualityRating, 'unknown');
assert.equal(enrichedOfficial.sourceRatingBasis, 'unavailable');
assert.equal(enrichedOfficial.sourceRatingScope, 'source');

const reutersCard = enrichArticleForCoverage({
  id: 'wire-1',
  title: 'Markets update',
  link: 'https://www.reuters.com/world/example',
  pubDate: '2026-09-10T00:00:00.000Z',
  source: 'Google News',
  sourceId: 'google-world',
  provider: 'google-news',
  contentSnippet: 'A wire report.',
  image: '',
});
assert.equal(reutersCard.biasRating, 'center');
assert.equal(reutersCard.factualityRating, 'high');
assert.equal(reutersCard.sourceRatingBasis, 'resolved-publisher');
assert.equal(reutersCard.publisherDisplayName, 'Reuters');

const bbc = normalizeRssItem({
  id: 'bbc-news',
  name: 'BBC News',
  url: 'https://feeds.bbci.co.uk/news/rss.xml',
  topics: ['WORLD'] as UnifiedNewsTopic[],
  tags: ['europe'],
}, 'BBC News', {
  title: 'South Africa election coverage',
  link: 'https://www.bbc.com/news/world-africa-example',
  description: 'South Africa election officials report new results.',
}, 0)!;
assert.equal(bbc.sourceRatingBasis, 'registered-source');
assert.equal(bbc.sourceRatingScope, 'source');
assert.equal(bbc.biasRating, 'center');
// 17 Dec 2026: the assessor's published grade (MBFC Mostly Factual, its page read) replaces the older unattributed 'high'.
assert.equal(bbc.factualityRating, 'mostly-factual');
assert.equal(bbc.sourceRatingStatus, 'rated');

const gothamistCard = enrichArticleForCoverage({
  id: 'gothamist-1',
  title: 'City Hall briefing',
  link: 'https://gothamist.com/news/example',
  pubDate: '2026-09-10T00:00:00.000Z',
  source: 'Gothamist',
  sourceId: 'gothamist',
  contentSnippet: 'A local briefing.',
  image: '',
});
assert.equal(gothamistCard.sourceRatingStatus, 'unrated');
assert.equal(gothamistCard.sourceRatingBasis, 'registered-source');
assert.equal(gothamistCard.biasRating, 'unknown');
assert.equal(gothamistCard.factualityRating, 'unknown');

// All reads one window of sources per page: every main topic is in the first one, in a stable order.
const firstAll = selectSourcesForFetch(UNIFIED_NEWS_SOURCES, 'ALL', 0, 36);
for (const topic of ['WORLD', 'TECHNOLOGY', 'FINANCE', 'SPORTS', 'CYBERSECURITY', 'ENTERTAINMENT', 'SCIENCE', 'HEALTH', 'CLIMATE'] as const) {
  assert.ok(firstAll.filter(source => source.topics[0] === topic).length >= 3, `the first All window holds ${topic}`);
}
assert.deepEqual(selectSourcesForFetch(UNIFIED_NEWS_SOURCES, 'ALL', 0, 36), firstAll);
// One topic keeps its table order.
const technology = UNIFIED_NEWS_SOURCES.filter(source => source.topics.includes('TECHNOLOGY'));
assert.equal(selectSourcesForFetch(technology, 'TECHNOLOGY', 0, 3).map(source => source.id).join(), 'techcrunch,verge,wired');

// An http picture is asked for over https, which the page's policy allows.
const httpPicture = normalizeRssItem({ id: 'euronews', name: 'Euronews', url: 'https://www.euronews.com/rss', topics: ['WORLD'] as UnifiedNewsTopic[], tags: [] }, 'Euronews', {
  title: 'A story with a picture', link: 'https://www.euronews.com/story', enclosure: { url: 'http://images.euronews.com/story.jpg', type: 'image/jpeg' },
}, 0)!;
assert.equal(httpPicture.image, 'https://images.euronews.com/story.jpg');

// A name with or without its article is the same paper; a one-word name can be another paper and is not changed.
assert.equal(resolveArticleSourceRatings({ source: 'Seattle Times' }).profile.bias, resolveArticleSourceRatings({ source: 'The Seattle Times' }).profile.bias);
assert.equal(resolveArticleSourceRatings({ source: 'Seattle Times' }).status, 'rated');
console.log('News source catalog and coverage-lens tests passed.');
