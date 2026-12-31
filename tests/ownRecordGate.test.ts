import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ResearchEngine, ResearchEngineRun, ResearchEvent } from '../src/shared/externalResearch';

// F-465: an answer about a public topic does not get the person's own records (notes, reports, chats); a question about
// their own work, or a record they attached, does, and the sources say it is theirs. Synthetic records; a mock engine.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'own-record-gate-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: path.join(root, 'data'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'), GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_ENV_DIR: path.join(root, 'env') });
const [{ IntelRuntimeStore }, { ResearchMemoryRetention }, { ResearchService }, { NeuralResearchSources }, { FeedResearchSourceIndex }, { planAppMemoryWrite }, { createWorldMemoryIngressEnvelope }, { APP_MEMORY_RECORD_TYPES, APP_MEMORY_RECORD_OWNER }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/features/ask-ai/server/research/researchMemory'), import('../src/features/ask-ai/server/research/researchService'),
  import('../src/features/ask-ai/server/research/neuralSources'), import('../src/features/ask-ai/server/research/feedSources'), import('../src/platform/memory/adapter/appDataAdapter'),
  import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity'), import('../src/shared/memoryRecordContracts')]);
const memory = new IntelRuntimeStore(path.join(root, 'memory.sqlite')), retention = new ResearchMemoryRetention(memory), db = (memory as any).db;
const feed = new FeedResearchSourceIndex(':memory:');
let inspect: (input: ResearchEngineRun) => Promise<string> = async () => '';
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {}, run: input => inspect(input) };
const service = new ResearchService({ engines: [engine], neuralSources: new NeuralResearchSources(memory), memoryRetention: retention, feedSources: feed, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'own-fixture', invoke: async () => { throw Error('No private grants.'); } });
const keep = (feature: string, id: string, record: keyof typeof APP_MEMORY_RECORD_TYPES, title: string, text: string, labels: string[] = []) => {
  const plan = planAppMemoryWrite(feature, { id, type: record, scope: feature + ':' + id, timestamp: Date.now(), content: { title, text, data: { text, summary: text } } } as never, { memory: { record, labels, policy: { modelProcessing: 'allowed', exportPolicy: 'restricted', retention: 'indefinite' } } } as never);
  if (plan.mode !== 'retained') throw Error('expected a retained record');
  return String((memory.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as { objectId?: string }).objectId);
};
const ask = async (question: string, run: (input: ResearchEngineRun) => Promise<string>, more: Record<string, unknown> = {}) => {
  const events: ResearchEvent[] = [];
  inspect = run;
  await service.runFeed({ surface: 'intel', engine: 'codex', model: 'fixture', question, selectedIds: [], requestKey: randomUUID(), ...more } as never, event => events.push(event), new AbortController().signal);
  assert.equal((events.at(-1) as any).state, 'completed', JSON.stringify(events.at(-1)));
  return { events, citations: events.flatMap(event => event.type === 'citation' ? [event.citation] : []), traces: events.flatMap(event => event.type === 'trace' ? [event.trace.summary] : []), all: JSON.stringify(events) };
};
try {
  assert.deepEqual(Object.keys(APP_MEMORY_RECORD_OWNER).sort(), Object.keys(APP_MEMORY_RECORD_TYPES).sort(), 'every record type says whose it is');
  const note = keep('notepad', 'n1', 'note', 'Orbit model release plan for Harborlight', 'Harborlight must move to the Orbit model after its release. Ask Dana about the budget.');
  const chat = keep('ask-ai', 'c1', 'research_conversation', 'Orbit model release and Harborlight', 'We compared the Orbit model release with the Harborlight schedule.');
  const wire = keep('flash-wire', 'w1', 'wire_event', 'Orbit model release announced', 'The maker announced the Orbit model release for Tuesday. Prices stay the same.');
  const hidden = /Harborlight|Dana/;

  const { agentToolCalls } = await import('../src/features/ask-ai/server/agentSessions/agentTools');
  const words = ['What is new in the Orbit model release?'];
  const agent = agentToolCalls({memory:new NeuralResearchSources(memory)}, 'test-turn', new AbortController().signal, () => {}, words);
  const guarded = await agent('memory_search',{query:'Orbit model release',ownWork:'my notes'}) as any;
  assert.deepEqual(guarded.objects.map((object:any)=>object.id),[wire]);
  assert.equal(guarded.ownRecordsNotUsed.records,2);
  assert.ok((await agent('memory_read',{id:note}) as any).error);
  words.push('What did I plan for the release?');
  const asked = await agent('memory_search',{query:'Orbit model release',ownWork:'did I plan'}) as any;
  assert.ok(asked.objects.some((object:any)=>object.id === note));
  assert.match((await agent('memory_read',{id:note}) as any).object.description,hidden);
  // 1. A public topic: the public record comes, the own ones do not; the model gets a number and no title.
  let answered = await ask('What is new in the Orbit model release?', async run => {
    assert.ok((run.tools.find(tool => tool.name === 'memory_search')!.inputSchema as any).properties.ownWork, 'the tool explains how to ask for own work');
    const found = await run.callTool('memory_search', { query: 'Orbit model release' }) as any;
    assert.deepEqual(found.objects.map((item: any) => item.id), [wire]);
    assert.equal(found.ownRecordsNotUsed.records, 2);
    assert.doesNotMatch(JSON.stringify(found), hidden, 'no title and no text of an own record reaches the model');
    const refused = await run.callTool('memory_read', { id: note }) as any;
    assert.ok(refused.error, 'an own record that the search did not return cannot be read');
    // Words that the person did not write, or that only repeat the subject, do not open the gate.
    for (const ownWork of ['my project notes', 'the Orbit model release'])
      assert.equal((await run.callTool('memory_search', { query: 'Orbit model release', ownWork }) as any).ownRecordsNotUsed.records, 2, ownWork);
    const read = await run.callTool('memory_read', { id: wire }) as any;
    return `The maker announced the release for Tuesday [${read.object.citationId}].`;
  });
  assert.doesNotMatch(answered.all, hidden, 'nor does it reach the sources or the steps');
  assert.ok(answered.traces.some(trace => /2 of your own records match and are not used/.test(trace)), 'the person sees that they were left out');
  const publicAnswer = memory.listWorldMemoryObjects({ subtypes: ['research_analysis'], limit: 5, policyProfile: 'investigative' }).objects;
  assert.equal(publicAnswer.length, 1); assert.notEqual(publicAnswer[0].metadata.ownContext, true);

  // 2. A question about own work: the engine quotes the person's words; the sources say whose record it is.
  answered = await ask('What did I plan for the Orbit model release?', async run => {
    const found = await run.callTool('memory_search', { query: 'Orbit model release', ownWork: 'did I plan' }) as any;
    assert.ok([note, chat, wire].every(id => found.objects.some((item: any) => item.id === id)));
    const read = await run.callTool('memory_read', { id: note }) as any;
    assert.match(read.object.excerpt, /Harborlight must move/); assert.match(read.object.excerpt, /belongsTo/);
    return `You planned to move Harborlight to the Orbit model after its release [${read.object.citationId}].`;
  });
  assert.match(answered.citations.find(citation => citation.remoteId === note)!.author!, /^Your own note · revision \d+$/);
  assert.match(answered.citations.find(citation => citation.remoteId === chat)!.author!, /^Your own research conversation/);
  assert.doesNotMatch(answered.citations.find(citation => citation.remoteId === wire)!.author!, /Your own/);
  assert.ok(answered.traces.some(trace => trace.includes('because you ask “did I plan”')), 'the step says why own records were used');
  const ownAnswer = memory.listWorldMemoryObjects({ subtypes: ['research_analysis'], limit: 5, policyProfile: 'investigative' }).objects.find(object => object.metadata.ownContext)!;
  assert.ok(ownAnswer, 'an answer made from own records is kept as own');

  // 3. That answer names the project too: a later public question does not get it, the public answer it does.
  await ask('Orbit model release: what is known?', async run => {
    const found = await run.callTool('memory_search', { query: 'Orbit model release' }) as any, ids = found.objects.map((item: any) => item.id);
    assert.ok(!ids.includes(ownAnswer.id)); assert.ok(ids.includes(publicAnswer[0].id)); assert.doesNotMatch(JSON.stringify(found), hidden);
    const read = await run.callTool('memory_read', { id: publicAnswer[0].id }) as any;
    return `Known: the release is on Tuesday [${read.object.citationId}].`;
  });

  // 4. An attached record is read without any quote; the other own record stays out.
  const [pin] = memory.parentRecordPolicies([note]) as any[];
  answered = await ask('What is new in the Orbit model release?', async run => {
    const read = await run.callTool('memory_read', { id: note }) as any;
    assert.match(read.object.excerpt, /Harborlight must move/);
    const found = await run.callTool('memory_search', { query: 'Orbit model release' }) as any;
    assert.ok(!found.objects.some((item: any) => item.id === chat));
    return `Your plan waits for it [${read.object.citationId}].`;
  }, { memorySelection: [{ objectId: pin.objectId, expectedRevision: pin.revision, expectedSources: pin.sources.map(({ sourceId, version }: any) => ({ sourceId, version })) }] });
  assert.match(answered.citations.find(citation => citation.remoteId === note)!.author!, /^Your own note/);

  // 5. A private project name needs no quote, once enough public reporting is kept to know that the name is not public.
  const project = keep('notepad', 'n2', 'note', 'Harborlight status', 'Harborlight is two weeks late.'), topic = keep('notepad', 'n3', 'note', 'Orbit pricing', 'My guess about Orbit prices.');
  const byName = async (expected: boolean) => { await ask('What is the Harborlight status?', async run => {
    const found = await run.callTool('memory_search', { query: 'Harborlight status' }) as any;
    assert.equal(found.objects.some((item: any) => item.id === project), expected);
    return 'I could not find a matching saved record.';
  }); };
  await byName(false);
  const columns = (db.prepare("SELECT name,type,dflt_value,\"notnull\" AS needed FROM pragma_table_info('intel_news_articles')").all() as any[]).filter(column => column.needed && column.dflt_value === null || column.name === 'id');
  const insert = db.prepare(`INSERT INTO intel_news_articles(${columns.map(column => column.name).join(',')}) VALUES(${columns.map(() => '?').join(',')})`);
  db.pragma('foreign_keys=OFF');
  for (let n = 0; n < 500; n++) insert.run(...columns.map(column => /INT|REAL/i.test(column.type) ? 1 : 'synthetic-' + column.name + '-' + n));
  await byName(true);
  await ask('How is Orbit pricing set?', async run => {
    const found = await run.callTool('memory_search', { query: 'Orbit pricing' }) as any;
    assert.ok(!found.objects.some((item: any) => item.id === topic), 'a public name in the title of a note does not open the note');
    return 'I could not find a matching saved record.';
  });

  // 6. The connected-account turn has the same gate.
  inspect = async run => {
    const found = await run.callTool('memory_search', { query: 'Orbit model release' }) as any;
    assert.ok(found.objects.some((item: any) => item.id === wire)); assert.ok(!found.objects.some((item: any) => [note, chat, ownAnswer.id].includes(item.id)));
    const own = await run.callTool('memory_search', { query: 'Orbit model release', ownWork: 'my notes' }) as any;
    assert.ok(own.objects.some((item: any) => item.id === note));
    return `Your note names it [${own.objects.find((item: any) => item.id === note).citationId}].`;
  };
  const events: ResearchEvent[] = [];
  await service.run({ engine: 'codex', model: 'fixture', question: 'What is new in the Orbit model release, and what do my notes say?', requestKey: randomUUID(), scope: { providers: [], dateFrom: '2026-10-01', dateTo: '2026-10-21', allowExternalProcessing: true } } as never, event => events.push(event), new AbortController().signal);
  assert.equal((events.at(-1) as any).state, 'completed', JSON.stringify(events.at(-1)));
  assert.match(events.flatMap(event => event.type === 'citation' ? [event.citation] : []).find(citation => citation.remoteId === note)!.author!, /^Your own note/);

  // 7. Neural Map: a node that is only visible is not a choice; a selected one is.
  const seen = async (scope: Record<string, unknown>, expected: boolean) => { await ask('What is new in the Orbit model release?', async run => {
    assert.equal(/Harborlight must move/.test(run.prompt), expected, JSON.stringify(scope)); return 'I could not find a matching saved record.';
  }, { surface: 'neural', neuralScope: scope }); };
  await seen({ viewSnapshot: { nodeCount: 2, linkCount: 0, graphRevision: 1, hasMore: false, nodeIds: [note, wire] } }, false);
  await seen({ selectedIds: [note] }, true);

  // The class read uses record IDs, never a table walk.
  const plan = (db.prepare(`EXPLAIN QUERY PLAN SELECT o.id FROM intel_world_memory_objects o WHERE o.id IN (SELECT value FROM json_each(?))`).all('[]') as any[]).map(row => row.detail).join(' | ');
  assert.match(plan, /SEARCH o USING/); assert.doesNotMatch(plan, /SCAN o/);
  console.log('own record gate: ok');
} finally { memory.close(); fs.rmSync(root, { recursive: true, force: true }); }
