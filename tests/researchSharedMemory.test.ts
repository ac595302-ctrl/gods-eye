import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import type { ResearchEngine, ResearchEngineRun, ResearchEvent } from '../src/shared/externalResearch';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-research-memory-'));
process.env.GODS_EYE_DATA_DIR = path.join(root, 'data');
process.env.GODS_EYE_WORKSPACE_DB = path.join(root, 'workspace.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world');
process.env.GODS_EYE_ENV_DIR = path.join(root, 'env');
const [{ IntelRuntimeStore }, { ResearchMemoryRetention }, { ResearchService }, { NeuralResearchSources }, { FeedResearchSourceIndex }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/features/ask-ai/server/research/researchMemory'),
  import('../src/features/ask-ai/server/research/researchService'), import('../src/features/ask-ai/server/research/neuralSources'), import('../src/features/ask-ai/server/research/feedSources'),
]);
const database = path.join(root, 'memory.sqlite');
let memory = new IntelRuntimeStore(database), retention = new ResearchMemoryRetention(memory);
const source = { citation: { id: 'C1', provider: 'news' as const, remoteId: 'harbor', title: 'Harbor quarantine inspection', url: 'https://example.test/harbor?utm_source=feed', author: 'Fixture publisher', date: '2026-10-21T12:00:00Z' }, excerpt: 'The Harbor North authority reopened berth seven after an inspection. The cause remains under review.', coverage: 'publisher_page_excerpt' };
const input = { surface: 'feed', engine: 'codex', model: 'fixture', question: 'What did the Harbor North inspection establish?', answer: 'The source reports reopening berth seven, with the cause still under review [C1].\n```godseye-scene\nreturn {html:"never index this program",state:{}};\n```', evidence: [source] };
const feed = new FeedResearchSourceIndex(':memory:');
let inspect: (input: ResearchEngineRun) => Promise<string> = async () => '';
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {}, run: input => inspect(input) };
const createService = (owner = retention, neuralSources=new NeuralResearchSources(memory)) => new ResearchService({ engines: [engine], neuralSources, memoryRetention: owner, feedSources: feed, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'shared-fixture', invoke: async () => { throw Error('No private grants.'); } });
try {
  const first = retention.retainCompleted(input);
  assert.equal(first.status, 'retained'); assert.equal(first.sourceCount, 1);
  const analysis = memory.getWorldMemoryObject(first.objectId!)!;
  assert.equal(analysis.reviewStatus, 'unreviewed'); assert.equal(analysis.epistemicClass, 'model_inference');
  assert.doesNotMatch(analysis.description, /never index this program/);
  const revision = memory.getWorldMemoryGraphRevision();
  const replay = retention.retainCompleted({ ...input, surface: 'intel' });
  assert.equal(replay.objectId, first.objectId); assert.equal(memory.getWorldMemoryGraphRevision(), revision, 'identical cross-surface replay does not mutate the graph');
  assert.equal(memory.listWorldMemoryObjects({ limit: 100, policyProfile: 'investigative' }).objects.length, 2);
  assert.equal(memory.listWorldMemoryObjects({ limit: 100, policyProfile: 'factual-default' }).objects.length, 0, 'unreviewed model output is not a reviewed fact');
  const privateInput = { ...input, surface: 'intel', privateContext: true, privateRetentionChosen: true };
  const privateAnalysis = retention.retainCompleted(privateInput);
  assert.equal(privateAnalysis.status, 'retained');
  assert.notEqual(privateAnalysis.objectId, first.objectId, 'the same text and public citations do not give a private turn the public record');
  const savedPrivate = memory.getWorldMemoryObject(privateAnalysis.objectId!)!;
  assert.equal(savedPrivate.sensitivity, 'sensitive');
  assert.equal(savedPrivate.metadata.privateTurn, true);
  const privatePolicy = memory.parentRecordPolicies([savedPrivate.id])[0].sources?.[0].policy;
  assert.deepEqual(privatePolicy?.allowedApplications, ['intel-search']);
  assert.equal(privatePolicy?.exportPolicy, 'prohibited');
  assert.equal(privatePolicy?.modelProcessing, 'local_only');
  assert.equal(retention.retainCompleted(privateInput).objectId, savedPrivate.id, 'a retry in the same private scope reuses its own record');
  const otherSurface = retention.retainCompleted({ ...privateInput, surface: 'neural' });
  assert.notEqual(otherSurface.objectId, savedPrivate.id, 'a different originating surface needs its own private grant');
  assert.equal(memory.getWorldMemoryObject(first.objectId!)?.id, first.objectId, 'the earlier public result is preserved');
  const originalSource = memory.listWorldMemoryObjects({ query: 'Harbor quarantine', limit: 10, policyProfile: 'investigative' }).objects[0];
  const sourceVersion = String(originalSource.metadata.retainedContentHash);
  retention.retainCompleted({ ...input, evidence: [{ ...source, citation: { ...source.citation, url: 'https://example.test/harbor' } }] });
  assert.equal(memory.listWorldMemoryObjects({ limit: 100, policyProfile: 'investigative' }).objects.filter(object => object.subtype === 'research_source_receipt').length, 1, 'tracking variants share one evidence identity');
  retention.retainCompleted({ ...input, evidence: [{ ...source, excerpt: '', coverage: 'native_public_link_only' }] });
  assert.equal(memory.getWorldMemoryObject(originalSource.id)!.metadata.retainedContentHash, sourceVersion, 'link-only reuse does not replace an inspected excerpt');
  assert.equal(retention.retainCompleted({ ...input, privateContext: true }).status, 'skipped');
  assert.equal(retention.retainCompleted({ ...input, evidence: [] }).status, 'skipped');
  assert.equal(retention.retainCompleted({ ...input, evidence: [{ ...source, citation: { ...source.citation, url: 'http://127.0.0.1/private' } }] }).status, 'skipped');
  memory.close(); memory = new IntelRuntimeStore(database); retention = new ResearchMemoryRetention(memory);
  assert.match(new NeuralResearchSources(memory).read(first.objectId!, {})!.object.description, /cause still under review/);

  const service = createService();
  const context = service.mapContexts.put({ camera: { lat: 30, lng: -97, range: 1000 }, layers: [], points: [], notices: [] });
  for (const surface of ['intel', 'feed', 'map', 'neural', 'stock'] as const) {
    inspect = async run => {
      const search = surface === 'neural' ? 'neural_search' : 'memory_search', read = surface === 'neural' ? 'neural_read' : 'memory_read';
      assert.ok(run.tools.some(tool => tool.name === search));
      if (surface === 'intel') assert.doesNotMatch(run.prompt, /This is a Neural Map turn|CURRENT MAP FOUNDATION/);
      if (surface === 'map') assert.match(run.prompt, /CURRENT MAP FOUNDATION/);
      const found = await run.callTool(search, { query: 'Harbor North inspection establish' }) as any;
      const object = found.objects.find((item: any) => item.id === first.objectId); assert.ok(object, surface + ' finds the same retained analysis after restart');
      const result = await run.callTool(read, { id: object.id }) as any;
      assert.match(result.object.excerpt, /cause still under review/); assert.match(result.object.excerpt, /model_inference/);
      assert.ok(result.relations.some((edge: any) => edge.type === 'derived_from'));
      return `The retained analysis remains provisional [${result.object.citationId}].`;
    };
    const events: ResearchEvent[] = [];
    await service.runFeed({ surface:surface==='stock'?'feed':surface, engine: 'codex', model: 'fixture', question: 'Recall the Harbor North inspection analysis', selectedIds: [], requestKey: randomUUID(), ...(surface === 'stock' ? {deskContext:{desk:'stock',symbol:'SPY',watchlist:['SPY']}} : {}), ...(surface === 'map' ? { mapContextId: context } : {}), ...(surface === 'neural' ? { neuralScope: {} } : {}) }, event => events.push(event), new AbortController().signal);
    assert.equal((events.at(-1) as any).state, 'completed', JSON.stringify(events.at(-1)));
    assert.ok(events.some(event => event.type === 'trace' && event.trace.tool === 'unified_memory' && event.trace.state === 'completed'));
  }
  inspect = async run => {
    const found = await run.callTool('neural_search', { query: 'Harbor' }) as any; assert.equal(found.objects.length, 0);
    return 'This explicitly isolated scope has no admitted records.';
  };
  await service.runFeed({ surface: 'neural', engine: 'codex', model: 'fixture', question: 'Harbor', selectedIds: [], neuralScope: { sourceIds: [] }, requestKey: randomUUID() }, () => {}, new AbortController().signal);
  const accountSources=new NeuralResearchSources(memory);
  const readAccount=accountSources.read.bind(accountSources);
  let changed=false;
  accountSources.read=(id,scope)=>{
    const held=readAccount(id,scope);
    if(!held)return held;
    return {...held,graphRevision:held.graphRevision+1,object:changed?
      {...held.object,revision:held.object.revision+1,description:'NEW EDITION SHOULD NOT BE READ'}:held.object};
  };
  inspect = async run => {
    assert.ok(run.tools.some(tool => tool.name === 'memory_search'));
    const found = await run.callTool('memory_search', { query: 'Harbor North inspection establish' }) as any;
    const object = found.objects.find((item: any) => item.id === first.objectId); assert.ok(object);
    const result = await run.callTool('memory_read', { id: object.id }) as any;
    assert.match(result.object.description, /cause still under review/);
    assert.equal(result.object.citationId,object.citationId,'unrelated graph changes keep this edition eligible');
    changed=true;
    await assert.rejects(run.callTool('memory_read',{id:object.id,textOffset:1}),/cited record changed/i);
    changed=false;
    return `The shared record is unreviewed analysis [${result.object.citationId}].`;
  };
  const accountEvents: ResearchEvent[] = [];
  await createService(retention,accountSources).run({ engine: 'codex', model: 'fixture', question: 'Recall the Harbor North inspection', requestKey: randomUUID(), scope: { providers: [], dateFrom: '2026-10-01', dateTo: '2026-10-21', allowExternalProcessing: true } }, event => accountEvents.push(event), new AbortController().signal);
  assert.equal((accountEvents.at(-1) as any).state, 'completed', JSON.stringify(accountEvents.at(-1)));

  inspect = async run => { run.onNativeWebCitation?.({ id: 'W1', provider: 'news', remoteId: 'new-evidence', title: 'New Harbor public receipt', url: 'https://example.test/new-harbor' }); return 'A new public receipt is available [Public source](https://example.test/new-harbor).'; };
  await service.runFeed({ surface: 'intel', engine: 'codex', model: 'fixture', question: 'Inspect new Harbor public reporting', selectedIds: [], requestKey: randomUUID() }, () => {}, new AbortController().signal);
  assert.ok(memory.listWorldMemoryObjects({ query: 'New Harbor public receipt', limit: 10, policyProfile: 'investigative' }).objects.length, 'actual service completion writes the public receipt');
  // A universal handoff sends canonical IDs and pins, not Feed article IDs or a copied attachment.
  const [parent]=memory.parentRecordPolicies([originalSource.id]);
  assert.ok(parent.live);
  const selection=[{objectId:parent.objectId,expectedRevision:parent.revision,
    expectedSources:parent.sources.map(({sourceId,version})=>({sourceId,version}))}];
  for(const purpose of [undefined,'report'] as const){
    const events: ResearchEvent[]=[];
    inspect=async run=>{
      assert.match(run.prompt,/SELECTED CANONICAL MEMORY/);
      const result=await run.callTool('memory_read',{id:parent.objectId}) as any;
      assert.ok(result.object?.citationId,'the exact approved record can be read directly');
      return `The selected retained source is available [${result.object.citationId}].`;
    };
    await service.runFeed({surface:'intel',purpose,engine:'codex',model:'fixture',question:'Read the canonical handoff.',selectedIds:[],memorySelection:selection,requestKey:randomUUID()},event=>events.push(event),new AbortController().signal);
    assert.equal((events.at(-1) as any).state,'completed',JSON.stringify(events.at(-1)));
  }
  let called=false;
  inspect=async()=>{called=true;throw Error('A stale handoff must stop before inference.');};
  const invalidEvents: ResearchEvent[]=[];
  await service.runFeed({surface:'intel',engine:'codex',model:'fixture',question:'Do not run on a replaced source.',selectedIds:[],memorySelection:[{...selection[0],expectedRevision:parent.revision+1}],requestKey:randomUUID()},event=>invalidEvents.push(event),new AbortController().signal);
  assert.equal(called,false);
  assert.match(JSON.stringify(invalidEvents.at(-1)),/changed or are unavailable/);
  const unreadEvents: ResearchEvent[]=[];
  inspect=async()=> 'This report guessed from a title alone.';
  await service.runFeed({surface:'intel',purpose:'report',engine:'codex',model:'fixture',question:'Require a source read.',selectedIds:[],memorySelection:selection,requestKey:randomUUID()},event=>unreadEvents.push(event),new AbortController().signal);
  assert.match(JSON.stringify(unreadEvents.at(-1)),/did not read the selected Memory evidence/);

  const staleReadEvents: ResearchEvent[] = [];
  inspect = async run => {
    const found = await run.callTool('memory_search', { query: 'Harbor North inspection establish' }) as any;
    const object = found.objects.find((item: any) => item.id === first.objectId);
    const result = await run.callTool('memory_read', { id: object.id }) as any;
    memory.upsertWorldMemoryObject({ ...memory.getWorldMemoryObject(first.objectId!)!, description: 'A later operator correction, after this source read.' });
    return `This answer used the earlier retained inspection analysis [${result.object.citationId}].`;
  };
  await service.runFeed({ surface: 'intel', engine: 'codex', model: 'fixture', question: 'Which version supported this inspection answer?', selectedIds: [], requestKey: randomUUID() }, event => staleReadEvents.push(event), new AbortController().signal);
  assert.equal((staleReadEvents.at(-1) as any).state, 'completed', 'the answer is still available in its originating chat');
  assert.ok(staleReadEvents.some(event => event.type === 'trace' && event.trace.tool === 'unified_memory' && /read-time revision/.test(event.trace.summary)));
  assert.equal(memory.listWorldMemoryObjects({ query: 'Which version supported this inspection answer', limit: 10, policyProfile: 'investigative' }).objects.length, 0, 'the stale answer cannot be saved with a newer record revision');
  // A record that moves on without other words (a topic is tagged, a report joins it) keeps the answer: what was read stands.
  const movedEvents: ResearchEvent[] = [];
  inspect = async run => {
    const found = await run.callTool('memory_search', { query: 'Harbor North inspection establish' }) as any;
    const object = found.objects.find((item: any) => item.id === first.objectId);
    const result = await run.callTool('memory_read', { id: object.id }) as any;
    (memory as any).db.prepare("UPDATE intel_world_memory_objects SET revision=revision+3,metadata_json=json_set(metadata_json,'$.tagged','x') WHERE id=?").run(first.objectId);
    return `This answer used the inspection analysis, which was tagged meanwhile [${result.object.citationId}].`;
  };
  await service.runFeed({ surface: 'intel', engine: 'codex', model: 'fixture', question: 'Does a tag added meanwhile lose this answer?', selectedIds: [], requestKey: randomUUID() }, event => movedEvents.push(event), new AbortController().signal);
  assert.ok(!movedEvents.some(event => event.type === 'trace' && /read-time revision/.test(event.trace.summary || '')));
  assert.equal(memory.listWorldMemoryObjects({ query: 'Does a tag added meanwhile lose this answer', limit: 10, policyProfile: 'investigative' }).objects.length, 1, 'the answer is kept');
  const observations = [1, 2].map(index => ({ citation: {id:'C'+index, provider:'map' as const,
    remoteId:'live:map:weather:23:-82:' + (10*index), title:'Local weather', url:'https://example.test/weather',
    author:'Weather service', date:'2026-12-10T17:18:19Z'}, excerpt:'Observed reading '+index, coverage:'live_map_layer' }));
  const retainedMap = retention.retainCompleted({...input, question:'What changed between the two observation radii?',
    answer:'The observations cover different distances [C1] [C2].', evidence:observations});
  assert.equal(retainedMap.sourceCount,2,'two map reads at one provider URL must retain separate evidence');
  const beforeFailure = memory.getWorldMemoryGraphRevision();
  inspect = async () => { throw Error('Synthetic provider failure'); };
  await service.runFeed({ surface: 'intel', engine: 'codex', model: 'fixture', question: 'Do not retain a failed answer', selectedIds: [], requestKey: randomUUID() }, () => {}, new AbortController().signal);
  assert.equal(memory.getWorldMemoryGraphRevision(), beforeFailure);
  const broken = createService({ retainCompleted() { throw Error('Synthetic retention failure'); } } as unknown as InstanceType<typeof ResearchMemoryRetention>);
  inspect = async run => { run.onNativeWebCitation?.({ id: 'W1', provider: 'news', remoteId: 'bounded', title: 'Public receipt', url: 'https://example.test/receipt' }); return 'The answer remains available [source](https://example.test/receipt).'; };
  const failedRetention: ResearchEvent[] = [];
  await broken.runFeed({ surface: 'intel', engine: 'codex', model: 'fixture', question: 'Preserve the answer on retention failure', selectedIds: [], requestKey: randomUUID() }, event => failedRetention.push(event), new AbortController().signal);
  assert.equal((failedRetention.at(-1) as any).state, 'completed');
  assert.ok(failedRetention.some(event => event.type === 'trace' && event.trace.tool === 'unified_memory' && event.trace.state === 'failed'));
  await broken.dispose();
  await service.dispose();

  memory.upsertWorldMemoryObject({ ...memory.getWorldMemoryObject(originalSource.id)!, reviewStatus: 'rejected' });
  assert.equal(retention.retainCompleted({ ...input, answer: 'A changed hypothesis [C1].' }).status, 'skipped');
  assert.equal(new NeuralResearchSources(memory).read(originalSource.id, {}), null);
} finally { feed.close(); memory.close(); fs.rmSync(root, { recursive: true, force: true }); }
console.log('Completed research crosses real canonical persistence, restart and independent Codex surface reads, with deduplication, citations, status, private-source and removal boundaries.');
