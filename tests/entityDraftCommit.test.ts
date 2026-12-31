import assert from 'node:assert/strict';
import { planEntityDraftCommit } from '../src/features/unified-memory/runtime/entityDraftCommit';
import type { Connection, Entity } from '../src/store/useEntityStore';

const existingEntities: Entity[] = Array.from({ length: 1_000 }, (_, index) => ({
  id: `existing-${index}`,
  name: index === 10 ? 'Acme Holdings' : `Existing Entity ${index}`,
  type: index === 10 ? 'organization' : 'concept',
  description: index === 10 ? 'Existing description.' : `Description ${index}`,
  aliases: index === 10 ? ['Acme'] : [],
  metadata: { reviewStatus: index === 10 ? 'verified' : 'unreviewed' },
  createdAt: 1,
  updatedAt: 1,
}));

const existingConnections: Connection[] = Array.from({ length: 1_000 }, (_, index) => ({
  id: `connection-${index}`,
  source: `existing-${index % 500}`,
  target: `existing-${500 + (index % 500)}`,
  label: 'linked to',
  relationType: 'linked_to',
  status: 'draft',
  createdAt: 1,
}));

const draftEntities: Entity[] = [
  {
    id: 'draft-acme',
    name: 'Acme',
    type: 'organization',
    description: 'New corroborating description.',
    aliases: ['Acme Corp'],
    metadata: { confidence: 0.99 },
    createdAt: 0,
    updatedAt: 0,
  },
  {
    id: 'draft-new',
    name: 'New Research Group',
    type: 'organization',
    description: 'Imported candidate.',
    aliases: [],
    metadata: { confidence: 0.99 },
    createdAt: 0,
    updatedAt: 0,
  },
];

const draftConnections: Connection[] = [
  {
    id: 'draft-relationship',
    source: 'draft-acme',
    target: 'draft-new',
    label: 'contains',
    relationType: 'contains',
    confidence: 0.99,
    status: 'verified',
    createdAt: 0,
  },
  {
    id: 'draft-unknown-relation',
    source: 'draft-acme',
    target: 'draft-new',
    label: 'partnered with',
    relationType: 'partnered_with',
    confidence: 0.99,
    status: 'verified',
    createdAt: 0,
  },
  {
    id: 'draft-self-link',
    source: 'draft-new',
    target: 'draft-new',
    label: 'linked to',
    confidence: 0.99,
    createdAt: 0,
  },
];

let nextId = 0;
const plan = planEntityDraftCommit({
  entities: existingEntities,
  connections: existingConnections,
  draftEntities,
  draftConnections,
  createId: () => `generated-${++nextId}`,
  now: () => 42,
});

assert.equal(plan.entities.length, 1_001);
assert.equal(plan.connections.length, 1_001, 'only the governed valid relationship enters the live catalog');
assert.equal(plan.entityUpserts.length, 2, 'only the changed and created entities should be written');
assert.equal(plan.connectionUpserts.length, 1, 'only the governed valid relationship should be written');
assert.equal(plan.skippedConnectionIds.includes('draft-self-link'), true);
assert.deepEqual(plan.stagedConnectionIds, ['draft-unknown-relation']);
assert.equal(plan.stagedConnections.length, 1);

const updatedAcme = plan.entities.find((entity) => entity.id === 'existing-10');
assert.ok(updatedAcme);
assert.match(updatedAcme.description, /New corroborating description/);
assert.ok(updatedAcme.aliases?.includes('Acme Corp'));
assert.equal(updatedAcme.metadata?.reviewStatus, 'verified', 'an existing reviewed object retains its review state');

const newEntity = plan.entities.find((entity) => entity.name === 'New Research Group');
assert.ok(newEntity);
assert.equal(newEntity.metadata?.reviewStatus, 'unreviewed');
assert.equal(newEntity.metadata?.reviewSource, 'staging_import');

const newConnection = plan.connectionUpserts[0];
assert.equal(newConnection.status, 'draft', 'confidence must not auto-verify a staged relationship');
assert.equal(newConnection.metadata?.extractionConfidence, 0.99);
assert.equal(newConnection.metadata?.validationStatus, 'valid');
assert.equal(newConnection.source, 'existing-10');
assert.equal(newConnection.target, newEntity.id);

const stagedConnection = plan.stagedConnections[0];
assert.equal(stagedConnection.id, 'draft-unknown-relation');
assert.equal(stagedConnection.status, 'draft');
assert.equal(stagedConnection.source, 'existing-10');
assert.equal(stagedConnection.target, newEntity.id);
assert.equal(stagedConnection.metadata?.validationStatus, 'unknown_relation_type');
assert.equal(stagedConnection.metadata?.persistenceDisposition, 'stage');

assert.equal(
  plan.connections.some((connection) => connection.relationType === 'partnered_with'),
  false,
  'unknown relationships must not leak into the live catalog',
);

const unchanged = plan.entities.find((entity) => entity.id === 'existing-999');
assert.equal(unchanged, existingEntities[999], 'unrelated catalog objects should not be rewritten');
