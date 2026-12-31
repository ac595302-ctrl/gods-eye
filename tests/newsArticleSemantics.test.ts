import assert from 'node:assert/strict';
import {
  normalizeRssItem,
  toLegacyGlobalArticle,
} from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import type { UnifiedNewsTopic } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import { articleSemanticText } from '../src/features/global-feed/runtime/for-you/forYouEmbeddingCache';
import { articleTopicDisplayAssignments, articleTopicEvidenceForAssignment } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

const directSource = {
  id: 'bbc-news',
  name: 'BBC News',
  url: 'https://feeds.bbci.co.uk/news/rss.xml',
  topics: ['WORLD'] as UnifiedNewsTopic[],
  tags: ['europe', 'english', 'feedcategory:world', 'raw-internal-label'],
};

const direct = normalizeRssItem(directSource, 'BBC News', {
  title: 'South Africa election coverage',
  link: 'https://www.bbc.com/news/world-africa-example',
  description: 'South Africa election officials report new results.',
  categories: ['Climate', 'Finance'],
  source: [{ _: 'BBC News', $: { url: 'https://www.bbc.com' } }],
}, 0)!;

assert.equal(direct.source, 'BBC News');
assert.equal(direct.image, '', 'missing publisher media must not manufacture a stock thumbnail');
assert.deepEqual(direct.tags, directSource.tags);
assert.deepEqual(direct.feedScopeTags, [...directSource.tags,'feed-category:WORLD'], 'Selected-source category provenance is retained separately from article topics.');
// The feed keeps its own name (source); the publisher has one name in every place (22 Dec 2026).
assert.equal(direct.publisherDisplayName, 'BBC');
assert.equal(direct.publisherResolution, 'registered-feed');
assert.deepEqual(articleTopicDisplayAssignments(direct.articleTopics).map((assignment) => assignment.slug), ['south-africa', 'elections', 'climate']);
const climateAssignment = direct.articleTopics!.assignments.find((assignment) => assignment.slug === 'climate')!;
assert.equal(articleTopicEvidenceForAssignment(direct.articleTopics!, climateAssignment).some((evidence) => evidence.field === 'rss-category'), true);
assert.equal(direct.sourceProfile?.owner, 'BBC Board / UK public charter');
const bbcThumb = normalizeRssItem(directSource, 'BBC News', {
  title: 'BBC thumbnail asset', link: 'https://www.bbc.com/news/articles/example',
  mediaThumbnail: [{ $: { url: 'https://ichef.bbci.co.uk/ace/standard/240/cpsprodpb/4192/live/ddd47ac0-bb9f-11f1-a32a-27bd399b24ff.jpg' } }],
}, 1)!;
assert.match(bbcThumb.image, /\/ace\/standard\/1024\/cpsprodpb\/4192\/live\//, 'BBC asset ID is preserved while image size is upgraded');

const nprSource = { id: 'npr-politics', name: 'NPR Politics', url: 'https://feeds.npr.org/1014/rss.xml', topics: ['WORLD'] as UnifiedNewsTopic[], tags: ['politics'] };
const nprImage = normalizeRssItem(nprSource, 'NPR', {
  title: 'Congress considers a bill', link: 'https://www.npr.org/2026/09/28/nx-s1-1234/congress-bill',
  contentEncoded: '<p>A new bill was introduced.</p><img src="https://npr.brightspotcdn.com/dims3/default/strip/false/crop/3600x2400+0+0/resize/3600x2400!/?url=http%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2Fimages%2Fphoto.jpg">',
}, 0)!;
assert.match(nprImage.image, /\/resize\/1200x800!\//, 'NPR cards use the publisher image at a card-sized transform');
const nprWithoutPhoto = normalizeRssItem(nprSource, 'NPR', {
  title: 'Audio update without a photograph', link: 'https://www.npr.org/2026/09/28/nx-s1-1235/audio-update',
  contentEncoded: '<img src="https://media.npr.org/include/images/tracking/npr-rss-pixel.png"><img src="https://media.npr.org/include/images/facebook-default-wide-s1400-c85.jpg">',
}, 1)!;
assert.equal(nprWithoutPhoto.image, '', 'tracking pixels and generic social-card images are not article thumbnails');
const nprProgramLogo = normalizeRssItem(nprSource, 'NPR', {
  title: 'Audio report', link: 'https://www.npr.org/2026/09/28/nx-s1-1236/audio-report',
  mediaContent: [{ $: { url: 'https://media.npr.org/chrome/programs/logos/morning-edition.jpg' } }],
}, 2)!;
assert.equal(nprProgramLogo.image, '', 'a 60px radio-program logo is not an article photograph');

const whitespaceLink = normalizeRssItem(directSource, 'BBC News', {
  title: 'Whitespace-padded RSS link',
  link: '\n    https://www.bbc.com/news/example    \n',
  description: 'A valid article link surrounded by feed formatting whitespace.',
}, 0)!;
assert.equal(whitespaceLink.link, 'https://www.bbc.com/news/example');
assert.equal(whitespaceLink.url, 'https://www.bbc.com/news/example');

const aggregator = normalizeRssItem({
  id: 'google-africa',
  name: 'Google News Africa',
  url: 'https://news.google.com/rss/search?q=africa',
  topics: ['WORLD'] as UnifiedNewsTopic[],
  tags: ['africa', 'google-news-fallback'],
}, 'Google News Africa', {
  title: 'Local outlet reports an election result',
  link: 'https://news.google.com/rss/articles/example',
  description: 'A local outlet reports an election result.',
  source: 'Google News Africa',
}, 1)!;

assert.equal(aggregator.publisherDisplayName, 'Unknown publisher');
assert.equal(aggregator.image, '', 'Google News without media must retain an honest empty image');
assert.equal(aggregator.publisherResolution, 'unresolved');
assert.equal(aggregator.sourceProfile?.owner, 'Unknown');
assert.equal(aggregator.sourceProfile?.ownership, 'unknown');
assert.match(aggregator.sourceProfile?.notes || '', /Inferred from source tags/);
assert.notEqual(aggregator.owner, 'Alphabet');

const legacy = toLegacyGlobalArticle(direct);
assert.equal(legacy.source, direct.source);
assert.equal(legacy.sourceId, direct.sourceId);
assert.equal(legacy.id, direct.id);
assert.deepEqual(legacy.tags, direct.tags);
assert.deepEqual(legacy.articleTopics, direct.articleTopics);
assert.deepEqual(legacy.feedScopeTags, direct.feedScopeTags);
assert.equal(legacy.publisherDisplayName, direct.publisherDisplayName);
assert.equal(legacy.publisherResolution, direct.publisherResolution);
assert.equal(legacy.rawSourceLabel, direct.rawSourceLabel);

const semanticText = articleSemanticText({
  ...direct,
  tags: ['fabricated-feed-topic'],
});
assert.match(semanticText, /south-africa/);
assert.match(semanticText, /elections/);
assert.doesNotMatch(semanticText, /fabricated-feed-topic/);

console.log('News article semantic boundary tests passed.');
