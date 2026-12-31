import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-reviewed-news-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const db = (store as any).db;

const ingest = (suffix: string) => store.ingestCanonicalNewsObservation({
  provider: 'rss',
  producerId: `unified-news:reviewed-${suffix}`,
  externalId: `external-${suffix}`,
  url: `https://example.com/reviewed/${suffix}?utm_source=test`,
  title: `Reviewed article ${suffix}`,
  summary: `Summary for reviewed article ${suffix}.`,
  content: `Evidence body for reviewed article ${suffix}.`,
  publisher: 'Example News',
  publishedAt: '2026-07-28T00:00:00.000Z',
  topic: 'world',
  storyKey: `reviewed-story-${suffix}`,
  metadata: { fixture: suffix },
});

try {
  const first = ingest('approve');
  const pending = store.getCanonicalNewsProjectionQueue({ status: 'pending', reviewStatus: 'pending' });
  assert.equal(pending.projections.some((entry) => entry.projection.id === first.projection.id), true);
  assert.equal(pending.total >= 1, true);
  assert.equal(first.projection.reviewStatus, 'pending');
  assert.equal(first.projection.attemptCount, 0);

  const beforeStatus = store.getWorldMemoryStatus();
  const approved = store.reviewCanonicalNewsProjection(first.projection.id, {
    decision: 'approve',
    actor: 'test-operator',
    reason: 'Relevant evidence for the investigation.',
  });
  const afterStatus = store.getWorldMemoryStatus();
  assert.equal(approved.replayed, false);
  assert.equal(approved.item.projection.status, 'projected');
  assert.equal(approved.item.projection.reviewStatus, 'approved');
  assert.equal(approved.item.projection.reviewedBy, 'local-owner');
  assert.equal(approved.item.projection.operatorLabel, 'test-operator');
  assert.equal(approved.item.projection.attemptCount, 1);
  assert.ok(approved.worldMemorySourceId);
  assert.ok(approved.ingressReceiptId);
  assert.equal(afterStatus.sourceCount, beforeStatus.sourceCount + 1);
  assert.equal(afterStatus.objectCount, beforeStatus.objectCount, 'reviewed News projection must not create canonical objects');
  assert.equal(afterStatus.relationCount, beforeStatus.relationCount, 'reviewed News projection must not create canonical relations');
  assert.equal(approved.item.approvalEffect.createsEvidenceSource, true);
  assert.equal(approved.item.approvalEffect.createsCatalogObjects, false);
  assert.equal(approved.item.approvalEffect.createsCatalogRelations, false);
  assert.equal(approved.item.approvalEffect.neuralMapRequiresPromotion, true);

  const source = db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(approved.worldMemorySourceId);
  assert.equal(source.source_app, 'global-feed');
  assert.equal(source.source_kind, 'feed_item');
  assert.equal(source.origin_class, 'operator_assertion');
  assert.equal(source.projection_policy, 'observations_only');
  const sourceMetadata = JSON.parse(source.metadata_json);
  assert.equal(sourceMetadata.canonicalArticleId, first.article.id);
  assert.equal(sourceMetadata.canonicalRevisionId, first.revision.id);
  assert.equal(sourceMetadata.canonicalProjectionId, first.projection.id);
  assert.deepEqual(sourceMetadata.canonicalObservationIds, [first.observation.id]);
  assert.equal(sourceMetadata.operatorReviewed, true);
  assert.equal(sourceMetadata.reviewedBy, 'local-owner');
  assert.equal(sourceMetadata.operatorLabel, 'test-operator');

  const replay = store.reviewCanonicalNewsProjection(first.projection.id, {
    decision: 'approve',
    actor: 'test-operator',
    reason: 'Repeated click.',
  });
  assert.equal(replay.replayed, true);
  assert.equal(replay.worldMemorySourceId, approved.worldMemorySourceId);
  assert.equal(store.getWorldMemoryStatus().sourceCount, afterStatus.sourceCount);

  const approvedEvents = store.getCanonicalNewsProjectionDetail(first.projection.id)?.events || [];
  assert.deepEqual(approvedEvents.map((event) => event.eventType), ['approved', 'projection_started', 'projected']);
  assert.equal(approvedEvents[0]?.actor, 'local-owner');
  assert.equal(approvedEvents[0]?.details.operatorLabel, 'test-operator');
  assert.deepEqual(approvedEvents.map((event) => event.sequence), [1, 2, 3]);

  const summaryAfterApproval = store.getCanonicalNewsProjectionQueueSummary();
  assert.equal(summaryAfterApproval.projected, 1);
  assert.equal(summaryAfterApproval.rollout.mode, 'operator_review');
  assert.equal(summaryAfterApproval.rollout.automaticProjectionEnabled, false);
  assert.equal(summaryAfterApproval.rollout.legacyClientProjectionEnabled, false);

  const revoked = store.reviewCanonicalNewsProjection(first.projection.id, {
    decision: 'revoke',
    actor: 'test-operator',
    reason: 'The source revision was admitted in error.',
  });
  assert.equal(revoked.item.projection.status, 'skipped');
  assert.equal(revoked.item.projection.reviewStatus, 'rejected');
  assert.equal(revoked.worldMemorySourceId, approved.worldMemorySourceId);
  assert.equal(db.prepare('SELECT deleted_at IS NOT NULL AS deleted FROM intel_world_memory_sources WHERE id = ?').get(approved.worldMemorySourceId).deleted, 1);
  const revokedEvent = revoked.events.at(-1)!;
  assert.equal(revokedEvent.eventType, 'rejected');
  assert.equal(revokedEvent.details.lifecycleAction, 'revoked');
  assert.equal(revokedEvent.sequence, 4);
  const revokeReplay = store.reviewCanonicalNewsProjection(first.projection.id, {
    decision: 'revoke',
    actor: 'test-operator',
    reason: 'Repeated revoke click.',
  });
  assert.equal(revokeReplay.replayed, true);

  const rejectedInput = ingest('reject');
  assert.throws(() => store.reviewCanonicalNewsProjection(rejectedInput.projection.id, {
    decision: 'reject',
    actor: 'test-operator',
  }), /reason is required/i);
  const rejected = store.reviewCanonicalNewsProjection(rejectedInput.projection.id, {
    decision: 'reject',
    actor: 'test-operator',
    reason: 'Duplicate or low-value reporting.',
  });
  assert.equal(rejected.item.projection.status, 'skipped');
  assert.equal(rejected.item.projection.reviewStatus, 'rejected');
  assert.equal(rejected.worldMemorySourceId, null);
  assert.deepEqual(rejected.events.map((event) => event.eventType), ['rejected']);
  assert.throws(() => store.reviewCanonicalNewsProjection(rejectedInput.projection.id, {
    decision: 'approve',
    actor: 'test-operator',
  }), /must remain skipped/i);

  const retryInput = ingest('retry');
  db.prepare(`
    UPDATE intel_news_memory_projections
    SET status = 'failed', review_status = 'approved', error = 'transient failure'
    WHERE id = ?
  `).run(retryInput.projection.id);
  assert.throws(() => store.reviewCanonicalNewsProjection(retryInput.projection.id, {
    decision: 'approve',
    actor: 'test-operator',
  }), /explicit retry/i);
  const retried = store.reviewCanonicalNewsProjection(retryInput.projection.id, {
    decision: 'retry',
    actor: 'test-operator',
    reason: 'Retry after transient storage failure.',
  });
  assert.equal(retried.item.projection.status, 'projected');
  assert.equal(retried.item.projection.reviewStatus, 'approved');
  assert.equal(retried.item.projection.attemptCount, 1);
  assert.deepEqual(retried.events.map((event) => event.eventType), ['retry_requested', 'projection_started', 'projected']);

  // Reproduce a durable failed legacy delivery, not just a failed queue row.
  const legacyRetry = ingest('legacy-retry');
  const originalIngress = store.ingestWorldMemoryEnvelopeV2.bind(store);
  const originalPacket = store.ingestWorldMemoryPacket.bind(store);
  const legacyKey = `canonical-news-reviewed:${legacyRetry.projection.id}:${legacyRetry.revision.contentHash}`;
  let failedEnvelope: any;
  store.ingestWorldMemoryEnvelopeV2 = (envelope, options) => {
    failedEnvelope = {...envelope,idempotencyKey:legacyKey};
    return originalIngress(failedEnvelope, options);
  };
  store.ingestWorldMemoryPacket = () => { throw new Error('fixture storage interruption'); };
  assert.throws(()=>store.reviewCanonicalNewsProjection(legacyRetry.projection.id,{decision:'approve',actor:'test',reason:'Original review'}),/storage interruption/);
  assert.equal(store.getWorldMemoryIngressReceipt(legacyKey)?.status,'failed');
  db.prepare('DELETE FROM intel_news_projection_deliveries WHERE projection_id=?').run(legacyRetry.projection.id); // pre-v48 fixture had no snapshot
  store.ingestWorldMemoryEnvelopeV2 = originalIngress;
  store.ingestWorldMemoryPacket = originalPacket;
  const beforeRepair = store.getWorldMemoryStatus();
  const repaired = store.reviewCanonicalNewsProjection(legacyRetry.projection.id,{decision:'retry',actor:'test',reason:'Recover existing approved evidence'});
  assert.equal(repaired.item.projection.status,'projected');
  assert.equal(store.getWorldMemoryStatus().sourceCount,beforeRepair.sourceCount+1);
  assert.equal(store.getWorldMemoryStatus().objectCount,beforeRepair.objectCount);
  assert.equal(store.getWorldMemoryIngressReceipt(legacyKey)?.status,'failed','legacy receipts remain immutable audit history');
  assert.throws(()=>originalIngress({...failedEnvelope,delivery:undefined,packet:{...failedEnvelope.packet,title:'A different envelope'}},{clientSubmission:false}),/Idempotency key/,'ingress collision defense remains enforced');
  assert.equal(store.reviewCanonicalNewsProjection(legacyRetry.projection.id,{decision:'retry',actor:'test'}).worldMemorySourceId,repaired.worldMemorySourceId);
  const committedRetry = ingest('committed-retry');
  db.exec(`CREATE TRIGGER fixture_bookkeeping_failure BEFORE UPDATE OF status ON intel_news_memory_projections
    WHEN NEW.id='${committedRetry.projection.id}' AND NEW.status='projected' BEGIN SELECT RAISE(ABORT,'fixture bookkeeping interruption'); END;`);
  assert.throws(()=>store.reviewCanonicalNewsProjection(committedRetry.projection.id,{decision:'approve',actor:'test',reason:'First immutable review'}),/bookkeeping interruption/);
  const frozen=db.prepare('SELECT envelope_json FROM intel_news_projection_deliveries WHERE projection_id=?').get(committedRetry.projection.id);
  const frozenEnvelope=JSON.parse(frozen.envelope_json);
  assert.equal(store.getWorldMemoryIngressReceipt(frozenEnvelope.idempotencyKey)?.status,'completed','ingress committed before bookkeeping failed');
  const committedCount=store.getWorldMemoryStatus().sourceCount;
  db.exec('DROP TRIGGER fixture_bookkeeping_failure');
  const recovered=store.reviewCanonicalNewsProjection(committedRetry.projection.id,{decision:'retry',actor:'different label',reason:'A later operational retry'});
  assert.equal(recovered.item.projection.status,'projected');assert.equal(recovered.replayed,true);
  assert.equal(store.getWorldMemoryStatus().sourceCount,committedCount,'committed delivery is replayed, not rewritten or duplicated');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM intel_news_projection_deliveries').get().n,0,'successful bookkeeping releases all duplicate payloads');
  for(const decision of ['retry','reject'] as const){
    const interrupted=ingest(`crash-${decision}`);
    db.exec(`CREATE TRIGGER fixture_bookkeeping_failure BEFORE UPDATE OF status ON intel_news_memory_projections
      WHEN NEW.id='${interrupted.projection.id}' AND NEW.status='projected' BEGIN SELECT RAISE(ABORT,'fixture bookkeeping interruption'); END;`);
    assert.throws(()=>store.reviewCanonicalNewsProjection(interrupted.projection.id,{decision:'approve',deliveryMode:'automatic_policy',reason:'Original automatic policy admission'}),/bookkeeping interruption/);
    db.exec('DROP TRIGGER fixture_bookkeeping_failure');
    const frozen=JSON.parse(db.prepare('SELECT envelope_json FROM intel_news_projection_deliveries WHERE projection_id=?').get(interrupted.projection.id).envelope_json);
    db.prepare("UPDATE intel_news_memory_projections SET status='pending' WHERE id=?").run(interrupted.projection.id); // abrupt process crash did not run catch bookkeeping
    const result=store.reviewCanonicalNewsProjection(interrupted.projection.id,{decision,actor:'test',reason:'Resolve interrupted delivery'});
    if(decision==='retry'){
      assert.equal(result.item.projection.status,'projected');assert.equal(result.replayed,true);
      assert.equal(store.getWorldMemorySourceById(frozen.packet.id)?.originClass,'raw_observation','resume never upgrades automatic evidence to an operator assertion');
    }else{
      assert.equal(result.item.projection.status,'skipped');assert.ok(store.getWorldMemorySourceById(frozen.packet.id)?.deletedAt,'rejection retires committed orphan evidence through the source writer');
    }
  }

  const responseFailure = ingest('response-hydration-failure');
  const originalDetail = store.getCanonicalNewsProjectionDetail.bind(store);
  store.getCanonicalNewsProjectionDetail = id => {
    const detail = originalDetail(id);
    if (id === responseFailure.projection.id && detail?.item.projection.status === 'projected') throw new Error('fixture response hydration interruption');
    return detail;
  };
  assert.throws(()=>store.reviewCanonicalNewsProjection(responseFailure.projection.id,{decision:'approve',reason:'Commit succeeds before response read'}),/response hydration interruption/);
  store.getCanonicalNewsProjectionDetail = originalDetail;
  const committedDetail = originalDetail(responseFailure.projection.id)!;
  assert.equal(committedDetail.item.projection.status,'projected','a response read failure cannot undo committed bookkeeping');
  assert.equal(committedDetail.events.at(-1)?.eventType,'projected');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM intel_news_projection_deliveries WHERE projection_id=?').get(responseFailure.projection.id).n,0);
  assert.equal(store.reviewCanonicalNewsProjection(responseFailure.projection.id,{decision:'approve'}).replayed,true);

  const guarded = ingest('guarded-recovery');
  db.prepare("UPDATE intel_news_memory_projections SET status='failed',review_status='approved',reviewed_by='local-owner',updated_at='2026-10-04T01:00:00.000Z' WHERE id=?").run(guarded.projection.id);
  const guard = {revisionId:guarded.revision.id,updatedAt:'2026-10-04T01:00:00.000Z',reviewedBy:'local-owner'};
  const beforeGuard = store.getWorldMemoryStatus();
  for(const invalid of [null,{}, {...guard,unexpected:true}]) {
    assert.throws(()=>store.reviewCanonicalNewsProjection(guarded.projection.id,{decision:'retry',expectedRecovery:invalid as any}),error=>(error as any).statusCode===400);
  }
  assert.throws(()=>store.reviewCanonicalNewsProjection(guarded.projection.id,{decision:'retry',expectedRecovery:{...guard,revisionId:'stale-revision'}}),error=>(error as any).statusCode===409);
  let changedDuringRead = false;
  store.getCanonicalNewsProjectionDetail = id => {
    const detail = originalDetail(id);
    if(id===guarded.projection.id && !changedDuringRead){
      changedDuringRead=true;
      db.prepare("UPDATE intel_news_memory_projections SET updated_at='2026-10-04T01:00:01.000Z' WHERE id=?").run(id);
    }
    return detail;
  };
  assert.throws(()=>store.reviewCanonicalNewsProjection(guarded.projection.id,{decision:'retry',expectedRecovery:guard}),error=>(error as any).statusCode===409,'writer transaction catches a change after preflight');
  store.getCanonicalNewsProjectionDetail = originalDetail;
  assert.equal(originalDetail(guarded.projection.id)!.item.projection.status,'failed');
  assert.equal(originalDetail(guarded.projection.id)!.events.length,0,'stale recovery cannot append operational events');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM intel_news_projection_deliveries WHERE projection_id=?').get(guarded.projection.id).n,0,'stale recovery cannot freeze a new delivery');
  assert.equal(store.getWorldMemoryStatus().sourceCount,beforeGuard.sourceCount);
  const guardedResult = store.reviewCanonicalNewsProjection(guarded.projection.id,{decision:'retry',expectedRecovery:{...guard,updatedAt:'2026-10-04T01:00:01.000Z'}});
  assert.equal(guardedResult.item.projection.status,'projected');
  assert.throws(()=>store.reviewCanonicalNewsProjection(guarded.projection.id,{decision:'retry',expectedRecovery:{...guard,updatedAt:guardedResult.item.projection.updatedAt}}),error=>(error as any).statusCode===409,'repair cannot replay a now-projected cohort');

  assert.throws(() => store.reviewCanonicalNewsProjection(retryInput.projection.id, {
    decision: 'reject',
    actor: 'test-operator',
  }), /revoke decision/i);

  assert.throws(() => store.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2,
    idempotencyKey: 'reviewed-news-client-bypass',
    producerId: 'canonical-news-reviewed',
    originClass: 'operator_assertion',
    requestedProjectionPolicy: 'observations_only',
    packet: {
      title: 'Client bypass attempt',
      sourceApp: 'global-feed',
      sourceKind: 'feed_item',
      text: 'This must fail because the producer is server-only.',
    },
  }), /server-only/i);

  const globalFeedSource = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
  assert.match(globalFeedSource, /MemoryReviewWorkspace/);
  assert.match(fs.readFileSync("src/features/global-feed/ui/MemoryReviewWorkspace.tsx", "utf8"), /CanonicalNewsReviewPanel/);
  assert.match(globalFeedSource, /setViewMode\('memory-review'\)/);
  assert.doesNotMatch(globalFeedSource, /reviewCanonicalNewsProjection/,
    'Article cards must not perform review lifecycle transitions inline');
  assert.match(globalFeedSource, /admitCanonicalNewsArticle/,
    'Global Feed Save/Review must use the explicit canonical admission command');
  assert.doesNotMatch(globalFeedSource, /store\/useEntityStore/,
    'Global Feed Save must not bypass reviewed projection by writing a local entity draft');
  assert.match(globalFeedSource, /canonicalProjectionId/);

  const newsStoreSource = fs.readFileSync('src/store/useNewsStore.ts', 'utf8');
  assert.match(newsStoreSource, /canonicalProjectionId\?: string/);
  assert.match(newsStoreSource, /canonicalProjectionStatus: article\.canonicalProjectionStatus/);

  const routeSource = fs.readFileSync('src/features/intel-search/server/runtime/intelRuntimeRoutes.ts', 'utf8');
  assert.match(routeSource, /app\.post\('\/api\/news\/canonical\/admit'/);
  assert.match(routeSource, /admitUnifiedNewsArticle\(article/);
  const clientSource = fs.readFileSync('src/application/clients/intelRuntimeClient.ts', 'utf8');
  assert.match(clientSource, /admitCanonicalNewsArticle/);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Reviewed canonical News projection tests passed.');
