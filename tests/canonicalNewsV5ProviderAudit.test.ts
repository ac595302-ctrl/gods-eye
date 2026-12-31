import assert from 'node:assert/strict';
import {
  auditCanonicalNewsV5Candidate,
  buildCanonicalNewsV5ProviderAudit,
  summarizeCanonicalNewsV5ProviderAudit,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5ProviderAudit';

const audit = buildCanonicalNewsV5ProviderAudit([
  { id: 'nyt-world', name: 'The New York Times', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml' },
  { id: 'guardian-world', name: 'The Guardian', url: 'https://www.theguardian.com/world/rss' },
  { id: 'google-world', name: 'Google News World', url: 'https://news.google.com/rss/search?q=world', tags: ['google-news-fallback'] },
  { id: 'guardian-tech', name: 'The Guardian', url: 'https://www.theguardian.com/technology/rss' },
  { id: 'unreviewed-local', name: 'Local Dispatch' },
]);
assert.equal(audit.registeredSourceCount, 5);
assert.equal(audit.reviewedProviderSourceCount, 2);
assert.deepEqual(audit.unmappedSourceIds, ['google-world', 'guardian-tech', 'unreviewed-local']);
assert.deepEqual(audit.googleAggregatorSourceIds, ['google-world']);
assert.equal(audit.providerFamilyCount, 4);
assert.equal(audit.unmappedProviderFamilyCount, 3);
assert.deepEqual(audit.providerFamilies.find((family) => family.key === 'feed-host:theguardian.com')?.sourceIds, ['guardian-tech', 'guardian-world']);
assert.equal(audit.sources.find((source) => source.id === 'google-world')?.providerFamilyBasis, 'google-aggregator');
assert.equal(audit.sourceRatingContract.unknownPolicy, 'preserve-unknown-and-do-not-invent-values');
assert.equal(audit.revisionContract.candidateTransportFieldsIncluded, true);
assert.equal(audit.candidateContract.find((item) => item.field === 'jsonld-content-location')?.defaultRelation, 'located-at');
assert.equal(audit.producerLedger.length, 1, 'the audit must enumerate reachable candidate producers, not infer them from configured IDs');
assert.equal(audit.producerLedger[0]?.runtimePath, 'src/features/global-feed/server/ingestion/unifiedNewsService.ts#normalizeRssItem');
assert.equal(audit.producerLedger[0]?.bounds.candidates, 24);
assert.equal(audit.unavailableProducerBoundaries[0]?.kind, 'json-ld');

const summary = summarizeCanonicalNewsV5ProviderAudit(audit, 2);
assert.equal(summary.auditMode, 'static-provider-boundary-summary');
assert.equal(summary.registeredSourceCount, audit.registeredSourceCount);
assert.equal(summary.prioritizedUnmappedFamilies.length, 2);
assert.equal(summary.prioritizedUnmappedFamilies[0]?.key, 'feed-host:theguardian.com');
assert.deepEqual(summary.prioritizedUnmappedFamilies[0]?.sampleSourceIds, ['guardian-tech', 'guardian-world']);
assert.equal(summary.omittedUnmappedFamilyCount, 1);
assert.throws(() => summarizeCanonicalNewsV5ProviderAudit(audit, 0), /integer from 1 through 100/);
assert.throws(() => summarizeCanonicalNewsV5ProviderAudit(audit, 101), /integer from 1 through 100/);

const trusted = auditCanonicalNewsV5Candidate({
  raw: 'Iran',
  provider: 'nyt-world',
  sourceField: 'rss-category',
  vocabularyCode: 'glocations',
});
assert.equal(trusted.trusted, true);
assert.equal(trusted.mappingId, 'nyt-article-search');

const rejected = auditCanonicalNewsV5Candidate({
  raw: 'Iran',
  provider: 'unreviewed-local',
  sourceField: 'rss-category',
  vocabularyCode: 'glocations',
});
assert.equal(rejected.trusted, false);
assert.equal(rejected.mappingId, null);

const dateline = auditCanonicalNewsV5Candidate({ raw: 'Yemen', provider: 'unreviewed-local', sourceField: 'dateline' });
assert.equal(dateline.trusted, true, 'dateline trust is deterministic field semantics, not provider trust');
assert.equal(dateline.defaultRelation, 'originated-from');

console.log('Canonical News V5 provider audit tests passed.');
