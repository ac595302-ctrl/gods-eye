import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { WorldMemoryReadService, nextWorldMemoryJob } from '../src/platform/memory/server/worldMemoryReadService';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-memory-reader-'));
const previous = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(dir, 'memory');
const store = new IntelRuntimeStore(path.join(dir, 'runtime.sqlite'));
const reader = new WorldMemoryReadService(store);
try {
  store.upsertWorldMemoryObject({ id: 'a', kind: 'entity', displayLabel: 'Reader Alice', subtype: 'person', reviewStatus: 'verified' });
  store.upsertWorldMemoryObject({ id: 'b', kind: 'claim', displayLabel: 'Reader claim', reviewStatus: 'verified' });
  store.upsertWorldMemoryRelation({ id: 'ab', sourceObjectId: 'a', targetObjectId: 'b', relationType: 'linked_to', confidence: 0, status: 'verified' });
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const page = await reader.graph({ limit: 100, policyProfile: 'investigative' });
  clearInterval(timer);
  assert.ok(ticks > 0, 'main event loop stays responsive while the worker opens/reads');
  assert.equal(page.counts.returnedNodes, 2);
  assert.equal(page.edges[0].weight, 0);
  assert.deepEqual(await reader.graph({ limit: 100, policyProfile: 'investigative' }),page,'An unchanged repeat read reuses the exact canonical page');
  const edges = await reader.edges({ objectIds: ['a'], graphRevision: page.graphRevision });
  assert.equal(edges.edges[0].id, 'ab');
  const status = await reader.status();
  assert.equal(status.objectCount, 2);
  assert.deepEqual(await reader.catalog({ query: 'Reader', includeRelations: true, includeTotal: false, limit: 1 }),
    store.listWorldMemoryObjects({ query: 'Reader', includeRelations: true, includeTotal: false, limit: 1 }),
    'worker catalog preserves policy, counts, relation projection and snapshot revision');
  assert.deepEqual(await reader.objectsByIds(['b', 'a', 'missing']), {
    objects: store.listWorldMemoryObjectsByIds(['b', 'a', 'missing']), graphRevision: store.getWorldMemoryGraphRevision(),
  }, 'by-ID worker reads retain requested order and canonical record semantics');
  assert.equal(status.storageRoot, store.getWorldMemoryStatus().storageRoot);
  store.upsertWorldMemoryObject({ id: 'c', kind: 'entity', displayLabel: 'Reader Carol', reviewStatus: 'verified' });
  assert.equal((await reader.status()).objectCount, 3, 'read worker sees a committed writer mutation');
  assert.equal((await reader.graph({limit:100,policyProfile:'investigative'})).counts.returnedNodes,3,'Committed writes invalidate repeat-read cache');
  (store as any).db.prepare("UPDATE intel_world_memory_objects SET review_status='rejected',revision=revision+1 WHERE id='c'").run();
  assert.equal((await reader.graph({limit:100,policyProfile:'investigative'})).counts.returnedNodes,2,'A newly rejected record cannot survive in the repeat-read cache');
  (store as any).db.prepare("UPDATE intel_world_memory_objects SET review_status='verified',revision=revision+1 WHERE id='c'").run();
  // Background intake commits many times a minute: a batch's first page is read at the current revision and names it;
  // only a page that continues a batch needs the revision the batch began with (26 Nov 2026).
  const currentRevision = (await reader.edges({ objectIds: ['a'], graphRevision: page.graphRevision })).graphRevision;
  assert.notEqual(currentRevision, page.graphRevision);
  await assert.rejects(reader.edges({ objectIds: ['a'], graphRevision: page.graphRevision, offset: 1 }), (error: any) => error.statusCode === 409);
  assert.equal((await reader.graph({ sourceIds: [], limit: 100 })).counts.returnedNodes, 0);
  const results = await Promise.all(Array.from({ length: 5 }, () => reader.graph({ limit: 100 })));
  assert.equal(results.length, 5, 'serialized concurrent readers all settle');
  const cancelled = new AbortController();
  const activeRead = reader.catalog({ limit: 100 }, cancelled.signal);
  const survivor = reader.graph({ limit: 100 });
  cancelled.abort(new DOMException('Fixture disconnect', 'AbortError'));
  await assert.rejects(activeRead, (error: any) => error.name === 'AbortError');
  assert.equal((await survivor).counts.returnedNodes, 3, 'active cancellation does not reject unrelated queued reads');
  const queuedAbort = new AbortController();
  const first = reader.graph({ limit: 100 });
  const queued = reader.objectsByIds(['a'], queuedAbort.signal);
  queuedAbort.abort();
  await assert.rejects(queued, (error: any) => error.name === 'AbortError');
  await first;
  // F-022: a short read queued behind a whole-corpus scan that has not started runs first; a running scan is not interrupted.
  assert.equal(nextWorldMemoryJob([{operation:'coverage'},{operation:'flowSummary'},{operation:'sources'},{operation:'graph'}]),2,'the oldest short read goes first');
  assert.equal(nextWorldMemoryJob([{operation:'coverage'},{operation:'libraryReconcilePlan'}]),0,'scans keep their order when nothing short waits');
  const order:string[]=[];
  await Promise.all([reader.graph({limit:100}).then(()=>order.push('graph')),reader.worldView('coverage').then(()=>order.push('coverage')),reader.worldView('sources',{}).then(()=>order.push('sources'))]);
  // Since 30 Nov 2026 scans, graph pages and short reads each have their own connection, so none waits for another.
  assert.deepEqual([...order].sort(),['coverage','graph','sources']);
  const lanes=[(reader as any).short,(reader as any).long,(reader as any).graphs];assert.equal(new Set(lanes).size,3);assert.ok(lanes.every(lane=>lane.worker),'each kind of read opened its own connection');
  // Idle readers let a script end by itself; the store closes them in the app (22 Dec 2026: tests waited five minutes at their end).
  assert.ok(!process.getActiveResourcesInfo().includes('MessagePort'),'an idle reader does not keep the process alive');
  assert.ok(lanes.every(lane=>lane.worker.resourceLimits.maxYoungGenerationSizeMb===8&&lane.worker.resourceLimits.maxOldGenerationSizeMb===512),'each reader has small limits');
  assert.equal((reader as any).long.keepAliveMs(),60_000);assert.equal((reader as any).short.keepAliveMs(),60_000,'nobody uses the app: the reader of the screens ends after a minute too');
  // The person has left (server/power/idleMemory.ts): readers without work end, and the next read starts one.
  const busy=reader.worldView('coverage');reader.trim();assert.ok(lanes[1].worker,'a reader at work goes on');await busy;
  reader.trim();assert.ok(lanes.every(lane=>!lane.worker));assert.ok(await reader.worldView('sources',{}),'the next read opens a reader again');
  reader.close();
  await assert.rejects(reader.graph({}), /closed/);
  await assert.rejects(reader.catalog({}), /closed/);
  await assert.rejects(reader.objectsByIds(['a']), /closed/);
} finally {
  reader.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true });
  if (previous == null) delete process.env.GODS_EYE_WORLD_MEMORY_DIR; else process.env.GODS_EYE_WORLD_MEMORY_DIR = previous;
}
console.log('World Memory read worker lifecycle and snapshot tests passed.');
