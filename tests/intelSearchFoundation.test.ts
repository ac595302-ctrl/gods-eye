import assert from 'node:assert/strict';
import { defaultIntelWorkflow, intelWorkflowSchema, orderedIntelNodes, INTEL_ROLE_IDS } from '../src/shared/intelWorkflow';
import { compileIntelPrompt, intelRoleProfile } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { codexDeveloperInstructions } from '../src/features/ask-ai/server/research/codexInstructions';
import { feedRequestSchema, ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

const graph = defaultIntelWorkflow();
assert.deepEqual(orderedIntelNodes(graph).map(node => node.id), ['coordinator', 'research', 'verify']);
for (const mutate of [
  (g: typeof graph) => { g.nodes[0].dependsOn = ['verify']; },
  (g: typeof graph) => { g.nodes[1].id = 'coordinator'; },
  (g: typeof graph) => { g.nodes[1].dependsOn = ['missing']; },
  (g: typeof graph) => { g.nodes[1].dependsOn = ['coordinator', 'coordinator']; },
  (g: typeof graph) => { g.nodes[1].role = 'alco-executive-orchestrator'; },
]) { const invalid = structuredClone(graph); mutate(invalid); assert.equal(intelWorkflowSchema.safeParse(invalid).success, false); }
assert.equal(intelWorkflowSchema.safeParse({ ...graph, permissions: 'everything' }).success, false);
assert.equal(intelWorkflowSchema.safeParse({ ...graph, nodes: Array.from({ length: 13 }, () => graph.nodes[0]) }).success, false);
const first = compileIntelPrompt(graph, new Date('2026-10-02T12:00:00Z'));
assert.equal(first.profileHashes.length, 3);
assert.match(first.instructions, /do not spawn agents/);
assert.match(first.instructions, /static|SOUL|soul/i);
assert.match(first.instructions, /tools|Tools/);
assert.match(first.instructions, /2026-10-02T12:00:00.000Z/);
const coordinator = intelRoleProfile('alco-executive-orchestrator');
assert.deepEqual(coordinator.orderedLayers, ['agent_soul', 'role_reasoning', 'memory_policy', 'pro_contract', 'universal_tool_boundary', 'temporal_authority', 'static_blueprint_policy']);
let previousLayer = -1;
for (const layer of coordinator.layerManifest) {
  const start = coordinator.stablePrefix.indexOf(layer.content);
  assert.ok(start > previousLayer, 'unabridged V5 layers retain their literal injection order'); previousLayer = start;
}
const developer = codexDeveloperInstructions({ allowNativeExperts: false, tools: ['memory_search', 'memory_read', 'feed_search', 'feed_read'].map(name => ({ name })), developerInstructions: first.instructions });
assert.match(developer, /Only these dynamic tools are available: memory_search, memory_read, feed_search, feed_read/);
assert.ok(developer.indexOf('mandatory boundary') < developer.indexOf(coordinator.stablePrefix));
// The first role is sent whole; a later role sends only the text that is its own, and no paragraph of any role is missing.
const scoutAt = developer.indexOf('[ALCO V5 ROLE · discovery-search-scout]'), verifierAt = developer.indexOf('[ALCO V5 ROLE · source-evidence-verifier]');
assert.ok(developer.indexOf(coordinator.stablePrefix) + coordinator.stablePrefix.length <= scoutAt && scoutAt < verifierAt);
const sentParagraphs = new Set(first.instructions.split('\n\n'));
for (const role of ['alco-executive-orchestrator', 'discovery-search-scout', 'source-evidence-verifier'] as const) {
  const profile = intelRoleProfile(role);
  assert.deepEqual(profile.stablePrefix.split('\n\n').filter(part => !sentParagraphs.has(part)), [], `every paragraph of ${role} is sent`);
}
const longParagraphs = first.instructions.split('\n\n').filter(part => part.length > 200);
assert.equal(new Set(longParagraphs).size, longParagraphs.length - 2, 'long text is sent once (the role note stands before three layers of the first profile)');
assert.ok(first.instructions.length < 160_000, `a default search sends ${first.instructions.length} characters`);
const editedText = coordinator.stablePrefix + '\n\nCheck the dates twice.';
const edited = compileIntelPrompt({ ...graph, nodes: graph.nodes.map((node, index) => index === 1 ? { ...node, basePrompt: editedText } : node) });
assert.ok(edited.instructions.includes(editedText), 'text the operator edited is sent whole');
assert.ok(developer.indexOf('[ALCO V5 PROMPT CACHE BOUNDARY]') < developer.indexOf('[INTEL SEARCH ON-DEMAND UNIFIED MEMORY]'));
const moved = structuredClone(graph); moved.nodes[0].x += 30;
assert.equal(compileIntelPrompt(moved).graphHash, first.graphHash, 'visual moves must not invalidate native chat permissions');
const changed = structuredClone(graph); changed.nodes[1].prompt += ' Check dates.';
assert.notEqual(compileIntelPrompt(changed).graphHash, first.graphHash);
assert.match(compileIntelPrompt({ ...graph, nativeExperts: true }).instructions, /three direct children/);
const allRoles = { ...graph, nodes: INTEL_ROLE_IDS.map((role, index) => ({ ...graph.nodes[0], id: 'node-' + index, role })) };
assert.equal(compileIntelPrompt(allRoles).profileHashes.length, 10, 'every preserved V5 role must assemble without truncating its static layers');
const request = { surface: 'intel', requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture', question: 'Investigate', selectedIds: [], intelWorkflow: graph, attachedContext: { label: 'Article', text: 'Public source excerpt.' } };
assert.equal(feedRequestSchema.safeParse(request).success, true);
const events: ResearchEvent[] = [];
let engineError: unknown;
let largeUpdate = false;
const index = new FeedResearchSourceIndex(':memory:');
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {}, run: async input => {
  try {
  assert.match(input.prompt, /Intel Search \/ ALCO V5/); assert.doesNotMatch(input.prompt, /You are Ask Feed/);
  assert.match(input.prompt, /Public source excerpt/);
  assert.match(input.developerInstructions!, /ALCO V5 PROMPT CACHE BOUNDARY/);
  assert.ok(input.tools.every(tool => ['public_source_media', 'feed_search', 'feed_read', 'sports_read', 'market_read', 'market_history', 'market_bars'].includes(tool.name)));
  assert.equal(input.allowNativeExperts, false);
  if (largeUpdate) {
    input.onText('x'.repeat(30000));
    input.onMessage!({ type: 'message', message: { id: 'update', kind: 'assistant', state: 'completed', phase: 'commentary', text: 'x'.repeat(30000) } });
    input.onText('y'.repeat(5000));
    input.onMessage!({ type: 'message', message: { id: 'final', kind: 'assistant', state: 'completed', phase: 'final_answer', text: 'y'.repeat(5000) } });
    return 'y'.repeat(5000);
  }
  input.onMessage!({ type: 'message', message: { id: 'commentary', kind: 'assistant', state: 'completed', phase: 'commentary', text: 'Checking scope.' } });
  input.onMessage!({ type: 'message', message: { id: 'final', kind: 'assistant', state: 'completed', phase: 'final_answer', text: 'No indexed coverage found.' } });
  return 'No indexed coverage found.';
  } catch (error) { engineError = error; throw error; }
} };
const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('Private accounts are not selected.'); } });
try {
  await service.runFeed(request, event => events.push(event), new AbortController().signal);
  assert.ifError(engineError);
  assert.equal(events.filter(event => event.type === 'message').length, 2);
  assert.ok(events.some(event => event.type === 'completed' && event.state === 'completed'));
  largeUpdate = true; const largeEvents: ResearchEvent[] = [];
  await service.runFeed({ ...request, requestKey: crypto.randomUUID() }, event => largeEvents.push(event), new AbortController().signal);
  assert.ifError(engineError);
  assert.ok(largeEvents.some(event => event.type === 'completed' && event.state === 'completed' && event.answer.length === 5000), 'commentary must not exhaust the final answer budget');
  await assert.rejects(service.runFeed({ ...request, surface: 'feed' }, () => {}, new AbortController().signal), /Intel Search only/);
  // OpenCode answers in Intel Search too (owner, 20 Dec 2026). What only Codex has is off, and the model is told.
  let asked: Parameters<ResearchEngine['run']>[0] | undefined;
  const openCode: ResearchEngine = { ...engine, id: 'opencode', status: async () => ({ ...(await engine.status()), id: 'opencode' }), run: async input => {
    asked = input;
    input.onRetry!({ attempt: 1, lastTry: 3 });
    input.onMessage!({ type: 'message', message: { id: 'final', kind: 'assistant', state: 'completed', phase: 'final_answer', text: 'No indexed coverage found.' } });
    return 'No indexed coverage found.';
  } };
  const both = new ResearchService({ engines: [engine, openCode], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('Private accounts are not selected.'); } });
  const openCodeEvents: ResearchEvent[] = [];
  await both.runFeed({ ...request, requestKey: crypto.randomUUID(), engine: 'opencode', intelWorkflow: { ...graph, nativeExperts: true, deepThink: { enabled: true, count: 8, concurrency: 2, model: 'gpt-6-luna', effort: 'xhigh' } } }, event => openCodeEvents.push(event), new AbortController().signal);
  assert.ok(openCodeEvents.some(event => event.type === 'completed' && event.state === 'completed'), JSON.stringify(openCodeEvents.at(-1)));
  assert.equal(asked!.allowNativeExperts, false);
  assert.match(asked!.developerInstructions!, /ENGINE FOR THIS TURN: OpenCode/);
  assert.ok(!asked!.tools.some(tool => tool.name === 'research_experts' || tool.name === 'public_source_media'));
  const notes = openCodeEvents.flatMap(event => event.type === 'trace' ? [event.trace.summary] : []);
  assert.ok(notes.some(note => /Deep Think runs on Codex only/.test(note)) && notes.some(note => /Trying again \(2 of 3\)/.test(note)), notes.join('; '));
  await assert.rejects(both.runFeed({ ...request, requestKey: crypto.randomUUID(), engine: 'opencode', purpose: 'report' }, () => {}, new AbortController().signal), /Codex Intel/);
} finally { index.close(); }
console.log('Intel graph validation, all V5 profiles, source isolation and multiple native message forwarding pass.');
