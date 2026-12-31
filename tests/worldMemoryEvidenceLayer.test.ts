import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-wm-evidence-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world-memory');
const store = new IntelRuntimeStore(path.join(root, 'runtime.sqlite'));

const evidence = {
  id: 'evidence-1',
  quote: 'Acme halted the convoy after flooding damaged the bridge.',
  sourceField: 'body',
  supports: ['event-1', 'event-2', 'cause-1'],
  start: 0,
  end: 59,
  verified: true,
};

const knowledge = {
  schemaVersion: 'reader-knowledge/v1',
  source: { id: 'source-local', kind: 'article', title: 'Acme convoy disruption', publisher: 'Wire', contentHash: 'hash-1' },
  synopsis: 'A flood damaged a bridge and disrupted an Acme convoy.',
  classifiers: [{ dimension: 'language', value: 'en', confidence: 1 }],
  entities: [{
    id: 'entity-local-1', identityScope: 'source', name: 'Acme', type: 'organization', role: 'operator',
    aliases: ['Acme Corp'], identifiers: [{ scheme: 'domain', value: 'acme.example' }], classifiers: [], confidence: 0.92,
    evidenceIds: ['evidence-1'],
  }],
  events: [
    { id: 'event-1', identityScope: 'source', label: 'Flood damaged bridge', time: '2026-07-16', status: 'reported', description: 'Flood damage', participants: [], locationEntityIds: [], classifiers: [], confidence: 0.84, evidenceIds: ['evidence-1'] },
    { id: 'event-2', identityScope: 'source', label: 'Convoy halted', time: '2026-07-16', status: 'reported', description: 'Convoy disruption', participants: [{ entityId: 'entity-local-1', role: 'operator' }], locationEntityIds: [], classifiers: [], confidence: 0.83, evidenceIds: ['evidence-1'] },
  ],
  connections: [{ id: 'connection-1', sourceId: 'entity-local-1', targetId: 'event-2', predicate: 'participates_in', direction: 'directed', context: 'Acme operated the convoy.', confidence: 0.82, evidenceIds: ['evidence-1'] }],
  causalLinks: [{ id: 'cause-1', causeEventId: 'event-1', effectEventId: 'event-2', mechanism: 'Bridge damage blocked the route.', status: 'asserted', confidence: 0.78, evidenceIds: ['evidence-1'] }],
  evidence: [evidence],
  uncertainties: [],
  provenance: { extractionMethod: 'reader-model-structured', generatedAt: '2026-07-16T00:00:00.000Z', modelRoute: 'test-model' },
};

try {
  const first = store.ingestWorldMemoryPacket({
    id: 'wm-evidence-one',
    title: 'Reader · Acme convoy disruption',
    sourceApp: 'secure-reader',
    sourceKind: 'feed_item',
    sensitivity: 'restricted',
    text: JSON.stringify(knowledge),
    metadata: {
      knowledgeExtractionVersion: knowledge.schemaVersion,
      objects: [
        { id: 'entity-local-1', identityScope: 'source', type: 'organization', label: 'Acme', identifiers: [{ scheme: 'domain', value: 'acme.example' }], confidence: 0.92 },
        { id: 'event-1', identityScope: 'source', type: 'event', label: 'Flood damaged bridge', confidence: 0.84 },
        { id: 'event-2', identityScope: 'source', type: 'event', label: 'Convoy halted', confidence: 0.83 },
      ],
      links: [{ sourceId: 'event-1', targetId: 'event-2', sourceType: 'event', targetType: 'event', type: 'causes', evidenceSpans: [evidence.quote], evidenceIds: [evidence.id], mechanism: 'Bridge damage blocked the route.', epistemicStatus: 'asserted', confidence: 0.78 }],
    },
  });

  const intelligence = store.getWorldMemorySourceIntelligence(first.source.id);
  assert.ok(intelligence);
  assert.equal(intelligence!.extractionRuns.length, 1);
  assert.equal(intelligence!.observations.length, 1);
  assert.equal(intelligence!.mentions.length, 1);
  assert.equal(intelligence!.assertions.filter((row: any) => row.assertion_type === 'causal_claim').length, 1);
  assert.equal(intelligence!.evidence.length >= 1, true);
  assert.equal('quote' in intelligence!.evidence[0], false, 'plaintext evidence quotes must remain in encrypted source chunks');
  assert.match(String(intelligence!.evidence[0].quote_hash), /^[a-f0-9]{64}$/);

  const policy = first.source.metadata.policyEnvelope as any;
  assert.equal(policy.approvedBy, 'server_policy_v1');
  assert.equal(policy.exportPolicy, 'prohibited');
  assert.equal(policy.modelProcessing, 'local_only');

  store.ingestWorldMemoryPacket({
    id: 'wm-evidence-two',
    title: 'Second source about Acme',
    sourceApp: 'global-feed',
    sourceKind: 'feed_item',
    text: 'A second report identifies Acme.',
    metadata: {
      objects: [{ id: 'different-local-id', identityScope: 'source', type: 'organization', label: 'Acme Corporation', aliases: ['Acme'], identifiers: { domain: 'acme.example' }, confidence: 0.8 }],
    },
  });
  const catalog = store.listWorldMemoryObjects({ query: 'Acme', includeRelations: true, limit: 50, offset: 0 });
  const acmeObjects = catalog.objects.filter((object) => (object.metadata.identifiers as any)?.domain === 'acme.example');
  assert.equal(acmeObjects.length, 1, 'strong global identifiers should merge source-scoped mentions');
  assert.equal(acmeObjects[0].sourceCount, 2);

  for (const [index, sourceApp] of ['source-alpha', 'source-beta'].entries()) {
    const localId = `transit-mention-${index + 1}`;
    const packet = {
      schemaVersion: 'reader-knowledge/v1',
      source: { id: `transit-source-${index + 1}`, kind: 'article', title: `Transit report ${index + 1}` },
      entities: [{ id: localId, name: 'Example Transit Authority', type: 'organization', identifiers: {}, aliases: [], classifiers: [], confidence: 0.7, evidenceIds: [] }],
      events: [],
      connections: [],
      causalLinks: [],
      evidence: [],
    };
    store.ingestWorldMemoryPacket({
      id: `wm-transit-${index + 1}`,
      title: `Transit report ${index + 1}`,
      sourceApp,
      sourceKind: 'feed_item',
      text: JSON.stringify(packet),
      metadata: {
        knowledgeExtractionVersion: packet.schemaVersion,
        objects: [{ id: localId, identityScope: 'source', type: 'organization', label: 'Example Transit Authority', confidence: 0.7 }],
      },
    });
  }
  const identityCandidates = store.listWorldMemoryIdentityCandidates({ status: 'review', limit: 25 });
  const transitCandidate = identityCandidates.find((candidate) => candidate.leftLabel === 'Example Transit Authority' && candidate.rightLabel === 'Example Transit Authority');
  assert.ok(transitCandidate, 'ambiguous exact-name identity matches should be exposed for review');
  assert.equal(transitCandidate!.candidateScore, 0.62);
  assert.equal(transitCandidate!.calibratedProbability, false, 'blocking scores must not be presented as calibrated confidence');
  assert.notEqual(transitCandidate!.leftObjectId, transitCandidate!.rightObjectId, 'review candidates must map to distinct canonical objects');
  const reviewedCandidate = store.reviewWorldMemoryIdentityCandidate(transitCandidate!.id, 'rejected');
  assert.equal(reviewedCandidate.status, 'rejected');
  assert.equal(store.listWorldMemoryIdentityCandidates({ status: 'review', limit: 25 }).some((candidate) => candidate.id === transitCandidate!.id), false, 'review decisions must be durable');

  const graphCatalog = store.listWorldMemoryObjects({ includeRelations: true, limit: 100, offset: 0 });
  const relations = graphCatalog.relations.filter((relation) => relation.relationType === 'causes');
  assert.equal(relations.length, 1);
  assert.equal(relations[0].metadata.epistemicClass, 'causal_assertion');
  assert.equal(relations[0].metadata.epistemicStatus, 'asserted');

  console.log('worldMemoryEvidenceLayer.test.ts passed');
} finally {
  store.close();
}
