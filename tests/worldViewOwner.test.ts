import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { WorldViewDeps } from '../src/features/world-map/ui/worldViewsMemory';
import type { WorldScene } from '../src/features/world-map/ui/worldScenes';
import type { WorldMemoryIngestRequest } from '../src/types/worldMemory';

const dir = await mkdtemp(path.join(os.tmpdir(), 'world-view-owner-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: dir, GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'world'), GODS_EYE_ENV_DIR: path.join(dir, 'env') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { registerIntelRuntimeRoutes } = await import('../src/features/intel-search/server/runtime/intelRuntimeRoutes');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const { captureWorldScene, withSituationWatch, writeWorldScenes, readWorldScenes, mutateWorldScenes,
  WORLD_SCENE_KEY } = await import('../src/features/world-map/ui/worldScenes');
const { toggleVerified, answerSituation } = await import('../src/features/world-map/ui/situation');
const { acceptWorldViewRecord, refreshActiveWorldView, retainWorldView, reconcileWorldViews, resolveWorldViewConflict,
  worldViewChangedAt, worldViewSourceId, worldViewRecordRef, worldViewPending, SENT_KEY } = await import('../src/features/world-map/ui/worldViewsMemory');

const store = new IntelRuntimeStore(path.join(dir, 'workspace.sqlite'));
const app = express();
app.use(express.json({ limit: '1mb' }));
const permit: express.RequestHandler = (_req, _res, next) => next();
registerIntelRuntimeRoutes(app, { store, requireLocalMutation: permit, requireSensitiveRead: permit });
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const origin = 'http://127.0.0.1:' + address.port + '/api/world-memory';
const signal = new AbortController().signal;
async function submit(packet: WorldMemoryIngestRequest) {
  const response = await fetch(origin + '/ingest-v2', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createWorldMemoryIngressEnvelope(packet)) });
  const result = await response.json();
  return { status: response.status, result };
}
const reference = (source: string) => worldViewRecordRef(store.projectLibrarySource(source)!)!;
const fetchBody = async (ref: ReturnType<typeof reference>) => {
  const url = origin + '/records/' + ref.recordId + '/source-data?' + new URLSearchParams({ sourceId: ref.sourceId, namespace: ref.namespace });
  const response = await fetch(url);
  assert.equal(response.status, 200);
  return response.json();
};
function device(id: string) {
  const cache = new Map<string, string>(), packets: WorldMemoryIngestRequest[] = [];
  const source = worldViewSourceId(id);
  const deps: WorldViewDeps = {
    storage: { getItem: key => cache.get(key) ?? null, setItem: (key, value) => { cache.set(key, value); } },
    list: async () => [reference(source)], find: async key => reference(key),
    receive: async (ref, decode) => {
      const value = decode(await fetchBody(ref));
      assert.ok(value);
      return { status: 'received', ref, value, contract: 'unified-memory-receive/v1' };
    },
    write: async plan => {
      assert.equal(plan.mode, 'retained');
      packets.push(plan.packet);
      return { status: 'queued' };
    },
    withdraw: async () => assert.fail(), restore: async () => assert.fail(),
  };
  const save = async (scene: WorldScene) => {
    writeWorldScenes(deps.storage, [scene]);
    await retainWorldView(scene, deps);
    return packets.at(-1)!;
  };
  return { deps, packets, save };
}

try {
  // A publication can be re-edited or withdrawn after the local operator
  // makes a decision but before that device delivers its queued view.
  {
    const plain = captureWorldScene('Edition verification', { camera: null, layers: {}, cameras: [] });
    const base = withSituationWatch(plain, { createdAt: plain.savedAt, question: 'Open?', words: ['harbour'],
      verified: [], area: { west: 9, east: 11, south: 0, north: 2 } });
    const source = worldViewSourceId(base.id), a = device(base.id);
    assert.equal((await submit(await a.save(base))).status, 201);
    await acceptWorldViewRecord(base, reference(source), signal, a.deps);
    const observe = (key: string) => {
      const title = 'Port changes timetable ' + key, url = 'https://example.test/' + key;
      const item = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'test-editions', externalId: key,
        url, title, publisher: 'Harbour News', publishedAt: new Date().toISOString(), topic: 'WORLD' });
      store.reviewCanonicalNewsProjection(item.projection.id, { decision: 'approve' });
      store.promoteCanonicalNewsProjection(item.projection.id);
      return { point: { id: key, title, url, canonicalArticleId: item.article.id, canonicalRevisionId: item.revision.id },
        withdraw: () => store.reviewCanonicalNewsProjection(item.projection.id, { decision: 'revoke', reason: 'Test withdrawal' }) };
    };
    const first = observe('first');
    const marked = withSituationWatch(base, toggleVerified(base.watch!, first.point));
    assert.equal((await submit(await a.save(marked))).status, 201);
    const saved = reference(source);
    await acceptWorldViewRecord(marked, saved, signal, a.deps);
    const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
    const worker = new WorldMemoryReadService(store);
    try {
      const read = await worker.reviewEvidence({ record: { id: saved.recordId, sourceId: source, payloadNamespace: saved.namespace },
        articles: [first.point.canonicalArticleId], media: [] }, signal);
      assert.equal(read?.record?.selectedSource, source);
      assert.equal(read?.articles[0].status, 'available');
      assert.deepEqual(read?.media, []);
    } finally { worker.close(); }
    const late = observe('late');
    const edit = withSituationWatch(marked, toggleVerified(marked.watch!, late.point));
    const queued = await a.save(edit);
    late.withdraw();
    assert.equal((await submit(queued)).status, 409);
    assert.deepEqual((await fetchBody(reference(source))).content.data.scene, marked);
    first.withdraw();
    const question = withSituationWatch(marked, { ...marked.watch!, question: 'New question?' });
    assert.equal((await submit(await a.save(question))).status, 201);
    await acceptWorldViewRecord(question, reference(source), signal, a.deps);
    const cleared = withSituationWatch(question, { ...question.watch!, verified: [] });
    assert.equal((await submit(await a.save(cleared))).status, 201);
  }
  for (const skew of [0, 30_000]) for (const reverse of [false, true]) {
    const plain = captureWorldScene('Synthetic port', { camera: null, layers: {}, cameras: [] });
    const base = withSituationWatch(plain, { createdAt: plain.savedAt, question: 'Open?', words: ['harbour'],
      verified: [], area: { west: 9, east: 11, south: 0, north: 2 } });
    const source = worldViewSourceId(base.id), a = device(base.id), b = device(base.id);
    const initial = await a.save(base);
    assert.equal((await submit(initial)).status, 201);
    const original = reference(source);
    // Simulate an initial write with its confirmation still in flight.
    const mark = withSituationWatch(base, toggleVerified(base.watch!, {
      id: 'a', title: 'Synthetic evidence', url: 'https://example.org/a',
    }, new Date(0)), new Date(0));
    const first = await a.save(mark);
    assert.deepEqual(await refreshActiveWorldView(mark, signal, a.deps), mark);
    assert.ok(worldViewPending(a.deps.storage, mark));
    await acceptWorldViewRecord(base, original, signal, b.deps);
    const answer = withSituationWatch(base, answerSituation(base.watch!, 'yes', new Date(0)),
      new Date(worldViewChangedAt(mark) + skew));
    const second = await b.save(answer);
    const [winner, loser] = reverse ? [second, first] : [first, second];
    assert.equal((await submit(winner)).status, 201);
    assert.equal((await submit(loser)).status, 409);
    const committed = reverse ? answer : mark, draft = reverse ? mark : answer;
    assert.deepEqual((await fetchBody(reference(source))).content.data.scene, committed);
    const client = reverse ? a : b;
    assert.deepEqual(readWorldScenes(client.deps.storage), [draft]);
    const { conflicts } = await reconcileWorldViews([draft], client.deps);
    assert.equal(conflicts.length, 1);
    const choice = await resolveWorldViewConflict(conflicts[0], reverse ? 'memory' : 'local', true, client.deps);
    assert.equal(choice.scene.watch?.answer, 'yes');
    assert.equal(choice.scene.watch?.verified.length, 1);
    assert.equal((await submit(client.packets.at(-1)!)).status, 201);
    assert.deepEqual((await fetchBody(reference(source))).content.data.scene, choice.scene);
    assert.equal((await submit(loser)).status, 409, 'an old delivery cannot undo resolution');
    const refreshed = await reconcileWorldViews([choice.scene], { ...client.deps, list: async () => [],
      byIds: async ids => { assert.deepEqual(ids, [original.recordId]); return [reference(source)]; } });
    assert.equal(refreshed.failed, 0);
  }

  // Device A has confirmed rev1. Device B commits a new mark at rev2. While A's panel
  // reconciles the new canonical body, another renderer on A finishes an edit derived
  // from rev1. It owns the scene lock first but queues delivery behind reconciliation.
  {
    const plain = captureWorldScene('Two windows', { camera: null, layers: {}, cameras: [] });
    const base = withSituationWatch(plain, { createdAt: plain.savedAt, question: 'Open?', words: ['port'],
      verified: [], area: { west: 9, east: 11, south: 0, north: 2 } });
    const source = worldViewSourceId(base.id), a = device(base.id), b = device(base.id);
    assert.equal((await submit(await a.save(base))).status, 201);
    const original = reference(source);
    await acceptWorldViewRecord(base, original, signal, a.deps);
    await acceptWorldViewRecord(base, original, signal, b.deps);
    const remote = withSituationWatch(base, toggleVerified(base.watch!, {
      id: 'remote-mark', title: 'New report', url: 'https://example.org/remote',
    }, new Date(0)), new Date(0));
    const authorized = await b.save(remote);
    assert.equal((await submit(authorized)).status, 201);
    const draft = withSituationWatch(base, answerSituation(base.watch!, 'no', new Date(0)),
      new Date(worldViewChangedAt(remote) + 60_000));
    const queues = new Map<string, Promise<unknown>>();
    let entered!: () => void;
    const reconciling = new Promise<void>(resolve => { entered = resolve; });
    const locks = { request(name: string, work: () => unknown) {
      const operation = (queues.get(name) || Promise.resolve()).then(() => {
        const result = work();
        if (name === SENT_KEY) entered();
        return result;
      });
      queues.set(name, operation.catch(() => undefined));
      return operation;
    } } as unknown as Pick<LockManager, 'request'>;
    const deps = { ...a.deps, locks };
    const editing = locks.request(WORLD_SCENE_KEY, async () => {
      await reconciling;
      mutateWorldScenes(deps.storage, current => {
        assert.deepEqual(current, [base]);
        return [draft];
      });
    }).then(() => retainWorldView(draft, deps));
    const [opening] = await Promise.all([reconcileWorldViews([base], deps), editing]);
    assert.deepEqual(opening.updated, []);
    assert.deepEqual(readWorldScenes(deps.storage), [draft]);
    const outgoing = a.packets.at(-1)!;
    assert.equal(a.packets.length, 2);
    assert.deepEqual(outgoing.metadata?.worldViewBases, authorized.metadata?.worldViewBases,
      'both independent edits name exactly rev1, even though reconciliation read rev2 before delivery');
    assert.equal((await submit(outgoing)).status, 409);
    assert.deepEqual((await fetchBody(reference(source))).content.data.scene, remote);
    const review = await reconcileWorldViews([draft], deps);
    assert.deepEqual(review.conflicts.map(pair => [pair.local, pair.memory]), [[draft, remote]]);
  }
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  store.close();
  await rm(dir, { recursive: true, force: true });
}
