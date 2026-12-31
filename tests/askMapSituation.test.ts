import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { worldViewRevisionText } from '../src/shared/worldViewRevision';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ResearchEngine, ResearchEngineRun, ResearchEvent } from '../src/shared/externalResearch';
import { usedSituation } from '../src/shared/situationUse';
import type { MapSituationPin } from '../src/shared/mapResearch';
import type { WorldScene } from '../src/features/world-map/ui/worldScenes';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-map-situation-'));
Object.assign(process.env, {
  GODS_EYE_DATA_DIR: dir, GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'world'), GODS_EYE_ENV_DIR: path.join(dir, 'env'),
});
const [
  { IntelRuntimeStore }, { ResearchMemoryRetention }, { ResearchService }, { NeuralResearchSources },
  { FeedResearchSourceIndex }, { createWorldMemoryIngressEnvelope }, { planAppMemoryWrite },
  { captureWorldScene, withSituationWatch }, { worldViewItem }, { toggleVerified },
] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/features/ask-ai/server/research/researchMemory'),
  import('../src/features/ask-ai/server/research/researchService'), import('../src/features/ask-ai/server/research/neuralSources'),
  import('../src/features/ask-ai/server/research/feedSources'), import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity'),
  import('../src/platform/memory/adapter/appDataAdapter'), import('../src/features/world-map/ui/worldScenes'),
  import('../src/features/world-map/ui/worldViewsMemory'), import('../src/features/world-map/ui/situation'),
]);
const store = new IntelRuntimeStore(path.join(dir, 'memory.sqlite')), feed = new FeedResearchSourceIndex(':memory:');
try {
  const bases = new Map<string, string>();
  const save = (scene: WorldScene, prohibited = false, allowedApplications?: string[]): MapSituationPin => {
    const plan = planAppMemoryWrite('world-map-views', worldViewItem(scene),
      prohibited ? { memory: { policy: { modelProcessing: 'prohibited' } } } :
        allowedApplications ? { memory: { policy: { allowedApplications } } } : {});
    if (plan.mode !== 'retained') throw Error('Expected a retained saved view');
    if (bases.has(scene.id)) plan.packet.metadata = { ...plan.packet.metadata, worldViewBases: [bases.get(scene.id)] };
    store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
    bases.set(scene.id, createHash('sha256').update(worldViewRevisionText(scene)).digest('hex'));
    const sourceId = plan.packet.id!, source = store.getWorldMemorySourceById(sourceId)!;
    return { objectId: store.projectLibrarySource(sourceId)!.id, sourceId, version: source.contentHash };
  };
  const view = captureWorldScene('Breakwater', { camera: { lat: 1, lng: 10, range: 250_000 }, layers: { newsWorld: true }, cameras: [] });
  const scene = withSituationWatch(view, toggleVerified({
    createdAt: view.savedAt, question: 'Has the channel opened?', words: ['harbourwatch'],
    area: { west: 9, east: 11, south: 0, north: 2 }, verified: [],
  }, { id: 'press', title: 'Unshared article title', url: 'https://example.org/unsent-link' }, new Date()));
  const pin = save(scene);
  const plain = save({ ...view, id: randomUUID() });
  const blocked = save({ ...scene, id: randomUUID(), name: 'Blocked watch' }, true);
  const sources = new NeuralResearchSources(store, async () => null);
  const runs: ResearchEngineRun[] = [];
  let inspect = async (_input: ResearchEngineRun) => 'Synthetic answer';
  const engine: ResearchEngine = {
    id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }),
    login: async () => ({ status: 'unsupported' }), dispose: async () => {},
    run: async input => { runs.push(input); return inspect(input); },
  };
  const service = new ResearchService({
    engines: [engine], neuralSources: sources, memoryRetention: new ResearchMemoryRetention(store), feedSources: feed,
    scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'situation-test',
    invoke: async () => { throw Error('No private grants'); },
  });
  const map = { camera: null, layers: [], points: [], notices: [] };
  const send = async (mapContextId: string, question = 'What is shown?') => {
    const events: ResearchEvent[] = [];
    await service.runFeed({ surface: 'map', engine: 'codex', model: 'fixture', question, selectedIds: [], requestKey: randomUUID(), mapContextId },
      event => events.push(event), new AbortController().signal);
    return events;
  };
  const found = await service.searchIntelContext({ kind: 'memory', query: 'harbourwatch' });
  assert.deepEqual(found.sources.map(item => item.id), [pin.objectId]);
  assert.match(found.sources[0].excerpt, /Has the channel opened\?/);
  assert.match(found.sources[0].excerpt, /1 item marked verified by the operator/);
  assert.doesNotMatch(found.sources[0].excerpt, /Unshared article title|unsent-link/);
  const context = service.mapContexts.put({ ...map, situation: pin });
  assert.equal('situation' in service.mapContexts.get(context)!, false);
  assert.throws(() => service.mapContexts.put({ ...map, situation: { ...pin, question: 'untrusted text' } }));
  assert.throws(() => service.mapContexts.put({ ...map, situation: { ...pin, sourceId: 'wm_app_data_files_x' } }));
  for (const situation of [plain, blocked, { ...pin, version: '0'.repeat(64) }, { ...pin, sourceId: plain.sourceId }]) {
    await assert.rejects(send(service.mapContexts.put({ ...map, situation })), /selected situation/);
  }
  assert.equal(runs.length, 0, 'catalog, context capture and invalid selections never run the engine');

  const completed = (events: ResearchEvent[]) => {
    const last = events.at(-1);
    assert.ok(last?.type === 'completed' && last.state === 'completed', JSON.stringify(last));
  };
  let mapResult: unknown;
  inspect = async run => {
    mapResult = await run.callTool('map_context', {});
    return 'Saved operator judgment [C1].';
  };
  const selected = await send(context);
  completed(selected);
  const first = runs[0];
  assert.match(first.prompt, /Has the channel opened\?/);
  assert.match(first.prompt, /harbourwatch/);
  assert.match(first.prompt, /1 item marked verified by the operator/);
  assert.doesNotMatch(first.prompt, /Unshared article title|unsent-link|Blocked watch/);
  assert.doesNotMatch(JSON.stringify(mapResult), /harbourwatch|Breakwater|selectedSituation/);
  assert.ok(selected.some(event => event.type === 'citation' && event.citation.provider === 'memory' && event.citation.remoteId === pin.objectId));
  await assert.rejects(send(context), /Map state expired/);

  const generic = service.mapContexts.put(map);
  let held: unknown;
  inspect = async run => {
    held = await run.callTool('memory_search', { query: 'harbourwatch' });
    return 'No selection';
  };
  const unrelated = await send(generic);
  completed(unrelated);
  assert.doesNotMatch(runs[1].prompt, /harbourwatch|Breakwater|selectedSituation/);
  assert.doesNotMatch(JSON.stringify(held), /Breakwater|Has the channel opened/);
  assert.equal(unrelated.some(event => event.type === 'citation' && event.citation.remoteId === pin.objectId), false);

  // A direct question about the operator's own record still works through the shared search gate.
  let read: unknown;
  inspect = async run => {
    const matches = await run.callTool('memory_search', { query: 'harbourwatch', ownWork: 'my saved situation' }) as { objects: { id: string }[] };
    const result = await run.callTool('memory_read', { id: matches.objects.find(item => item.id === pin.objectId)!.id }) as { object: { citationId: string } };
    read = result;
    return 'Read the saved situation [' + result.object.citationId + '].';
  };
  completed(await send(generic, 'What did my saved situation say about harbourwatch?'));
  assert.match(JSON.stringify(read), /Has the channel opened\?/);

  function checkRetained(events: ResearchEvent[], applications: string[]) {
    const traces = events.flatMap(event => event.type === 'trace' ? [event.trace] : []);
    const retained = traces.find(trace => trace.tool === 'unified_memory' && trace.memoryObjectId);
    assert.ok(retained?.memoryObjectId, 'missing retained answer ' + JSON.stringify(traces));
    const [parent] = store.parentRecordPolicies([retained.memoryObjectId]);
    assert.ok(parent.live);
    assert.deepEqual(parent.sources[0].policy.allowedApplications, applications);
    assert.equal(usedSituation({ traces }), true);
  }
  checkRetained(selected, ['world-map']);
  const blockedViews = [[], ['global-feed']];
  for (const apps of blockedViews) {
    const denied = save({ ...scene, id: randomUUID(), name: 'Other destination' }, false, apps);
    await assert.rejects(send(service.mapContexts.put({ ...map, situation: denied })), /selected situation/);
  }
  assert.equal(runs.length, 3);
  inspect = async () => 'An explicitly permitted answer [C1].';
  const scoped = save({ ...scene, id: randomUUID(), name: 'Scope test' }, false, ['world-map']);
  checkRetained(await send(service.mapContexts.put({ ...map, situation: scoped })), ['world-map']);

  // A saved answer remains readable by the person. Its contents cannot leak
  // through normal history, previous citations or a renewed native thread.
  const { EncryptedResearchConversationStore } = await import('../src/features/ask-ai/server/research/conversationStore');
  const { createResearchConversationPersistence, chatSoFar } = await import('../src/features/ask-ai/server/research/conversationAdapter');
  const { runFeedWithConversation } = await import('../src/features/ask-ai/server/research/conversationRoutes');
  const file = path.join(dir, 'chats.json');
  const historyStore = new EncryptedResearchConversationStore(file);
  const chats = createResearchConversationPersistence(historyStore);
  const project = chats.createProject('Synthetic chart desk', 'Local');
  const chatId = chats.createConversation(project.id, 'Channel check').id;
  const ask = async (question: string, situation?: MapSituationPin) => {
    const events: ResearchEvent[] = [];
    await runFeedWithConversation(chats, service, {
      surface: 'map', engine: 'codex', model: 'fixture', question, selectedIds: [], requestKey: randomUUID(),
      mapContextId: service.mapContexts.put({ ...map, situation }), conversationId: chatId,
    }, event => events.push(event), new AbortController().signal);
    completed(events);
  };
  inspect = async () => 'An ordinary map answer.';
  await ask('List the layers');
  inspect = async () => 'The pin-only-secret is harbourwatch [C1].';
  await ask('What did I decide?', pin);
  assert.match(chats.getConversation(chatId).turns[1].answer, /pin-only-secret/);
  assert.equal(usedSituation(chats.getConversation(chatId).turns[1]), true);

  const beforeChange = service.mapContexts.put({ ...map, situation: pin });
  const edited = save(withSituationWatch(scene, { ...scene.watch!, words: ['elsewhere'] }));
  assert.equal(edited.objectId, pin.objectId);
  await assert.rejects(send(beforeChange), /selected situation/);
  const beforeRemoval = service.mapContexts.put({ ...map, situation: edited });
  store.deleteWorldMemorySource(edited.sourceId, { reason: 'Fixture withdrawn' });
  await assert.rejects(send(beforeRemoval), /selected situation/);
  inspect = async () => 'No automatic attachment.';
  await ask('What is in view?');
  const persisted = new EncryptedResearchConversationStore(file);
  assert.match(persisted.getConversation(chatId).messages[3].text, /pin-only-secret/);
  for (const output of [JSON.stringify(chats.getContext(chatId)), chatSoFar(persisted.getConversation(chatId)), runs.at(-1)!.prompt]) {
    assert.doesNotMatch(output, /pin-only-secret|harbourwatch|What did I decide|Breakwater/);
    assert.match(output, /ordinary map answer/);
  }
  assert.equal(runs.length, 7);
} finally {
  feed.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
