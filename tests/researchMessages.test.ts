import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeResearchMessage, researchMessage, RESEARCH_MESSAGE_CHARS, RESEARCH_TURN_MESSAGES, type ResearchMessage } from '../src/shared/researchMessages';
import { researchMessageSchema } from '../src/shared/researchMessageSchema';
import { EncryptedResearchConversationStore } from '../src/features/ask-ai/server/research/conversationStore';
import { createResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationAdapter';
import { defaultIntelWorkflow } from '../src/shared/intelWorkflow';
// The window's own check and the store's schema accept and refuse the same values.
const whole = { id: 'a', kind: 'assistant', text: 'Text', state: 'completed', phase: 'final_answer' };
for (const value of [whole, { ...whole, phase: undefined }, { ...whole, text: '' }, { ...whole, text: 'x'.repeat(32001) }, { ...whole, text: 'x'.repeat(RESEARCH_MESSAGE_CHARS) }, { ...whole, text: 'x'.repeat(RESEARCH_MESSAGE_CHARS + 1) }, { ...whole, id: '' }, { ...whole, id: 'x'.repeat(161) },
  { ...whole, kind: 'tool' }, { ...whole, state: 'failed' }, { ...whole, phase: 'draft' }, { ...whole, extra: 1 }, { ...whole, text: 4 }, null, 'text', [whole], {}]) {
  const stored = researchMessageSchema.safeParse(value), shown = researchMessage(value);
  assert.equal(Boolean(shown), stored.success, JSON.stringify(value)?.slice(0, 80));
  if (shown && stored.success) assert.equal(JSON.stringify(shown), JSON.stringify(stored.data));
}
let items: ResearchMessage[] = [];
const started = mergeResearchMessage([], { type: 'message', message: { id: 'live-update', kind: 'assistant', phase: 'commentary', state: 'running', text: '' } });
assert.equal(mergeResearchMessage(started, { type: 'message_delta', id: 'live-update', kind: 'assistant', text: 'Working.' })[0].phase, 'commentary', 'streamed deltas retain the native message phase');
items = mergeResearchMessage(items, { type: 'message_delta', id: 'reason', kind: 'reasoning', text: 'Readable summary.' });
items = mergeResearchMessage(items, { type: 'message', message: { id: 'update', kind: 'assistant', phase: 'commentary', state: 'completed', text: 'Checking sources.' } });
items = mergeResearchMessage(items, { type: 'message_delta', id: 'final', kind: 'assistant', text: 'Final ' });
items = mergeResearchMessage(items, { type: 'message_delta', id: 'final', kind: 'assistant', text: 'answer.' });
items = mergeResearchMessage(items, { type: 'message', message: { id: 'final', kind: 'assistant', phase: 'final_answer', state: 'completed', text: 'Final answer.' } });
assert.equal(items.length, 3); assert.equal(items[2].text, 'Final answer.');
assert.throws(() => mergeResearchMessage(items, { type: 'message_delta', id: 'final', kind: 'reasoning', text: 'Not the same item.' }), /identity/);
assert.throws(() => mergeResearchMessage(items, { type: 'message_delta', id: 'final', kind: 'assistant', text: 'x'.repeat(RESEARCH_MESSAGE_CHARS) }), /budget/);
assert.throws(() => mergeResearchMessage(Array.from({ length: RESEARCH_TURN_MESSAGES }, (_, i) => ({ id: String(i), kind: 'assistant', state: 'completed', text: '' })), { type: 'message_delta', id: 'new', kind: 'assistant', text: 'x' }), /budget/);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'intel-items-'));
try {
  const store = new EncryptedResearchConversationStore(path.join(root, 'conversations.json'));
  const adapter = createResearchConversationPersistence(store);
  const project = adapter.createProject('Intel fixtures', 'Intel Search');
  const chat = adapter.createConversation(project.id, 'Fixture chat');
  const requestKey = crypto.randomUUID(); adapter.beginTurn(chat.id, { requestKey, question: 'Question' } as never);
  adapter.appendTurn(chat.id, { id: requestKey, engine: 'codex', model: 'fixture', question: 'Question', answer: 'Final answer.', state: 'completed', citations: [], traces: [], messages: items, intelWorkflow: defaultIntelWorkflow() }, requestKey);
  assert.deepEqual(adapter.getConversation(chat.id).turns[0].messages, items);
  const restarted = createResearchConversationPersistence(new EncryptedResearchConversationStore(store.filePath));
  assert.deepEqual(restarted.getConversation(chat.id).turns[0].messages, items);
  assert.deepEqual(restarted.forkConversation(chat.id).turns[0].messages, items);
  assert.deepEqual(restarted.getConversation(chat.id).turns[0].intelWorkflow, defaultIntelWorkflow());
  const failedKey = crypto.randomUUID(); adapter.beginTurn(chat.id, { requestKey: failedKey, question: 'Failure fixture' } as never);
  adapter.appendTurn(chat.id, { id: failedKey, engine: 'codex', model: 'fixture', question: 'Failure fixture', answer: '', state: 'failed', citations: [], traces: [], messages: items, error: 'The answer invented source citations.' }, failedKey);
  assert.match(restarted.getConversation(chat.id).turns[1].error!, /invented source citations/);
  assert.deepEqual(restarted.getConversation(chat.id).turns[1].messages, items);
  // An answer has no limit: a report by eight experts passed the first one of 32,000 characters and the whole run failed (26 Dec 2026).
  const report = 'A long report. '.repeat(100_000), longKey = crypto.randomUUID();
  const pieces = report.match(/[^]{1,40000}/g)!.reduce((list: ResearchMessage[], text) => mergeResearchMessage(list, { type: 'message_delta', id: 'report', kind: 'assistant', text }), []);
  assert.equal(pieces[0].text, report); adapter.beginTurn(chat.id, { requestKey: longKey, question: 'Long fixture' } as never);
  adapter.appendTurn(chat.id, { id: longKey, engine: 'codex', model: 'fixture', question: 'Long fixture', answer: report, state: 'completed', citations: [], traces: [], messages: pieces }, longKey);
  assert.equal(createResearchConversationPersistence(new EncryptedResearchConversationStore(store.filePath)).getConversation(chat.id).turns[2].answer, report);
  assert.doesNotMatch(fs.readFileSync(store.chatPath(chat.id), 'latin1'), /Final answer|Readable summary/);
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log('Native message identities, boundaries and encrypted reload/fork persistence pass.');
