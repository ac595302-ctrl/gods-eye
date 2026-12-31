import assert from 'node:assert/strict';
import { resolveNewsPublisher } from '../src/features/global-feed/runtime/sources-review/newsPublisher';
import { buildCanonicalNewsProjectionBlueprint } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsProjectionBlueprint';
import { memoryRecordLabel } from '../src/shared/memoryRecordLabel';
import { memoryRecordFallbackLabel } from '../src/shared/memoryRecordPresentation';

// Operator profile, 25 Nov 2026: 2,338 Memory records from about 150 sources shared one "Unknown publisher". Registered
// feeds whose names read like domains (Phys.org, Kun.uz, Aktuality.sk) were rejected as hostnames, and web pages that
// web discovery found (Wikipedia, LinkedIn, a county records page) had no recognized publisher. Owner: cite them properly.
const resolve = resolveNewsPublisher;

// A registered feed keeps its registry name, even one written like a domain.
assert.deepEqual(resolve({ source: 'Phys.org', sourceId: 'physorg', provider: 'rss', registeredName: 'Phys.org', registeredUrl: 'https://phys.org/rss-feed/' }),
  { displayName: 'Phys.org', resolution: 'registered-feed', rawSourceLabel: 'Phys.org' });
assert.equal(resolve({ source: 'Bloomberg.com', sourceId: 'bloomberg-markets', provider: 'rss', registeredName: 'Bloomberg.com' }).displayName, 'Bloomberg',
  'a recognized domain-style name still maps to the recognized publisher');
// A stored record that kept only the feed's label (the read path passes the stored display name as registeredName).
assert.deepEqual(resolve({ source: 'Aktuality.sk', sourceId: 'global-europe-slovakia-aktuality-sk', provider: 'rss', registeredName: 'Unknown publisher', articleUrl: 'https://aktuality.sk/clanok/x' }),
  { displayName: 'Aktuality.sk', resolution: 'registered-feed', rawSourceLabel: 'Aktuality.sk' });

// Item text without a registered source stays untrusted: a domain-like label is not a publisher by itself.
assert.equal(resolve({ source: 'Kun.uz' }).displayName, 'Unknown publisher');
// Aggregators keep their rules: no registry name from Google News, no publisher from its host.
assert.equal(resolve({ source: 'Google News Africa', sourceId: 'google-africa-wire', registeredName: 'GoogleNews' }).displayName, 'Unknown publisher');
assert.equal(resolve({ source: 'Google News', provider: 'google-news', articleUrl: 'https://news.google.com/rss/articles/abc' }).displayName, 'Unknown publisher');

// Web pages are cited by their site: a recognized reference site, or the page's own domain.
const page = (url: string, source: string) => resolve({ source, sourceId: `web-discovery-${source.replace(/\W+/g, '-')}`, provider: 'web-discovery', articleUrl: url, sourceUrl: new URL(url).origin });
assert.deepEqual(page('https://es.wikipedia.org/wiki/Miami', 'wikipedia.org'), { displayName: 'Wikipedia', resolution: 'verified-domain', rawSourceLabel: 'wikipedia.org' });
assert.equal(page('https://www.linkedin.com/in/example-person', 'linkedin.com').displayName, 'LinkedIn');
assert.deepEqual(page('https://www2.miamidadeclerk.gov/ocs/Search.aspx', 'miamidadeclerk.gov'), { displayName: 'miamidadeclerk.gov', resolution: 'page-domain', rawSourceLabel: 'miamidadeclerk.gov' });
assert.equal(page('https://www.google.com/search?q=x', 'google.com').displayName, 'Unknown publisher', 'a search host names no publisher');

// Projection: a still-unknown publisher is keyed by its own site, so unrelated publishers never share one source.
const project = (input: Partial<Parameters<typeof buildCanonicalNewsProjectionBlueprint>[0]>) => buildCanonicalNewsProjectionBlueprint({
  articleId: 'article-1', revisionId: 'revision-1', title: 'A page', summary: 'A page.', publisher: '', ...input,
});
const publisherOf = (blueprint: ReturnType<typeof project>) => blueprint.objects.find((entry) => entry.clientRef === 'publisher')!.object;
const first = publisherOf(project({ publisherDisplayName: 'Unknown publisher', publisherDomain: 'example-records.gov' }));
const second = publisherOf(project({ publisherDisplayName: 'Unknown publisher', publisherDomain: 'other-site.org' }));
assert.equal(first.displayLabel, 'example-records.gov');
assert.notEqual(first.metadata?.upstreamId, second.metadata?.upstreamId, 'two unknown publishers on different sites stay two sources');
assert.equal(publisherOf(project({ publisherDisplayName: 'Unknown publisher', publisherDomain: 'news.google.com' })).displayLabel, 'Unknown publisher', 'an aggregator host is not a publisher');
assert.equal(publisherOf(project({ publisherDisplayName: 'Phys.org', publisherDomain: 'phys.org' })).displayLabel, 'Phys.org');

// A web page reads as a web page everywhere the record type is shown; news stays Article.
const webRecord = project({ publisherDisplayName: 'Wikipedia', sourceKind: 'web-page' }).objects.find((entry) => entry.clientRef === 'article')!.object;
assert.equal(webRecord.metadata?.canonicalSourceKind, 'web-page');
assert.equal(memoryRecordLabel({ kind: 'evidence', subtype: 'news_article', metadata: webRecord.metadata as Record<string, unknown> }), 'Web page');
assert.equal(memoryRecordFallbackLabel({ kind: 'evidence', subtype: 'news_article', metadata: webRecord.metadata as Record<string, unknown> }), 'Web page');
const newsRecord = project({ publisherDisplayName: 'Phys.org' }).objects.find((entry) => entry.clientRef === 'article')!.object;
assert.equal(newsRecord.metadata?.canonicalSourceKind, undefined);
assert.equal(memoryRecordLabel({ kind: 'evidence', subtype: 'news_article', metadata: newsRecord.metadata as Record<string, unknown> }), 'Article');

console.log('Reference pages and domain-named feeds are cited by their own publisher or site; unknown publishers stay separate per site.');
