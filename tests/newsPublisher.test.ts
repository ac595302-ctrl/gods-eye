import assert from 'node:assert/strict';
import { getArticlePublisherDisplayName, shownPublisher, publisherOfAddress, resolveNewsPublisher } from '../src/features/global-feed/runtime/sources-review/newsPublisher.ts';
import { lookupNewsSourceProfile } from '../src/features/global-feed/runtime/sources-review/newsSourceCatalog.ts';
import { publisherLabel } from '../src/shared/publisherLabel.ts';

const resolve = (input: Parameters<typeof resolveNewsPublisher>[0]) => resolveNewsPublisher(input);

assert.deepEqual(resolve({ source: 'Feed headline title', sourceId: 'configured-1', registeredName: 'Configured Wire' }), {
  displayName: 'Configured Wire', resolution: 'registered-feed', rawSourceLabel: 'Feed headline title',
});
assert.equal(resolve({ source: 'Google News Africa', sourceId: 'google-africa-wire', registeredName: 'GoogleNews' }).displayName, 'Unknown publisher');
assert.equal(resolve({ source: 'Googleactualpublisher', sourceId: 'google-configured', registeredName: 'GoogleNews' }).displayName, 'Googleactualpublisher');

assert.equal(resolve({ source: 'RegionalFeed', provider: 'google-news', articleUrl: 'https://www.techradar.com/news/example' }).displayName, 'TechRadar');
assert.equal(resolve({ source: 'News-CNET', provider: 'google-news' }).displayName, 'CNET');
assert.equal(resolve({ source: 'ABC NEWS:TOP STORIES', provider: 'google-news' }).displayName, 'ABC News');
assert.equal(resolve({ source: 'NYT > WORLD NEWS', provider: 'google-news' }).displayName, 'The New York Times');
assert.equal(resolve({ source: 'HOME-CBSNEWS.COM', provider: 'google-news' }).displayName, 'CBS News');
assert.equal(resolve({ source: 'TechRadar', provider: 'google-news' }).displayName, 'TechRadar');
assert.equal(resolve({ source: 'SECTION FEED', provider: 'google-news' }).displayName, 'Unknown publisher');
assert.equal(resolve({ source: 'Google News Africa', provider: 'google-news' }).displayName, 'Unknown publisher');
assert.equal(resolve({ source: 'UA.NEWS', provider: 'google-news' }).displayName, 'UA.NEWS');
assert.equal(resolve({ source: 'Breakingthenews.net', provider: 'google-news' }).displayName, 'Breaking The News');
assert.equal(resolve({ source: 'RegionalFeed', provider: 'google-news', articleUrl: 'https://breakingthenews.net/Article/Headline/12345' }).displayName, 'Breaking The News');
assert.equal(resolve({ source: 'RegionalFeed', provider: 'google-news', articleUrl: 'https://www.dw.com/en/example/a-123' }).displayName, 'Deutsche Welle');
assert.equal(resolve({ source: 'RegionalFeed', provider: 'google-news', articleUrl: 'https://finance.yahoo.com/news/example' }).displayName, 'Yahoo Finance');
assert.equal(resolve({ source: 'The Guardian', provider: 'google-news' }).displayName, 'The Guardian');
assert.equal(resolve({ source: 'Bloomberg.com', provider: 'google-news' }).displayName, 'Bloomberg');
assert.equal(resolve({ source: 'scmp.com', provider: 'google-news' }).displayName, 'South China Morning Post');

const unknown = resolve({
  source: 'sectionfeed', provider: 'google-news',
  articleUrl: 'https://images.cdn.example.co.uk/story.jpg',
  sourceUrl: 'https://news.google.com/rss/search?q=x',
});
assert.deepEqual(unknown, { displayName: 'Unknown publisher', resolution: 'unresolved', rawSourceLabel: 'sectionfeed' });

const identity = 'google-africa-example';
assert.equal(resolve({ source: identity, provider: 'google-news' }).rawSourceLabel, identity);
assert.equal(resolve({ source: 'Independent Desk' }).resolution, 'item-source');
assert.equal(getArticlePublisherDisplayName({ source: 'google-news', publisherDisplayName: 'Reuters', publisherResolution: 'verified-domain' }), 'Reuters');
assert.equal(getArticlePublisherDisplayName({ source: 'google-news', publisherDisplayName: 'Injected' }), 'Unknown publisher');
assert.equal(getArticlePublisherDisplayName({ source: 'google-news', publisherDisplayName: 'https://cdn.example.com/logo.png', publisherResolution: 'verified-domain' }), 'Unknown publisher');
assert.equal(getArticlePublisherDisplayName({ source: 'google-news', publisherDisplayName: 'Injected', publisherResolution: 'unknown' }), 'Unknown publisher');
assert.equal(getArticlePublisherDisplayName({ source: 'Google News', provider: 'google-news', articleUrl: 'https://www.reuters.com/world/example' }), 'Reuters');

// A report whose only publisher is an address gets the site's own name; an unknown site stays an address (F-469).
assert.equal(publisherOfAddress('www.wsj.com/cio-journal/a-story'), 'The Wall Street Journal');
assert.equal(publisherOfAddress('https://edition.cnn.com/world'), 'CNN');
assert.equal(publisherOfAddress('https://notwsj.com/a'), '');
assert.equal(publisherOfAddress('Reuters'), '');
assert.equal(resolve({ source: 'www.wsj.com/cio-journal/a-story', provider: 'web-discovery', articleUrl: 'https://www.wsj.com/cio-journal/a-story' }).displayName, 'The Wall Street Journal');
assert.equal(resolve({ source: 'example.org', provider: 'web-discovery', articleUrl: 'https://example.org/a' }).displayName, 'example.org');
// The rating is found by address, by name and with or without "The".
for (const name of ['www.wsj.com/cio-journal/a-story', 'The Wall Street Journal', 'WSJ']) assert.equal(lookupNewsSourceProfile([name])?.factuality, lookupNewsSourceProfile(['wsj'])?.factuality, name);
for (const name of ['The Hill', 'the-hill', 'thehill.com']) assert.equal(lookupNewsSourceProfile([name])?.bias, 'center', name);
assert.equal(lookupNewsSourceProfile(['An Unknown Gazette']), undefined);
assert.equal(publisherLabel('www.wsj.com/cio-journal/a-story'), 'wsj.com');
assert.equal(publisherLabel('Phys.org'), 'Phys.org');

console.log('newsPublisher tests passed');

// One publisher, one name (22 Dec 2026: Coverage Lens counted "BBC News" and "BBC" as two of a story's nine publishers).
const shown = (source: string, link: string, more: object = {}) => getArticlePublisherDisplayName({ source, link, ...more });
const feed = (name: string, site: string) => ({ sourceId: 'a-feed', provider: 'rss', registeredName: name, registeredUrl: site });
assert.equal(shown('BBC News', 'https://www.bbc.com/news/a', feed('BBC News', 'https://feeds.bbci.co.uk/news/rss.xml')), 'BBC');
assert.equal(shown('BBC News', 'https://news.google.com/rss/a', { provider: 'google-news' }), 'BBC');
assert.equal(shown('x', 'https://www.bbc.co.uk/sport/a', { publisherDisplayName: 'BBC Sport', publisherResolution: 'registered-feed' }), 'BBC');
assert.equal(shown('NPR Politics', 'https://www.npr.org/a', feed('NPR Politics', 'https://feeds.npr.org/1014/rss.xml')), 'NPR');
assert.equal(shown('Washington Post', 'https://news.google.com/rss/a', { provider: 'google-news' }), 'The Washington Post');
// Names that only look alike stay apart.
assert.equal(shown('Times', 'https://news.google.com/rss/a', { provider: 'google-news' }), 'Times');
assert.equal(shown('CBS Sports', 'https://www.cbssports.com/a', feed('CBS Sports', 'https://www.cbssports.com/rss/headlines/')), 'CBS Sports');
assert.equal(shown('Yahoo Finance UK', 'https://uk.finance.yahoo.com/a', { publisherDisplayName: 'Yahoo Finance UK', publisherResolution: 'item-source' }), 'Yahoo Finance UK');
assert.equal(shown('ABC News Australia', 'https://www.abc.net.au/news/a', feed('ABC News Australia', 'https://www.abc.net.au/news/feed')), 'ABC News Australia');
// A list never shows "Unknown publisher": the words that came with the report stand, and a key reads as words.
assert.equal(shownPublisher({ source: 'Sydney Morning Herald', link: 'https://www.smh.com.au/a' }), 'The Sydney Morning Herald');
assert.equal(shownPublisher({ source: 'AP', url: 'https://apnews.com/article/a' }), 'AP News');
assert.equal(shownPublisher({ source: 'miami-herald', url: 'https://news.google.com/rss/a' }), 'Miami Herald');
assert.equal(shownPublisher({ source: 'A Village Paper' }), 'A Village Paper');
assert.equal(shownPublisher({ source: '' }), '');
