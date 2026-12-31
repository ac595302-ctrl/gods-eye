import assert from 'node:assert/strict';
import Parser from 'rss-parser';
import { onPublisherSite, closeCutFeed, newsSitemapItems, newsSitemapsIn, publisherSitemaps } from '../src/features/global-feed/server/ingestion/sources/publisherDiscovery';

// Local publishers without an RSS feed (22 Dec 2026: 229 regional sources had no working address). INVENTED samples in
// the published formats: robots.txt, a sitemap index, a news sitemap, and a feed cut at the read limit.
const robots = `User-agent: *
Disallow: /search
Sitemap: https://www.harbourledger.example/sitemap.xml
sitemap: https://www.harbourledger.example/news-sitemap.xml
Sitemap: https://other-site.test/news-sitemap.xml
Sitemap: http://www.harbourledger.example/news-plain.xml
Sitemap: not an address`;
assert.deepEqual(publisherSitemaps(robots, 'https://harbourledger.example/'), ['https://www.harbourledger.example/news-sitemap.xml', 'https://www.harbourledger.example/sitemap.xml'],
  'only the publisher’s own secure sitemaps, news first');
// The publisher's own site, not its country's ending: every ".co.uk" paper once counted as one site.
for (const [address, publisher, own] of [
  ['https://harbourledger.co.uk/news-sitemap.xml', 'https://www.harbourledger.co.uk/', true], ['https://feeds.harbourledger.co.uk/all', 'https://www.harbourledger.co.uk/', true],
  ['https://harbourledger.co.uk/all', 'https://news.harbourledger.co.uk/', true], ['https://www.hillgazette.co.uk/news-sitemap.xml', 'https://www.harbourledger.co.uk/', false],
  ['https://hillgazette.com.au/feed', 'https://harbourledger.com.au/', false], ['https://hillgazette.co.jp/feed', 'https://harbourledger.co.jp/', false],
  ['https://co.uk/feed', 'https://harbourledger.co.uk/', false], ['https://com.au/feed', 'https://news.harbourledger.com.au/', false],
  ['https://notharbourledger.example/feed', 'https://harbourledger.example/', false], ['https://HarbourLedger.example/feed', 'https://harbourledger.example/', true],
] as const) assert.equal(onPublisherSite(address, publisher), own, `${address} for ${publisher}`);
assert.deepEqual(publisherSitemaps('Sitemap: https://www.hillgazette.co.uk/news-sitemap.xml', 'https://www.harbourledger.co.uk/'), [], 'another paper’s map is not this paper’s');
assert.deepEqual(publisherSitemaps('<html>No robots here</html>', 'https://harbourledger.example/'), []);

const index = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<sitemap><loc>https://www.harbourledger.example/sitemap/news/2019/01.xml</loc></sitemap>
<sitemap><loc>https://www.harbourledger.example/sitemap/sections.xml</loc></sitemap>
<sitemap><loc><![CDATA[https://www.harbourledger.example/sitemap/news.xml?part=1&amp;lang=en]]></loc></sitemap></sitemapindex>`;
assert.deepEqual(newsSitemapsIn(index, 'https://harbourledger.example/'), ['https://www.harbourledger.example/sitemap/news.xml?part=1&lang=en'], 'the news part, no archive by year');
assert.deepEqual(newsSitemapsIn('<urlset></urlset>', 'https://harbourledger.example/'), []);

const url = (path: string, title: string, date: string, more = '') => `<url><loc>https://www.harbourledger.example${path}</loc><news:news><news:publication><news:name>Harbour Ledger</news:name><news:language>en</news:language></news:publication>
<news:publication_date>${date}</news:publication_date><news:title>${title}</news:title></news:news>${more}</url>`;
const sitemap = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${url('/a', 'Ferry &amp; bridge reopen', '2026-12-20T09:00:00-05:00')}
${url('/b', '<![CDATA[Council votes on the old pier]]>', '2026-12-21T08:30:00Z', '<image:image><image:loc>https://img.harbourledger.example/pier.jpg</image:loc></image:image>')}
${url('/b', 'The same page again', '2026-12-21T08:31:00Z')}
${url('/c', 'No date', '')}${url('/d', 'From the future', '2099-01-01')}${url('/e', '', '2026-12-21')}
<url><loc>https://www.harbourledger.example/about</loc><lastmod>2026-12-21</lastmod></url></urlset>`;
const items = newsSitemapItems(sitemap);
assert.deepEqual(items.map((item) => [item.title, item.link.slice(-2), item.pubDate]), [['Council votes on the old pier', '/b', '2026-12-21T08:30:00Z'], ['Ferry & bridge reopen', '/a', '2026-12-20T09:00:00-05:00']],
  'newest first; a page without a headline, date or with an impossible date is left out');
assert.equal(items[0].image, 'https://img.harbourledger.example/pier.jpg'); assert.equal(items[1].contentSnippet, '', 'no invented summary');

const parser = new Parser(), whole = `<?xml version="1.0"?><rss version="2.0"><channel><title>Long feed</title>${Array.from({ length: 5 }, (_, n) => `<item><title>Report ${n}</title><link>https://harbourledger.example/${n}</link><description>Words</description></item>`).join('')}</channel></rss>`;
assert.equal(closeCutFeed(whole), whole, 'a complete feed is not touched');
const cut = whole.slice(0, whole.indexOf('Report 3') + 4);
await assert.rejects(parser.parseString(cut));
assert.deepEqual((await parser.parseString(closeCutFeed(cut))).items.map((item) => item.title), ['Report 0', 'Report 1', 'Report 2'], 'a feed cut at the limit keeps its whole entries');
const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom</title><entry><id>1</id><title>One</title><updated>2026-12-21T00:00:00Z</updated></entry><entry><id>2</id><tit`;
assert.deepEqual((await parser.parseString(closeCutFeed(atom))).items.map((item) => item.title), ['One']);
const joined = whole.replace('<rss version="2.0">', '<rss version="2.0" xmlns:a="https://a.example/"xmlns:media="https://b.example/" >');
await assert.rejects(new Parser().parseString(joined)); assert.equal((await parser.parseString(closeCutFeed(joined))).items.length, 5, 'two names without a space between them');
assert.equal(closeCutFeed('<html><body>Not a feed'), '<html><body>Not a feed');
console.log('Publisher sitemaps and cut feeds: publisher-named addresses only, dated headlines, nothing invented.');
