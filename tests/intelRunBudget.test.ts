import assert from 'node:assert/strict';
import { defaultIntelWorkflow, intelWorkflowSchema } from '../src/shared/intelWorkflow';
import { assertFeedInputBudget, ResearchService, ResearchError } from '../src/features/ask-ai/server/research/researchService';
import { runFeedWithConversation, type ResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationRoutes';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import type { ResearchEngine } from '../src/shared/externalResearch';
import type { SavedResearchConversation } from '../src/shared/researchConversations';

const graph = defaultIntelWorkflow();
for (let i = 0; i < 6; i++) graph.nodes.push({ id: `unicode-${i}`, name: `Expert ${i}`, role: 'adaptive-domain-specialist', prompt: `Mission ${i}: ${'证据'.repeat(580)}`, dependsOn: ['coordinator'], x: i * 30, y: 200 });
intelWorkflowSchema.parse(graph);
const history = Array.from({ length: 6 }, (_, i) => ({ role: i % 2 ? 'assistant' as const : 'user' as const, text: '历史'.repeat(2000) }));
const input = { requestKey: crypto.randomUUID(), surface: 'intel' as const, engine: 'codex' as const, model: 'fixture', question: 'Inspect the complete missions', selectedIds: [], intelWorkflow: graph, history };
assert.ok(Buffer.byteLength(JSON.stringify(input)) > 24_000);
assert.doesNotThrow(() => assertFeedInputBudget(input), 'valid Unicode graph and complete bounded history fit the Intel envelope');
assert.throws(() => assertFeedInputBudget({ ...input, surface: 'feed', intelWorkflow: undefined }), /input limit/, 'other surfaces retain the original envelope');

const chat: SavedResearchConversation = { id: crypto.randomUUID(), projectId: crypto.randomUUID(), title: 'Fixture', summary: '', updatedAt: new Date().toISOString(), turns: [] };
let begun = 0, released = 0, calls = 0;
let capturedPrompt = '', capturedInstructions = '';
const store = {
  getConversation: () => chat, getContext: () => history,
  beginTurn: () => { begun++; return 'fixture-lease'; },
  appendTurn: (_id: string, turn: SavedResearchConversation['turns'][number]) => chat.turns.push(turn),
  releaseTurn: () => { released++; },
} as unknown as ResearchConversationPersistence;
const engine: ResearchEngine = {
  id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }),
  login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  run: async request => { calls++; capturedPrompt = request.prompt; capturedInstructions = request.developerInstructions || ''; return 'Complete fixture answer.'; },
};
const index = new FeedResearchSourceIndex(':memory:');
const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('No private calls'); } });
try {
  await assert.rejects(runFeedWithConversation(store, service, { ...input, surface: 'feed', intelWorkflow: undefined, conversationId: chat.id }, () => {}, new AbortController().signal), /input limit/);
  assert.equal(begun, 0); assert.equal(calls, 0); assert.equal(chat.turns.length, 0);
  await runFeedWithConversation(store, service, { ...input, conversationId: chat.id }, () => {}, new AbortController().signal);
  assert.equal(calls, 1); assert.equal(chat.turns[0].state, 'completed', chat.turns[0].error); assert.equal(released, 1);
  assert.ok((capturedPrompt + capturedInstructions).includes('Mission 5:'), 'last mission retained');
  assert.ok(capturedPrompt.includes(history[0].text), 'host history retained');
  await assert.rejects(runFeedWithConversation(store, service, { ...input, requestKey: crypto.randomUUID(), conversationId: chat.id, attachmentIds: [crypto.randomUUID()] }, () => {}, new AbortController().signal), /attachments are unavailable/i);
  assert.equal(chat.turns[1].state, 'failed'); assert.match(chat.turns[1].error!, /attachments are unavailable/i);
  assert.equal(chat.turns[1].answer, ''); assert.equal(released, 2); assert.equal(calls, 1);
} finally { await service.dispose(); index.close(); }
console.log('Intel UTF-8 request budget and saved preparation failure receipts passed.');
