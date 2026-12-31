import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-promote-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const db = (store as any).db;

const objectCount = () => Number(db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_objects WHERE deleted_at IS NULL').get().n);
const relationCount = () => Number(db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_relations WHERE deleted_at IS NULL').get().n);

try {
  const ingested = store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'unified-news:promote',
    url: 'https://example.com/promote/climate',
    title: 'Middle East climate briefing',
    summary: 'Regional climate developments and data privacy rules.',
    content: 'Evidence body for promotion.',
    publisher: 'Example News',
    topic: 'WORLD',
  });

  assert.throws(
    () => store.promoteCanonicalNewsProjection(ingested.projection.id, { actor: 'test-operator' }),
    /approved, projected/i,
  );

  const beforeApprove = store.getWorldMemoryStatus();
  const objectsBeforeApprove = objectCount();
  const relationsBeforeApprove = relationCount();
  const approved = store.reviewCanonicalNewsProjection(ingested.projection.id, {
    decision: 'approve',
    actor: 'test-operator',
    reason: 'Admit the evidence source only.',
  });
  const afterApprove = store.getWorldMemoryStatus();
  assert.equal(approved.item.projection.status, 'projected');
  assert.equal(approved.item.projection.reviewedBy, 'local-owner');
  assert.equal(afterApprove.sourceCount, beforeApprove.sourceCount + 1);
  assert.equal(afterApprove.objectCount, beforeApprove.objectCount);
  assert.equal(afterApprove.relationCount, beforeApprove.relationCount);
  assert.equal(objectCount(), objectsBeforeApprove);
  assert.equal(relationCount(), relationsBeforeApprove);

  assert.throws(
    () => store.commitWorldMemoryPromotionBatch({
      idempotencyKey: 'client-promote-bypass',
      producerId: 'canonical-news-promote',
      objects: [{ clientRef: 'x', object: { kind: 'evidence', displayLabel: 'Client bypass' } }],
      relations: [],
    }),
    /server-only/i,
  );

  const promoted = store.promoteCanonicalNewsProjection(ingested.projection.id, {
    actor: 'test-operator',
    reason: 'Promote reviewed evidence into Neural Map.',
  });
  assert.equal(promoted.replayed, false);
  assert.ok(promoted.promotionBatchId);
  assert.equal(promoted.objectCount, 5);
  assert.equal(promoted.relationCount, 4);
  assert.equal(promoted.item.projection.promotedBy, 'local-owner');
  assert.equal(promoted.item.projection.operatorLabel, 'test-operator');
  assert.equal(objectCount(), objectsBeforeApprove + 5);
  assert.equal(relationCount(), relationsBeforeApprove + 4);
  assert.equal(store.getWorldMemoryStatus().objectCount, afterApprove.objectCount + 5);
  assert.equal(store.getWorldMemoryStatus().relationCount, afterApprove.relationCount + 4);
  assert.deepEqual(
    promoted.events.filter((event) => event.eventType === 'promoted').map((event) => event.actor),
    ['local-owner'],
  );
  const promotedEvent = promoted.events.find((event) => event.eventType === 'promoted');
  assert.equal(promotedEvent?.details.operatorLabel, 'test-operator');
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_objects WHERE kind = 'evidence' AND deleted_at IS NULL").get().n,
    1,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_objects WHERE kind = 'source' AND deleted_at IS NULL").get().n,
    1,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_objects WHERE kind = 'entity' AND subtype = 'topic' AND deleted_at IS NULL").get().n,
    2,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM intel_world_memory_objects WHERE kind = 'location' AND subtype = 'article-place' AND deleted_at IS NULL").get().n,
    1,
  );

  const replay = store.promoteCanonicalNewsProjection(ingested.projection.id, {
    actor: 'another-label',
    reason: 'Repeated promote click.',
  });
  assert.equal(replay.replayed, true);
  assert.equal(replay.promotionBatchId, promoted.promotionBatchId);
  assert.equal(replay.objectCount, 5);
  assert.equal(replay.relationCount, 4);
  assert.equal(objectCount(), objectsBeforeApprove + 5);
  assert.equal(relationCount(), relationsBeforeApprove + 4);
  assert.equal(
    promoted.events.filter((event) => event.eventType === 'promoted').length,
    replay.events.filter((event) => event.eventType === 'promoted').length,
  );

  const revoked = store.reviewCanonicalNewsProjection(ingested.projection.id, {
    decision: 'revoke',
    actor: 'test-operator',
    reason: 'Tombstone the evidence source without deleting promoted objects.',
  });
  assert.equal(revoked.item.projection.status, 'skipped');
  assert.equal(db.prepare('SELECT deleted_at IS NOT NULL AS deleted FROM intel_world_memory_sources WHERE id = ?').get(approved.worldMemorySourceId).deleted, 1);
  assert.equal(objectCount(), objectsBeforeApprove + 5, 'revoke must not delete promoted Neural Map objects');
  assert.equal(relationCount(), relationsBeforeApprove + 4, 'revoke must not delete promoted Neural Map relations');
  assert.equal(store.getWorldMemoryStatus().objectCount, afterApprove.objectCount + 5);
  assert.equal(store.getWorldMemoryStatus().relationCount, afterApprove.relationCount + 4);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Canonical news Neural Map promotion tests passed.');
