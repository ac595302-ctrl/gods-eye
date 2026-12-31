import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-entity-merge-durability-'));
const dbPath = path.join(directory, 'runtime.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
let store = new IntelRuntimeStore(dbPath);

function db() {
  return (store as unknown as { db: import('better-sqlite3').Database }).db;
}

function identityPacket(id: string, sourceApp: string, localReference: string, label: string, aliases: string[] = [], identifiers: unknown = {}) {
  const schemaVersion = 'reader-knowledge/v1';
  const knowledge = {
    schemaVersion,
    source: { id: `${id}-source`, kind: 'article', title: `${label} report`, publisher: sourceApp },
    entities: [{ id: localReference, identityScope: 'source', name: label, type: 'organization', aliases, identifiers, classifiers: [], confidence: 0.72, evidenceIds: [] }],
    events: [],
    connections: [],
    causalLinks: [],
    evidence: [],
  };
  return {
    id,
    title: `${label} report`,
    sourceApp,
    sourceKind: 'feed_item' as const,
    text: JSON.stringify(knowledge),
    metadata: {
      knowledgeExtractionVersion: schemaVersion,
      objects: [{ id: localReference, identityScope: 'source', type: 'organization', label, aliases }],
    },
  };
}

try {
  const mergeEvidence = store.ingestWorldMemoryPacket({
    id: 'merge-evidence-source',
    title: 'Merge evidence source',
    sourceApp: 'merge-test',
    sourceKind: 'manual_packet',
    text: 'The merge test provides provenance for two duplicate records.',
  });
  const primary = store.upsertWorldMemoryObject({
    id: 'merge-primary',
    kind: 'entity',
    subtype: 'organization',
    displayLabel: 'Northstar Primary',
    description: 'Authoritative description.',
    projectId: 'project-a',
    sensitivity: 'public',
    reviewStatus: 'verified',
  }, { sourceId: mergeEvidence.source.id, localReference: 'primary-local', role: 'mentioned_by', provenance: { fixture: 'primary' } });
  const secondary = store.upsertWorldMemoryObject({
    id: 'merge-secondary',
    kind: 'entity',
    subtype: 'organization',
    displayLabel: 'Northstar Secondary',
    description: 'Additional description.',
    projectId: 'project-a',
    sensitivity: 'restricted',
    reviewStatus: 'unreviewed',
  }, { sourceId: mergeEvidence.source.id, localReference: 'secondary-local', role: 'mentioned_by', provenance: { fixture: 'secondary' } });
  const third = store.upsertWorldMemoryObject({
    id: 'merge-third',
    kind: 'entity',
    subtype: 'organization',
    displayLabel: 'Northstar Third',
    projectId: 'project-a',
  });
  const relation = store.upsertWorldMemoryRelation({
    sourceObjectId: secondary.id,
    targetObjectId: third.id,
    relationType: 'linked_to',
    originSourceId: mergeEvidence.source.id,
    evidence: [{ text: 'The secondary record is linked to the third record.' }],
    confidence: 0.84,
  });

  const merged = store.mergeWorldMemoryObjects({ primaryObjectId: primary.id, secondaryObjectId: secondary.id, reason: 'durability-test' });
  assert.equal(merged.object?.id, primary.id);
  assert.equal(merged.object?.reviewStatus, 'verified', 'a verified survivor must remain verified');
  assert.equal(merged.object?.sensitivity, 'restricted', 'merges must retain the stricter sensitivity boundary');
  assert.equal(store.getWorldMemoryObject(secondary.id)?.id, primary.id, 'historical ids must resolve to the active survivor');
  assert.equal(store.getWorldMemoryObject(secondary.id, true)?.deletedReason, `merged_into:${primary.id}`);
  assert.equal(store.listWorldMemoryObjectsByIds([secondary.id, primary.id]).length, 1, 'bulk id resolution must deduplicate the survivor');
  assert.throws(() => store.upsertWorldMemoryObject({
    id: third.id,
    canonicalKey: secondary.canonicalKey,
    kind: 'entity',
    subtype: 'organization',
    displayLabel: 'Conflicting redirect reference',
  }), /different Unified Memory identities/i, 'a redirect key must not override an unrelated object id');
  assert.ok(store.getWorldMemoryRelation(relation.id));
  const rewired = store.listWorldMemoryRelations({ limit: 100 }).relations.find((item) => item.sourceObjectId === primary.id && item.targetObjectId === third.id);
  assert.ok(rewired, 'relations must follow the canonical redirect during a merge');
  const sourceAssociation = db().prepare(`
    SELECT local_reference, local_references_json, provenance_json
    FROM intel_world_memory_object_sources
    WHERE object_id = ? AND source_id = ? AND role = 'mentioned_by'
  `).get(primary.id, mergeEvidence.source.id) as { local_reference: string; local_references_json: string; provenance_json: string };
  assert.deepEqual(new Set(JSON.parse(sourceAssociation.local_references_json)), new Set(['primary-local', 'secondary-local']));
  assert.match(sourceAssociation.provenance_json, /secondary/);

  const repeated = store.mergeWorldMemoryObjects({ primaryObjectId: primary.id, secondaryObjectId: secondary.id, reason: 'durability-test' });
  assert.equal(repeated.report.idempotent, true, 'repeating the same merge must be idempotent');
  assert.equal(db().prepare('SELECT COUNT(*) AS count FROM intel_world_memory_object_redirects WHERE source_object_id = ?').get(secondary.id).count, 1);

  const transitive = store.mergeWorldMemoryObjects({ primaryObjectId: secondary.id, secondaryObjectId: third.id, reason: 'transitive-test' });
  assert.equal(transitive.object?.id, primary.id, 'a merge through a retired primary id must resolve transitively');
  assert.equal(store.getWorldMemoryObject(third.id)?.id, primary.id);
  assert.equal(store.listWorldMemoryRelations({ limit: 100 }).relations.some((item) => item.id === relation.id), false, 'self-relations created by rewiring must be removed');

  const changingSource = store.ingestWorldMemoryPacket(identityPacket('changing-source', 'revision-test', 'subject-local', 'Revision Subject'));
  const firstRevisionObject = db().prepare(`
    SELECT object.* FROM intel_world_memory_object_sources object_source
    JOIN intel_world_memory_objects object ON object.id = object_source.object_id
    WHERE object_source.source_id = ? AND object_source.local_reference = ? AND object.deleted_at IS NULL
  `).get(changingSource.source.id, 'subject-local') as { id: string; canonical_key: string };
  assert.ok(firstRevisionObject);
  const revisionAnchor = store.upsertWorldMemoryObject({
    id: 'revision-anchor', kind: 'entity', subtype: 'organization', displayLabel: 'Revision Subject', projectId: 'project-a',
  });
  store.mergeWorldMemoryObjects({ primaryObjectId: revisionAnchor.id, secondaryObjectId: firstRevisionObject.id, reason: 'revision-anchor' });
  store.ingestWorldMemoryPacket(identityPacket('changing-source', 'revision-test', 'subject-local', 'Revision Subject Updated'));
  const activeRevisionObjects = db().prepare(`
    SELECT object.id, object.display_label FROM intel_world_memory_object_sources object_source
    JOIN intel_world_memory_objects object ON object.id = object_source.object_id
    WHERE object_source.source_id = ? AND object_source.local_reference = ? AND object.deleted_at IS NULL
  `).all(changingSource.source.id, 'subject-local') as Array<{ id: string; display_label: string }>;
  assert.equal(activeRevisionObjects.length, 1, 'changed content must update the existing source-local identity instead of creating a second object');
  assert.equal(activeRevisionObjects[0].id, revisionAnchor.id);
  assert.equal(store.getWorldMemoryObject(firstRevisionObject.id)?.id, revisionAnchor.id, 'a changed source must not resurrect the merged object');

  store.close();
  store = new IntelRuntimeStore(dbPath);
  assert.equal(store.getWorldMemoryObject(secondary.id)?.id, primary.id, 'redirect resolution must survive process restart');
  assert.equal(store.getWorldMemoryObject(firstRevisionObject.id)?.id, revisionAnchor.id, 'source revision redirects must survive process restart');

  const candidatePackets = [1, 2, 3].map((index) => identityPacket(`candidate-source-${index}`, 'candidate-test', `candidate-local-${index}`, 'Example Transit Authority'));
  candidatePackets.forEach((packet) => store.ingestWorldMemoryPacket(packet));
  const candidatePage = store.getWorldMemoryIdentityCandidatePage({ status: 'review', limit: 1 });
  assert.ok(candidatePage.total >= 3, 'candidate totals must include all deterministic review pairs');
  assert.equal(candidatePage.candidates.length, 1);
  assert.equal(candidatePage.hasNext, true);
  assert.ok(candidatePage.nextCursor);
  const nextCandidatePage = store.getWorldMemoryIdentityCandidatePage({ status: 'review', limit: 10, cursor: candidatePage.nextCursor! });
  assert.ok(nextCandidatePage.candidates.every((candidate) => candidate.id !== candidatePage.candidates[0].id));
  const candidate = candidatePage.candidates[0];
  const candidateMerge = store.mergeWorldMemoryIdentityCandidate(candidate.id);
  assert.equal(candidateMerge.candidate.status, 'merged');
  assert.equal(candidateMerge.report.candidateId, candidate.id);
  assert.equal(store.getWorldMemoryObject(candidate.rightObjectId)?.id, candidateMerge.object.id);
  const mergedCandidatePage = store.getWorldMemoryIdentityCandidatePage({ status: 'merged', limit: 100 });
  const mergedCandidate = mergedCandidatePage.candidates.find((item) => item.id === candidate.id);
  assert.ok(mergedCandidate, 'merged candidates must remain queryable for audit history');
  assert.equal(mergedCandidate!.leftObjectId, mergedCandidate!.rightObjectId, 'merged candidate details must resolve both historical mentions to the survivor');
  assert.throws(() => store.reviewWorldMemoryIdentityCandidate(candidate.id, 'rejected'), /merged identity candidate cannot be reopened/i);
  assert.throws(() => store.reviewWorldMemoryIdentityCandidate(candidate.id, 'merged'), /atomic merge endpoint/i);
  const auditCandidate = db().prepare(`SELECT json_extract(report_json, '$.candidateId') AS candidate_id FROM intel_world_memory_object_merges WHERE json_extract(report_json, '$.candidateId') = ?`).get(candidate.id) as { candidate_id: string };
  assert.equal(auditCandidate.candidate_id, candidate.id, 'candidate approval must be represented in the merge audit');

  const v2Envelope = (index: number) => ({
    schemaVersion: 2 as const,
    idempotencyKey: `v2-candidate-${index}`,
    producerId: 'legacy-client-bridge' as const,
    originClass: 'app_snapshot' as const,
    requestedProjectionPolicy: 'observations_only' as const,
    packet: identityPacket(`v2-source-${index}`, 'v2-candidate-test', `v2-local-${index}`, 'V2 Shared Organization'),
  });
  const v2Sources = [1, 2].map((index) => store.ingestWorldMemoryEnvelopeV2(v2Envelope(index)).receipt.sourceIds[0]);
  v2Sources.forEach((sourceId, index) => store.commitWorldMemoryPromotionBatch({
    idempotencyKey: `v2-promotion-${index}`,
    producerId: 'entity-staging-review',
    originSourceId: sourceId,
    objects: [{ clientRef: `v2-local-${index + 1}`, localReference: `v2-local-${index + 1}`, object: { canonicalKey: `v2-source-${index + 1}:organization`, kind: 'entity', subtype: 'organization', displayLabel: 'V2 Shared Organization' } }],
    relations: [],
  }));
  const v2Candidate = store.listWorldMemoryIdentityCandidates({ status: 'review', limit: 100 }).find((item) => item.leftLabel === 'V2 Shared Organization' && item.rightLabel === 'V2 Shared Organization');
  assert.ok(v2Candidate, 'V2-only observations must become addressable candidates after explicit promotion');
  assert.notEqual(v2Candidate!.leftObjectId, v2Candidate!.rightObjectId);

  store.ingestWorldMemoryPacket(identityPacket(
    'array-identifier-source-1',
    'array-identifier-test',
    'array-identifier-local-1',
    'Example Organization',
    [],
    [{ scheme: 'domain', value: 'same.example' }],
  ));
  store.ingestWorldMemoryPacket(identityPacket(
    'array-identifier-source-2',
    'array-identifier-test',
    'array-identifier-local-2',
    'A Different Organization Label',
    [],
    [{ scheme: 'domain', value: 'same.example' }],
  ));
  const arrayIdentifierCandidate = store.listWorldMemoryIdentityCandidates({ status: 'review', limit: 100 })
    .find((item) => item.blockingMethod === 'strong_identifier'
      && Array.isArray(item.features.sharedIdentifiers)
      && item.features.sharedIdentifiers.includes('domain:same.example'));
  assert.ok(arrayIdentifierCandidate, 'array-form strong identifiers must block candidates even when names differ');
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Entity merge durability tests passed.');
