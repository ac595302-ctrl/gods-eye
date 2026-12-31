import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { createNewsSitemapRegistry, newsSitemapsFromRobots, parseNewsSitemap } from '../src/features/global-feed/server/ingestion/newsSitemaps';

// News sitemaps widen each registered publisher beyond its RSS window, found from robots.txt at most once a day.
assert.deepEqual(newsSitemapsFromRobots('User-agent: *\nSitemap: https://pub.example/sitemap.xml\nsitemap: https://pub.example/news-sitemap.xml\n'), ['https://pub.example/news-sitemap.xml']);
const xml = `<urlset><url><loc>https://pub.example/a</loc><news:news><news:publication_date>2026-11-22T10:00:00Z</news:publication_date><news:title><![CDATA[Council approves budget &amp; plan]]></news:title></news:news></url><url><loc>https://pub.example/b</loc></url></urlset>`;
const items = parseNewsSitemap(xml, { id: 'pub', name: 'Pub', topics: ['WORLD'] as never });
assert.equal(items.length, 1); assert.equal(items[0].title, 'Council approves budget & plan'); assert.equal(items[0].pubDate, '2026-11-22T10:00:00.000Z'); assert.equal(items[0].source, 'Pub');

let clock = Date.parse('2026-11-22T12:00:00Z'); const requested: string[] = [];
const fetcher = (async (url: string) => { requested.push(url); return new Response(url.endsWith('robots.txt') ? (url.includes('pub.example') ? 'Sitemap: https://pub.example/news-sitemap.xml' : '') : xml); }) as unknown as typeof fetch;
const registry = createNewsSitemapRegistry(new Database(':memory:'), fetcher, () => clock);
const sources = [{ id: 'pub', name: 'Pub', url: 'https://pub.example/rss', topics: ['WORLD'] }, { id: 'pub-2', name: 'Pub two', url: 'https://pub.example/other', topics: ['TECH'] }, { id: 'none', name: 'None', url: 'https://none.example/rss', topics: ['WORLD'] }] as never[];
await registry.discover(sources, 5, new AbortController().signal);
assert.deepEqual(requested.sort(), ['https://none.example/robots.txt', 'https://pub.example/robots.txt'], 'one robots.txt per host');
const extra = registry.sources(sources); assert.equal(extra.length, 1); assert.equal(extra[0].id, 'sitemap:pub.example:0'); assert.equal(extra[0].name, 'Pub');
assert.equal((await registry.fetch(extra[0], new AbortController().signal)).length, 1);
const named = [{ ...(sources[0] as object), verification: 'publisher-named' }, { ...(sources[2] as object), id: 'silent', url: 'https://silent.example/rss', asleep: 'HTTP 403' }];
assert.deepEqual(registry.sources(named as never), [], 'an address the publisher named already is not read twice');
requested.length = 0; clock += 25 * 3_600_000; await registry.discover(named as never, 5, new AbortController().signal); assert.deepEqual(requested, [], 'nor its robots.txt, nor a source that offers nothing'); clock -= 25 * 3_600_000;
requested.length = 0; clock += 3_600_000; await registry.discover(sources, 5, new AbortController().signal); assert.deepEqual(requested, [], 'not re-read within a day');
console.log('News sitemap tests passed.');
