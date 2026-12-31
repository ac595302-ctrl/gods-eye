import assert from 'node:assert/strict';
import {stagingBatchResult} from '../src/platform/memory/server/storage/stagingBatchPayloads';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerIntelRuntimeRoutes } from '../src/features/intel-search/server/runtime/intelRuntimeRoutes';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-batch-admit-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const db = (store as any).db;
const app = express();
app.use(express.json({ limit: '5mb' }));
const allow: express.RequestHandler = (_request, _response, next) => next();
registerIntelRuntimeRoutes(app, { store, requireLocalMutation: allow, requireSensitiveRead: allow });
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Test server failed to bind.');
const base = `http://127.0.0.1:${address.port}`;

const article = {
  id: 'batch-article-1',
  title: 'Iran announces reviewed regional policy',
  link: 'https://example.com/batch-article-1',
  pubDate: '2026-09-17T10:00:00.000Z',
  source: 'The New York Times',
  sourceId: 'nyt-world',
  contentSnippet: 'A policy announcement from Iran.',
  image: 'https://example.com/image.jpg',
  category: 'WORLD',
  provider: 'rss',
  articleTopicCandidates: [{
    raw: 'Iran',
    sourceField: 'rss-category',
    provider: 'nyt-world',
    vocabularyCode: 'glocations',
    facetHint: 'place',
  }],
};

try {
  assert.equal(store.getCanonicalNewsProjectionQueueSummary().total, 0);
  const firstResponse = await fetch(`${base}/api/news/canonical/admit-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: [article, article] }),
  });
  assert.equal(firstResponse.status, 201);
  const first = await firstResponse.json() as Record<string, any>;
  assert.equal(first.diagnostics.attempted, 2);
  assert.equal(first.diagnostics.created, 1);
  assert.equal(first.diagnostics.reused, 1);
  assert.equal(first.diagnostics.projectionPending, 2);
  assert.equal(first.articles[0].canonicalProjectionStatus, 'pending');
  assert.equal(first.articles[0].canonicalProjectionId, first.articles[1].canonicalProjectionId);

  const detail = store.getCanonicalNewsProjectionDetail(first.articles[0].canonicalProjectionId);
  assert.deepEqual(detail?.item.revision.metadata.articleTopicCandidates, [{
    raw: 'Iran',
    normalized: 'iran',
    sourceField: 'rss-category',
    provider: 'nyt-world',
    vocabularyCode: 'glocations',
    facetHint: 'place',
  }]);

  const replayResponse = await fetch(`${base}/api/news/canonical/admit-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: [article] }),
  });
  assert.equal(replayResponse.status, 200);
  const replay = await replayResponse.json() as Record<string, any>;
  assert.equal(replay.diagnostics.created, 0);
  assert.equal(replay.diagnostics.reused, 1);
  assert.equal(store.getCanonicalNewsProjectionQueueSummary().total, 1);

  const automaticResponse = await fetch(`${base}/api/news/canonical/auto-project-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: [article] }),
  });
  assert.equal(automaticResponse.status, 201);
  const automatic = await automaticResponse.json() as Record<string, any>;
  assert.equal(automatic.diagnostics.admissionReused, 1);
  assert.equal(automatic.diagnostics.approved, 1);
  assert.equal(automatic.diagnostics.promoted, 1);
  assert.equal(automatic.diagnostics.failed, 0);
  assert.equal(automatic.outcomes[0].status, 'promoted');
  assert.equal(automatic.articles[0].canonicalProjectionStatus, 'projected');
  const promotedDetail = store.getCanonicalNewsProjectionDetail(automatic.articles[0].canonicalProjectionId);
  assert.ok(promotedDetail?.item.projection.worldMemorySourceId);
  assert.ok(promotedDetail?.item.projection.promotionBatchId);
  assert.ok(store.getWorldMemoryStatus().objectCount > 0);
  const automaticSource = db.prepare('SELECT origin_class, metadata_json FROM intel_world_memory_sources WHERE id = ?')
    .get(promotedDetail?.item.projection.worldMemorySourceId);
  const automaticSourceMetadata = JSON.parse(automaticSource.metadata_json);
  assert.equal(automaticSource.origin_class, 'raw_observation');
  assert.equal(automaticSourceMetadata.operatorReviewed, false);
  assert.equal(automaticSourceMetadata.approvalMode, 'automatic_policy');
  assert.equal(automaticSourceMetadata.automaticPolicyId, 'canonical-news-auto-project-v1');
  const automaticPromotion = db.prepare('SELECT producer_id FROM intel_world_memory_staging_batches WHERE id = ?')
    .get(promotedDetail?.item.projection.promotionBatchId);
  assert.equal(automaticPromotion.producer_id, 'canonical-news-auto-promote');

  // An ordinary public producer default can support this one current article in both maps.
  // Neither a reviewed submission nor a later policy edit may inherit this compatibility.
  {
    const {worldGraphPins}=await import('../src/platform/memory/server/worldGraphPins');
    const {resolveGraphHandoff}=await import('../src/platform/memory/server/graphHandoff');
    const {graphHandoffVerification}=await import('../src/shared/graphHandoff');
    const {priorPublicNewsPolicy}=await import('../src/platform/memory/server/publicMapArticle');
    const sourceId=promotedDetail!.item.projection.worldMemorySourceId!;
    const articleId=automaticSourceMetadata.canonicalArticleId;
    const [ref]=store.resolveCanonicalFeedReferences([{id:articleId,url:'',includeMemorySource:true}]);
    assert.ok(ref.status==='available'&&ref.objectId&&ref.worldMemorySourceId===sourceId);
    const [pin]=worldGraphPins(store,[{objectId:ref.objectId,sourceId,article:{id:articleId,revision:ref.revisionId}}]);
    assert.ok(pin);
    const request={version:2,origin:'world-map',destination:'neural-map',purpose:'display',stage:'prepare',
      scope:'investigative',records:[{objectId:pin.objectId,expectedRevision:pin.revision,mapPin:pin}],relations:[]};
    const prepared=resolveGraphHandoff(store,request);
    assert.ok(prepared.ok,'Only an untouched automatic public article can use the producer registration.');
    const exact=graphHandoffVerification(prepared.value);
    assert.ok(resolveGraphHandoff(store,exact).ok);
    assert.ok(!resolveGraphHandoff(store,{...request,records:[{...request.records[0],mapPin:undefined}]}).ok);
    const policy=automaticSourceMetadata.policyEnvelope;
    assert.ok(priorPublicNewsPolicy(policy,pin.policy));
    for(const changed of [{allowedApplications:['neural-map']},{sensitivity:'internal'},{modelProcessing:'local_only'},
      {scope:'canonical-news-reviewed'},{retention:'indefinite'},{exportPolicy:'restricted'}]){
      assert.equal(priorPublicNewsPolicy(policy,'incorrect-approval'),false);
      assert.equal(priorPublicNewsPolicy({...policy,...changed},pin.policy),false);
    }
    for(const sql of [
      "UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.operatorReviewed',json('true')) WHERE id=?",
      "UPDATE intel_world_memory_sources SET sensitivity='internal' WHERE id=?",
      "UPDATE intel_world_memory_sources SET deleted_at='withdrawn' WHERE id=?",
      "UPDATE intel_world_memory_source_lifecycle SET generation=1 WHERE source_id=?",
      "UPDATE intel_world_memory_mutation_audit SET action='review' WHERE target_id=?",
      "UPDATE intel_world_memory_ingress_receipts SET outcome='updated' WHERE source_id=?",
      "UPDATE intel_world_memory_objects SET display_label='edited' WHERE json_extract(metadata_json,'$.originSourceId')=?"
    ]){
      db.exec('SAVEPOINT map_registration');
      try{
        assert.ok(db.prepare(sql).run(sourceId).changes>0);
        assert.equal(resolveGraphHandoff(store,request).ok,false);
        assert.equal(resolveGraphHandoff(store,exact).ok,false);
      }finally{db.exec('ROLLBACK TO map_registration; RELEASE map_registration');}
    }
    assert.ok(resolveGraphHandoff(store,exact).ok);
  }
  const automaticReplayResponse = await fetch(`${base}/api/news/canonical/auto-project-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: [article] }),
  });
  assert.equal(automaticReplayResponse.status, 200);
  const automaticReplay = await automaticReplayResponse.json() as Record<string, any>;
  assert.equal(automaticReplay.diagnostics.reviewReused, 1);
  assert.equal(automaticReplay.diagnostics.promotionReused, 1);
  assert.equal(automaticReplay.outcomes[0].status, 'reused');

  const rejectedArticle = {
    ...article,
    id: 'batch-article-rejected',
    link: 'https://example.com/batch-article-rejected',
    title: 'Operator rejects this projection',
  };
  const rejectedAdmissionResponse = await fetch(`${base}/api/news/canonical/admit-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: [rejectedArticle] }),
  });
  const rejectedAdmission = await rejectedAdmissionResponse.json() as Record<string, any>;
  const rejectedProjectionId = rejectedAdmission.articles[0].canonicalProjectionId as string;
  store.reviewCanonicalNewsProjection(rejectedProjectionId, {
    decision: 'reject',
    operatorLabel: 'Test operator',
    reason: 'Do not project this item.',
  });
  const excludedResponse = await fetch(`${base}/api/news/canonical/auto-project-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: [rejectedArticle] }),
  });
  const excluded = await excludedResponse.json() as Record<string, any>;
  assert.equal(excluded.diagnostics.excluded, 1);
  assert.equal(excluded.outcomes[0].status, 'excluded');
  const rejectedDetail = store.getCanonicalNewsProjectionDetail(rejectedProjectionId);
  assert.equal(rejectedDetail?.item.projection.status, 'skipped');
  assert.equal(rejectedDetail?.item.projection.promotionBatchId, null);

  const backlogArticle = {
    ...article,
    id: 'batch-article-backlog',
    link: 'https://example.com/batch-article-backlog',
    title: 'Current canonical backlog article',
  };
  const backlogAdmissionResponse = await fetch(`${base}/api/news/canonical/admit-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: [backlogArticle] }),
  });
  assert.equal(backlogAdmissionResponse.status, 201);
  const backlogAdmission = await backlogAdmissionResponse.json() as Record<string, any>;
  const backlogProjectionId = backlogAdmission.articles[0].canonicalProjectionId as string;
  assert.equal(store.getCanonicalNewsProjectionDetail(backlogProjectionId)?.item.projection.status, 'pending');

  const operatorFailedArticle = {
    ...article,
    id: 'batch-article-operator-failed',
    link: 'https://example.com/batch-article-operator-failed',
    title: 'Operator-owned failed projection',
  };
  const operatorFailedAdmissionResponse = await fetch(`${base}/api/news/canonical/admit-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: [operatorFailedArticle] }),
  });
  const operatorFailedAdmission = await operatorFailedAdmissionResponse.json() as Record<string, any>;
  const operatorFailedProjectionId = operatorFailedAdmission.articles[0].canonicalProjectionId as string;
  db.prepare(`
    UPDATE intel_news_memory_projections
    SET status = 'failed', review_status = 'approved', reviewed_by = 'operator:fixture', error = 'fixture failure'
    WHERE id = ?
  `).run(operatorFailedProjectionId);

  const reconciliationResponse = await fetch(`${base}/api/news/canonical/auto-project-current`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ limit: 20 }),
  });
  assert.equal(reconciliationResponse.status, 200);
  const reconciliation = await reconciliationResponse.json() as Record<string, any>;
  assert.equal(reconciliation.attempted, 1, 'only the current eligible backlog revision is reconciled');
  assert.equal(reconciliation.projected, 1);
  assert.equal(reconciliation.promoted, 1);
  assert.equal(reconciliation.failed, 0);
  assert.equal(reconciliation.remaining, 0);
  const reconciledDetail = store.getCanonicalNewsProjectionDetail(backlogProjectionId);
  assert.equal(reconciledDetail?.item.projection.status, 'projected');
  assert.ok(reconciledDetail?.item.projection.promotionBatchId);
  assert.equal(store.getCanonicalNewsProjectionDetail(rejectedProjectionId)?.item.projection.status, 'skipped', 'automatic reconciliation preserves an operator rejection');
  assert.equal(store.getCanonicalNewsProjectionDetail(operatorFailedProjectionId)?.item.projection.status, 'failed', 'automatic reconciliation preserves an operator-owned failure for manual retry');

  const reconciliationReplayResponse = await fetch(`${base}/api/news/canonical/auto-project-current`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ limit: 20 }),
  });
  const reconciliationReplay = await reconciliationReplayResponse.json() as Record<string, any>;
  assert.equal(reconciliationReplay.attempted, 0, 'server-selected reconciliation is idempotent once current revisions are promoted');
  assert.equal(reconciliationReplay.remaining, 0);

  const attributedTitle = 'Trump: “Paris is going to be a Muslim city very soon”';
  const attributedResponse = await fetch(`${base}/api/news/canonical/auto-project-batch`, {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({topic:'WORLD',articles:[{...article,id:'attributed-headline',link:'https://example.com/attributed-headline',title:attributedTitle}]}),
  });
  const attributed = await attributedResponse.json() as Record<string,any>;
  assert.equal(attributedResponse.status,201);
  assert.equal(attributed.outcomes[0].status,'promoted',JSON.stringify(attributed.diagnostics));
  const attributedDetail=store.getCanonicalNewsProjectionDetail(attributed.articles[0].canonicalProjectionId)!;
  assert.equal(attributedDetail.item.revision.title, 'Trump: "Paris is going to be a Muslim city very soon"');
  assert.ok(attributedDetail.item.projection.promotionBatchId,'the retained normalized title must promote without losing its original wording');
  assert.ok((db.prepare("SELECT display_label FROM intel_world_memory_objects WHERE kind = 'evidence'").all() as {display_label:string}[]).some(row=>row.display_label===attributedDetail.item.revision.title),'promoted evidence keeps the closing quotation mark');

  const denseResponse=await fetch(`${base}/api/news/canonical/auto-project-batch`,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({topic:'WORLD',articles:[{...article,id:'dense-assignment-report',link:'https://example.com/dense-assignment-report',title:'Policy talks cover Ukraine, Russia, Yemen, Iran, Israel, China, Japan, France, Germany, Brazil, India and Australia'}]}),
  });
  const dense=await denseResponse.json() as Record<string,any>;
  assert.equal(dense.outcomes[0].status,'promoted',JSON.stringify(dense.diagnostics));
  const denseDetail=store.getCanonicalNewsProjectionDetail(dense.articles[0].canonicalProjectionId)!;
  const denseBatch=JSON.parse(stagingBatchResult(db,db.prepare('SELECT result_json,result_z FROM intel_world_memory_staging_batches WHERE id = ?').get(denseDetail.item.projection.promotionBatchId) as any)!);
  assert.ok(denseBatch.objects.length>8,'a valid source richer than the legacy cap must promote');
  assert.ok(denseBatch.objects.length<=14);assert.ok(denseBatch.relations.length<=13);

  const oversized = await fetch(`${base}/api/news/canonical/admit-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: Array.from({ length: 61 }, () => article) }),
  });
  assert.equal(oversized.status, 413);

  const oversizedAutomatic = await fetch(`${base}/api/news/canonical/auto-project-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topic: 'WORLD', articles: Array.from({ length: 61 }, () => article) }),
  });
  assert.equal(oversizedAutomatic.status, 413);
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Canonical News batch admission route tests passed.');
