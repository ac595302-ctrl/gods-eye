import assert from 'node:assert/strict';
import { defaultIntelWorkflow, intelWorkflowSchema } from '../src/shared/intelWorkflow';
import { compileIntelPrompt, intelRoleProfile } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { DeepThinkExecutor } from '../src/features/intel-search/server/deepThink';
import type { ResearchAgentActivity, ResearchEngine, ResearchEngineRun } from '../src/shared/externalResearch';
const graph = defaultIntelWorkflow(); graph.deepThink = { enabled: true, count: 8, concurrency: 8, model: 'gpt-6-luna', effort: 'xhigh' };
const tasks = Array.from({ length: 8 }, (_, index) => ({ name: 'Expert ' + index, role: graph.nodes[1].role, mission: 'Check distinct angle ' + index, citationIds: ['C1'] }));
const events: ResearchAgentActivity[] = [], calls: ResearchEngineRun[] = []; let active = 0, peak = 0, release!: () => void;
const gate = new Promise<void>(resolve => { release = resolve; });
const status = { id: 'codex' as const, installed: true, authenticated: true, models: [{ id: 'gpt-6-luna', name: 'Luna', efforts: ['xhigh', 'max'] }] };
const engine: ResearchEngine = { id: 'codex', status: async () => status, login: async () => ({ status: 'unsupported' }), dispose: async () => {}, run: async input => { calls.push(input); active++; peak = Math.max(peak, active); await gate; active--; input.signal.throwIfAborted(); return 'Evidence-linked finding [C1].'; } };
const owner = new AbortController();
const make = (s = status, signal = owner.signal) => new DeepThinkExecutor({ graph, engine, status: s, signal, evidence: () => new Map([['C1', { citation: { id: 'C1', provider: 'news', remoteId: 'story', title: 'Source' }, excerpt: 'Actual host-retrieved text.', coverage: 'publisher_body' }]]), emit: event => events.push(event), webTrace() {}, webCitation() {} });
const executor = make(); const pending = executor.run({ tasks });
assert.throws(() => executor.assertObservedBatch(), /did not finish/);
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(peak, 8, 'eight actual host child executions start in parallel');
assert.equal(events.filter(event => event.state === 'running').length, 8);
for (const input of calls) { assert.equal(input.model, 'gpt-6-luna'); assert.equal(input.effort, 'xhigh'); assert.equal(input.allowNativeExperts, false); assert.equal(input.tools.length, 0); assert.match(input.developerInstructions!, /CHILD HOST CONTRACT/); assert.ok(input.developerInstructions!.includes(intelRoleProfile(graph.nodes[1].role).stablePrefix)); await assert.rejects(input.callTool('connector', {})); }
release(); const result = await pending; assert.equal(result.experts.length, 8); assert.equal(events.filter(event => event.state === 'completed').length, 8);
assert.doesNotThrow(() => executor.assertObservedBatch());
await assert.rejects(executor.run({ tasks }), /already dispatched/);
await assert.rejects(make({ ...status, models: [] }).run({ tasks }), /Your account does not offer this now/);
await assert.rejects(make().run({ tasks: tasks.map(item => ({ ...item, citationIds: ['C99'] })) }), /not retrieved/);
const stop = new AbortController(); stop.abort(); await assert.rejects(make(status, stop.signal).run({ tasks }), { name: 'AbortError' });
assert.equal(intelWorkflowSchema.safeParse({ ...graph, deepThink: { ...graph.deepThink, count: 100 } }).success, false);
const customized = structuredClone(graph); customized.nodes[0].basePrompt = intelRoleProfile(customized.nodes[0].role).stablePrefix + '\nOperator refinement.';
const compiled = compileIntelPrompt(customized); assert.match(compiled.instructions, /Operator refinement/); assert.match(compiled.instructions, /INTEL SEARCH HOST RUN CONTRACT/); assert.match(compiled.instructions, /DEEP THINK/);
assert.notEqual(compiled.graphHash, compileIntelPrompt(graph).graphHash);
assert.equal(compiled.instructions.split('Operator refinement.').length, 2, 'full role override occurs exactly once, not again inside the mission ledger');
assert.equal(intelWorkflowSchema.safeParse({ ...graph, nodes: graph.nodes.map(node => ({ ...node, basePrompt: 'x'.repeat(150001) })) }).success, false);
console.log('Deep Think: eight parallel qualified Luna runs, complete role assembly, scope isolation, observed receipts, single-batch budget, cancellation and prompt overrides passed.');

// Mid-flight cancellation must settle every observed child, not just reject entry.
const mid = new AbortController(), midEvents: ResearchAgentActivity[] = [];
let midStarted = 0;
const cancelEngine: ResearchEngine = { ...engine, run: async input => {
  midStarted++;
  await new Promise<void>((_, reject) => { input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true }); });
  return 'must not return';
} };
const cancelBatch = new DeepThinkExecutor({ graph, engine: cancelEngine, status, signal: mid.signal, evidence: () => new Map(), emit: event => midEvents.push(event), webTrace() {}, webCitation() {} });
const canceled = cancelBatch.run({ tasks: tasks.map(item => ({ ...item, citationIds: [] })) });
await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(midStarted, 8);
mid.abort(); await assert.rejects(canceled, { name: 'AbortError' });
assert.equal(midEvents.filter(item => item.state === 'cancelled').length, 8);

const attachment = { id: crypto.randomUUID(), name: 'Explicit context.txt', kind: 'text' as const, mime: 'text/plain', size: 4, text: 'Report context' };
const childInputs: ResearchEngineRun[] = [], failures: ResearchAgentActivity[] = [];
const escaped = ('漢字🙂\\\"\n').repeat(900);
const boundsEngine: ResearchEngine = { ...engine, run: async input => { childInputs.push(input); if (childInputs.length === 3) throw Error('Upstream secret should never leak'); return escaped; } };
const bound = new DeepThinkExecutor({ graph, engine: boundsEngine, status, signal: new AbortController().signal, attachments: [attachment], evidence: () => new Map(), emit: item => failures.push(item), webTrace() {}, webCitation() {} });
const output = await bound.run({ tasks: tasks.map(item => ({ ...item, citationIds: [], attachmentIds: [attachment.id] })) });
assert.ok(Buffer.byteLength(JSON.stringify(output)) < 64000, 'JSON escapes, CJK and emoji share the entire envelope budget');
assert.equal(output.experts.filter(item => item.state === 'failed').length, 1);
assert.ok(!JSON.stringify(output).includes('Upstream secret'));
for (const child of childInputs) { assert.deepEqual(child.attachments, [attachment]); assert.equal(child.runTimeoutMs,undefined); }
await assert.rejects(new DeepThinkExecutor({ graph, engine, status, signal: new AbortController().signal, evidence: () => new Map(), emit() {}, webTrace() {}, webCitation() {} }).run({ tasks: tasks.map(item => ({ ...item, citationIds: [], attachmentIds: [attachment.id] })) }), /not explicitly attached/);
console.log('Deep Think mid-flight cancellation, explicit attachment isolation, unrestricted turn duration, partial failure and multilingual 64k envelope passed.');
