import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { extractWorldMemoryEntities, inferWorldMemoryEntityType, sanitizeWorldMemoryLabel, scoreWorldMemoryCoOccurrence, scoreWorldMemoryMention } from '../src/features/unified-memory/runtime/worldMemoryEngine';

assert.equal(sanitizeWorldMemoryLabel('Add OPENSECRETS_API_KEY'), '', 'configuration prompts must never become canonical entities');
assert.equal(sanitizeWorldMemoryLabel('Name/ticker'), '', 'form placeholders must never become canonical entities');
const closeEvidence = scoreWorldMemoryCoOccurrence('Acme met Northstar. Acme later confirmed Northstar.', 'Acme', 'Northstar');
const distantEvidence = scoreWorldMemoryCoOccurrence(`Acme ${'context '.repeat(180)} Northstar`, 'Acme', 'Northstar');
assert.ok(closeEvidence && distantEvidence && closeEvidence.confidence > distantEvidence.confidence, 'co-occurrence confidence must vary with textual evidence proximity');
assert.equal(scoreWorldMemoryCoOccurrence('Acme appears alone.', 'Acme', 'Northstar'), null, 'a missing endpoint must not produce a co-occurrence edge');
assert.ok(scoreWorldMemoryMention('Acme appears once.', 'Briefing', 'Acme').confidence < scoreWorldMemoryMention('Acme Acme Acme', 'Acme update', 'Acme').confidence, 'mention confidence must respond to occurrence and title evidence');
const boundaryEntities = extractWorldMemoryEntities('Police arrived in Muzaffarabad. Last reports named the Public Works Department. Referring officials denied the claim.');
assert.ok(boundaryEntities.includes('Police'));
assert.ok(boundaryEntities.includes('Muzaffarabad'));
assert.ok(boundaryEntities.includes('Public Works Department'));
assert.equal(boundaryEntities.includes('Muzaffarabad. Last'), false, 'entity extraction must not bridge sentence boundaries');
assert.equal(boundaryEntities.includes('Department. Referring'), false, 'sentence-leading prose must not become part of an entity label');
assert.equal(inferWorldMemoryEntityType('France'), 'location');
assert.equal(inferWorldMemoryEntityType('Regional Shipping Council'), 'organization');
const noisyEntities = extractWorldMemoryEntities('Latest Continue Wednesday example.com');
assert.equal(noisyEntities.some((label) => ['Latest', 'Continue', 'Wednesday', 'example.com'].includes(label)), false, 'generic UI words and publisher domains must not become analytical entities');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-canonical-memory-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(temporaryDirectory, 'world-memory');
const store = new IntelRuntimeStore(path.join(temporaryDirectory, 'runtime.sqlite'));

try {
  const feed = store.ingestWorldMemoryPacket({
    id: 'source-feed-1',
    title: 'Port closure disrupts regional supply routes',
    sourceApp: 'global-feed',
    sourceKind: 'feed_item',
    text: 'A port closure disrupted regional supply routes near Miami.',
    entities: ['Regional Shipping Council'],
    metadata: {
      url: 'https://example.test/port-closure',
      coverageClusterId: 'coverage-port-closure',
      objects: [
        { id: 'event-port-closure', label: 'Port closure disrupts regional supply routes', type: 'event', summary: 'A reported logistics disruption.' },
        { id: 'location-miami', label: 'Miami', type: 'location' },
        { id: 'source-example', label: 'Example Wire', type: 'source_reference' },
      ],
      links: [{ source: 'event-port-closure', target: 'location-miami', type: 'located_at', label: 'occurred near', confidence: 0.91 }],
    },
  });
  const catalog = store.listWorldMemoryObjects({ includeRelations: true, limit: 100 });
  const event = catalog.objects.find((object) => object.displayLabel === 'Port closure disrupts regional supply routes');
  const location = catalog.objects.find((object) => object.displayLabel === 'Miami');
  const mentionedOrganization = catalog.objects.find((object) => object.displayLabel === 'Regional Shipping Council');
  assert.equal(event?.kind, 'event', 'feed events must remain canonical event objects');
  assert.equal(location?.kind, 'location');
  assert.equal(catalog.objects.some((object) => object.displayLabel === 'Example Wire' && object.kind === 'source'), false, 'sources remain evidence/provenance, not graph objects');
  assert.ok(catalog.relations.some((relation) => relation.sourceObjectId === event?.id && relation.targetObjectId === location?.id && relation.relationType === 'located_at'));
  assert.ok(catalog.relations.some((relation) => relation.sourceObjectId === event?.id && relation.targetObjectId === mentionedOrganization?.id && relation.relationType === 'mentions'), 'structured events must remain the hub for mentioned entities');
  const graph = store.getWorldMemoryGraph({ sourceIds: [feed.source.id], limit: 100 });
  assert.equal(graph.nodes.find((node) => node.id === event?.id)?.kind, 'event');
  assert.equal(graph.nodes.some((node) => node.kind === 'source' || node.kind === 'chunk'), false);

  const corroboratedPacket = (id: string, includeLocationLink = true) => ({
    id,
    title: 'Joint responders secure the coastal terminal',
    sourceApp: 'global-feed',
    sourceKind: 'feed_item' as const,
    text: 'Joint responders secured the coastal terminal near Lisbon.',
    metadata: {
      objects: [
        { id: 'shared-event-terminal', label: 'Joint responders secure the coastal terminal', type: 'event' },
        { id: 'shared-location-lisbon', label: 'Lisbon', type: 'location' },
      ],
      links: includeLocationLink ? [{ source: 'shared-event-terminal', target: 'shared-location-lisbon', type: 'located_at', confidence: 0.78 }] : [],
    },
  });
  store.ingestWorldMemoryPacket(corroboratedPacket('source-corroboration-a'));
  store.ingestWorldMemoryPacket(corroboratedPacket('source-corroboration-b'));
  const corroboratedBefore = store.listWorldMemoryRelations({ query: 'located at', limit: 100 }).relations
    .find((relation) => relation.metadata.independentSourceCount === 2);
  assert.ok(corroboratedBefore, 'a canonical relationship must retain both independent source contributions');
  const countsBeforeReplay = {
    objects: store.listWorldMemoryObjects({ limit: 1 }).total,
    relations: store.listWorldMemoryRelations({ limit: 1 }).total,
  };
  store.ingestWorldMemoryPacket(corroboratedPacket('source-corroboration-a'));
  assert.deepEqual({
    objects: store.listWorldMemoryObjects({ limit: 1 }).total,
    relations: store.listWorldMemoryRelations({ limit: 1 }).total,
  }, countsBeforeReplay, 're-ingesting unchanged evidence must be idempotent');
  store.ingestWorldMemoryPacket(corroboratedPacket('source-corroboration-a', false));
  const corroboratedAfter = store.getWorldMemoryRelation(corroboratedBefore!.id);
  assert.ok(corroboratedAfter, 'refreshing one source must not delete a relationship still supported by another source');
  assert.equal(corroboratedAfter?.metadata.independentSourceCount, 1);

  store.ingestWorldMemoryPacket({
    id: 'source-feed-url-identity',
    title: 'Harbor authority resumes vessel inspections',
    sourceApp: 'global-feed',
    sourceKind: 'feed_item',
    text: 'The harbor authority resumed vessel inspections.',
    metadata: {
      url: 'https://example.test/harbor-inspections',
      objects: [{ id: 'feed-specific-event-id', label: 'Harbor authority resumes vessel inspections', type: 'event' }],
    },
  });
  store.migrateLegacyEntityStore({
    fingerprint: 'legacy-event-url-identity',
    entities: [{
      id: 'legacy-event-copy', name: 'Harbor authority resumes vessel inspections', type: 'event', description: '',
      metadata: { url: 'https://example.test/harbor-inspections', canonicalKey: 'workspace-object:legacy-event-copy' },
      aliases: [], createdAt: 1, updatedAt: 2,
    }],
    connections: [],
  });
  assert.equal(
    store.listWorldMemoryObjects({ includeDeleted: false, limit: 100 }).objects.filter((object) => object.displayLabel === 'Harbor authority resumes vessel inspections').length,
    1,
    'a legacy Entity Database event must reconcile into the canonical URL identity instead of creating a duplicate',
  );

  const legacyInput = {
    entities: [
      { id: 'legacy-a', name: 'Acme Holdings', type: 'organization', description: 'Primary record.', aliases: [], createdAt: 1, updatedAt: 2 },
      { id: 'legacy-b', name: 'ACME Holdings Inc.', type: 'organization', description: 'Duplicate record.', aliases: [], createdAt: 1, updatedAt: 2 },
      { id: 'legacy-c', name: 'Miami', type: 'location', description: 'Location record.', aliases: [], createdAt: 1, updatedAt: 2 },
    ],
    connections: [{ id: 'legacy-rel', source: 'legacy-b', target: 'legacy-c', label: 'located in', confidence: 0.9, status: 'verified', createdAt: 1 }],
    fingerprint: 'canonical-test-fingerprint',
  };
  const firstMigration = store.migrateLegacyEntityStore(legacyInput);
  const secondMigration = store.migrateLegacyEntityStore(legacyInput);
  assert.deepEqual(secondMigration, firstMigration, 'legacy migration must be idempotent for one fingerprint');
  assert.equal(store.listWorldMemoryObjects({ includeDeleted: true, limit: 100 }).objects.filter((object) => object.id.startsWith('legacy-')).length, 3);

  const merge = store.mergeWorldMemoryObjects({ primaryObjectId: 'legacy-a', secondaryObjectId: 'legacy-b', reason: 'test_duplicate' });
  assert.equal(merge.report.rewiredRelations, 1);
  const afterMerge = store.listWorldMemoryObjects({ includeRelations: true, limit: 100 });
  assert.equal(afterMerge.objects.some((object) => object.id === 'legacy-b'), false);
  assert.ok(afterMerge.objects.find((object) => object.id === 'legacy-a')?.aliases.includes('ACME Holdings Inc.'));
  assert.ok(afterMerge.relations.some((relation) => relation.sourceObjectId === 'legacy-a' && relation.targetObjectId === 'legacy-c'));

  const genericLocation = store.upsertWorldMemoryObject({ id: 'generic-marseille', kind: 'entity', subtype: 'entity', displayLabel: 'Marseille' });
  const canonicalLocation = store.upsertWorldMemoryObject({ id: 'location-marseille', kind: 'location', subtype: 'location', displayLabel: 'Marseille' });
  const locationPromotion = store.mergeWorldMemoryObjects({
    primaryObjectId: canonicalLocation.id,
    secondaryObjectId: genericLocation.id,
    actor: 'system:test',
    reason: 'exact_generic_location_duplicate',
  });
  assert.equal(locationPromotion.object.kind, 'location', 'an exact generic duplicate may be safely promoted into a canonical location');
  assert.equal(store.getWorldMemoryObject(genericLocation.id)?.id, canonicalLocation.id, 'the generic location duplicate must resolve to its active canonical survivor');
  const protectedOrganization = store.upsertWorldMemoryObject({ id: 'organization-paris', kind: 'entity', subtype: 'organization', displayLabel: 'Paris' });
  const canonicalParis = store.upsertWorldMemoryObject({ id: 'location-paris', kind: 'location', subtype: 'location', displayLabel: 'Paris' });
  assert.throws(
    () => store.mergeWorldMemoryObjects({ primaryObjectId: canonicalParis.id, secondaryObjectId: protectedOrganization.id }),
    /exact generic-to-location promotion/,
    'organization records must never be merged into a same-label location automatically',
  );

  const revisionBeforeAnalysis = store.getWorldMemoryGraphRevision();
  const saved = store.saveWorldMemoryAnalysis({
    workspaceId: 'workspace-1', scope: 'Entity Graph', view: 'Graph', graphRevision: revisionBeforeAnalysis,
    graphFingerprint: 'graph-fingerprint-1', provider: 'test', model: 'test-model', status: 'running',
  });
  const completedAnalysis = store.saveWorldMemoryAnalysis({
    ...saved, provider: 'local', model: 'deterministic-graph-summary', status: 'succeeded', summaryMarkdown: '### Saved synthesis',
  });
  assert.equal(completedAnalysis.provider, 'local');
  assert.equal(completedAnalysis.model, 'deterministic-graph-summary');
  store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'New graph object' });
  assert.ok(store.getWorldMemoryGraphRevision() > revisionBeforeAnalysis);
  assert.equal(store.listWorldMemoryAnalyses({ workspaceId: 'workspace-1', scope: 'Entity Graph', view: 'Graph' })[0].id, saved.id, 'analysis artifacts must survive graph changes');

  assert.equal(store.deleteWorldMemorySource(feed.source.id, { reason: 'test_visibility' }), true);
  assert.equal(store.listWorldMemoryObjects({ limit: 100 }).objects.some((object) => object.id === event?.id), false, 'objects supported only by deleted evidence must leave the active catalog');
  store.restoreWorldMemorySource(feed.source.id);
  assert.equal(store.listWorldMemoryObjects({ limit: 100 }).objects.some((object) => object.id === event?.id), true);
} finally {
  store.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Canonical Unified Memory store tests passed.');
