import assert from 'node:assert/strict';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { readMarketIssuer } from '../src/features/stock-desk/server/market/issuerRoute';
import { companyShortName, readIssuerNews, tickerPattern } from '../src/features/stock-desk/server/market/issuerNews';
import { readIssuerTimeline } from '../src/features/stock-desk/server/market/issuerTimeline';
import { mergeIssuerNews, type NewsArticle } from '../src/features/stock-desk/ui/lib/api';
import { decodeHtmlText } from '../src/shared/htmlText';

assert.equal(decodeHtmlText('Huang&#039;s return &amp; the board&#x2019;s &mdash; vote'), 'Huang\'s return & the board’s — vote');
assert.equal(decodeHtmlText('&amp;lt;tag&amp;gt; &unknown; &#0; plain'), '&lt;tag&gt; &unknown; &#0; plain', 'one pass; unknown and invalid entities stay as written');

assert.equal(companyShortName('NVIDIA Corporation Common Stock'), 'NVIDIA');
assert.equal(companyShortName('Apple Inc.'), 'Apple');
assert.equal(companyShortName('International Business Machines Corporation'), 'International Business Machines');
assert.equal(companyShortName('IBM Corp'), '', 'three letters are too ambiguous to match as a name');
assert.ok(tickerPattern('NWND').test('Shares of $NWND rose') && tickerPattern('NWND').test('Northwind (NASDAQ: NWND) said') && tickerPattern('NWND').test('Northwind (NWND)'));
assert.ok(!tickerPattern('ON').test('Turn ON the lights'), 'a bare ticker word is not a match');

// SYNTHETIC registrant "Northwind Semiconductor" (NWND).
const memory = new IntelRuntimeStore(':memory:'), db = (memory as any).db;
const issuer = memory.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Northwind Semiconductor Inc.', canonicalKey: 'market-issuer:stock-desk:NWND' });
memory.upsertWorldMemoryObject({ kind: 'entity', subtype: 'market_instrument', displayLabel: 'NWND', canonicalKey: 'market-symbol:stock-desk:NWND' });
const article = (key: string, title: string, description: string) => memory.upsertWorldMemoryObject({ kind: 'evidence', subtype: 'news_article', displayLabel: title, description, canonicalKey: key });
const linked = article('news:linked', 'Chip supplier reports record quarter', 'The supplier beat expectations.');
article('news:named', 'Northwind Semiconductor names a new chief executive', 'The board appointed a successor.');
article('news:ticker', 'Chip stocks rally', 'Shares of $NWND led the gains.');
article('news:namesake', 'Northwinds sailing club opens for the season', 'A local club reopened.');
article('news:other', 'Weather turns cold', 'Frost expected.');
article('news:encoded', 'Leaders react to Northwind Semiconductor&#039;s new chief', 'The board&#039;s choice.');
memory.upsertWorldMemoryRelation({ sourceObjectId: linked.id, targetObjectId: issuer.id, relationType: 'mentions', description: 'Names the issuer.' } as any);

const items = readIssuerNews(db, readMarketIssuer(db, 'NWND'), 'Northwind Semiconductor Common Stock');
const byTitle = new Map(items.map((item) => [item.title, item]));
assert.equal(byTitle.get('Chip supplier reports record quarter')?.match, 'recorded', 'a stored relation is a recorded link');
assert.match(byTitle.get('Chip supplier reports record quarter')!.basis, /Linked in Memory \(mentions\)/);
assert.equal(byTitle.get('Northwind Semiconductor names a new chief executive')?.match, 'named');
assert.match(byTitle.get('Northwind Semiconductor names a new chief executive')!.basis, /text match, not a reviewed link/);
assert.equal(byTitle.get('Chip stocks rally')?.match, 'named', 'the $NWND cashtag names the instrument');
assert.ok(!byTitle.has('Northwinds sailing club opens for the season'), 'a different word that starts the same is not a match');
assert.ok(!byTitle.has('Weather turns cold'));
assert.equal(byTitle.get("Leaders react to Northwind Semiconductor's new chief")?.summary, "The board's choice.", 'entity-encoded publisher text is shown readable');
assert.equal(items.length, 4);

// A real reviewed Feed edition is the same publication in both issuer match paths.
const observed = memory.ingestCanonicalNewsObservation({
  provider: 'rss', producerId: 'stock-issuer-reader-fixture', url: 'https://wire.test/northwind?edition=1',
  title: 'Northwind Semiconductor opens a new plant', summary: 'The new plant starts production next year.',
  publisher: 'Synthetic Wire', publishedAt: '2026-11-21T10:00:00Z', topic: 'BUSINESS',
});
memory.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic source' });
memory.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Synthetic source' });
const named = readIssuerNews(db, readMarketIssuer(db, 'NWND'), 'Northwind Semiconductor').find(item => item.title === observed.revision.title)!;
assert.equal(named.match, 'named');
assert.equal(named.canonicalArticleId, observed.article.id);
assert.equal(named.canonicalRevisionId, observed.revision.id);
assert.match(named.sourceId!, /^wm_news_/);
assert.ok(named.sourceHash && named.recordRevision);
assert.equal(named.url, 'https://wire.test/northwind?edition=1');
memory.upsertWorldMemoryRelation({ sourceObjectId: named.objectId, targetObjectId: issuer.id, relationType: 'mentions', description: 'Names the issuer.' } as any);
const recorded = readIssuerNews(db, readMarketIssuer(db, 'NWND')).find(item => item.objectId === named.objectId)!;
assert.equal(recorded.match, 'recorded');
assert.equal(recorded.canonicalArticleId, named.canonicalArticleId);
assert.equal(recorded.canonicalRevisionId, named.canonicalRevisionId);
assert.equal(recorded.sourceId, named.sourceId);

const card = (headline: string, url: string, memoryLink?: NewsArticle['memory']): NewsArticle => ({ category: 'x', datetime: 1, headline, id: 1, image: '', related: 'NWND', source: 'Wire', summary: '', url, ...(memoryLink ? { memory: memoryLink } : {}) });
const merged = mergeIssuerNews([card('Northwind names a CEO', 'https://www.wire.test/a?utm=1', { objectId: 'o1', match: 'named', basis: 'b' })], [card('Northwind names a CEO (updated)', 'https://wire.test/a/'), card('Other story', 'https://wire.test/b')]);
assert.deepEqual(merged.map((item) => item.headline), ['Northwind names a CEO', 'Other story'], 'the provider copy of a Memory article is dropped by URL');
// Chart markers: dated Memory records about the issuer within the range; insider forms and out-of-range records stay out.
const dated = (key: string, kind: string, subtype: string, label: string, metadata: Record<string, unknown>) => memory.upsertWorldMemoryObject({ kind, subtype, displayLabel: label, canonicalKey: key, description: '', metadata } as any);
const earnings = dated('sec-8k-event:acc1:2.02', 'event', 'earnings_release', 'Northwind Semiconductor Inc.: Results of operations (earnings release)', { occurredAt: '2026-11-17', item: '2.02', url: 'https://sec.test/acc1' });
const officer = dated('sec-8k-event:acc2:5.02', 'event', 'corporate_event', 'Northwind Semiconductor Inc.: Director or officer change', { occurredAt: '2026-11-22', item: '5.02' });
const old8k = dated('sec-8k-event:acc0:8.01', 'event', 'corporate_event', 'Northwind Semiconductor Inc.: Other event', { occurredAt: '2025-01-05', item: '8.01' });
const quarterly = dated('sec-filing:acc3', 'evidence', 'sec_filing', 'Northwind · Quarterly report (10-Q) · 2026-11-19', { form: '10-Q', formLabel: 'Quarterly report', filedDate: '2026-11-19', reportDate: '2026-10-26', url: 'https://sec.test/acc3' });
const insider = dated('sec-filing:acc4', 'evidence', 'sec_filing', 'Northwind · Insider transaction (4) · 2026-11-20', { form: '4', formLabel: 'Insider transaction', filedDate: '2026-11-20' });
for (const event of [earnings, officer, old8k]) memory.upsertWorldMemoryRelation({ sourceObjectId: issuer.id, targetObjectId: event.id, relationType: 'participates_in', description: 'Registrant.' } as any);
for (const filing of [quarterly, insider]) memory.upsertWorldMemoryRelation({ sourceObjectId: filing.id, targetObjectId: issuer.id, relationType: 'produced_by', description: 'Filed.' } as any);
const timeline = readIssuerTimeline(db, readMarketIssuer(db, 'NWND'), { symbol: 'NWND', name: 'Northwind Semiconductor Common Stock', from: '2026-06-01', to: '2026-11-30' });
assert.deepEqual(timeline.filter((marker) => marker.kind !== 'news').map((marker) => [marker.date, marker.kind, marker.label]), [
  ['2026-11-17', 'earnings', 'Results of operations (earnings release)'],
  ['2026-11-19', 'report', 'Quarterly report (10-Q)'],
  ['2026-11-22', 'event', 'Director or officer change'],
]);
assert.equal(timeline.find((marker) => marker.kind === 'report')?.detail, 'Period ending 2026-10-26');
assert.equal(timeline.find((marker) => marker.kind === 'earnings')?.objectId, earnings.id, 'a marker opens its own record');
assert.deepEqual(timeline.find(marker => marker.objectId === named.objectId)?.memory, {
  objectId: named.objectId, canonicalArticleId: observed.article.id, canonicalRevisionId: observed.revision.id,
  sourceId: named.sourceId, sourceHash: named.sourceHash, recordRevision: named.recordRevision,
});
assert.throws(() => readIssuerTimeline(db, readMarketIssuer(db, 'NWND'), { symbol: 'NWND', from: 'last week', to: '2026-11-30' }), /Choose a date range/);
console.log('Issuer timeline: earnings and 8-K events by occurrence, reports by filing date, Memory news; insider forms and out-of-range records left out.');
console.log('Issuer news: recorded links first, labelled name and ticker matches, namesakes and bare words left out, provider copies de-duplicated.');
