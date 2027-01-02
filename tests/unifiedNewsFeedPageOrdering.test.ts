import {readBootstrapComposition} from './bootstrapComposition';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const service = fs.readFileSync('src/features/global-feed/server/ingestion/unifiedNewsService.ts', 'utf8');

// A cold page must become servable before hero-image extraction runs. That work
// fetches up to IMAGE_ENRICH_LIMIT article pages, each with its own timeout, and
// articles without publisher media use the source identity visual meanwhile.
const generate = service.slice(
  service.indexOf('const generatePagedFeedThrough ='),
  service.indexOf('const shouldPrefetchNextDefaultPage ='),
);
assert.match(generate, /session\.pages\.push\(selected\);/);
assert.match(generate, /scheduleUnifiedFeedImageEnrichment\(session, session\.pages\.length - 1\);/);
assert.doesNotMatch(generate, /session\.pages\.push\(await enrichUnifiedArticleImages/);

// Enrichment is deferred with the same unref'd timer pattern the next-page
// prefetch already uses, and it replaces the page in place.
const enrichment = service.slice(
  service.indexOf('const scheduleUnifiedFeedImageEnrichment ='),
  service.indexOf('const generatePagedFeedThrough ='),
);
assert.match(enrichment, /setTimeout\(/);
assert.match(enrichment, /timer\.unref\?\.\(\)/);
assert.match(enrichment, /session\.pages\[pageIndex\] = enriched;/);
// A refresh/retirement may swap the page while the upgrade runs; the stale
// result is dropped and image enrichment stays a read-model-only upgrade.
assert.match(enrichment, /session\.pages\[pageIndex\] !== page/);
assert.match(enrichment, /pagedFeedSessions\.get\(session\.key\) !== session/);
assert.doesNotMatch(enrichment, /admitUnifiedNewsArticle|ingestCanonicalNewsObservation/);

// Enrichment state must distinguish claimed from completed so the response
// cannot report a page as final while the upgrade is still running.
assert.match(service, /imageEnrichment: Map<number, 'pending' \| 'done'>/);
assert.match(service, /session\.imageEnrichment\.set\(pageIndex, 'pending'\)/);
assert.match(service, /session\.imageEnrichment\.set\(pageIndex, 'done'\)/);
assert.match(service, /imagesEnriched: session\.imageEnrichment\.get\(safePage\) === 'done'/);

// Analysis stays on the response path, while canonical admission is reserved
// for an explicit user command. The first read response is still servable
// without durable IDs.
const pageFn = service.slice(
  service.indexOf('export const getUnifiedNewsFeedPage ='),
  service.indexOf('export const getUnifiedNewsFeed ='),
);
assert.match(pageFn, /const analysis = buildRouterAnalysis\(articles, topic\);/);
assert.doesNotMatch(pageFn, /admitUnifiedNewsArticle|ingestCanonicalNewsObservation/);
assert.match(pageFn, /articles: clusteredArticles/);

// The response advertises freshness so the client is not forced to guess.
assert.match(service, /imagesEnriched: boolean;/);
assert.match(service, /generatedAt: string;/);

// Every browser surface shares one deduped feed client; a raw fetch would start
// a second identical upstream request from Command Center.
const commandCenter = fs.readFileSync('src/features/global-feed/widgets/ForYouSignalsWidget.tsx', 'utf8');
assert.match(commandCenter, /import \{ fetchNewsFeed \} from '\.\.\/\.\.\/\.\.\/utils\/newsFeedClient';/);
assert.match(commandCenter, /feedPageParams\('ALL', 0, 'default', 'any', rules\)/);
assert.match(commandCenter, /fetchNewsFeed\('\/api\/news\/feed\?' \+ params/);
assert.doesNotMatch(commandCenter, /fetch\('\/api\/news\/feed/);

// Nested AUTO/ALL searches must pass one owned signal through every topic
// search, then deduplicate the merged pool by canonical URL before slicing or
// selecting web-discovery additions. This is read-model work, not admission.
const serverSource = readBootstrapComposition();
const newsRoutesSource = fs.readFileSync('src/features/global-feed/server/newsRoutes.ts', 'utf8');
assert.match(serverSource, /registerNewsRoutes\(app,/);
assert.match(newsRoutesSource, /imagesEnriched: payload\.pagination\?\.imagesEnriched/);
assert.match(newsRoutesSource, /imageUrls: payload\.articles\.map\(\(article\) => article\.image\)/);
const searchOwnerSource = fs.readFileSync('src/features/intel-search/server/legacyProviders.ts', 'utf8');
assert.match(serverSource, /createLegacySearchRuntime\(\{/);
const nestedSearchStart = searchOwnerSource.indexOf('async function searchGlobalFeedAcrossTopics');
const nestedSearchEnd = searchOwnerSource.indexOf('type IntelSearchProvider =', nestedSearchStart);
assert.ok(nestedSearchStart >= 0 && nestedSearchEnd > nestedSearchStart);
const nestedSearch = searchOwnerSource.slice(nestedSearchStart, nestedSearchEnd);
assert.match(nestedSearch, /Promise\.allSettled\(topics\.map\(\(searchTopic\) => searchUnifiedNews\(query, searchTopic, perTopicLimit, \{ rapid, signal \}\)\)\)/);
assert.match(nestedSearch, /const key = canonicalSearchUrl\(article\.link \|\| article\.url \|\| article\.title\)/);
assert.match(nestedSearch, /if \(seen\.has\(key\)\) return false/);
assert.match(nestedSearch, /const articles = sortedArticles\.slice\(0, limit\)/);

// The selected architecture has no background canonical-admission mode: the
// bridge is invoked only by the explicit command and has no timer/queue or
// unowned persistence callback of its own. Restart recovery is therefore not
// applicable to this mode.
const bridgeSource = fs.readFileSync('src/features/global-feed/server/canonical/canonicalNewsBridge.ts', 'utf8');
assert.match(bridgeSource, /export function admitUnifiedNewsArticle/);
assert.doesNotMatch(bridgeSource, /setTimeout|queueCanonicalNews|backgroundAdmission|void .*ingestCanonicalNewsObservation/);

console.log('Unified news feed page ordering contracts passed.');
