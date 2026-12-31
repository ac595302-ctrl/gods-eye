import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { NeuralResearchSources, neuralSearchSchema } from '../src/features/ask-ai/server/research/neuralSources';
import { turnUsedPrivateContext } from '../src/features/ask-ai/server/research/researchMemory';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import { INTEL_MEMORY_ACCESS_CONTRACT, INTEL_PROMPT_VERSION } from '../src/features/ask-ai/server/research/intelMemoryContract';
import { codexDeveloperInstructions } from '../src/features/ask-ai/server/research/codexInstructions';
import { intelContextSearchSchema, intelContextSearchResultSchema } from '../src/shared/intelInvestigation';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'intel-lazy-memory-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'memory');
const dbPath = path.join(root, 'fixture.sqlite'), store = new IntelRuntimeStore(dbPath), fixtureDb = new Database(dbPath), feed = new FeedResearchSourceIndex(':memory:');
let service: ResearchService | undefined;
try {
  const origins = ['notepad', 'global-feed', 'dossier', 'unified-files'];
  for (let i = 0; i < 28; i++) store.upsertWorldMemoryObject({ id: `memory-${String(i).padStart(3, '0')}`, kind: 'entity',
    displayLabel: i % 2 ? 'Catalog alpha' : 'Catalog ALPHA', description: `Admitted evidence from ${origins[i % origins.length]}`,
    projectId: `project-${i % 3}`, metadata: { sourceApp: origins[i % origins.length] }, reviewStatus: 'unreviewed', epistemicClass: 'asserted_claim',
  });
  store.upsertWorldMemoryObject({ id: 'quarantined', kind: 'entity', displayLabel: 'Catalog private quarantine', quarantineStatus: 'quarantined' });
  store.upsertWorldMemoryObject({ id: 'rejected', kind: 'entity', displayLabel: 'Catalog rejected', reviewStatus: 'rejected' });
  // Force equal timestamps/case-colliding labels in THIS disposable fixture to
  // exercise the full three-column mixed ASC/DESC comparator, not wall-clock luck.
  fixtureDb.prepare('UPDATE intel_world_memory_objects SET updated_at = ?').run('2026-10-02T12:00:00.000Z');
  let reads = 0;
  const memory = new NeuralResearchSources({ withWorldMemoryReadSnapshot: read => store.withWorldMemoryReadSnapshot(read),
    listWorldMemoryObjects: input => { reads++; return store.listWorldMemoryObjects(input); },
  });
  const expected = store.listWorldMemoryObjects({ query: 'Catalog', limit: 100, policyProfile: 'investigative' }).objects.map(record => record.id);
  const collected: string[] = [];
  let cursor: string | undefined;
  do {
    const page = memory.search('Catalog', 0, {}, cursor);
    assert.ok(page.objects.length <= 12);
    collected.push(...page.objects.map(record => record.id));
    cursor = page.nextCursor || undefined;
  } while (cursor);
  assert.deepEqual(collected, expected, 'cursor preserves timestamp, NOCASE label and descending ID ordering without gaps/duplicates');
  const first = memory.search('Catalog', 0, {});
  const intelFirst = memory.forAudience('intel-search').search('Catalog', 0, {});
  assert.ok(intelFirst.nextCursor);
  assert.ok(first.nextCursor);
  assert.throws(() => memory.search('other', 0, {}, first.nextCursor!), /another query or scope/);
  assert.throws(() => memory.search('Catalog', 0, { sourceIds: [] }, first.nextCursor!), /another query or scope/);
  assert.throws(() => memory.search('Catalog', 12, {}, first.nextCursor!), /another query or scope/);
  assert.throws(() => memory.search('Catalog', 0, {}, 'not-json'), /Invalid memory cursor/);
  assert.equal(memory.search('Catalog', 0, { sourceIds: [] }).objects.length, 0);
  const decoded = JSON.parse(Buffer.from(first.nextCursor!, 'base64url').toString('utf8'));
  const counted = store.listWorldMemoryObjects({ query: 'Catalog', after: decoded.after, limit: 12, policyProfile: 'investigative' });
  assert.equal(counted.total, expected.length, 'exact totals count the full eligible query, not just records after a cursor');
  assert.equal(neuralSearchSchema.safeParse({ query: 'Catalog', offset: 10001 }).success, true, '10,000 is not a memory access limit');
  assert.equal(neuralSearchSchema.safeParse({ offset: Number.MAX_SAFE_INTEGER + 1 }).success, false);
  assert.equal(neuralSearchSchema.safeParse({ cursor: first.nextCursor, offset: 12 }).success, false);
  assert.equal(intelContextSearchSchema.safeParse({ query: 'Catalog', kind: 'news', cursor: first.nextCursor }).success, false);
  intelContextSearchResultSchema.parse({ sources: [], nextOffset: 10013, nextCursor: first.nextCursor });

  // Bulk-clone a synthetic row in a fixture-only transaction. This does not
  // touch live memory or exercise its ingestion/backups for a paging benchmark.
  const template = fixtureDb.prepare("SELECT * FROM intel_world_memory_objects WHERE id = 'memory-000'").get() as Record<string, unknown>;
  const columns = Object.keys(template), insert = fixtureDb.prepare(`INSERT INTO intel_world_memory_objects (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
  fixtureDb.transaction(() => {
    for (let i = 0; i < 10025; i++) {
      const record = { ...template, id: `deep-${String(i).padStart(5, '0')}`, canonical_key: `deep-key-${i}`, display_label: 'Deep catalog', normalized_label: 'deep catalog' };
      insert.run(...columns.map(key => record[key]));
    }
  })();
  const deep = memory.search('Deep catalog', 10001, {});
  assert.equal(deep.objects.length, 12);
  const nextDeep = memory.search('Deep catalog', 0, {}, deep.nextCursor!);
  assert.equal(nextDeep.objects.length, 12);
  assert.equal(nextDeep.hasMore, false);
  assert.equal(new Set([...deep.objects, ...nextDeep.objects].map(record => record.id)).size, 24);
  const plan = fixtureDb.prepare(`EXPLAIN QUERY PLAN SELECT o.id FROM intel_world_memory_objects o INDEXED BY idx_world_memory_objects_live_updated
    WHERE o.deleted_at IS NULL AND o.updated_at <= ? AND (o.updated_at < ? OR (o.updated_at = ? AND
      (o.display_label COLLATE NOCASE > ? OR (o.display_label COLLATE NOCASE = ? AND o.id < ?))))
    ORDER BY o.updated_at DESC, o.display_label COLLATE NOCASE, o.id DESC LIMIT 13`).all('2026-10-02', '2026-10-02', '2026-10-02', 'Deep catalog', 'Deep catalog', 'deep-00013') as { detail: string }[];
  assert.ok(plan.some(item => /SEARCH.*idx_world_memory_objects_live_updated.*updated_at</.test(item.detail)), 'cursor seeks the existing live index rather than scanning all preceding pages');
  assert.ok(plan.every(item => !/TEMP B-TREE/.test(item.detail)), 'cursor does not materialize/sort the whole catalog');
  store.upsertWorldMemoryObject({ id: 'new-revision', kind: 'entity', displayLabel: 'Catalog new revision', description: 'x'.repeat(2500) + 'Original canonical text beyond the first excerpt.' });
  assert.throws(() => memory.search('Catalog', 0, {}, first.nextCursor!), /changed between pages/);

  let inspect = false, captured: unknown;
  reads = 0;
  const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {}, run: async input => {
    assert.equal(reads, 0, 'no implicit memory query before the model starts');
    assert.ok(input.tools.some(tool => tool.name === 'memory_search'));
    assert.ok(input.tools.some(tool => tool.name === 'memory_read'));
    assert.ok(!input.tools.some(tool => /gmail|research_search/.test(tool.name)), 'app-wide memory does not grant private connector access');
    assert.ok(input.developerInstructions!.includes(INTEL_MEMORY_ACCESS_CONTRACT));
    assert.match(input.prompt, /RICH MEDIA MODE/);
    assert.doesNotMatch(input.prompt, /Admitted evidence from/);
    if (input.intelPluginBinding) {
      assert.equal(input.intelPluginBinding,'fixture-binding');
      input.onIntelPlugin!({ label: 'Desk reports', id: 'private-runtime-id', state: 'completed' });
      return 'A report was read.';
    }
    if (!inspect) return 'Hi! What would you like to investigate?';
    const result = await input.callTool('memory_search', { query: 'Catalog' }) as any;
    assert.equal(result.objects.length, 12);
    captured = await input.callTool('memory_read', { id: 'new-revision', textOffset: 2500 });
    assert.match(JSON.parse((captured as any).object.excerpt).description, /^Original canonical text beyond/);
    assert.equal((captured as any).object.nextTextOffset, null);
    assert.equal((captured as any).peers.length, 0);
    return `A canonical record is available [${result.objects[0].citationId}].`;
  } };
  service = new ResearchService({ engines: [engine], feedSources: feed, neuralSources: memory, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('Private providers must remain unavailable.'); } });
  const longText = 'a'.repeat(2500) + 'b'.repeat(2500) + 'Tail: the final canonical paragraph.';
  store.upsertWorldMemoryObject({ id: 'paged-description', kind: 'entity', displayLabel: 'Long record', description: longText });
  const pageOne = service.readNeuralCitation({ id: 'paged-description', scope: {} });
  assert.equal(pageOne.textPage.nextOffset, 2500);
  const pageTwo = service.readNeuralCitation({ id: 'paged-description', scope: {}, textOffset: 2500, expectedRevision: pageOne.graphRevision });
  const pageThree = service.readNeuralCitation({ id: 'paged-description', scope: {}, textOffset: 5000, expectedRevision: pageOne.graphRevision });
  assert.equal(pageOne.object.description + pageTwo.object.description + pageThree.object.description, longText);
  assert.equal(pageThree.textPage.nextOffset, null);
  assert.throws(() => service!.readNeuralCitation({ id: 'paged-description', scope: {}, textOffset: longText.length + 1 }), /outside/);
  store.upsertWorldMemoryObject({ id: 'changed-between-text-pages', kind: 'entity', displayLabel: 'New revision' });
  assert.equal(service.readNeuralCitation({ id:'paged-description',scope:{},textOffset:2500,expectedTextRevision:pageOne.textPage.revision }).object.description,pageTwo.object.description,'unrelated ingestion does not invalidate identical record text');
  assert.throws(() => service!.readNeuralCitation({ id: 'paged-description', scope: {}, textOffset: 2500, expectedRevision: pageOne.graphRevision }), error => (error as any).status === 409);
  assert.throws(() => service!.readNeuralCitation({ id: 'paged-description', scope: { sourceIds: [] }, textOffset: 2500 }), error => (error as any).status === 404, 'continuation rechecks eligibility');
  store.upsertWorldMemoryObject({ id:'paged-description',kind:'entity',displayLabel:'Long record',description:longText+' Added canonical evidence changes the text revision.' });
  assert.throws(()=>service!.readNeuralCitation({id:'paged-description',scope:{},textOffset:0,expectedTextRevision:pageOne.textPage.revision}),error=>(error as any).status===409,'record changes cannot be mixed across pages');
  await assert.rejects(() => service!.searchIntelContext({ query: 'Catalog', kind: 'memory', cursor: 'not-json' }), error => (error as any).status === 400 && /Start a new/.test((error as Error).message));
  await assert.rejects(() => service!.searchIntelContext({ query: 'Catalog', kind: 'memory', cursor: first.nextCursor }), error => (error as any).status === 400 && /another query or scope/.test((error as Error).message));
  await assert.rejects(() => service!.searchIntelContext({ query: 'Catalog', kind: 'memory', cursor: intelFirst.nextCursor }), error => (error as any).status === 409 && /Restart/.test((error as Error).message));
  reads = 0;
  const request = { surface: 'intel', engine: 'codex', model: 'fixture', requestKey: crypto.randomUUID(), selectedIds: [], question: 'Hi', mediaMode: 'rich' };
  const events: ResearchEvent[] = [];
  await service.runFeed(request, event => events.push(event), new AbortController().signal);
  assert.equal(reads, 0); assert.equal(events.filter(event => event.type === 'citation').length, 0);
  assert.ok(events.some(event => event.type === 'completed' && event.state === 'completed'));
  engine.intelPlugins = {
    binding:()=> 'fixture-binding', state:()=>({enabled:true,count:1}),
    save:()=>{throw new Error('Research never changes access');},
    catalog:async()=>{throw new Error('The service does not discover plugins in a question');},
  };
  const pluginEvents: ResearchEvent[] = [];
  await service.runFeed({ ...request, requestKey:crypto.randomUUID() }, event => pluginEvents.push(event), new AbortController().signal);
  const traces = pluginEvents.flatMap(event=>event.type === 'trace' ? [event.trace] : []);
  assert.ok(traces.some(t => t.tool === 'codex_plugin' && t.summary.includes('Desk reports')));
  assert.ok(turnUsedPrivateContext(traces));
  assert.doesNotMatch(JSON.stringify(pluginEvents), /private-runtime-id|fixture-binding/);
  await assert.rejects(service.runFeed({ ...request, requestKey:crypto.randomUUID(), intelPluginBinding:'override' },
    () => {},new AbortController().signal));
  delete engine.intelPlugins;
  const appsFound = new Set<string>();
  let appCursor: string | undefined;
  do {
    const records = memory.search('Catalog', 0, {}, appCursor);
    for (const record of records.objects) if (typeof record.metadata.sourceApp === 'string') appsFound.add(record.metadata.sourceApp);
    appCursor = records.nextCursor || undefined;
  } while (appCursor);
  assert.deepEqual(appsFound, new Set(origins));
  inspect = true; reads = 0;
  const evidenceEvents: ResearchEvent[] = [];
  await service.runFeed({ ...request, question: 'Inspect admitted records', requestKey: crypto.randomUUID() }, event => evidenceEvents.push(event), new AbortController().signal);
  assert.ok(captured); assert.ok(reads > 0);
  assert.ok(evidenceEvents.some(event => event.type === 'completed' && event.state === 'completed'));
  const sourceA = store.ingestWorldMemoryPacket({ id: 'source-a', title: 'Source A', sourceApp: 'notepad', sourceKind: 'app_data', text: 'Synthetic shared records.' }, { materializeCanonical: false });
  const sourceB = store.ingestWorldMemoryPacket({ id: 'source-b', title: 'Source B', sourceApp: 'dossier', sourceKind: 'app_data', text: 'Other synthetic shared records.' }, { materializeCanonical: false });
  for (let i = 0; i < 25; i++) {
    const object = store.upsertWorldMemoryObject({ id: `shared-${i}`, kind: 'entity', displayLabel: `Shared source record ${i}` }, { sourceId: sourceA.source.id });
    store.upsertWorldMemoryObject(object, { sourceId: sourceB.source.id });
  }
  const sharedPage = memory.search('Shared source', 0, { sourceIds: [sourceA.source.id] });
  assert.ok(sharedPage.nextCursor);
  store.deleteWorldMemorySource(sourceA.source.id, { hard: true });
  assert.throws(() => memory.search('Shared source', 0, { sourceIds: [sourceA.source.id] }, sharedPage.nextCursor!), /changed between pages/);
  assert.equal(memory.search('Shared source', 0, { sourceIds: [sourceA.source.id] }).objects.length, 0);
  assert.equal(memory.search('Shared source', 0, { sourceIds: [sourceB.source.id] }).objects.length, 12, 'shared objects remain live in the surviving source');
  assert.equal(INTEL_PROMPT_VERSION, 'intel-codex/v4');
  const host = codexDeveloperInstructions({ allowNativeExperts: false, tools: [{ name: 'memory_search' }], developerInstructions: INTEL_MEMORY_ACCESS_CONTRACT });
  assert.ok(host.indexOf('mandatory boundary') < host.indexOf('Native experts'));
  assert.ok(host.indexOf('Native experts') < host.indexOf('Only these dynamic tools'));
  assert.ok(host.indexOf('Only these dynamic tools') < host.indexOf(INTEL_MEMORY_ACCESS_CONTRACT));
  console.log('App-wide lazy memory, private-source isolation, >10k access, stable indexed cursor paging and revision/query/scope guards pass.');
} finally { await service?.dispose(); fixtureDb.close(); store.close(); feed.close(); fs.rmSync(root, { recursive: true, force: true }); }
