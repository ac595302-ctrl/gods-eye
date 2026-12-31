import assert from 'node:assert/strict';
import {
  buildReaderWorldMemoryPacket,
  normalizeKnowledgeExtractionPacket,
  readerKnowledgeSourceId,
} from '../src/features/article-reader/runtime/readerKnowledgePacket';
import { canonicalNewsArticleIdentity } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { stableHash } from '../src/utils/stableHash';
import { buildWorldMemoryGraph } from '../src/features/unified-memory/runtime/worldMemoryEngine';
import { articleTopicEvidenceForAssignment, classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

const context = {
  kind: 'article' as const,
  title: 'Acme acquires Northstar in France',
  content: 'On July 15, 2026, Acme Corp acquired Northstar Ltd in Paris, France. The acquisition will combine their logistics networks.',
  url: 'https://example.test/news/acme-northstar',
  publisher: 'Example News',
  modelRoute: 'test-route',
};

const raw = {
  synopsis: 'Acme Corp acquired Northstar Ltd in France and plans to combine their logistics networks.',
  classifiers: [{ dimension: 'sector', value: 'Logistics', confidence: 0.83 }],
  entities: [
    {
      localRef: 'e-acme', name: 'Acme Corp', type: 'organization', role: 'Acquirer', aliases: ['Acme'],
      identifiers: [{ scheme: 'ticker', value: 'ACME' }], classifiers: [], confidence: 0.96, evidenceRefs: ['q-acquisition'],
    },
    {
      localRef: 'e-northstar', name: 'Northstar Ltd', type: 'organization', role: 'Target', aliases: [],
      identifiers: [], classifiers: [], confidence: 0.93, evidenceRefs: ['q-acquisition'],
    },
    {
      localRef: 'e-france', name: 'France', type: 'location', role: 'Transaction jurisdiction', aliases: [],
      identifiers: [], classifiers: [], confidence: 0.9, evidenceRefs: ['q-acquisition'],
    },
  ],
  events: [
    {
      localRef: 'v-acquisition', label: 'Acme acquisition of Northstar', time: 'July 15, 2026', status: 'confirmed',
      description: 'Acme acquired Northstar.',
      participantRefs: [{ entityRef: 'e-acme', role: 'acquirer' }, { entityRef: 'e-northstar', role: 'target' }],
      locationRefs: ['e-france'], classifiers: [], confidence: 0.94, evidenceRefs: ['q-acquisition'],
    },
    {
      localRef: 'v-integration', label: 'Logistics network integration', time: 'future', status: 'planned',
      description: 'The companies plan to combine logistics networks.', participantRefs: [], locationRefs: [],
      classifiers: [], confidence: 0.72, evidenceRefs: ['q-integration'],
    },
  ],
  connections: [
    {
      localRef: 'r-acquires', sourceRef: 'e-acme', targetRef: 'e-northstar', predicate: 'acquired',
      direction: 'directed', context: 'Corporate acquisition', confidence: 0.94, evidenceRefs: ['q-acquisition'],
    },
    {
      localRef: 'r-invalid', sourceRef: 'missing', targetRef: 'e-acme', predicate: 'unknown',
      direction: 'directed', context: '', confidence: 1.4, evidenceRefs: [],
    },
  ],
  causalLinks: [
    {
      localRef: 'c-integration', causeEventRef: 'v-acquisition', effectEventRef: 'v-integration',
      mechanism: 'Ownership enables operational integration.', status: 'asserted', confidence: 0.7,
      evidenceRefs: ['q-integration'],
    },
  ],
  evidence: [
    {
      localRef: 'q-acquisition', quote: 'Acme Corp acquired Northstar Ltd in Paris, France', sourceField: 'body',
      supports: ['e-acme', 'e-northstar', 'v-acquisition', 'r-acquires'],
    },
    {
      localRef: 'q-integration', quote: 'The acquisition will combine their logistics networks', sourceField: 'body',
      supports: ['v-integration', 'c-integration'],
    },
    {
      localRef: 'q-hallucinated', quote: 'This quote does not exist in the source', sourceField: 'body', supports: [],
    },
  ],
  uncertainties: [{ claim: 'Integration timing is not stated.', reason: 'No completion date.', impact: 'medium', evidenceRefs: [] }],
};

const first = normalizeKnowledgeExtractionPacket(raw, context);
const second = normalizeKnowledgeExtractionPacket(raw, context);

assert.equal(first.schemaVersion, 'reader-knowledge/v1');
assert.equal(first.source.id, second.source.id);
assert.deepEqual(first.entities.map((entity) => entity.id), second.entities.map((entity) => entity.id));
assert.deepEqual(first.events.map((event) => event.id), second.events.map((event) => event.id));
assert.equal(first.entities[0].identityScope, 'source');
assert.deepEqual(first.entities[0].identifiers, { ticker: 'ACME' });
assert.equal(first.evidence.filter((item) => item.verified).length, 2);
assert.ok(first.evidence[0].start != null && first.evidence[0].end! > first.evidence[0].start!);
assert.equal(first.connections.length, 1, 'unresolvable relationship endpoints must be dropped');
assert.equal(first.causalLinks.length, 1);
assert.equal(first.events[0].participants.length, 2);
assert.equal(first.events[0].locationEntityIds.length, 1);
assert.ok(first.connections[0].evidenceIds.length > 0, 'verified evidence references must survive remapping');

const differentSource = normalizeKnowledgeExtractionPacket(raw, { ...context, url: 'https://other.test/reprint' });
assert.notEqual(first.entities[0].id, differentSource.entities[0].id, 'weak reader mentions must remain source-scoped');

const legacyProjection = buildReaderWorldMemoryPacket({
  packet: first,
  worldMemoryId: 'wm_reader_legacy_id',
  tags: ['fixture-tag'],
  assessment: { strategicImpact: ['Supply-chain consolidation'] },
});
assert.ok(legacyProjection.tags?.includes('reader'));
assert.ok(legacyProjection.tags?.includes(first.source.kind));
assert.ok(legacyProjection.tags?.includes(first.source.publisher));
assert.ok(legacyProjection.tags?.includes('fixture-tag'));

const projection = buildReaderWorldMemoryPacket({
  packet: first,
  worldMemoryId: 'wm_reader_canonical_id',
  articleTopicSource: {
    title: 'Acme business acquisition in Europe',
    snippet: 'The business acquisition happened in Europe.',
    articleTopics: classifyArticleTopics({
      title: 'Acme business acquisition in Europe',
      snippet: 'The business acquisition happened in Europe.',
      candidates: [{ raw: 'Climate', sourceField: 'rss-category', provider: 'nyt', facetHint: 'subject', order: 0 }],
    }),
  },
  assessment: { strategicImpact: ['Supply-chain consolidation'] },
});
assert.equal(projection.id, 'wm_reader_canonical_id');
assert.equal(projection.sourceApp, 'secure-reader');
assert.equal(projection.sourceKind, 'feed_item');
assert.deepEqual(projection.entities, ['Acme Corp', 'Northstar Ltd', 'France']);
assert.match(projection.text || '', /reader-knowledge\/v1/);
// The narrower subject stands for its parent: a search for business finds mergers too (topicDiscovery.ts).
assert.ok(projection.tags?.includes('mergers'),JSON.stringify(projection.tags));
assert.ok(projection.tags?.includes('europe'));
const articleTopics = projection.metadata?.articleTopics as ReturnType<typeof classifyArticleTopics>;
assert.deepEqual(new Set(articleTopics.assignments.map((assignment) => assignment.slug)), new Set(['business', 'mergers', 'europe', 'climate']));
const businessAssignment = articleTopics.assignments.find((assignment) => assignment.slug === 'business')!;
const climateAssignment = articleTopics.assignments.find((assignment) => assignment.slug === 'climate')!;
assert.equal(articleTopicEvidenceForAssignment(articleTopics, businessAssignment)[0]?.field, 'title');
assert.equal(articleTopicEvidenceForAssignment(articleTopics, climateAssignment)[0]?.field, 'rss-category');
assert.doesNotMatch(projection.text || '', /On July 15, 2026/, 'projection must not duplicate the raw source body');
assert.doesNotMatch(projection.text || '', /This quote does not exist/, 'unverified model quotes must not enter canonical memory');
const projectionObjects = projection.metadata?.objects as Array<Record<string, unknown>>;
const projectionLinks = projection.metadata?.links as Array<Record<string, unknown>>;
assert.ok(projectionObjects.some((object) => object.id === first.entities[0].id && object.identityScope === 'source'));
assert.ok(projectionObjects.some((object) => object.type === 'mention_evidence' && object.verified === true));
assert.ok(projectionObjects.some((object) => object.type === 'relationship_claim'));
assert.ok(projectionObjects.some((object) => object.type === 'causal_claim'));
assert.ok(projectionObjects.some((object) => object.type === 'hypothesis'));
assert.ok(projectionLinks.some((link) => link.type === 'participates_in' && link.targetId === first.events[0].id));
assert.ok(projectionLinks.some((link) => link.type === 'located_at'));
assert.ok(projectionLinks.some((link) => link.type === 'causes' && link.mechanism === 'Ownership enables operational integration.'));
assert.ok(projectionLinks.some((link) => link.type === 'supports' && Array.isArray(link.evidenceSpans)));
const repeatProjection = buildReaderWorldMemoryPacket({ packet: first, worldMemoryId: 'wm_reader_legacy_id' });
assert.deepEqual(
  projectionObjects.map((object) => object.id),
  (repeatProjection.metadata?.objects as Array<Record<string, unknown>>).map((object) => object.id),
  'structured object IDs must be deterministic',
);
assert.deepEqual(
  projectionLinks.map((link) => `${link.sourceId}|${link.type}|${link.targetId}`),
  (repeatProjection.metadata?.links as Array<Record<string, unknown>>).map((link) => `${link.sourceId}|${link.type}|${link.targetId}`),
  'typed link endpoints must be deterministic',
);

const materializedGraph = buildWorldMemoryGraph({
  sourceId: projection.id || 'reader-test-source',
  title: projection.title,
  sourceApp: projection.sourceApp,
  sourceKind: projection.sourceKind,
  scopeKey: projection.scopeKey,
  text: projection.text || '',
  tags: projection.tags || [],
  labels: projection.labels,
  entities: projection.entities || [],
  chunkIds: [],
  metadata: projection.metadata,
});
const acmeNode = materializedGraph.nodes.find((node) => node.label === 'Acme Corp');
assert.ok(acmeNode, 'structured reader entities must materialize as graph nodes');
assert.deepEqual(acmeNode.metadata?.identifiers, { ticker: 'ACME' }, 'strong identifiers must survive graph materialization');
assert.equal(acmeNode.metadata?.identityScope, 'source');
assert.ok(materializedGraph.nodes.some((node) => node.label === 'Acme acquisition of Northstar' && node.kind === 'event'));
assert.ok(materializedGraph.nodes.some((node) => node.kind === 'evidence' && node.metadata?.verified === true));
assert.ok(materializedGraph.edges.some((edge) => edge.relation === 'causes' && edge.metadata?.mechanism === 'Ownership enables operational integration.'));
assert.ok(materializedGraph.edges.some((edge) => edge.relation === 'supports' && Array.isArray(edge.metadata?.evidenceSpans)));

const gmailProjection = buildReaderWorldMemoryPacket({
  packet: normalizeKnowledgeExtractionPacket(raw, { ...context, kind: 'gmail', url: 'https://mail.google.com/#inbox/123' }),
});
assert.equal(gmailProjection.sensitivity, 'sensitive');
assert.equal(gmailProjection.sourceApp, 'gmail-secure-reader');

// F-034: one article is one knowledge source across producers. The feed's provisional pass, background and batch
// extraction and a Reader opened through a tracked link key it by the canonical news URL form, so their mention and
// evidence IDs join instead of forming a second neighborhood. A URL already in canonical form keeps its earlier key.
const canonical = 'https://example.test/markets/acme-northstar';
const forms = [
  { ...context, kind: 'feed' as const, url: canonical },
  { ...context, url: 'https://www.Example.test/markets/acme-northstar/?utm_source=feed&utm_medium=rss#top' },
  { ...context, url: 'https://example.test/markets/acme-northstar?utm_campaign=x' },
];
const ids = forms.map((form) => normalizeKnowledgeExtractionPacket(raw, form));
assert.equal(new Set(ids.map((packet) => packet.source.id)).size, 1, 'every producer of the same article gets one knowledge source');
assert.deepEqual(ids[1].entities.map((entity) => entity.id), ids[0].entities.map((entity) => entity.id), 'mentions join across URL forms');
assert.equal(readerKnowledgeSourceId({ kind: 'article', url: canonical, title: 'x' }), `knowledge-source:${stableHash(canonical)}`, 'a canonical URL keeps its earlier key');
assert.equal(canonicalNewsArticleIdentity({ url: forms[1].url, title: context.title }).normalizedUrl, canonical, 'the knowledge source uses the article record\'s own URL identity');
assert.notEqual(readerKnowledgeSourceId({ kind: 'article', url: 'https://example.test/markets/other', title: 'x' }), ids[0].source.id, 'different articles stay apart');
assert.equal(readerKnowledgeSourceId({ kind: 'gmail', url: 'https://mail.google.com/#inbox/123', title: 'x' }), `knowledge-source:${stableHash('https://mail.google.com/#inbox/123')}`, 'mail keeps its own scope');

console.log('readerKnowledgePacket.test.ts passed');
