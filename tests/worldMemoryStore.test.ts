import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { deriveReadableWorldMemoryTitle, extractWorldMemoryEntities, isWorldMemoryOpaqueLabel, sanitizeWorldMemoryLabel } from '../src/features/unified-memory/runtime/worldMemoryEngine';
import { normalizeOsintMappingProject, osintMappingProjectToWorldMemoryPackets } from '../src/features/neural-map/runtime/analysis/osintMappingLayer';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-world-memory-'));
const dbPath = path.join(tmp, 'runtime.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(tmp, 'ssd-world-memory');

const store = new IntelRuntimeStore(dbPath);

try {
  const status = store.getWorldMemoryStatus();
  assert.equal(status.enabled, true);
  assert.equal(status.encryptionState, 'encrypted');
  assert.equal(status.vector.embeddingDimensions, 384);

  const packet = store.ingestWorldMemoryPacket({
    title: 'Authorized cyber verification playbook',
    sourceApp: 'test-suite',
    sourceKind: 'manual_packet',
    scopeKey: 'cyber',
    sensitivity: 'internal',
    datasetId: 'dataset_authorized_cyber',
    tags: ['MITRE ATT&CK', 'verification-oracle'],
    labels: ['authorized testing', 'cyber verification'],
    text: [
      'Authorized pentest findings remain candidate findings until an oracle safely replays the evidence.',
      'Map MITRE ATT&CK techniques to CVE evidence, CIS controls, and reproducible proof capsules.',
      'Failed exploit checks should be retained as strategy memory so future agents avoid dead-end methods.',
    ].join('\n'),
  });

  assert.equal(packet.source.chunkCount, 1);
  assert.equal(packet.source.datasetId, 'dataset_authorized_cyber');
  assert.ok(packet.source.labels.includes('authorized testing'));
  // F-002: the legacy 384-d lane is retired; new chunks are never sqlite-vec
  // indexed here (the versioned embedding index owns meaning search).
  assert.equal(packet.vectorIndexed, false);
  assert.ok(packet.chunks.every((chunk) => chunk.embeddingMethod === 'none' && chunk.vectorRowid == null));
  assert.ok(packet.nodes.some((node) => node.label === 'MITRE ATT&CK'));
  assert.ok(packet.edges.some((edge) => edge.relation === 'uses_framework'));

  const opaqueNewsId = 'CBMi7gFBVV95cUxQNnFoUUdiLXdZZXZQaW9ZVXBRWjBGaV9IbG12U0VmX3UyVG91VGtwLXB5Rl9QR3Nza3FEaG81Yl9uaE5XUXNmcVJyRXdOdw';
  assert.equal(isWorldMemoryOpaqueLabel(opaqueNewsId), true);
  assert.equal(sanitizeWorldMemoryLabel('source": "flash-wire",'), '');
  assert.equal(sanitizeWorldMemoryLabel('datasetId: null'), '');
  assert.equal(sanitizeWorldMemoryLabel('false'), '');
  // Wrapping noise is removed; a balanced bracket is part of the name.
  for(const [raw,expected] of [['Alphabet Inc. (Class A)','Alphabet Inc. (Class A)'],['Apple (AAPL)','Apple (AAPL)'],['[Reuters] Port closes','[Reuters] Port closes'],['(Apple)','Apple'],['"Apple"','Apple'],['Apple)','Apple'],['((Apple))','Apple']]){
    assert.equal(sanitizeWorldMemoryLabel(raw),expected,raw);
  }
  const quotation='Trump: "Paris is going to be a Muslim city very soon"';
  assert.equal(sanitizeWorldMemoryLabel(quotation),'','ordinary entity validation still rejects serialized-looking values');
  assert.equal(sanitizeWorldMemoryLabel(quotation,220,{allowAttributedQuote:true}),quotation);
  for(const fragment of ['source: "three arbitrary words"','"Speaker": "three arbitrary words"','id: 123','Speaker: null']){
    assert.equal(sanitizeWorldMemoryLabel(fragment,220,{allowAttributedQuote:true}),'','evidence quote support does not admit machine fields');
  }
  assert.equal(
    sanitizeWorldMemoryLabel('Haiti: Child malnutrition crisis worsens amid escalating violence'),
    'Haiti: Child malnutrition crisis worsens amid escalating violence',
  );
  assert.equal(
    sanitizeWorldMemoryLabel('GROUNDUP: Raw sewage is flowing in nearly every metro'),
    'GROUNDUP: Raw sewage is flowing in nearly every metro',
  );
  assert.equal(
    extractWorldMemoryEntities(`Google redirect token ${opaqueNewsId} mentions Northwind and Kamivaza.`, [opaqueNewsId])
      .includes(opaqueNewsId),
    false,
  );

  const noisyPacket = store.ingestWorldMemoryPacket({
    title: 'Noisy redirect identifier regression',
    sourceApp: 'test-suite',
    sourceKind: 'feed_item',
    scopeKey: 'regression',
    sensitivity: 'internal',
    entities: [opaqueNewsId, 'Kamivaza'],
    text: `The feed included an opaque Google News redirect identifier ${opaqueNewsId}, but the real entities are Northwind and Kamivaza.`,
  });
  assert.equal(noisyPacket.nodes.some((node) => node.label === opaqueNewsId), false);
  assert.ok(noisyPacket.nodes.some((node) => node.label === 'Kamivaza'));
  const noisyGraph = store.getWorldMemoryGraph({ sourceIds: [noisyPacket.source.id], limit: 100 });
  assert.equal(noisyGraph.nodes.some((node) => node.label === opaqueNewsId), false);
  assert.equal(noisyGraph.nodes.some((node) => node.kind === 'source' || node.kind === 'chunk'), false);
  assert.equal(noisyGraph.totalEligible, noisyGraph.diagnostics.totalEligibleNodes);
  assert.equal(noisyGraph.diagnostics.includeInfrastructure, false);

  const flashwirePacket = store.ingestWorldMemoryPacket({
    title: 'Blackboard · flash-wire · event',
    sourceApp: 'flash-wire',
    sourceKind: 'feed_item',
    scopeKey: 'global-feed',
    sensitivity: 'internal',
    datasetId: 'flashwire-events',
    text: JSON.stringify({
      title: 'Iran says talks in Qatar have concluded',
      summary: 'Negotiators said indirect talks in Qatar concluded after a short diplomatic window.',
    }),
    entities: ['Iran', 'Qatar'],
    metadata: {
      title: 'Iran says talks in Qatar have concluded',
      canonicalEventKey: 'iran-qatar-talks-concluded',
      objects: [
        { id: 'event:iran-qatar-talks', label: 'Iran says talks in Qatar have concluded', type: 'event', summary: 'Diplomatic event from Flashwire.' },
        { id: 'actor:iran', label: 'Iran', type: 'organization' },
        { id: 'place:qatar', label: 'Qatar', type: 'location' },
      ],
      links: [
        { source: 'Iran', target: 'Qatar', type: 'located_at', label: 'talks in', evidence: 'The reported talks were held in Qatar.', confidence: 0.88 },
      ],
    },
  });
  assert.equal(flashwirePacket.source.title, 'Iran says talks in Qatar have concluded');
  assert.ok(flashwirePacket.nodes.some((node) => node.kind === 'event' && node.label === 'Iran says talks in Qatar have concluded'));
  assert.ok(flashwirePacket.edges.some((edge) => edge.relation === 'located_at' && String(edge.metadata?.reason || '').includes('Qatar')));
  const flashwireGraph = store.getWorldMemoryGraph({ query: 'iran qatar talks', limit: 100 });
  assert.ok(flashwireGraph.nodes.some((node) => node.label === 'Iran says talks in Qatar have concluded'));
  assert.ok(flashwireGraph.edges.some((edge) => edge.relation === 'located_at'));

  const investigationPacket = store.ingestWorldMemoryPacket({
    title: 'V4 source-grounded investigation',
    sourceApp: 'intel-search',
    sourceKind: 'intel_run',
    scopeKey: 'investigation',
    text: 'The investigation linked a supported claim to evidence and retained a competing hypothesis.',
    metadata: {
      objects: [
        { id: 'run:1', label: 'V4 source-grounded investigation', type: 'investigation_run' },
        { id: 'claim:1', label: 'The supplier disruption affected production', type: 'claim', confidence: 0.84 },
        { id: 'evidence:1', label: 'Supplier filing dated July 12', type: 'evidence', confidence: 0.92 },
        { id: 'hypothesis:1', label: 'The disruption may continue into August', type: 'hypothesis', confidence: 0.48 },
        { id: 'agent:1', label: 'Vanguard', type: 'agent' },
      ],
      links: [
        { source: 'claim:1', target: 'evidence:1', type: 'supported_by', evidence: 'The filing describes the production interruption.' },
        { source: 'claim:1', target: 'run:1', type: 'part_of_run' },
        { source: 'claim:1', target: 'agent:1', type: 'produced_by' },
      ],
    },
  });
  assert.ok(investigationPacket.nodes.some((node) => node.kind === 'claim'));
  assert.ok(investigationPacket.nodes.some((node) => node.kind === 'evidence'));
  assert.ok(investigationPacket.nodes.some((node) => node.kind === 'investigation_run'));
  assert.ok(investigationPacket.edges.some((edge) => edge.relation === 'supported_by'));
  const investigationGraph = store.getWorldMemoryGraph({ sourceIds: [investigationPacket.source.id], limit: 2 });
  assert.equal(investigationGraph.nodes.length, 2);
  assert.equal(investigationGraph.hasMore, true);
  assert.equal(investigationGraph.truncated, true);
  assert.equal(investigationGraph.nextOffset, 2);
  assert.ok(investigationGraph.totalEligible >= 5);
  const investigationGraphNext = store.getWorldMemoryGraph({ sourceIds: [investigationPacket.source.id], limit: 2, offset: investigationGraph.nextOffset });
  assert.equal(investigationGraphNext.offset, 2);
  assert.equal(investigationGraphNext.nodes.some((node) => investigationGraph.nodes.some((first) => first.id === node.id)), false);
  const investigationGraphWithInfrastructure = store.getWorldMemoryGraph({ sourceIds: [investigationPacket.source.id], limit: 100, includeInfrastructure: true });
  assert.ok(investigationGraphWithInfrastructure.nodes.some((node) => node.kind === 'source'));

  const osintProject = normalizeOsintMappingProject({
    title: 'Seminole research route',
    pins: [
      { id: 'home', label: 'House', lat: 35.2383, lng: -96.6706, category: 'residence', linkedTo: ['Jain family'] },
      { id: 'school', label: 'School', lat: 35.2423, lng: -96.6819, category: 'school', linkedTo: ['Jain family'] },
    ],
    identifiers: [
      { id: 'jain-family', label: 'Jain family', type: 'person', summary: 'Subject family node.' },
    ],
    links: [
      { source: 'House', target: 'School', label: 'route candidate', type: 'nearby', evidence: 'Both pins are part of the same mapped research layer.', confidence: 0.72 },
    ],
  });
  const [osintPacket] = osintMappingProjectToWorldMemoryPackets(osintProject);
  const osintImport = store.ingestWorldMemoryPacket(osintPacket);
  assert.equal(osintImport.source.datasetId?.startsWith('osint-map-'), true);
  assert.ok(osintImport.nodes.some((node) => node.kind === 'location' && node.label === 'House'));
  assert.ok(osintImport.edges.some((edge) => edge.relation === 'nearby' && String(edge.metadata?.reason || '').includes('same mapped research layer')));

  assert.equal(
    deriveReadableWorldMemoryTitle({
      title: 'Blackboard · flash-wire · event',
      sourceApp: 'flash-wire',
      sourceKind: 'feed_item',
      metadata: { headline: 'Vance and Rubio take different approaches as Iran tests their 2028 prospects' },
    }, ''),
    'Vance and Rubio take different approaches as Iran tests their 2028 prospects',
  );

  const db = new Database(dbPath);
  try {
    const row = db.prepare('SELECT content_text, content_ciphertext FROM intel_world_memory_chunks WHERE source_id = ?').get(packet.source.id) as any;
    assert.equal(row.content_text, null);
    assert.ok(String(row.content_ciphertext || '').length > 20);
  } finally {
    db.close();
  }

  // F-002: the 384-d recall lane is retired. Canonical reads by source scope
  // return the decrypted original; the legacy graph's query seed finds the
  // source from its retained passages without token-hash vectors.
  const linkedTo = (provenance: Record<string, string>) => store.listWorldMemoryObjects({ provenance: provenance as any, limit: 50, includeTotal: false, policyProfile: 'investigative' }).objects;
  const decryptedText = (sourceId: string) => {
    const object = linkedTo({ sourceId })[0];
    return object ? JSON.stringify(store.readMemoryRecord({ id: object.id, sourceId }) || {}) : '';
  };
  assert.ok(linkedTo({ sourceId: packet.source.id }).length > 0);
  assert.match(decryptedText(packet.source.id), /candidate findings/);
  const seeded = store.getWorldMemoryGraph({ query: 'oracle replay', includeInfrastructure: true, limit: 200 });
  assert.ok(seeded.nodes.some((node) => node.sourceId === packet.source.id), 'the query seed reaches the source through retained passages');

  const exported = store.exportWorldMemoryBundle({ includeText: true });
  assert.ok(exported.sources.some((source) => source.id === packet.source.id));
  assert.ok(exported.chunks.some((chunk) => chunk.text?.includes('Failed exploit checks')));

  const listed = store.listWorldMemorySources({ datasetId: 'dataset_authorized_cyber' });
  assert.equal(listed.sources.length, 1);
  assert.equal(listed.sources[0].id, packet.source.id);

  const updated = store.updateWorldMemorySource(packet.source.id, { labels: ['verified playbook'], tags: ['MITRE ATT&CK', 'oracle'] });
  assert.deepEqual(updated.labels, ['verified playbook']);

  assert.equal(store.deleteWorldMemorySource(packet.source.id, { reason: 'test_soft_delete' }), true);
  assert.equal(linkedTo({ sourceId: packet.source.id }).length, 0, 'a withdrawn source leaves canonical reads');
  const trash = store.listWorldMemorySources({ includeDeleted: true });
  assert.ok(trash.sources.some((source) => source.id === packet.source.id && source.deletedAt));

  const restored = store.restoreWorldMemorySource(packet.source.id);
  assert.equal(restored?.id, packet.source.id);
  assert.ok(linkedTo({ sourceId: packet.source.id }).length > 0, 'a restored source returns to canonical reads');

  const prepared = store.prepareWorldMemoryStorage();
  assert.ok(fs.existsSync(prepared.manifestPath));
  assert.ok(fs.existsSync(prepared.readmePath));
  const inboxFile = path.join(prepared.inboxDir, 'alco_world_model_seed.md');
  fs.writeFileSync(inboxFile, [
    '# ALCO V4 World Model Seed',
    'Use evidence-first investigation memory for Intel Search, Neural Map, $ALCO, and app-wide recall.',
    'Retain failed search methods as strategy memory so future agents avoid repeated dead ends.',
  ].join('\n'));
  const inboxImport = store.importWorldMemoryInbox({ maxFiles: 10 });
  assert.equal(inboxImport.importedSources, 1);
  assert.equal(inboxImport.skipped.length, 0);
  assert.equal(fs.existsSync(inboxFile), false);
  const ssdSource = store.listWorldMemorySources({ sourceApp: 'world-memory-ssd' }).sources[0];
  assert.ok(ssdSource && linkedTo({ app: 'world-memory-ssd' }).length > 0, 'inbox imports are canonical records scoped to their app');
  assert.match(decryptedText(ssdSource.id), /failed search methods/);

  const imported = store.importWorldMemoryBundle(store.exportWorldMemoryBundle({ includeText: true }), { defaultDatasetId: 'imported' });
  assert.ok(imported.sources >= 1);
} finally {
  store.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('World memory store tests passed.');
